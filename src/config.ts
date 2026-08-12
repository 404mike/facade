/** Brain + UI configuration persisted to localStorage. */

export type BrainKind = "anthropic" | "ollama" | "scripted";
export type NpcMode = "drama" | "responsive";

export interface Config {
  brain: BrainKind;
  anthropicModel: string;
  ollamaModel: string;
  ollamaUrl: string;
  showMeters: boolean;
  scenario: string;
  /** drama = authored gating; responsive = always answer, match the guest's tone */
  mode: NpcMode;
}

const KEY = "facade.config";
const API_KEY = "facade.anthropicKey";

export const DEFAULTS: Config = {
  brain: "scripted",
  anthropicModel: "claude-opus-5",
  ollamaModel: "qwen2.5vl:7b",
  ollamaUrl: "http://localhost:11434",
  showMeters: true,
  scenario: "the-original-flat",
  mode: "drama",
};

export function loadConfig(): Config {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Config>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(cfg: Config): void {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

/** The key never leaves the browser except in requests to api.anthropic.com. */
export function getAnthropicKey(): string {
  return localStorage.getItem(API_KEY) ?? "";
}

export function setAnthropicKey(key: string): void {
  if (key) localStorage.setItem(API_KEY, key);
  else localStorage.removeItem(API_KEY);
}
