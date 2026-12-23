use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::Reply;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub system: String,
    pub user: String,
    pub proxy: Option<String>,
}

fn ai_client(proxy: Option<&str>) -> Reply<Client> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = Client::builder()
        .user_agent("Kavro")
        .timeout(std::time::Duration::from_secs(60));
    if let Some(proxy) = proxy.map(str::trim).filter(|address| !address.is_empty()) {
        let url = reqwest::Url::parse(proxy).map_err(|_| "网络代理地址无效")?;
        builder = builder.proxy(reqwest::Proxy::all(url).map_err(|_| "网络代理地址无效")?);
    }
    builder.build().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn ai_chat_completion(req: AiChatRequest) -> Reply<String> {
    let base = req.base_url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("API Base URL 必须以 http:// 或 https:// 开头".into());
    }
    let endpoint = format!("{base}/chat/completions");
    let client = ai_client(req.proxy.as_deref())?;
    let mut request = client.post(&endpoint).json(&json!({
        "model": if req.model.trim().is_empty() { "gpt-4o-mini" } else { req.model.trim() },
        "messages": [
            { "role": "system", "content": req.system },
            { "role": "user", "content": req.user },
        ],
        "temperature": 0.2,
    }));
    let key = req.api_key.trim();
    if !key.is_empty() {
        request = request.bearer_auth(key);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("连接 AI 接口失败：{error}"))?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("读取 AI 响应失败：{error}"))?;
    if !status.is_success() {
        let preview: String = body.chars().take(280).collect();
        return Err(format!("HTTP {}：{preview}", status.as_u16()));
    }
    let parsed: Value =
        serde_json::from_str(&body).map_err(|error| format!("解析 AI 响应失败：{error}"))?;
    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "模型未返回有效内容".to_string())?;
    Ok(content.to_string())
}
