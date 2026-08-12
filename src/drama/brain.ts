import type { BrainResult } from "../types";

export interface BrainTurn {
  system: string;
  /** alternating user/assistant history, oldest first; last entry is the new user line */
  messages: { role: "user" | "assistant"; content: string }[];
  /** camelCase meter keys the model may move, e.g. ["tripAggression", "graceOpenness", "tension"] */
  meterKeys: string[];
  /** cast ids allowed to reply this turn (in earshot) */
  speakers: string[];
  /** rooms a reply's "move" may name */
  rooms: { id: string; name: string }[];
  /** cast ids currently walking with the guest */
  following: string[];
  /** responsive mode: everyone in earshot answers, matching the guest's tone */
  responsive: boolean;
  /**
   * NPC-initiated turn during a lull (no guest line):
   * "banter" — the cast talk to each other;
   * "approach" — one character seeks the guest out and opens on them directly.
   */
  initiative?: "banter" | "approach";
  /** the character taking the initiative (approach mode) */
  initiativeActor?: string;
}

/**
 * Adapter interface (M2): AnthropicBrain and OllamaBrain implement the same
 * contract, so swapping is a config flag.
 */
export interface DramaBrain {
  readonly label: string;
  respond(turn: BrainTurn): Promise<BrainResult>;
}

export class BrainError extends Error {}
