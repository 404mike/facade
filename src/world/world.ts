import type { Furniture, Layout, Pose, Rect } from "../types";

export const TOKEN_RADIUS = 13;
const WALL_PAD = 10;
/** doors are widened along their crossing axis so they bridge both rooms' wall insets */
const DOOR_REACH = 16;
const PLAYER_SPEED = 170; // px/s
const NPC_SPEED = 95;

const BLOCKING: ReadonlySet<string> = new Set([
  "sofa",
  "table",
  "counter",
  "bed",
  "shelf",
  "boxes",
  "amp",
  "plant",
  "chair",
]);

export interface CharacterState {
  id: string;
  x: number;
  y: number;
  facing: number; // radians, 0 = east
  moving: boolean;
  pose: Pose;
  speaking: boolean;
  /** behaviour-beat movement intent */
  intent?: { kind: "approach-player" } | { kind: "point"; x: number; y: number };
  walkPhase: number;
}

function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function inflate(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

export class World {
  readonly layout: Layout;
  readonly characters = new Map<string, CharacterState>();
  private walkRects: Rect[];
  private obstacles: Rect[];
  private input = { up: false, down: false, left: false, right: false };
  frozen = false;

  constructor(layout: Layout, npcIds: string[]) {
    this.layout = layout;
    this.walkRects = [
      ...layout.rooms.map((r) => inflate(r, -WALL_PAD)),
      ...layout.doors.map((d) =>
        d.w < d.h
          ? { x: d.x - DOOR_REACH, y: d.y, w: d.w + 2 * DOOR_REACH, h: d.h }
          : { x: d.x, y: d.y - DOOR_REACH, w: d.w, h: d.h + 2 * DOOR_REACH },
      ),
    ];
    this.obstacles = layout.furniture
      .filter((f: Furniture) => BLOCKING.has(f.kind))
      .map((f) => inflate(f, TOKEN_RADIUS - 2));

    const spawn = (id: string) => {
      const s = layout.spawns[id] ?? { x: layout.width / 2, y: layout.height / 2 };
      this.characters.set(id, {
        id,
        x: s.x,
        y: s.y,
        facing: Math.PI / 2,
        moving: false,
        pose: "neutral",
        speaking: false,
        walkPhase: 0,
      });
    };
    spawn("player");
    npcIds.forEach(spawn);
  }

  get player(): CharacterState {
    return this.characters.get("player")!;
  }

  setInput(dir: Partial<{ up: boolean; down: boolean; left: boolean; right: boolean }>): void {
    Object.assign(this.input, dir);
  }

  clearInput(): void {
    this.input = { up: false, down: false, left: false, right: false };
  }

  walkable(x: number, y: number): boolean {
    if (!this.walkRects.some((r) => contains(r, x, y))) return false;
    return !this.obstacles.some((r) => contains(r, x, y));
  }

  /** room ids containing this point (doorways belong to both rooms). */
  roomsAt(x: number, y: number): Set<string> {
    const out = new Set<string>();
    for (const r of this.layout.rooms) if (contains(r, x, y)) out.add(r.id);
    for (const d of this.layout.doors) {
      const reach =
        d.w < d.h
          ? { x: d.x - DOOR_REACH, y: d.y, w: d.w + 2 * DOOR_REACH, h: d.h }
          : { x: d.x, y: d.y - DOOR_REACH, w: d.w, h: d.h + 2 * DOOR_REACH };
      if (contains(reach, x, y)) d.between.forEach((id) => out.add(id));
    }
    return out;
  }

  roomNameAt(x: number, y: number): string {
    const ids = this.roomsAt(x, y);
    const first = ids.values().next().value;
    return this.layout.rooms.find((r) => r.id === first)?.name ?? "somewhere";
  }

  private step(c: CharacterState, dx: number, dy: number): boolean {
    let moved = false;
    if (dx !== 0 && this.walkable(c.x + dx, c.y)) {
      c.x += dx;
      moved = true;
    }
    if (dy !== 0 && this.walkable(c.x, c.y + dy)) {
      c.y += dy;
      moved = true;
    }
    return moved;
  }

  update(dt: number): void {
    // player
    const p = this.player;
    let vx = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
    let vy = (this.input.down ? 1 : 0) - (this.input.up ? 1 : 0);
    if (this.frozen) vx = vy = 0;
    if (vx || vy) {
      const len = Math.hypot(vx, vy);
      const moved = this.step(p, (vx / len) * PLAYER_SPEED * dt, (vy / len) * PLAYER_SPEED * dt);
      p.moving = moved;
      if (moved) {
        p.facing = Math.atan2(vy, vx);
        p.walkPhase += dt * 11;
      }
    } else {
      p.moving = false;
    }

    // NPC behaviour-beat movement
    for (const c of this.characters.values()) {
      if (c.id === "player") continue;
      c.moving = false;
      if (c.intent && !this.frozen) {
        const target =
          c.intent.kind === "approach-player"
            ? { x: p.x, y: p.y, stop: 58 }
            : { x: c.intent.x, y: c.intent.y, stop: 8 };
        const dx = target.x - c.x;
        const dy = target.y - c.y;
        const dist = Math.hypot(dx, dy);
        if (dist > target.stop) {
          const moved = this.step(c, (dx / dist) * NPC_SPEED * dt, (dy / dist) * NPC_SPEED * dt);
          c.moving = moved;
          if (moved) {
            c.facing = Math.atan2(dy, dx);
            c.walkPhase += dt * 9;
          }
          if (!moved || (c.intent.kind === "point" && dist < 12)) {
            if (c.intent.kind === "point" && dist < 12) c.intent = undefined;
          }
        } else if (c.intent.kind === "point") {
          c.intent = undefined;
        }
      }
      // idle NPCs turn toward a nearby player
      if (!c.moving) {
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        if (Math.hypot(dx, dy) < 230) c.facing = Math.atan2(dy, dx);
      }
    }
  }
}
