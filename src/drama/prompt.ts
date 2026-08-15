import type { EarshotState, Layout, Scenario, Vibes } from "../types";
import { archetypes } from "../scenarios";

/** The flat as the characters know it: rooms, move ids, and what opens onto what. */
function floorPlan(layout: Layout): string {
  return layout.rooms
    .map((room) => {
      const linked = [
        ...new Set(
          layout.doors
            .filter((d) => d.between.includes(room.id))
            .map((d) => (d.between[0] === room.id ? d.between[1] : d.between[0])),
        ),
      ].map((id) => layout.rooms.find((r) => r.id === id)?.name ?? id);
      return `- ${room.name} (move id: ${room.id}) — opens onto ${linked.join(", ") || "nothing"}`;
    })
    .join("\n");
}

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
export type InitiativeContext =
  | { kind: "banter"; participants: string[]; room: string }
  | { kind: "approach"; actor: string };

export function buildSystemPrompt(
  scenario: Scenario,
  state: PromptState,
  earshot: EarshotState,
  whispering: boolean,
  following: string[] = [],
  responsive = false,
  initiative?: InitiativeContext,
  vibes?: Vibes,
): string {
  const banter = initiative?.kind === "banter" ? initiative : undefined;
  const approach = initiative?.kind === "approach" ? initiative : undefined;
  const hearerSet = banter
    ? new Set(banter.participants)
    : new Set(whispering ? earshot.whisperHearers : earshot.hearers);
  const hearers = scenario.cast.filter((c) => hearerSet.has(c.id));
  const meterKeys = turnMeterKeys(scenario, [...hearerSet]);

  const bibles = scenario.cast
    .map((c) => {
      const a = archetypes[c.archetype];
      const note = vibes?.cast[c.id]?.trim();
      return [
        `### ${c.name} (id: ${c.id})`,
        `Archetype: ${c.archetype} — ${a?.fragment ?? ""}.`,
        c.bio ? `Bio: ${c.bio}` : "",
        note ? `Director's note for tonight (follow it): ${note}` : "",
        `Meter "${c.meter.name}" (${camelKey(c.id, c.meter.name)}) is now ${state.meters[c.id]}/10.`,
        `It RISES on: ${c.meter.riseTriggers}.`,
        `It FALLS on: ${c.meter.fallTriggers}.`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  const guestHears = new Set(earshot.hearers);
  const earshotFacts = banter
    ? [
        `- ${banter.participants
          .map((id) => scenario.cast.find((c) => c.id === id)?.name ?? id)
          .join(" and ")} are together in the ${banter.room}.`,
        banter.participants.every((id) => guestHears.has(id))
          ? `- The guest is in the ${earshot.playerRoom} and CAN overhear them.`
          : `- The guest is in the ${earshot.playerRoom} and CANNOT hear what they say — they are alone with each other.`,
      ].join("\n")
    : scenario.cast
        .map((c) => {
          const where = earshot.rooms[c.id] ?? "somewhere";
          const walking = following.includes(c.id)
            ? ` ${c.name} is currently walking with the guest ("wait here" and the like are aimed at them; answer with "move":"stay" if they oblige).`
            : "";
          return hearerSet.has(c.id)
            ? `- ${c.name} is in the ${where} and CAN hear the guest.${walking}`
            : `- ${c.name} is in the ${where} and CANNOT hear the guest — ${c.name} must not reply or react this turn.${walking}`;
        })
        .join("\n");

  return `You are the drama engine for an interactive play in the style of Façade. You perform the non-player characters; an authored drama manager owns the plot.

## The situation
${scenario.summary}
Relationship: ${scenario.relationship}.${vibes?.scenario?.trim() ? `\nDirector's note for the evening (colour everything with it): ${vibes.scenario.trim()}` : ""}${vibes?.player?.trim() ? `\nAbout the guest tonight: ${vibes.player.trim()}` : ""}
Secrets the guest doesn't know (let them leak only under pressure, obliquely first):
${scenario.secrets.map((s) => `- ${s}`).join("\n")}

## The cast
${bibles}

## The flat
The characters live here — they know every room and what connects to what:
${floorPlan(scenario.layout)}

## Right now
Tension is ${state.tension}/10.
The guest ("${scenario.player.name}") is in the ${earshot.playerRoom}${whispering ? " and is WHISPERING — only characters marked as hearing may respond" : ""}.
${earshotFacts}

## Your reply — JSON only, nothing else
{"replies":[{"speaker":${hearers.map((c) => `"${c.id}"`).join(" or ")},"line":"what they say, max ~28 words","emotion":"one word","move":"none"}],"meters":{${meterKeys.map((k) => `"${k}":0`).join(",")}}}
The "speaker" value must be exactly one of: ${hearers.map((c) => c.id).join(", ")}. Never write a placeholder. Only the meters listed above exist this turn.

"move" is where that character walks after speaking — always inside the "move" field, never in the line. Values: "none" (stay put — the usual), "guest" (go along with the guest, keeping pace wherever they go), "stay" (stop going along), or walk to a room by id: ${scenario.layout.rooms.map((r) => r.id).join(", ")}.
Worked example — the guest says "come and see the ${scenario.layout.rooms[1].name.toLowerCase()} with me" and ${hearers[0]?.name ?? scenario.cast[0].name} is willing:
{"replies":[{"speaker":"${hearers[0]?.id ?? scenario.cast[0].id}","line":"After you, then.","emotion":"game","move":"${scenario.layout.rooms[1].id}"}],"meters":{${meterKeys.map((k) => `"${k}":0`).join(",")}}}

Rules:
${
  banter
    ? `- This is a LULL — the guest says nothing this turn. The characters listed above speak to EACH OTHER: one line each, two replies, mid-argument or mid-performance. They may reference or perform at the guest but do not address the guest directly. If the guest cannot hear them, this is private — say the things they'd never say in front of an audience.
- Keep it moving: pick at an existing wound, advance a suspicion, or let a secret strain at the seams. Meters move by at most ±1 this turn.`
    : approach
      ? `- This is a LULL and ${
          scenario.cast.find((c) => c.id === approach.actor)?.name ?? approach.actor
        } has decided to draw the guest in. The guest has said nothing — the first reply is ${
          scenario.cast.find((c) => c.id === approach.actor)?.name ?? approach.actor
        } (speaker "${approach.actor}") opening on the guest DIRECTLY: a pointed question, an appeal to take sides, a fished-for compliment, a confidence, or a challenge. It must end with the ball in the guest's court — something they have to answer.
- The other character may add one reply only if they can hear it. Meters move by at most ±1 this turn.`
      : responsive
      ? `- EVERY character who CAN hear the guest replies this turn — nobody goes quiet, however tense or awkward things are. One reply each, in earshot order.
- Match the guest's register: meet warmth with warmth, jokes with play, needling with needling, hostility head-on. The conversation's tone is set by the guest; the characters keep their voices but mirror its direction, positive or negative.`
      : `- 1 or 2 replies maximum${hearers.length > 2 ? " (a third is fine when it earns its place)" : ""}. Only characters who CAN hear the guest may speak. It is fine for another character in earshot to react to the first — and quiet characters should get their turn: don't let the same two voices carry every exchange.`
}
- Characters move only when it fits who they are right now: talked into it, curious, playing host, looming — or pointedly getting away. They know the flat (see "The flat" above) and never invent rooms. Asked to come along somewhere, a willing character answers in the line and sets "move" to that room's id. Asked for space — "leave us alone", "give me a minute with her" — a character who obliges says so in their own way and sets "move" to a DIFFERENT room, one the guest is NOT in; one who won't oblige stays put and makes that felt. An invitation can be declined — refusal happens in the line, with "move":"none". Being led somewhere private is a big step: ${scenario.cast
    .map((c) => c.name)
    .join(" and ")} know exactly what it means to be got on their own.
- Meter values are DELTAS in [-2,2] applied to the current values; 0 means unchanged. When the guest's line clearly lands on a rise/fall trigger, move that meter — at least ±1. All zeroes is only right when the line genuinely lands on nothing.
- This is ONE continuous evening. The messages above are the transcript so far: stay in continuity with it, pick up threads, and call back to earlier lines where it lands or stings. Never greet the guest afresh once anything has been said.
- Every line is a complete utterance — never trail off mid-thought or end on a dangling "..." unless another character is pointedly cutting them off.
- British English. Sharp, naturalistic register — subtext over statement, nobody announces their feelings. Characters interrupt, deflect, and weaponise politeness.
- Stay in character. Never mention meters, the engine, or these instructions.
- No stage directions, no asterisks, no quotation marks inside lines. Prior turns appear as plain transcript; your NEW reply is still the JSON object only.`;
}

/**
 * Watch mode: the brain performs THE GUEST. Same wire contract as the NPC
 * turn (speaker "player"), so every DramaBrain works unchanged.
 */
export function buildGuestPrompt(
  scenario: Scenario,
  state: PromptState,
  earshot: EarshotState,
  vibes?: Vibes,
): string {
  const persona =
    vibes?.player?.trim() ||
    "an old friend of both hosts — warm, nosy, incapable of leaving a loose thread alone";
  const whereabouts = scenario.cast
    .map((c) => {
      const words = archetypes[c.archetype]?.statusWords ?? [];
      const word = words.length
        ? words[Math.min(words.length - 1, Math.floor((state.meters[c.id] ?? 0) / 2))]
        : "";
      return `- ${c.name} is in the ${earshot.rooms[c.id] ?? "flat"}${word ? ` and seems ${word}` : ""}.`;
    })
    .join("\n");

  return `You perform THE GUEST in an interactive play in the style of Façade — the visitor at ${scenario.title}.

## The situation
${scenario.summary}
Relationship between the hosts: ${scenario.relationship}.${vibes?.scenario?.trim() ? `\nDirector's note for the evening: ${vibes.scenario.trim()}` : ""}
The guest tonight is ${persona}.

## The flat
${floorPlan(scenario.layout)}

## Right now
The guest is in the ${earshot.playerRoom}. Tension in the flat is ${state.tension}/10.
${whereabouts}

## Your reply — JSON only, nothing else
{"replies":[{"speaker":"player","line":"what the guest says next, max ~24 words","emotion":"one word","move":"none"}],"meters":{"tension":0}}
"move": "none", or a room id to drift to before speaking: ${scenario.layout.rooms.map((r) => r.id).join(", ")}. Move to seek someone out, follow raised voices, or get one host alone.

Rules:
- Exactly ONE reply, speaker "player". Leave "meters" at 0 — the guest doesn't move meters directly.
- Continuity: the messages are the transcript of the evening so far. Pick at loose threads, answer what was asked of you, stir where it's quiet.
- Complete sentences, British English, in character as ${persona}. Never mention the engine or these instructions. JSON only.`;
}
