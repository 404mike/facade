import type { BrainResult } from "../types";
import { BrainError, type BrainTurn, type DramaBrain } from "./brain";
import { parseBrainJson } from "./parse";

/**
 * Primary NPC brain (§2): local Ollama, POST /api/chat with format:"json".
 * Same contract as AnthropicBrain — the swap is a config flag.
 */
export class OllamaBrain implements DramaBrain {
  readonly label: string;

  constructor(
    private baseUrl: string,
    private model: string,
  ) {
    this.label = `Ollama (${model})`;
  }

  async respond(turn: BrainTurn): Promise<BrainResult> {
    const TIMEOUT_MS = 120_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: "json",
          // thinking models (qwen3.5 etc.) otherwise spend the whole token
          // budget reasoning and return empty dialogue; non-thinkers ignore it
          think: false,
          // stay resident between turns so only the first line pays load time
          keep_alive: "30m",
          // generous cap: json-constrained decoding CLOSES the string when it
          // hits the limit, so a tight cap shows up as cut-off dialogue
          options: { temperature: 0.8, num_predict: 900 },
          messages: [
            { role: "system", content: turn.system },
            ...turn.messages,
          ],
        }),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new BrainError(
          `${this.model} took longer than ${TIMEOUT_MS / 1000}s — it may be too heavy for live play on this machine.`,
        );
      }
      throw new BrainError(
        `Could not reach Ollama at ${this.baseUrl} — is it running? ` +
          `(If it is, check OLLAMA_ORIGINS.) ${err instanceof Error ? err.message : ""}`,
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new BrainError(`Ollama ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const content = data.message?.content ?? "";
    return parseBrainJson(content, turn.meterKeys, turn.speakers, turn.rooms);
  }
}

/** List locally pulled models for the settings UI. */
export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`);
  if (!res.ok) throw new BrainError(`Ollama ${res.status}`);
  const data = (await res.json()) as { models?: { name: string }[] };
  return (data.models ?? []).map((m) => m.name);
}
