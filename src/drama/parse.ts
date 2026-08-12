import type { BrainResult } from "../types";
import { BrainError } from "./brain";

/**
 * Defensive parse of the model's JSON (§4): strip code fences, find the
 * outermost object, clamp deltas to [-2, 2], drop unknown speakers/meters.
 */
export function parseBrainJson(
  raw: string,
  meterKeys: string[],
  speakers: string[],
): BrainResult {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new BrainError("no JSON object in model output");
  }
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new BrainError("model output was not valid JSON");
  }
  const obj = data as { replies?: unknown; meters?: unknown };

  const replies: BrainResult["replies"] = [];
  if (Array.isArray(obj.replies)) {
    for (const r of obj.replies.slice(0, 2)) {
      const rec = r as { speaker?: unknown; line?: unknown; emotion?: unknown };
      const speaker = String(rec.speaker ?? "").toLowerCase();
      const line = String(rec.line ?? "").trim();
      if (!line || !speakers.includes(speaker)) continue;
      replies.push({
        speaker,
        line: line.length > 220 ? line.slice(0, 217) + "…" : line,
        emotion: String(rec.emotion ?? "neutral").split(/\s+/)[0].toLowerCase(),
      });
    }
  }

  const meters: Record<string, number> = {};
  if (obj.meters && typeof obj.meters === "object") {
    for (const [k, v] of Object.entries(obj.meters as Record<string, unknown>)) {
      if (!meterKeys.includes(k)) continue;
      const n = Number(v);
      if (Number.isFinite(n)) meters[k] = Math.max(-2, Math.min(2, Math.round(n)));
    }
  }

  if (!replies.length && !Object.keys(meters).length) {
    throw new BrainError("model output had neither replies nor meters");
  }
  return { replies, meters };
}
