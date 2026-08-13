# Party at Trip & Grace's

A modern rebuild of _Façade_ (Mateas & Stern, 2005): an interactive social drama
where a local LLM interprets and performs NPC dialogue, and an authored drama
manager keeps it dramatic. See `facade-project-plan.md` for the full design
brief; this repo is at **M2** (scaffold → portraits → Ollama).

## Run it

```sh
npm install
npm run dev
```

- **Move** with WASD / arrows (press Esc to leave the say-box, click the flat).
- **Talk** by pressing Enter and typing. The 🗣/🤫 button toggles whispering —
  only characters standing very close hear a whisper, and what a character
  can't hear can't move their meter. Walls block earshot entirely.
- **Lead them around.** Characters can be talked into moving: "come with me",
  "follow me to the balcony", "wait here", "go and check on the kitchen".
  Willing characters follow you room to room (A* pathfinding around the
  furniture) or head off on their own; refusal happens in character. Getting
  someone alone is how the private endings open up.
- **The party runs without you — and comes to get you.** NPCs potter about
  on their own (a utility AI reads the flat and the meters: the drinks
  table pulls, high tension pushes the couple apart, an angry host looms
  where the audience is). During lulls the drama takes the initiative:
  either the couple talk **to each other** — overheard up close, "Muffled
  voices…" and a "…" over their heads from further away, meters moving
  either way — or one of them **crosses the flat to you** and opens with a
  question you have to answer. Whoever you're talking to stays with the
  conversation; they only drift back to pottering once you've left.
- **⚙ settings** picks the scenario, the NPC brain, and the **NPC mode**:
  *authored drama* (replies gated by character state — the default) or
  *responsive* (everyone in earshot always answers and mirrors your tone,
  positive or negative).
- **Tonight's vibe** (in ⚙, per scenario): free-text director's notes for
  the evening, each host, and the guest — e.g. *"Trip answers everything
  with a question tonight"* — injected into every LLM prompt and saved in
  localStorage. The offline scripted brain can't read them.
- **Watch mode** (⚙ → The guest → *AI-driven*): the guest is performed by
  the same brain — it drifts between rooms, stirs the pot, and answers
  what it's asked, while the hosts banter and take their own initiative.
  The evening plays itself; take control back any time.

## Brains

| Brain | Setup |
| --- | --- |
| **Scripted (offline demo)** | None. Deterministic keyword classifier + canned lines; exists so the loop runs with zero dependencies. |
| **Ollama** (primary, per plan §2) | `ollama serve` with any chat model pulled (tested with `gemma2:2b`). Uses `POST /api/chat` with `format:"json"`. |
| **Anthropic API** (dev fallback) | Paste an API key in ⚙ settings (stored in localStorage, sent only to `api.anthropic.com`). Default model `claude-opus-5`; NPC turns run at `effort: "low"` with a structured-output schema so replies parse every time. |

Both LLM brains implement one `DramaBrain` interface with the same JSON
contract (§4): 1–2 replies (~28 words, one-word emotion) plus meter deltas in
[-2, 2]. Malformed output degrades to a narrator recovery line, never a crash.

## What's here (M0–M2)

- **World layer** (`src/world/`) — rooms/doors/collision from scenario JSON,
  WASD movement, earshot (same room + distance; whisper radius), top-down
  character models (shoulders/head/nose/hands/feet) with meter-driven poses
  and walk bob.
- **Drama manager** (`src/drama/`) — meters, tension, conversation history,
  prompt builder with explicit earshot facts, safe beat-expression evaluator
  (`"grace.openness >= 10 && !earshot(trip)"`), behaviour beats, endings.
- **Portrait panel** (`src/panel/`) — DiceBear Open Peeps portraits whose
  expression is an ordered face-part sequence indexed by the meter (300ms
  crossfade; part names validated against `openPeeps.schema` at runtime),
  status words, dashed whisper / red shout bubbles, meters UI.
- **Scenarios as data** (`src/scenarios/`) — `the-original-flat` (Trip &
  Grace; endings **The Broken Glass**, **The Confession**) and
  `last-night-of-the-lease` (Tony & Mel; **The Shattering**, **The
  Admission**), plus the archetype library.

## Next milestones

M3 drama manager v2 (music/lighting hooks) · M4 schema validation + three more
scenarios · M5 level designer · M6 Rive portrait upgrade path. Parked: voice,
Bertie. Licences: `LICENSES-THIRD-PARTY.md`.
