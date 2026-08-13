import type { Archetype, Beat, CastMember, Layout, Scenario } from "../types";
import { BLOCKING } from "../world/world";
import { validateBeatExpression } from "../drama/beats";
import archetypesRaw from "./archetypes.json";
import originalFlat from "./the-original-flat.json";
import lastNight from "./last-night-of-the-lease.json";
import apartmentsRaw from "./apartments.json";
import charactersRaw from "./characters.json";

export const archetypes: Record<string, Archetype> = Object.fromEntries(
  (archetypesRaw as Archetype[]).map((a) => [a.id, a]),
);

/** Whether a meter reads as danger when high (aggression) or warmth (openness). */
export function meterPolarity(meterName: string): "hostile" | "warm" {
  return ["aggression", "fraying", "temper", "rage", "contempt"].includes(meterName)
    ? "hostile"
    : "warm";
}

const baked = [originalFlat, lastNight] as unknown as Scenario[];

/** Light structural validation — M4 formalises this with a JSON schema. */
function validate(s: Scenario): string[] {
  const problems: string[] = [];
  if (!s.id || !s.layout || !s.cast?.length) problems.push("missing id/layout/cast");
  const roomIds = new Set(s.layout.rooms.map((r) => r.id));
  for (const d of s.layout.doors) {
    for (const side of d.between) {
      if (!roomIds.has(side)) problems.push(`door ${d.id} references unknown room ${side}`);
    }
  }
  for (const c of s.cast) {
    if (!archetypes[c.archetype]) problems.push(`${c.id}: unknown archetype ${c.archetype}`);
    if (!s.layout.spawns[c.id]) problems.push(`${c.id}: no spawn point`);
  }
  if (!s.layout.spawns.player) problems.push("no player spawn");
  return problems;
}

export function listScenarios(): Scenario[] {
  return baked;
}

export function getScenario(id: string): Scenario {
  const s = baked.find((x) => x.id === id) ?? baked[0];
  const problems = validate(s);
  if (problems.length) console.warn(`scenario ${s.id}:`, problems);
  return s;
}

/* ── apartment models: alternative flats any scenario can play in ── */

export interface Apartment {
  id: string;
  title: string;
  /** spawns are keyed "player" / "hostA" / "hostB", remapped to the cast */
  layout: Layout;
}

const apartments = apartmentsRaw as unknown as Apartment[];

export function listApartments(): Apartment[] {
  return apartments;
}

export function getApartment(id: string): Apartment | undefined {
  return apartments.find((a) => a.id === id);
}

const HOST_KEYS = ["hostA", "hostB", "hostC", "hostD"];

/** a standing spot inside a room, off the blocking furniture — pure data, no World */
function clearSpotIn(layout: Layout, room: Layout["rooms"][number]): { x: number; y: number } {
  const blocked = layout.furniture.filter((f) => BLOCKING.has(f.kind));
  const clear = (x: number, y: number) =>
    x > room.x + 24 && x < room.x + room.w - 24 && y > room.y + 24 && y < room.y + room.h - 24 &&
    !blocked.some((f) => x >= f.x - 16 && x <= f.x + f.w + 16 && y >= f.y - 16 && y <= f.y + f.h + 16);
  const cx = room.x + room.w / 2;
  const cy = room.y + room.h / 2;
  if (clear(cx, cy)) return { x: cx, y: cy };
  for (let radius = 36; radius <= Math.max(room.w, room.h); radius += 28) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      const x = cx + Math.cos(a) * radius;
      const y = cy + Math.sin(a) * radius;
      if (clear(x, y)) return { x, y };
    }
  }
  return { x: cx, y: cy };
}

/**
 * Complete a spawn table for this cast: keep what the layout provides
 * (cast ids directly, or hostA…hostD seats in cast order), and scatter
 * anyone unseated across rooms, round-robin, on clear ground.
 */
function fillSpawns(layout: Layout, castIds: string[]): Layout["spawns"] {
  const spawns: Layout["spawns"] = {
    player: layout.spawns.player ?? { x: layout.width / 2, y: layout.height / 2 },
  };
  let roomIdx = 1; // room 0 is usually the player's landing spot
  castIds.forEach((id, i) => {
    const seat = layout.spawns[id] ?? layout.spawns[HOST_KEYS[i]];
    if (seat) {
      spawns[id] = seat;
      return;
    }
    const room = layout.rooms[roomIdx++ % layout.rooms.length];
    spawns[id] = clearSpotIn(layout, room);
  });
  return spawns;
}

/**
 * Re-house a scenario in another apartment: swap the layout, seat the cast
 * (hostA…hostD in cast order, scatter the rest), and convert behaviour
 * beats that retreat to baked coordinates into room-targeted ones (the room
 * is looked up in the scenario's OWN layout, so the intent survives).
 */
export function applyApartment(s: Scenario, apt: Apartment): Scenario {
  const roomOf = (p: { x: number; y: number }): string | undefined =>
    s.layout.rooms.find((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)?.id;
  const beats = s.beats.map((b) =>
    b.type === "behaviour" && b.target
      ? { ...b, room: b.room ?? roomOf(b.target), target: undefined }
      : b,
  );
  return {
    ...s,
    layout: { ...apt.layout, spawns: fillSpawns(apt.layout, s.cast.map((c) => c.id)) },
    beats,
  };
}

/* ── character roster + scenario assembly (the setup screen's engine) ── */

export interface RosterCharacter extends CastMember {
  tagline: string;
  secret: string;
  beats: Beat[];
}

const roster = charactersRaw as unknown as RosterCharacter[];

export function listRoster(): RosterCharacter[] {
  return roster;
}

/**
 * Build the evening from a template scenario + a cast selection. With the
 * template's own cast (any order) the scenario passes through untouched
 * apart from the guest's name. Otherwise: cast from the roster; secrets
 * from the people actually present; beats = (template beats when every
 * template host is present) + each guest's personal beats, keeping only
 * beats whose conditions and actors exist tonight; plus a safety ending
 * so an assembled evening always has a curtain.
 */
export function assembleScenario(template: Scenario, castIds?: string[], guestName?: string): Scenario {
  const player = guestName?.trim()
    ? { ...template.player, name: guestName.trim() }
    : template.player;
  const templateIds = template.cast.map((c) => c.id);
  if (!castIds?.length || sameSet(castIds, templateIds)) {
    return { ...template, player };
  }

  const cast: CastMember[] = castIds
    .map((id) => roster.find((r) => r.id === id) ?? template.cast.find((c) => c.id === id))
    .filter((c): c is RosterCharacter => !!c);
  const present = new Set(cast.map((c) => c.id));
  const hostsPresent = templateIds.every((id) => present.has(id));

  const vocab = {
    paths: new Set([...cast.map((c) => `${c.id}.${c.meter.name}`), "tension"]),
    cast: present,
  };
  const fits = (b: Beat) =>
    (!b.actor || present.has(b.actor)) && validateBeatExpression(b.when, vocab) === null;
  const seen = new Set<string>();
  const beats: Beat[] = [];
  const take = (list: Beat[]) => {
    for (const b of list) {
      if (seen.has(b.id) || !fits(b)) continue;
      seen.add(b.id);
      beats.push(b);
    }
  };
  if (hostsPresent) take(template.beats);
  for (const c of cast) take(roster.find((r) => r.id === c.id)?.beats ?? []);
  beats.push({
    id: "the-blow-up",
    when: "tension >= 11",
    type: "ending",
    title: "The Blow-Up",
    caption: "No single line did it; the whole evening did. Coats are found. Somebody laughs much too late.",
  });

  const secrets = hostsPresent
    ? [...template.secrets, ...cast.filter((c) => !templateIds.includes(c.id)).map((c) => (c as RosterCharacter).secret).filter(Boolean)]
    : cast.map((c) => (c as RosterCharacter).secret).filter(Boolean);

  const names = cast.map((c) => c.name);
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const relationship = hostsPresent
    ? template.relationship
    : "old friends and near-strangers with history in every direction";
  const summary = hostsPresent
    ? `${template.summary} Tonight there are extra guests: ${cast.filter((c) => !templateIds.includes(c.id)).map((c) => c.name).join(", ")}.`
    : `A small gathering in the flat: ${listed}. Everyone brought a bottle and at least one thing they are not saying. The guest — invited by all of them, trusted by each separately — has just arrived.`;

  return {
    ...template,
    player,
    cast,
    relationship,
    secrets,
    summary,
    beats,
    layout: { ...template.layout, spawns: fillSpawns(template.layout, castIds) },
  };
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
