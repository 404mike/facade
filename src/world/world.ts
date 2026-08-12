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
  /** movement intent, from behaviour beats or persuaded via dialogue */
  intent?:
    | { kind: "follow" } // walk with the guest, room to room
    | { kind: "room"; roomId: string } // head for a named room, then stop
    | { kind: "point"; x: number; y: number };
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
  /** roomId → doors leading out of it */
  private adjacency = new Map<string, { door: Rect; to: string }[]>();
  private roomCenters = new Map<string, { x: number; y: number }>();
  frozen = false;

  constructor(layout: Layout, npcIds: string[]) {
    this.layout = layout;
    for (const d of layout.doors) {
      const [a, b] = d.between;
      if (!this.adjacency.has(a)) this.adjacency.set(a, []);
      if (!this.adjacency.has(b)) this.adjacency.set(b, []);
      this.adjacency.get(a)!.push({ door: d, to: b });
      this.adjacency.get(b)!.push({ door: d, to: a });
    }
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
    for (const r of layout.rooms) {
      this.roomCenters.set(r.id, this.walkablePointIn(r));
    }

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

  /** a clear standing spot inside the room — the centre, or the nearest clear spot to it */
  private walkablePointIn(room: Rect & { id?: string }): { x: number; y: number } {
    const cx = room.x + room.w / 2;
    const cy = room.y + room.h / 2;
    if (this.walkable(cx, cy)) return { x: cx, y: cy };
    for (let radius = 20; radius <= Math.max(room.w, room.h); radius += 20) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const x = cx + Math.cos(a) * radius;
        const y = cy + Math.sin(a) * radius;
        if (x > room.x + 14 && x < room.x + room.w - 14 && y > room.y + 14 && y < room.y + room.h - 14 && this.walkable(x, y)) {
          return { x, y };
        }
      }
    }
    return { x: cx, y: cy };
  }

  roomTarget(roomId: string): { x: number; y: number } | undefined {
    return this.roomCenters.get(roomId);
  }

  hasRoom(roomId: string): boolean {
    return this.layout.rooms.some((r) => r.id === roomId);
  }

  /**
   * Next waypoint for a character heading to any of `targetRooms`: straight
   * at the goal when already in one of them, otherwise the centre of the
   * first door along the shortest room-to-room path (BFS over the flat).
   */
  private nextWaypoint(
    c: CharacterState,
    targetRooms: Set<string>,
    goal: { x: number; y: number },
  ): { x: number; y: number; final: boolean } {
    const here = this.roomsAt(c.x, c.y);
    for (const r of here) if (targetRooms.has(r)) return { ...goal, final: true };

    const prev = new Map<string, { room: string; door: Rect } | null>();
    const queue: string[] = [];
    for (const r of here) {
      prev.set(r, null);
      queue.push(r);
    }
    let found: string | undefined;
    while (queue.length) {
      const room = queue.shift()!;
      if (targetRooms.has(room)) {
        found = room;
        break;
      }
      for (const edge of this.adjacency.get(room) ?? []) {
        if (prev.has(edge.to)) continue;
        prev.set(edge.to, { room, door: edge.door });
        queue.push(edge.to);
      }
    }
    if (!found) return { ...goal, final: true }; // disconnected — walk hopeful
    // walk back to the first hop out of the current room
    let cursor = found;
    let firstDoor: Rect | undefined;
    while (cursor) {
      const p = prev.get(cursor);
      if (!p) break;
      firstDoor = p.door;
      cursor = p.room;
    }
    if (!firstDoor) return { ...goal, final: true };
    return { x: firstDoor.x + firstDoor.w / 2, y: firstDoor.y + firstDoor.h / 2, final: false };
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

  private obstacleAt(x: number, y: number): Rect | undefined {
    return this.obstacles.find((r) => contains(r, x, y));
  }

  /**
   * NPC step toward a waypoint with axis-slide, plus full-speed steering
   * around blocking furniture (straight-line seek deadlocks on a rect face
   * when the perpendicular pull shrinks to zero).
   */
  private seekStep(c: CharacterState, tx: number, ty: number, speed: number): boolean {
    const dx = tx - c.x;
    const dy = ty - c.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.5) return false;
    const sx = (dx / dist) * speed;
    const sy = (dy / dist) * speed;
    const before = { x: c.x, y: c.y };
    this.step(c, sx, sy);
    const achieved = Math.hypot(c.x - before.x, c.y - before.y);
    if (achieved >= speed * 0.45) {
      c.facing = Math.atan2(c.y - before.y, c.x - before.x);
      return true;
    }
    // mostly blocked (an asymptotic slide against a rect face counts):
    // steer around the furniture on the dominant axis
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const rect = horizontal
      ? this.obstacleAt(c.x + Math.sign(dx) * (speed + 2), c.y)
      : this.obstacleAt(c.x, c.y + Math.sign(dy) * (speed + 2));
    if (!rect) return false;
    if (horizontal) {
      const dir = Math.abs(c.y - rect.y) < Math.abs(rect.y + rect.h - c.y) ? -1 : 1;
      for (const d of [dir, -dir]) {
        if (this.walkable(c.x, c.y + d * speed)) {
          c.y += d * speed;
          c.facing = Math.atan2(d, 0);
          return true;
        }
      }
    } else {
      const dir = Math.abs(c.x - rect.x) < Math.abs(rect.x + rect.w - c.x) ? -1 : 1;
      for (const d of [dir, -dir]) {
        if (this.walkable(c.x + d * speed, c.y)) {
          c.x += d * speed;
          c.facing = Math.atan2(0, d);
          return true;
        }
      }
    }
    return false;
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

    // NPC movement: follow the guest, head for a room, or seek a point —
    // routed through doors rather than into walls
    let followerIndex = 0;
    for (const c of this.characters.values()) {
      if (c.id === "player") continue;
      c.moving = false;
      if (c.intent && !this.frozen) {
        const intentKind = c.intent.kind;
        let waypoint: { x: number; y: number; final: boolean } | undefined;
        let stop = 8;
        if (c.intent.kind === "follow") {
          waypoint = this.nextWaypoint(c, this.roomsAt(p.x, p.y), { x: p.x, y: p.y });
          // followers hang back at staggered, polite distances
          stop = waypoint.final ? 56 + followerIndex++ * 22 : 7;
        } else if (c.intent.kind === "room") {
          const goal = this.roomCenters.get(c.intent.roomId);
          if (!goal) {
            c.intent = undefined;
          } else {
            waypoint = this.nextWaypoint(c, new Set([c.intent.roomId]), goal);
            stop = waypoint.final ? 10 : 7;
          }
        } else {
          waypoint = { x: c.intent.x, y: c.intent.y, final: true };
          stop = 10;
        }
        if (waypoint) {
          const dist = Math.hypot(waypoint.x - c.x, waypoint.y - c.y);
          if (dist > stop) {
            const moved = this.seekStep(c, waypoint.x, waypoint.y, NPC_SPEED * dt);
            c.moving = moved;
            if (moved) c.walkPhase += dt * 9;
          } else if (waypoint.final && intentKind !== "follow") {
            c.intent = undefined; // arrived
          }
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
