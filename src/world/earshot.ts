import type { EarshotState } from "../types";
import type { World } from "./world";

/** Same room + within distance; walls block (§3 of the plan). */
export const TALK_RADIUS = 260;
export const WHISPER_RADIUS = 95;

function shareRoom(w: World, ax: number, ay: number, bx: number, by: number): boolean {
  const a = w.roomsAt(ax, ay);
  const b = w.roomsAt(bx, by);
  for (const id of a) if (b.has(id)) return true;
  return false;
}

export function canHear(
  w: World,
  listenerId: string,
  speakerX: number,
  speakerY: number,
  radius: number,
): boolean {
  const l = w.characters.get(listenerId);
  if (!l) return false;
  const dist = Math.hypot(l.x - speakerX, l.y - speakerY);
  return dist <= radius && shareRoom(w, l.x, l.y, speakerX, speakerY);
}

export function computeEarshot(w: World): EarshotState {
  const p = w.player;
  const hearers: string[] = [];
  const whisperHearers: string[] = [];
  const rooms: Record<string, string> = {};
  for (const c of w.characters.values()) {
    if (c.id === "player") continue;
    rooms[c.id] = w.roomNameAt(c.x, c.y);
    if (canHear(w, c.id, p.x, p.y, TALK_RADIUS)) hearers.push(c.id);
    if (canHear(w, c.id, p.x, p.y, WHISPER_RADIUS)) whisperHearers.push(c.id);
  }
  return { hearers, whisperHearers, playerRoom: w.roomNameAt(p.x, p.y), rooms };
}
