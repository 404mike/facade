import Anthropic from "@anthropic-ai/sdk";
import type { BrainResult } from "../types";
import { BrainError, type BrainTurn, type DramaBrain } from "./brain";
import { parseBrainJson } from "./parse";

/**
 * Dev-fallback brain (§2): Anthropic API with the identical JSON contract.
 * Runs directly from the browser — the key stays in localStorage and is sent
 * only to api.anthropic.com.
 */
export class AnthropicBrain implements DramaBrain {
  readonly label: string;
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model: string) {
    if (!apiKey) throw new BrainError("No Anthropic API key set — open ⚙ settings.");
    this.model = model;
    this.label = `Anthropic (${model})`;
    this.client = new Anthropic({
      apiKey,
      dangerouslyAllowBrowser: true,
      timeout: 60_000,
    });
  }

  async respond(turn: BrainTurn): Promise<BrainResult> {
    const schema = {
      type: "object",
      properties: {
        replies: {
          type: "array",
          items: {
            type: "object",
            properties: {
              speaker: { type: "string", enum: turn.speakers },
              line: { type: "string" },
              emotion: { type: "string" },
              move: {
                type: "string",
                enum: ["none", "guest", "stay", ...turn.rooms.map((r) => r.id)],
              },
            },
            required: ["speaker", "line", "emotion", "move"],
            additionalProperties: false,
          },
        },
        meters: {
          type: "object",
          properties: Object.fromEntries(
            turn.meterKeys.map((k) => [k, { type: "integer" }]),
          ),
          required: turn.meterKeys,
          additionalProperties: false,
        },
      },
      required: ["replies", "meters"],
      additionalProperties: false,
    };

    let response: Anthropic.Message;
    try {
      response = await this.client.messages.create({
        model: this.model,
        max_tokens: 8000,
        system: turn.system,
        messages: turn.messages,
        output_config: {
          effort: "low",
          format: { type: "json_schema", schema },
        },
      });
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        throw new BrainError(`Anthropic API: ${err.status ?? ""} ${err.message}`);
      }
      throw new BrainError(String(err));
    }

    if (response.stop_reason === "refusal") {
      throw new BrainError("The model declined that line. Try a different tack.");
    }
    const text = response.content.find(
      (b): b is Anthropic.TextBlock => b.type === "text",
    );
    if (!text) throw new BrainError("empty model response");
    return parseBrainJson(text.text, turn.meterKeys, turn.speakers, turn.rooms);
  }
}
