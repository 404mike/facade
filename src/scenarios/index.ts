import type { Archetype, Layout, Scenario } from "../types";
import archetypesRaw from "./archetypes.json";
import originalFlat from "./the-original-flat.json";
import lastNight from "./last-night-of-the-lease.json";
import apartmentsRaw from "./apartments.json";

export const archetypes: Record<string, Archetype> = Object.fromEntries(
  (archetypesRaw as Archetype[]).map((a) => [a.id, a]),
);

/** Whether a meter reads as danger when high (aggression) or warmth (openness). */
export function meterPolarity(meterName: string): "hostile" | "warm" {
  return ["aggression", "fraying", "temper", "rage"].includes(meterName)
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

/**
 * Re-house a scenario in another apartment: swap the layout, remap the
 * hostA/hostB spawns onto the cast, and convert behaviour beats that
 * retreat to baked coordinates into room-targeted ones (the room is looked
 * up in the scenario's OWN layout, so the author's intent survives the move).
 */
export function applyApartment(s: Scenario, apt: Apartment): Scenario {
  const fallback = { x: apt.layout.width / 2, y: apt.layout.height / 2 };
  const spawns: Layout["spawns"] = {
    player: apt.layout.spawns.player ?? fallback,
  };
  s.cast.forEach((c, i) => {
    spawns[c.id] = apt.layout.spawns[i === 0 ? "hostA" : "hostB"] ?? fallback;
  });
  const roomOf = (p: { x: number; y: number }): string | undefined =>
    s.layout.rooms.find((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)?.id;
  const beats = s.beats.map((b) =>
    b.type === "behaviour" && b.target
      ? { ...b, room: b.room ?? roomOf(b.target), target: undefined }
      : b,
  );
  return { ...s, layout: { ...apt.layout, spawns }, beats };
}
