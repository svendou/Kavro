export type AiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export const AI_CONFIG_KEY = "kavro-ai-sql-config-v1";
export const AI_CONFIG_UPDATED_EVENT = "kavro-ai-config-updated";

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
};

export const AI_PRESETS: { label: string; patch: Partial<AiConfig> }[] = [
  { label: "OpenAI 默认", patch: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" } },
  { label: "DeepSeek 预设", patch: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" } },
  { label: "本地 Ollama 预设", patch: { baseUrl: "http://127.0.0.1:11434/v1", apiKey: "", model: "qwen2.5-coder" } },
];

export function loadAiConfig(): AiConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) ?? "{}");
    return {
      baseUrl: typeof raw.baseUrl === "string" && raw.baseUrl ? raw.baseUrl : DEFAULT_AI_CONFIG.baseUrl,
      apiKey: typeof raw.apiKey === "string" ? raw.apiKey : "",
      model: typeof raw.model === "string" && raw.model ? raw.model : DEFAULT_AI_CONFIG.model,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiConfig(next: AiConfig): void {
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent<AiConfig>(AI_CONFIG_UPDATED_EVENT, { detail: next }));
  } catch (err) {
    console.warn("保存 AI 配置失败:", err);
  }
}
