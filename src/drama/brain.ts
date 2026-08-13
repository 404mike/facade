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
   * Autonomous turn (no typed guest line):
   * "banter" — the cast talk to each other;
   * "approach" — one character seeks the guest out and opens on them directly;
   * "guest" — the brain performs THE GUEST (watch mode): one reply with
   *           speaker "player", move = optional room to drift to.
   */
  initiative?: "banter" | "approach" | "guest";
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
