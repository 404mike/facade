import type { Archetype, Scenario } from "../types";
import archetypesRaw from "./archetypes.json";
import originalFlat from "./the-original-flat.json";
import lastNight from "./last-night-of-the-lease.json";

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
