import { useId, useState } from "react";
import { AI_PRESETS, loadAiConfig, saveAiConfig, type AiConfig } from "./aiConfig";

export function AiSettingsSection() {
  const [cfg, setCfg] = useState<AiConfig>(loadAiConfig);
  const [savedHint, setSavedHint] = useState("");
  const baseUrlId = useId();
  const apiKeyId = useId();
  const modelId = useId();

  function update(patch: Partial<AiConfig>, hint = "已自动保存") {
    const next = { ...cfg, ...patch };
    setCfg(next);
    saveAiConfig(next);
    setSavedHint(hint);
  }

  return (
    <section className="settings-section">
      <h3>AI 模型配置</h3>
      <div className="settings-group">
        <p className="muted">
          用于数据库工作区「AI SQL 助手」的自然语言生成与 SQL 诊断优化，支持任意 OpenAI 兼容接口及本地 Ollama。
        </p>
        <div className="settings-stack">
          <label htmlFor={baseUrlId}>API Base URL</label>
          <input
            id={baseUrlId}
            value={cfg.baseUrl}
            onChange={(e) => update({ baseUrl: e.target.value })}
            placeholder="https://api.openai.com/v1 或 http://127.0.0.1:11434/v1"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="settings-stack">
          <label htmlFor={apiKeyId}>API Key（本地 Ollama 可留空）</label>
          <input
            id={apiKeyId}
            type="password"
            value={cfg.apiKey}
            onChange={(e) => update({ apiKey: e.target.value })}
            placeholder="sk-..."
            autoComplete="off"
          />
        </div>
        <div className="settings-stack">
          <label htmlFor={modelId}>模型名称</label>
          <input
            id={modelId}
            value={cfg.model}
            onChange={(e) => update({ model: e.target.value })}
            placeholder="gpt-4o-mini / deepseek-chat / qwen2.5-coder"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="sync-method">
          {AI_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="pill"
              onClick={() => update(preset.patch, `已套用 ${preset.label}`)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {savedHint && (
          <p className="muted" role="status">
            {savedHint}
          </p>
        )}
      </div>
    </section>
  );
}
