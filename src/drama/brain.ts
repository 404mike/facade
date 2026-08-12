import type { BrainResult } from "../types";

export interface BrainTurn {
  system: string;
  /** alternating user/assistant history, oldest first; last entry is the new user line */
  messages: { role: "user" | "assistant"; content: string }[];
  /** camelCase meter keys the model may move, e.g. ["tripAggression", "graceOpenness", "tension"] */
  meterKeys: string[];
  /** cast ids allowed to reply this turn (in earshot) */
  speakers: string[];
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
