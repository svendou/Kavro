import { DbErrorBanner } from "./DbModalFeedback";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Modal } from "./ui";

type AiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

const AI_CONFIG_KEY = "kavro-ai-sql-config-v1";

function loadAiConfig(): AiConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) ?? "{}");
    return {
      baseUrl: typeof raw.baseUrl === "string" && raw.baseUrl ? raw.baseUrl : "https://api.openai.com/v1",
      apiKey: typeof raw.apiKey === "string" ? raw.apiKey : "",
      model: typeof raw.model === "string" && raw.model ? raw.model : "gpt-4o-mini",
    };
  } catch {
    return { baseUrl: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini" };
  }
}

export function DbAiModal({
  engine,
  schema,
  currentSql,
  onInsert,
  dismiss,
}: {
  engine: string;
  schema?: Record<string, string[]>;
  currentSql: string;
  onInsert: (sql: string) => void;
  dismiss: () => void;
}) {
  const [tab, setTab] = useState<"gen" | "optimize" | "config">("gen");
  const [cfg, setCfg] = useState<AiConfig>(loadAiConfig);
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function saveCfg(next: AiConfig) {
    setCfg(next);
    try {
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn("保存 AI 配置失败:", err);
    }
  }

  function extractSqlBlock(text: string): string {
    const m = text.match(/```sql\s*([\s\S]*?)```/i) ?? text.match(/```\s*([\s\S]*?)```/);
    return (m ? m[1] : text).trim();
  }

  async function askAi(mode: "gen" | "optimize") {
    if (!cfg.baseUrl.trim()) return setError("请先在「模型配置」中填写 API 地址");
    setBusy(true);
    setError("");
    setAnswer("");
    const schemaSummary = schema
      ? Object.entries(schema)
          .slice(0, 40)
          .map(([t, cols]) => `${t}(${cols.slice(0, 16).join(", ")})`)
          .join("\n")
      : "";
    const systemPrompt =
      mode === "gen"
        ? `你是资深 ${engine} DBA。根据以下表结构，直接生成精准、可直接执行的 SQL（使用 \`\`\`sql 代码块包裹），并用简短中文说明。\n表结构：\n${schemaSummary || "(无缓存结构)"}`
        : `你是资深 ${engine} 性能调优专家。请分析以下 SQL 的性能瓶颈或语法错误，给出索引建议和优化后的 SQL（使用 \`\`\`sql 代码块包裹）。\n表结构：\n${schemaSummary || "(无缓存结构)"}`;
    const userPrompt =
      mode === "gen"
        ? prompt.trim()
        : `当前 SQL：\n${currentSql}\n\n补充说明或报错：\n${prompt.trim() || "请分析优化并检查潜在问题"}`;

    try {
      const url = cfg.baseUrl.replace(/\/+$/, "") + "/chat/completions";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cfg.apiKey.trim()) headers.Authorization = "Bearer " + cfg.apiKey.trim();
      const resp = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: cfg.model.trim() || "gpt-4o-mini",
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.2,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => resp.statusText);
        throw Error(`HTTP ${resp.status}: ${errText.slice(0, 300)}`);
      }
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw Error("接口未返回有效内容");
      setAnswer(String(content));
    } catch (e) {
      setError("请求失败：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="AI SQL 助手" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content db-proc-modal">
        <div className="db-proc-tabs">
          {(
            [
              ["gen", "自然语言生成 SQL"],
              ["optimize", "优化 / 修复当前 SQL"],
              ["config", "模型配置"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={"pill" + (tab === k ? " primary" : "")}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "config" ? (
          <div className="db-options-form">
            <label className="field">
              <span>API Base URL (OpenAI 兼容 / Ollama)</span>
              <input
                value={cfg.baseUrl}
                onChange={(e) => saveCfg({ ...cfg, baseUrl: e.target.value })}
                placeholder="https://api.openai.com/v1 或 http://127.0.0.1:11434/v1"
              />
            </label>
            <label className="field">
              <span>API Key（本地 Ollama 可留空）</span>
              <input
                type="password"
                value={cfg.apiKey}
                onChange={(e) => saveCfg({ ...cfg, apiKey: e.target.value })}
                placeholder="sk-..."
              />
            </label>
            <label className="field">
              <span>模型名称</span>
              <input
                value={cfg.model}
                onChange={(e) => saveCfg({ ...cfg, model: e.target.value })}
                placeholder="gpt-4o-mini / deepseek-chat / qwen2.5-coder"
              />
            </label>
            <div className="db-proc-tabs">
              <button
                type="button"
                className="pill"
                onClick={() => saveCfg({ ...cfg, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" })}
              >
                DeepSeek 预设
              </button>
              <button
                type="button"
                className="pill"
                onClick={() => saveCfg({ ...cfg, baseUrl: "http://127.0.0.1:11434/v1", apiKey: "", model: "qwen2.5-coder" })}
              >
                本地 Ollama 预设
              </button>
            </div>
          </div>
        ) : (
          <>
            <textarea
              rows={4}
              className="db-redis-editor"
              style={{ minHeight: 88, flex: "none" }}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                tab === "gen"
                  ? "例如：查询最近 7 天每天新增记录数，按日期倒序…"
                  : "可选：粘贴报错信息或 EXPLAIN 结果，直接点下方按钮分析当前编辑器中的 SQL…"
              }
            />
            <div>
              <button
                type="button"
                className="pill primary"
                disabled={busy || (tab === "gen" && !prompt.trim())}
                onClick={() => void askAi(tab)}
              >
                <Sparkles size={13} /> {busy ? "思考中…" : tab === "gen" ? "生成 SQL" : "开始诊断优化"}
              </button>
            </div>
            <DbErrorBanner message={error} />
            {answer && <pre className="command-output db-ddl-preview">{answer}</pre>}
          </>
        )}
      </div>
      <footer className="dialog-actions">
        {answer && (
          <button
            type="button"
            className="pill primary"
            onClick={() => {
              onInsert(extractSqlBlock(answer));
              dismiss();
            }}
          >
            填入编辑器
          </button>
        )}
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}
