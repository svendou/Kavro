import { DbErrorBanner } from "./DbModalFeedback";
import { useEffect, useState } from "react";
import { Settings, Sparkles } from "lucide-react";
import { Modal } from "./ui";
import { hasDesktop, message, request } from "./data";
import { AI_CONFIG_UPDATED_EVENT, loadAiConfig, type AiConfig } from "./aiConfig";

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
  const [tab, setTab] = useState<"gen" | "optimize">("gen");
  const [cfg, setCfg] = useState<AiConfig>(loadAiConfig);
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const sync = () => setCfg(loadAiConfig());
    window.addEventListener(AI_CONFIG_UPDATED_EVENT, sync);
    return () => window.removeEventListener(AI_CONFIG_UPDATED_EVENT, sync);
  }, []);

  function openAiSettings() {
    dismiss();
    window.dispatchEvent(new CustomEvent("kavro-open-settings", { detail: "ai" }));
  }

  function extractSqlBlock(text: string): string {
    const m = text.match(/```sql\s*([\s\S]*?)```/i) ?? text.match(/```\s*([\s\S]*?)```/);
    return (m ? m[1] : text).trim();
  }

  async function askAi(mode: "gen" | "optimize") {
    const latest = loadAiConfig();
    setCfg(latest);
    if (!latest.baseUrl.trim()) return setError("请先在「设置 → AI 助手」中填写 API 地址");
    setBusy(true);
    setError("");
    setAnswer("");
    try {
      const schemaText = schema
        ? Object.entries(schema)
            .slice(0, 60)
            .map(([t, cols]) => `${t}(${cols.slice(0, 20).join(", ")})`)
            .join("\n")
        : "";
      const system =
        `你是资深 ${engine} 数据库专家。` +
        (schemaText ? `当前数据库主要表结构：\n${schemaText}\n` : "") +
        "请直接给出准确、安全、可执行的 SQL（用 ```sql 代码块包裹），必要时附简短中文说明。";
      const userMsg =
        mode === "gen"
          ? prompt.trim()
          : `请优化或修复下面这条 ${engine} SQL，并指出潜在性能/语法问题：\n\n\`\`\`sql\n${currentSql}\n\`\`\`\n${prompt.trim() ? "\n补充说明：" + prompt.trim() : ""}`;
      let content: string;
      if (hasDesktop) {
        content = await request<string>("ai_chat_completion", {
          req: {
            baseUrl: latest.baseUrl,
            apiKey: latest.apiKey,
            model: latest.model || "gpt-4o-mini",
            system,
            user: userMsg,
          },
        });
      } else {
        const endpoint = latest.baseUrl.replace(/\/+$/, "") + "/chat/completions";
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (latest.apiKey.trim()) headers.Authorization = `Bearer ${latest.apiKey.trim()}`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: latest.model || "gpt-4o-mini",
            messages: [
              { role: "system", content: system },
              { role: "user", content: userMsg },
            ],
            temperature: 0.2,
          }),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 280)}`);
        const data = JSON.parse(text);
        const raw = data?.choices?.[0]?.message?.content;
        if (!raw) throw new Error("模型未返回有效内容");
        content = String(raw);
      }
      setAnswer(content);
    } catch (e) {
      setError("请求失败：" + message(e));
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
      </div>
      <footer className="dialog-actions">
        <button
          type="button"
          className="pill"
          disabled={busy}
          title="前往「设置 → AI 助手」配置模型与 API Key"
          onClick={openAiSettings}
        >
          <Settings size={13} /> {cfg.model} · 模型设置
        </button>
        <span className="spacer" />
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
