import type { Furniture, Layout, Pose, Rect } from "../types";

export const TOKEN_RADIUS = 13;
const WALL_PAD = 10;
/** doors are widened along their crossing axis so they bridge both rooms' wall insets */
const DOOR_REACH = 16;
const PLAYER_SPEED = 170; // px/s
const NPC_SPEED = 95;

/** furniture kinds a token cannot stand on — shared with spawn placement */
export const BLOCKING: ReadonlySet<string> = new Set([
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
  private roomCenters = new Map<string, { x: number; y: number }>();
  /** pathfinding grid: CELL-sized, 1 = the token centre may stand here */
  private static readonly CELL = 16;
  private cols = 0;
  private rows = 0;
  private grid!: Uint8Array;
  private paths = new Map<string, { points: { x: number; y: number }[]; goal: { x: number; y: number }; at: number; stallFor: number }>();
  private clock = 0;
  frozen = false;
  /** watch mode: the guest ignores the keyboard and walks by intent */
  autoPilot = false;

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
    for (const r of layout.rooms) {
      this.roomCenters.set(r.id, this.walkablePointIn(r));
    }
    const CELL = World.CELL;
    this.cols = Math.ceil(layout.width / CELL);
    this.rows = Math.ceil(layout.height / CELL);
    this.grid = new Uint8Array(this.cols * this.rows);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        this.grid[row * this.cols + col] = this.walkable(col * CELL + CELL / 2, row * CELL + CELL / 2) ? 1 : 0;
      }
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

  /**
   * Boot-time layout invariants: every spawn stands on walkable ground and
   * every room is reachable from the player's spawn (4-connected over the
   * pathfinding grid, matching how characters actually move). Empty = sound.
   */
  layoutProblems(): string[] {
    const problems: string[] = [];
    for (const c of this.characters.values()) {
      if (!this.walkable(c.x, c.y)) {
        problems.push(`${c.id} spawns inside furniture or a wall at (${c.x}, ${c.y})`);
      }
    }
    const start = this.nearestCell(this.player.x, this.player.y);
    if (!start) return [...problems, "the player's spawn is nowhere near walkable ground"];
    const seen = new Uint8Array(this.grid.length);
    const queue = [start.row * this.cols + start.col];
    seen[queue[0]] = 1;
    while (queue.length) {
      const i = queue.pop()!;
      const col = i % this.cols;
      const row = (i / this.cols) | 0;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (!this.cellWalkable(col + dc, row + dr)) continue;
        const ni = (row + dr) * this.cols + (col + dc);
        if (!seen[ni]) {
          seen[ni] = 1;
          queue.push(ni);
        }
      }
    }
    for (const room of this.layout.rooms) {
      const centre = this.roomCenters.get(room.id);
      const cell = centre && this.nearestCell(centre.x, centre.y);
      if (!cell || !seen[cell.row * this.cols + cell.col]) {
        problems.push(`room "${room.id}" is not reachable from the player's spawn`);
      }
    }
    return problems;
  }

  hasRoom(roomId: string): boolean {
    return this.layout.rooms.some((r) => r.id === roomId);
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

  /* ── A* pathfinding over the walkable grid (NPCs must not snag) ── */

  private cellWalkable(col: number, row: number): boolean {
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows && this.grid[row * this.cols + col] === 1;
  }

  private nearestCell(x: number, y: number): { col: number; row: number } | undefined {
    const CELL = World.CELL;
    const col = Math.max(0, Math.min(this.cols - 1, Math.floor(x / CELL)));
    const row = Math.max(0, Math.min(this.rows - 1, Math.floor(y / CELL)));
    if (this.cellWalkable(col, row)) return { col, row };
    for (let radius = 1; radius <= 6; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== radius) continue;
          if (this.cellWalkable(col + dc, row + dr)) return { col: col + dc, row: row + dr };
        }
      }
    }
    return undefined;
  }

  /** straight-segment clearance check, sampled */
  private lineWalkable(x1: number, y1: number, x2: number, y2: number): boolean {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist / 6));
    for (let i = 1; i <= steps; i++) {
      if (!this.walkable(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps)) return false;
    }
    return true;
  }

  /** A* (8-connected, no corner cutting) → LOS-smoothed world waypoints */
  private findPath(fx: number, fy: number, tx: number, ty: number): { x: number; y: number }[] {
    const CELL = World.CELL;
    if (this.lineWalkable(fx, fy, tx, ty)) return [{ x: tx, y: ty }];
    const start = this.nearestCell(fx, fy);
    const goal = this.nearestCell(tx, ty);
    if (!start || !goal) return [{ x: tx, y: ty }];

    const idx = (col: number, row: number) => row * this.cols + col;
    const startI = idx(start.col, start.row);
    const goalI = idx(goal.col, goal.row);
    const gScore = new Map<number, number>([[startI, 0]]);
    const cameFrom = new Map<number, number>();
    const open = new Map<number, number>(); // index → f
    const h = (col: number, row: number) => {
      const dc = Math.abs(col - goal.col);
      const dr = Math.abs(row - goal.row);
      return Math.max(dc, dr) + 0.41 * Math.min(dc, dr);
    };
    open.set(startI, h(start.col, start.row));

    let found = false;
    let guard = 0;
    while (open.size && guard++ < 6000) {
      let current = -1;
      let best = Infinity;
      for (const [i, f] of open) {
        if (f < best) {
          best = f;
          current = i;
        }
      }
      if (current === goalI) {
        found = true;
        break;
      }
      open.delete(current);
      const ccol = current % this.cols;
      const crow = Math.floor(current / this.cols);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dc && !dr) continue;
          const ncol = ccol + dc;
          const nrow = crow + dr;
          if (!this.cellWalkable(ncol, nrow)) continue;
          // no cutting corners diagonally past a blocked cell
          if (dc && dr && (!this.cellWalkable(ccol + dc, crow) || !this.cellWalkable(ccol, crow + dr))) continue;
          const ni = idx(ncol, nrow);
          const tentative = (gScore.get(current) ?? Infinity) + (dc && dr ? 1.41 : 1);
          if (tentative < (gScore.get(ni) ?? Infinity)) {
            gScore.set(ni, tentative);
            cameFrom.set(ni, current);
            open.set(ni, tentative + h(ncol, nrow));
          }
        }
      }
    }
    if (!found) return [{ x: tx, y: ty }];

    const cells: number[] = [goalI];
    let cursor = goalI;
    while (cursor !== startI) {
      cursor = cameFrom.get(cursor)!;
      cells.push(cursor);
    }
    cells.reverse();
    const points = cells.map((i) => ({
      x: (i % this.cols) * CELL + CELL / 2,
      y: Math.floor(i / this.cols) * CELL + CELL / 2,
    }));
    points[points.length - 1] = { x: tx, y: ty };

    // string-pulling: keep only waypoints that break line of sight
    const smoothed: { x: number; y: number }[] = [];
    let anchor = { x: fx, y: fy };
    let i = 0;
    while (i < points.length) {
      let furthest = i;
      for (let j = points.length - 1; j > i; j--) {
        if (this.lineWalkable(anchor.x, anchor.y, points[j].x, points[j].y)) {
          furthest = j;
          break;
        }
      }
      smoothed.push(points[furthest]);
      anchor = points[furthest];
      i = furthest + 1;
    }
    return smoothed;
  }

  /** follow the computed path; replans when the goal drifts or progress stalls */
  private pathStep(c: CharacterState, tx: number, ty: number, speed: number, dt: number): boolean {
    let path = this.paths.get(c.id);
    const goalMoved = path ? Math.hypot(path.goal.x - tx, path.goal.y - ty) : Infinity;
    const stale = !path || goalMoved > 40 || (goalMoved > 4 && this.clock - path.at > 0.7);
    if (stale || !path!.points.length) {
      path = { points: this.findPath(c.x, c.y, tx, ty), goal: { x: tx, y: ty }, at: this.clock, stallFor: 0 };
      this.paths.set(c.id, path);
    }
    const waypoint = path!.points[0];
    if (!waypoint) return false;
    const dx = waypoint.x - c.x;
    const dy = waypoint.y - c.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 7 && path!.points.length > 1) {
      path!.points.shift();
      return this.pathStep(c, tx, ty, speed, dt);
    }
    if (dist < 0.5) return false;
    const before = { x: c.x, y: c.y };
    this.step(c, (dx / dist) * Math.min(speed, dist), (dy / dist) * Math.min(speed, dist));
    let achieved = Math.hypot(c.x - before.x, c.y - before.y);
    if (achieved < speed * 0.15) {
      // wedged on a boundary sliver (proportional step too small to cross it):
      // take a full-speed cardinal step, waypoint-directed first
      const escapes: [number, number][] = [
        [Math.sign(dx) * speed, 0],
        [0, Math.sign(dy) * speed],
        [0, speed],
        [0, -speed],
        [speed, 0],
        [-speed, 0],
      ];
      for (const [ex, ey] of escapes) {
        if ((ex || ey) && this.walkable(c.x + ex, c.y + ey)) {
          c.x += ex;
          c.y += ey;
          break;
        }
      }
      achieved = Math.hypot(c.x - before.x, c.y - before.y);
    }
    if (achieved < speed * 0.3) {
      path!.stallFor += dt;
      if (path!.stallFor > 0.45) this.paths.delete(c.id); // wedged — replan next frame
    } else {
      path!.stallFor = 0;
    }
    if (achieved > 0.01) {
      c.facing = Math.atan2(c.y - before.y, c.x - before.x);
      return true;
    }
    return false;
  }

  update(dt: number): void {
    // player
    const p = this.player;
    let vx = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
    let vy = (this.input.down ? 1 : 0) - (this.input.up ? 1 : 0);
    if (this.frozen || this.autoPilot) vx = vy = 0;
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

    // NPC movement: A*-pathed toward the guest, a room, or a point.
    // Under autopilot the guest is walked by the same machinery.
    this.clock += dt;
    let followerIndex = 0;
    for (const c of this.characters.values()) {
      const isPlayer = c.id === "player";
      if (isPlayer && !this.autoPilot) continue;
      c.moving = false;
      if (c.intent && !this.frozen) {
        const intentKind = c.intent.kind;
        let target: { x: number; y: number } | undefined;
        let stop = 10;
        if (c.intent.kind === "follow") {
          target = { x: p.x, y: p.y };
          stop = 56 + followerIndex++ * 22;
        } else if (c.intent.kind === "room") {
          target = this.roomCenters.get(c.intent.roomId);
          if (!target) c.intent = undefined;
        } else {
          target = { x: c.intent.x, y: c.intent.y };
        }
        if (target) {
          const dist = Math.hypot(target.x - c.x, target.y - c.y);
          if (dist > stop) {
            const moved = this.pathStep(c, target.x, target.y, NPC_SPEED * dt, dt);
            c.moving = moved;
            if (moved) c.walkPhase += dt * 9;
          } else if (intentKind !== "follow") {
            c.intent = undefined; // arrived
            this.paths.delete(c.id);
          }
        }
      }
      // idle NPCs turn toward a nearby player (unless mid-line to someone else)
      if (!isPlayer && !c.moving && !c.speaking) {
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        if (Math.hypot(dx, dy) < 230) c.facing = Math.atan2(dy, dx);
      }
    }
  }
}
