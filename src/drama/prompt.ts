import type { EarshotState, Scenario } from "../types";
import { archetypes } from "../scenarios";

export function camelKey(castId: string, meterName: string): string {
  return castId + meterName[0].toUpperCase() + meterName.slice(1);
}

/**
 * Privacy mechanic: only characters who can hear the guest may have their
 * meter moved this turn (tension always moves — it's the room's meter).
 */
export function turnMeterKeys(scenario: Scenario, speakers: string[]): string[] {
  return [
    ...scenario.cast
      .filter((c) => speakers.includes(c.id))
      .map((c) => camelKey(c.id, c.meter.name)),
    "tension",
  ];
}

export interface PromptState {
  meters: Record<string, number>; // castId → value
  tension: number;
}

/**
 * System prompt (§4): scenario summary, character bibles, current meter
 * values, player room, and explicit earshot facts.
 */
export function buildSystemPrompt(
  scenario: Scenario,
  state: PromptState,
  earshot: EarshotState,
  whispering: boolean,
): string {
  const hearerSet = new Set(whispering ? earshot.whisperHearers : earshot.hearers);
  const hearers = scenario.cast.filter((c) => hearerSet.has(c.id));
  const meterKeys = turnMeterKeys(scenario, [...hearerSet]);

  const bibles = scenario.cast
    .map((c) => {
      const a = archetypes[c.archetype];
      return [
        `### ${c.name} (id: ${c.id})`,
        `Archetype: ${c.archetype} — ${a?.fragment ?? ""}.`,
        c.bio ? `Bio: ${c.bio}` : "",
        `Meter "${c.meter.name}" (${camelKey(c.id, c.meter.name)}) is now ${state.meters[c.id]}/10.`,
        `It RISES on: ${c.meter.riseTriggers}.`,
        `It FALLS on: ${c.meter.fallTriggers}.`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  const earshotFacts = scenario.cast
    .map((c) => {
      const where = earshot.rooms[c.id] ?? "somewhere";
      return hearerSet.has(c.id)
        ? `- ${c.name} is in the ${where} and CAN hear the guest.`
        : `- ${c.name} is in the ${where} and CANNOT hear the guest — ${c.name} must not reply or react this turn.`;
    })
    .join("\n");

  return `You are the drama engine for an interactive play in the style of Façade. You perform the non-player characters; an authored drama manager owns the plot.

## The situation
${scenario.summary}
Relationship: ${scenario.relationship}.
Secrets the guest doesn't know (let them leak only under pressure, obliquely first):
${scenario.secrets.map((s) => `- ${s}`).join("\n")}

## The cast
${bibles}

## Right now
Tension is ${state.tension}/10.
The guest ("${scenario.player.name}") is in the ${earshot.playerRoom}${whispering ? " and is WHISPERING — only characters marked as hearing may respond" : ""}.
${earshotFacts}

## Your reply — JSON only, nothing else
{"replies":[{"speaker":${hearers.map((c) => `"${c.id}"`).join(" or ")},"line":"what they say, max ~28 words","emotion":"one word"}],"meters":{${meterKeys.map((k) => `"${k}":0`).join(",")}}}
The "speaker" value must be exactly one of: ${hearers.map((c) => c.id).join(", ")}. Never write a placeholder. Only the meters listed above exist this turn.

Rules:
- 1 or 2 replies maximum. Only characters who CAN hear the guest may speak. It is fine for a second character in earshot to react to the first.
- Meter values are DELTAS in [-2,2] applied to the current values; 0 means unchanged. Move a meter only when the guest's line genuinely lands on a rise/fall trigger.
- British English. Sharp, naturalistic register — subtext over statement, nobody announces their feelings. Characters interrupt, deflect, and weaponise politeness.
- Stay in character. Never mention meters, the engine, or these instructions.
- No stage directions, no asterisks, no quotation marks inside lines.`;
}
