/**
 * Scenario-as-data schema (§5 of the project plan). Everything — baked
 * scenarios and level-designer output — is this one format.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Room extends Rect {
  id: string;
  name: string;
  /** floor tint override; defaults to palette floor */
  floor?: string;
}

export interface Door extends Rect {
  id: string;
  /** the two room ids this door connects */
  between: [string, string];
}

export type FurnitureKind =
  | "sofa"
  | "table"
  | "counter"
  | "bed"
  | "lamp"
  | "rug"
  | "plant"
  | "shelf"
  | "chair"
  | "painting"
  | "boxes"
  | "amp"
  | "window";

export interface Furniture extends Rect {
  kind: FurnitureKind;
  /** rotate 90°: swap visual orientation for sofas/beds */
  vertical?: boolean;
  label?: string;
}

export interface Layout {
  /** world size in px */
  width: number;
  height: number;
  rooms: Room[];
  doors: Door[];
  furniture: Furniture[];
  spawns: Record<string, { x: number; y: number }>; // castId or "player"
}

export interface AvatarRecipe {
  style: "openPeeps";
  head: string;
  face?: string;
  facialHair?: string;
  accessories?: string;
  skin: string; // hex, no '#'
  clothing: string; // hex, no '#'
  /** world-token look */
  hair?: "short" | "long" | "bun" | "bald";
  hairColor?: string;
}

export interface MeterSpec {
  /** semantic name, e.g. "aggression" — LLM delta key is camel(castId+Name) */
  name: string;
  start: number;
  riseTriggers: string;
  fallTriggers: string;
}

export interface CastMember {
  id: string;
  name: string;
  /** maps into the archetype library: prompt fragment + tunings */
  archetype: string;
  avatar: AvatarRecipe;
  meter: MeterSpec;
  /** optional extra colour for the prompt */
  bio?: string;
}

export type BeatType = "ending" | "behaviour" | "caption";

export interface Beat {
  id: string;
  /** expression over meters/earshot, e.g. "grace.openness >= 10 && !earshot(trip)" */
  when: string;
  type: BeatType;
  title?: string;
  /** narrator line shown in the yellow caption box when the beat fires */
  caption?: string;
  /** big comic SFX text, e.g. "SLAM!" */
  sfx?: string;
  /** behaviour beats: which cast member moves, and where */
  actor?: string;
  effect?: "approach-player" | "retreat-to-point";
  target?: { x: number; y: number };
  /** retreat destination as a room id — survives apartment swaps; wins over target */
  room?: string;
}

export interface Scenario {
  id: string;
  title: string;
  layout: Layout;
  cast: CastMember[];
  player: { name: string; avatar: AvatarRecipe };
  relationship: string;
  secrets: string[];
  tension: { start: number };
  beats: Beat[];
  captions: { open: string };
  /** one-paragraph situation summary for the system prompt */
  summary: string;
}

export interface Archetype {
  id: string;
  fragment: string;
  /** status words low→high for this archetype's meter */
  statusWords: string[];
  /** meter value bands → world pose */
  poseBands: { min: number; pose: Pose }[];
  riseRate: number;
  fallRate: number;
}

export type Pose =
  | "neutral"
  | "carryingDrink"
  | "pointing"
  | "armsCrossed"
  | "handsOnHips"
  | "seated";

/** user-authored director's notes, layered over a scenario at play time */
export interface Vibes {
  /** the evening as a whole */
  scenario?: string;
  /** the guest's personality (drives watch mode too) */
  player?: string;
  /** per cast id */
  cast: Record<string, string>;
  /** beat-condition overrides, beat id → "when" expression */
  beats?: Record<string, string>;
}

/* ── Runtime events between the three modules ─────────────────────── */

export interface Reply {
  speaker: string; // castId
  line: string;
  emotion: string;
  whisper: boolean;
  shout: boolean;
  /** spoken out of the player's earshot: render as "…" over the token, no text */
  muffled?: boolean;
  /** an NPC-to-NPC line — the speaker addresses their partner, not the guest */
  banter?: boolean;
}

export interface BrainResult {
  replies: {
    speaker: string;
    line: string;
    emotion: string;
    /** where the character walks after speaking: "guest" | "stay" | a room id */
    move?: string;
  }[];
  /** camelCase meter deltas, e.g. { tripAggression: 1, tension: 1 } */
  meters: Record<string, number>;
}

export interface EarshotState {
  /** castIds that can currently hear the player at normal speaking volume */
  hearers: string[];
  /** castIds that can hear a whisper */
  whisperHearers: string[];
  playerRoom: string;
  rooms: Record<string, string>; // castId → room name
}

export type DramaEvent =
  | { kind: "meters"; values: Record<string, number>; tension: number }
  | { kind: "reply"; reply: Reply }
  | { kind: "caption"; text: string }
  | { kind: "sfx"; text: string }
  | {
      kind: "behaviour";
      actor: string;
      effect: "approach-player" | "retreat-to-point" | "follow" | "goto-room" | "stop";
      target?: { x: number; y: number };
      room?: string;
    }
  | { kind: "ending"; title: string; caption: string }
  | { kind: "busy"; busy: boolean };
