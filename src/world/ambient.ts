import type { Layout } from "../types";
import type { World } from "./world";

/**
 * Ambient life: a lightweight utility AI that reads the WORLD (rooms,
 * furniture, distances) and the DRAMA's surface (meter values, tension) and
 * keeps NPCs pottering about — drifting to the drinks, hovering near their
 * partner, retreating to quiet rooms. This is the fast, free behaviour layer;
 * the LLM stays the slow language/social layer. It never overrides intents
 * set by the drama (follow / go-to-room / beats): it only acts on idle NPCs.
 */

export interface MoodView {
  /** meter value 0..12 per cast id */
  values: Record<string, number>;
  /** "hostile" meters read as danger when high, "warm" as engagement */
  polarity: Record<string, "hostile" | "warm">;
  tension: number;
}

interface Poi {
  x: number;
  y: number;
  kind: "furniture" | "room" | "partner" | "player";
  label: string;
  base: number;
  roomHint?: string;
}

interface AmbientState {
  nextAt: number;
  /** the exact intent object we set — if it changes, the drama took over */
  owned?: object;
  /** seconds the player has been standing with this NPC */
  proximityFor: number;
  /** engaged (spoken to) until this ambient-clock time */
  engagedUntil: number;
}

const FURNITURE_WEIGHTS: Record<string, number> = {
  counter: 2.2,
  table: 2,
  sofa: 2,
  shelf: 1.6,
  plant: 1.2,
  chair: 1.4,
  amp: 1.6,
  boxes: 1.6,
  bed: 0.7,
};

export class AmbientLife {
  private pois: Poi[] = [];
  private state = new Map<string, AmbientState>();
  private clock = 0;

  constructor(
    private world: World,
    layout: Layout,
    private npcIds: string[],
  ) {
    for (const id of npcIds) {
      // first errand comes soon-ish so the flat feels alive from the start
      this.state.set(id, { nextAt: 4 + Math.random() * 6, proximityFor: 0, engagedUntil: -1 });
    }
    for (const f of layout.furniture) {
      const base = FURNITURE_WEIGHTS[f.kind];
      if (!base) continue;
      const weight = f.label === "drinks" ? 3.2 : base;
      // a standing spot on each clear side of the piece
      const cx = f.x + f.w / 2;
      const cy = f.y + f.h / 2;
      const spots = [
        { x: cx, y: f.y - 22 },
        { x: cx, y: f.y + f.h + 22 },
        { x: f.x - 22, y: cy },
        { x: f.x + f.w + 22, y: cy },
      ].filter((s) => world.walkable(s.x, s.y));
      if (spots.length) {
        const s = spots[Math.floor(Math.random() * spots.length)];
        this.pois.push({
          ...s,
          kind: "furniture",
          label: f.label ?? f.kind,
          base: weight,
          roomHint: this.roomOf(s.x, s.y),
        });
      }
    }
    for (const r of layout.rooms) {
      const c = world.roomTarget(r.id);
      if (c) this.pois.push({ ...c, kind: "room", label: r.name, base: 0.8, roomHint: r.id });
    }
  }

  private roomOf(x: number, y: number): string | undefined {
    return this.world.roomsAt(x, y).values().next().value;
  }

  /**
   * The player spoke to these NPCs: drop whatever errand they were on and
   * stay with the conversation for a good while.
   */
  engage(ids: string[], holdSeconds = 30): void {
    for (const id of ids) {
      const s = this.state.get(id);
      if (!s) continue;
      s.engagedUntil = Math.max(s.engagedUntil, this.clock + holdSeconds);
      this.cancelOwnedErrand(id);
    }
  }

  /** stop an ambient errand mid-walk — never touches drama-set intents */
  private cancelOwnedErrand(id: string): void {
    const c = this.world.characters.get(id);
    const s = this.state.get(id);
    if (!c || !s) return;
    if (s.owned && c.intent === s.owned) c.intent = undefined;
    if (s.owned) {
      s.owned = undefined;
      s.nextAt = Math.max(s.nextAt, this.clock + 5 + Math.random() * 5);
    }
  }

  /** is the player standing with this NPC (same room, conversational range)? */
  private playerIsWith(c: { x: number; y: number }): "near" | "far" | "gone" {
    const p = this.world.player;
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d > 190) return "gone"; // hysteresis: clearly walked away
    if (d > 150) return "far";
    const mine = this.world.roomsAt(c.x, c.y);
    for (const r of this.world.roomsAt(p.x, p.y)) if (mine.has(r)) return "near";
    return "far";
  }

  /** softHeld: a turn is playing out — defer new errands, let walks finish */
  update(dt: number, mood: MoodView, softHeld: () => boolean): void {
    this.clock += dt;
    for (const id of this.npcIds) {
      const c = this.world.characters.get(id);
      const s = this.state.get(id);
      if (!c || !s) continue;

      if (c.intent && c.intent !== s.owned) {
        // drama-commanded movement (follow / room / beat) — stand down
        s.owned = undefined;
        s.nextAt = this.clock + 9 + Math.random() * 9;
        continue;
      }
      if (!c.intent && s.owned) {
        // errand finished; linger, then think about the next one
        s.owned = undefined;
        s.nextAt = this.clock + 9 + Math.random() * 13;
      }

      // someone standing with you is company, not scenery — stay put
      const presence = this.playerIsWith(c);
      if (presence === "near") s.proximityFor += dt;
      else if (presence === "gone") s.proximityFor = 0;
      const engaged = s.proximityFor > 0.6 || this.clock < s.engagedUntil || c.speaking;
      if (engaged) {
        this.cancelOwnedErrand(id);
        continue;
      }

      if (c.intent || this.clock < s.nextAt) continue;
      if (softHeld()) {
        s.nextAt = this.clock + 2 + Math.random() * 3;
        continue;
      }

      const target = this.pickTarget(id, mood);
      if (target) {
        const intent = { kind: "point" as const, x: target.x, y: target.y };
        c.intent = intent;
        s.owned = intent;
      } else {
        s.nextAt = this.clock + 4 + Math.random() * 6;
      }
    }
  }

  /** utility scoring over the world + mood — this is where the NPC "sees" */
  private pickTarget(id: string, mood: MoodView): { x: number; y: number } | undefined {
    const c = this.world.characters.get(id)!;
    const player = this.world.player;
    // with a bigger cast, "the partner" is whoever's nearest right now
    const partner = this.npcIds
      .filter((o) => o !== id)
      .map((o) => this.world.characters.get(o))
      .filter((o): o is NonNullable<typeof o> => !!o)
      .sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y))[0];
    const value = mood.values[id] ?? 0;
    const polarity = mood.polarity[id] ?? "warm";
    const myRooms = this.world.roomsAt(c.x, c.y);
    const playerRooms = this.world.roomsAt(player.x, player.y);

    const candidates: { x: number; y: number; w: number }[] = [];
    const add = (x: number, y: number, w: number) => {
      if (w <= 0 || !this.world.walkable(x, y)) return;
      const trek = Math.hypot(x - c.x, y - c.y);
      if (trek < 46) return; // not worth shuffling to
      // people potter nearby far more often than they cross the flat
      candidates.push({ x, y, w: w / (1 + trek / 420) });
    };

    for (const poi of this.pois) {
      let w = poi.base;
      if (poi.roomHint && myRooms.has(poi.roomHint)) w *= 2.2; // potter locally
      const inPlayerRoom = poi.roomHint ? playerRooms.has(poi.roomHint) : false;
      if (polarity === "hostile" && value >= 7) w *= inPlayerRoom ? 2.2 : 0.6; // loom where the audience is
      if (polarity === "warm" && value < 3) w *= inPlayerRoom ? 0.55 : 1.8; // guarded drifts to quiet rooms
      if (polarity === "warm" && value >= 7) w *= inPlayerRoom ? 2 : 0.8; // open seeks company
      add(poi.x, poi.y, w);
    }

    if (partner) {
      let w = 1.8;
      if (mood.tension >= 7) w = 0.35; // high tension pushes them apart
      if (polarity === "hostile" && value >= 5) w *= 1.6; // spoiling for it
      if (polarity === "warm" && value < 3) w *= 0.5;
      const angle = Math.random() * Math.PI * 2;
      add(partner.x + Math.cos(angle) * 64, partner.y + Math.sin(angle) * 64, w);
    }
    {
      let w = 0.9;
      if (polarity === "hostile" && value >= 7) w = 2.4;
      if (polarity === "warm" && value >= 7) w = 2;
      if (mood.tension >= 8) w *= 1.4; // nobody leaves a fight
      const angle = Math.random() * Math.PI * 2;
      add(player.x + Math.cos(angle) * 92, player.y + Math.sin(angle) * 92, w);
    }

    const total = candidates.reduce((sum, x) => sum + x.w, 0);
    if (!total) return undefined;
    let roll = Math.random() * total;
    for (const cand of candidates) {
      roll -= cand.w;
      if (roll <= 0) return cand;
    }
    return candidates[candidates.length - 1];
  }
}
