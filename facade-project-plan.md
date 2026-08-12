# Project plan: "Party at Trip & Grace's" (working title)

A modern rebuild of Façade (Mateas & Stern, 2005): an interactive social drama where a
local LLM interprets and performs NPC dialogue, and an authored drama manager keeps it
dramatic. This document is the build brief for Claude Code. All decisions below were made
deliberately during design — follow them; open questions are listed at the end.

**For Claude Code, first session (today):** read this whole file, then build milestones
M0–M2. The reference implementation is `facade-poc.html` (single-file playable POC from
the design phase — port its logic, don't reinvent it). Ask the user before deviating from
any "Decided" item.

---

## 1. Vision

- One player (the guest) visits a couple mid-crisis. Free text input; free movement
  around a flat. NPCs respond in character via LLM, but the *story shape* is authored.
- Core loop: player provokes/sympathises → LLM classifies how the line lands → meters
  move → drama manager fires authored beats at thresholds → LLM performs them.
- Signature mechanics: **privacy/earshot** (what Trip can't hear, Grace might say),
  **reaction shots** (the listener's face while the speaker talks), **earned eruptions**
  (fistfight/confession endings unlocked by sustained play, never by LLM improv).
- Scope: 10 baked scenarios + a design-your-own-scenario mode. Multiple apartment
  layouts (some multi-bedroom). Player-created characters via part-based avatars.

## 2. Decided technology stack

| Layer | Decision | Notes |
|---|---|---|
| Language/build | TypeScript + Vite | Plain web app, no game engine |
| World rendering | DOM/CSS + inline SVG | Top-down flat-vector. No PixiJS (dropped deliberately) |
| Portraits v1 | DiceBear `@dicebear/core` + `@dicebear/collection` (Open Peeps style) | CC0 art, generated client-side, expression = part parameter |
| Portraits v2 (later) | Rive (`@rive-app/webgl2`) | Continuous blending; user will author .riv in Rive editor; number inputs named `aggression` / `openness` |
| NPC brain | Ollama on localhost (target: Llama 3.1 8B or Qwen 2.5 7B class, quantised) | Dev fallback: Anthropic API with identical JSON contract — swap is one URL |
| Speech | Streaming text into comic bubbles (typewriter) | Voice/TTS explicitly deferred; keep dialogue as data events `{speaker, text, emotion, room}` so TTS can bolt on |
| Persistence | JSON files for scenarios; localStorage for player scenarios | |

## 3. Architecture (three modules, strict boundaries)

```
world layer  ──position events──▶  drama manager  ──meter/beat events──▶  portrait panel
(map, movement,                   (meters, beats,                        (faces, bubbles,
 earshot, tokens)                  scenario state,                        status words,
                                   LLM orchestration)                     meters UI)
```

- **World layer** knows nothing about drama: rooms, doors, collision, WASD movement,
  earshot computation (same room + distance; walls block), character tokens.
- **Drama manager** is plain code, no rendering: holds meters, beat table, conversation
  history; builds LLM prompts (including who is in earshot); applies returned deltas;
  fires beats at thresholds; owns endings.
- **Portrait panel** knows nothing about space: renders docked portraits for whoever is
  in earshot (speaker + listeners), greys out out-of-earshot characters, streams bubbles,
  animates faces from meter values.

## 4. LLM contract (already proven in POC)

System prompt carries: scenario summary, character bibles, current meter values, player
room, and explicit earshot facts ("Trip CANNOT hear the guest"). Model must return only:

```json
{
  "replies": [
    {"speaker": "trip", "line": "max ~28 words", "emotion": "one word"}
  ],
  "meters": {"tripAggression": 1, "graceOpenness": 0, "tension": 1}
}
```

- Meter values are deltas in [-2, 2]. 1–2 replies max. Only characters in earshot reply.
- Strip code fences before parsing; on parse failure, show a narrator recovery line.
- Keep last ~10 exchanges as history. British English, sharp naturalistic register.
- Ollama call: `POST /api/chat` with `format: "json"`; same schema.

## 5. Scenario as data (the load-bearing schema)

Everything — the 10 baked scenarios AND the level designer output — is this one format:

```jsonc
{
  "id": "the-original-flat",
  "title": "Party at Trip & Grace's",
  "layout": { /* rooms[], doors[], furniture[], spawns — exactly as in the POC */ },
  "cast": [
    {
      "id": "trip",
      "name": "Trip",
      "archetype": "controlling",        // maps to prompt fragment + meter tunings
      "avatar": {"style": "openPeeps", "head": "short5", "facialHair": "goatee",
                  "skin": "edb98a", "clothing": "2c3e66"},
      "meter": {"name": "aggression", "start": 1,
                 "riseTriggers": "status attacks, siding with Grace",
                 "fallTriggers": "flattery about career"}
    }
    // grace: archetype "guarded", meter "openness", etc.
  ],
  "relationship": "married 8 years, resentful",
  "secrets": ["Grace never wanted the flat", "Trip rehearsed the toast in the mirror"],
  "tension": {"start": 1},
  "beats": [
    {"id": "broken-glass", "when": "trip.aggression >= 10",
     "type": "ending", "title": "The Broken Glass"},
    {"id": "confession", "when": "grace.openness >= 10 && !earshot(trip)",
     "type": "ending", "title": "The Confession"},
    {"id": "trip-advances", "when": "trip.aggression >= 7",
     "type": "behaviour", "effect": "trip walks toward player in same room"}
  ],
  "captions": {"open": "8:12 pm. The wine is open. So is the argument."}
}
```

Archetype library (data, not code): each archetype = prompt fragment + meter rise/fall
rates + reachable beats. Initial set: controlling (Trip), guarded (Grace), free-spirit
(Tony), brittle, reckless. Level designer = form UI that emits this JSON.

## 6. Presentation spec

- **Top-down world** (decided over side-view): flat-vector rooms with tinted floors,
  labels, soft lamp-light pools (translucent shapes) as atmosphere/information.
- **Character models** (not dots): shoulder ellipse + head circle + nose-tip facing
  triangle + 2 hands + feet peeking mid-stride. Poses as parameters: neutral, carrying
  drink, pointing, arms crossed, hands on hips, seated. Walk = scale-bob + counter-swing.
  World poses driven by the same meters as portraits (openness < 3 → arms crossed
  everywhere). Recipe per character: hair shape + hair colour + top colour + skin tone.
- **Portrait panel** (right side): speaker portrait + docked listeners; earshot controls
  docking; whispers get dashed bubbles; grey-out when out of earshot. Reaction shots are
  the point — listener faces update continuously from meters while the speaker talks.
- **Comic language**: streaming typewriter bubbles; jagged border = shouting; dashed =
  whisper; faded "…" = muffled through wall; yellow caption box = dry narrator voice
  (drama manager speaks here); big SFX text ("SLAM!") on beat fires.
- **Palette** (established across all mockups): floor #C8A272, walls #3A342C/#4A4238,
  paper #F4EFE4, Trip navy #2C3E66, Grace burgundy #7E3B4C, player #4A4238 + #F7EFA8
  yellow ring, caption #F7EFA8, accent #C77B2C, danger #A32D2D.

## 7. Milestones

**M0 — Scaffold (today).** Vite + TS repo. Modules: `/world`, `/drama`, `/panel`,
`/scenarios`. Port `facade-poc.html` logic into modules with types. Two layouts as
scenario JSON. Playable parity with POC using Anthropic API.

**M1 — Real portraits (today).** Replace placeholder faces with DiceBear Open Peeps:
expression chosen from an ordered face-part sequence by meter value, 300ms crossfade.
Read valid part names from `openPeeps.schema` at runtime (don't hardcode; versions
drift). Character avatar recipes come from scenario JSON.

**M2 — Ollama (today, if time).** Adapter interface `DramaBrain` with two
implementations: `AnthropicBrain`, `OllamaBrain` (localhost:11434, `format:"json"`).
Config flag to switch. Test with whatever model is pulled locally.

**M3 — Drama manager v2.** Beat table evaluated from scenario JSON (simple expression
strings are fine). Behaviour beats (trip-advances). Caption lines per threshold. A third
meter behaviour: tension modifies music/lighting hooks (stub).

**M4 — Scenario schema + 3 more scenarios.** Formalise §5 as TS types + JSON schema
validation. Author: the wake, the office party, the band splitting up.

**M5 — Level designer v1.** Form-based: pick layout, two archetypes, relationship,
secrets (choose or write), avatar part pickers. Emits scenario JSON to localStorage.

**M6 — Rive upgrade path.** File-picker or asset loading for .riv portraits; drive
`aggression`/`openness` number inputs; falls back to DiceBear when no .riv present.
(User authors rigs in Rive editor separately; remix base: the two CC BY marketplace
files already identified.)

**Later / parked:** voice (STT faster-whisper, TTS Piper/streaming), gaze driven by
conversation state, walk-cycle polish, "Bertie" (see §9), remaining scenarios to 10.

## 8. Licences & assets ledger

- Open Peeps: CC0 — free for any use, no attribution. DiceBear core: MIT (include
  licence file). Avoid DiceBear CC-BY styles unless attribution is added.
- Rive marketplace remix bases ("First Rive project done" by ouya.fabien; "My Avatar"
  by epsi95): CC BY 4.0 — attribution required in credits if derived art ships.
- All world/token art: original vector, no dependency.

## 9. Parked: "Bertie" (easter egg)

GERTY-inspired (Moon, 2009) flat assistant. Kept to one side per user instruction — do
not build yet. When picked up: emoticon-face-on-screen portrait (trivial art); always
hears everything in its room (inverts privacy in that room); can be asked what it
overheard; deadpan interjections; ambiguous loyalty. Must be legally distinct from
GERTY (own name — Bertie — own design, homage only) before any public release.

## 10. Open design questions (decide by playtest, not upfront)

1. Visible meters (strategy feel) vs hidden/diegetic indicators (drama feel)?
2. Meter deltas from a single LLM call vs a separate small classifier call?
3. How much beat dialogue is authored verbatim vs LLM-performed from beat notes?
4. Session length target per scenario (Façade was ~20 min)?
5. NPC movement beyond behaviour beats — schedules? follow arguments between rooms?

## 11. Definition of done for today

Playable build from `npm run dev`: two scenarios, movement + earshot + whisper, Open
Peeps portraits reacting to meters, both POC endings reachable, brain switchable
between Anthropic and Ollama via config. Commit history per milestone.
