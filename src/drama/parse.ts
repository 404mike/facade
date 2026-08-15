import type { BrainResult } from "../types";
import { BrainError } from "./brain";

/** case/punctuation-insensitive room matching: "Mel's Room" → melroom */
function normalizeRoom(v: string, rooms: { id: string; name: string }[]): string | undefined {
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const target = squash(v);
  return rooms.find((r) => squash(r.id) === target || squash(r.name) === target)?.id;
}

/**
 * Defensive parse of the model's JSON (§4): strip code fences, find the
 * outermost object, clamp deltas to [-2, 2], drop unknown speakers/meters,
 * resolve "move" to a room id / "guest" / "stay".
 */
export function parseBrainJson(
  raw: string,
  meterKeys: string[],
  speakers: string[],
  rooms: { id: string; name: string }[] = [],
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

  const resolveMove = (raw: unknown): string | undefined => {
    const v = String(raw ?? "").trim().toLowerCase();
    if (!v || v === "none") return undefined;
    if (v === "guest" || v === "stay") return v;
    return normalizeRoom(v, rooms);
  };

  // with a bigger cast in earshot, every hearer may legitimately reply
  // (responsive mode demands it) — never silently drop the third voice
  const maxReplies = Math.min(4, Math.max(2, speakers.length));
  const replies: BrainResult["replies"] = [];
  if (Array.isArray(obj.replies)) {
    for (const r of obj.replies.slice(0, 6)) {
      const rec = r as { speaker?: unknown; line?: unknown; emotion?: unknown; move?: unknown };
      const speaker = String(rec.speaker ?? "").toLowerCase();
      let line = String(rec.line ?? "").trim();
      if (!speakers.includes(speaker)) continue;
      let move = resolveMove(rec.move);
      // small models sometimes write the directive INTO the line
      // ("move:kitchen") instead of the move field — rescue it
      const embedded = /^move\s*[:=]\s*"?([a-z0-9' _-]+)"?$/i.exec(line);
      if (embedded) {
        move = move ?? resolveMove(embedded[1]);
        line = "";
      }
      if (!line) {
        // a bare directive attaches to the previous kept reply
        const prev = replies[replies.length - 1];
        if (prev && move && !prev.move) prev.move = move;
        continue;
      }
      if (replies.length >= maxReplies) continue;
      replies.push({
        speaker,
        line: line.length > 220 ? line.slice(0, 217) + "…" : line,
        emotion: String(rec.emotion ?? "neutral").split(/\s+/)[0].toLowerCase(),
        ...(move ? { move } : {}),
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
