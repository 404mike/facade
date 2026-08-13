/** Brain + UI configuration persisted to localStorage. */

import type { Vibes } from "./types";

export type BrainKind = "anthropic" | "ollama" | "scripted";
export type NpcMode = "drama" | "responsive";
export type GuestControl = "human" | "ai";

export interface Config {
  brain: BrainKind;
  anthropicModel: string;
  ollamaModel: string;
  ollamaUrl: string;
  showMeters: boolean;
  scenario: string;
  /** "scenario" = the scenario's own flat, else an apartment id from apartments.json */
  apartment: string;
  /** drama = authored gating; responsive = always answer, match the guest's tone */
  mode: NpcMode;
  /** human = keyboard + typing; ai = the guest is performed, watch the evening */
  guest: GuestControl;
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
  apartment: "scenario",
  mode: "drama",
  guest: "human",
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

/* ── new-game setup: who's coming tonight ─────────────────────────── */

export interface GameSetup {
  /** roster ids in seating order (hostA…), 1–4 of them */
  castIds: string[];
  guestName: string;
}

const SETUP_KEY = "facade.setup";
const NEW_GAME_KEY = "facade.newGame";

export function loadSetup(): GameSetup | undefined {
  try {
    const raw = localStorage.getItem(SETUP_KEY);
    if (!raw) return undefined;
    const s = JSON.parse(raw) as Partial<GameSetup>;
    if (!Array.isArray(s.castIds) || !s.castIds.length) return undefined;
    return { castIds: s.castIds.filter((x): x is string => typeof x === "string"), guestName: s.guestName ?? "" };
  } catch {
    return undefined;
  }
}

export function saveSetup(setup: GameSetup): void {
  localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
}

/** flag a fresh evening: the next load shows the setup screen instead of booting */
export function requestNewGame(): void {
  localStorage.setItem(NEW_GAME_KEY, "1");
}

export function clearNewGameFlag(): void {
  localStorage.removeItem(NEW_GAME_KEY);
}

/** setup shows when asked for — or on a genuinely first visit */
export function needsNewGame(): boolean {
  return localStorage.getItem(NEW_GAME_KEY) === "1" || localStorage.getItem(KEY) === null;
}

/** director's notes are per scenario */
export function loadVibes(scenarioId: string): Vibes {
  try {
    const raw = localStorage.getItem(`facade.vibes.${scenarioId}`);
    if (!raw) return { cast: {} };
    const v = JSON.parse(raw) as Partial<Vibes>;
    return { scenario: v.scenario, player: v.player, cast: v.cast ?? {}, beats: v.beats };
  } catch {
    return { cast: {} };
  }
}

export function saveVibes(scenarioId: string, vibes: Vibes): void {
  localStorage.setItem(`facade.vibes.${scenarioId}`, JSON.stringify(vibes));
}
