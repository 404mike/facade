import "./styles.css";
import type { AvatarRecipe, DramaEvent, Pose, Reply } from "./types";
import {
  applyApartment,
  archetypes,
  assembleScenario,
  getApartment,
  getScenario,
  listApartments,
  listScenarios,
} from "./scenarios";
import { validateBeatExpression, type BeatVocabulary } from "./drama/beats";
import { initHelp } from "./help";
import {
  loadConfig,
  saveConfig,
  getAnthropicKey,
  setAnthropicKey,
  loadSetup,
  loadVibes,
  requestNewGame,
  saveVibes,
  type Config,
} from "./config";
import { World } from "./world/world";
import { WorldRenderer } from "./world/render";
import { AmbientLife } from "./world/ambient";
import { bindMovement } from "./world/input";
import { computeEarshot, canHear, TALK_RADIUS } from "./world/earshot";
import { DramaManager } from "./drama/manager";
import type { DramaBrain } from "./drama/brain";
import { AnthropicBrain } from "./drama/anthropic";
import { OllamaBrain, listOllamaModels } from "./drama/ollama";
import { ScriptedBrain } from "./drama/scripted";
import { Panel } from "./panel/panel";
import { DiceBearPortraits, meterPolarity } from "./panel/portraits";

const cfg = loadConfig();
const setup = loadSetup();
const apartment = cfg.apartment !== "scenario" ? getApartment(cfg.apartment) : undefined;
let assembled = assembleScenario(getScenario(cfg.scenario), setup?.castIds, setup?.guestName);
if (apartment) assembled = applyApartment(assembled, apartment);
const scenario = assembled;
document.title = apartment ? `${scenario.title} — ${apartment.title}` : scenario.title;

/* ── world ──────────────────────────────────────────────────────── */
const world = new World(
  scenario.layout,
  scenario.cast.map((c) => c.id),
);
const avatars = new Map<string, AvatarRecipe>([
  ["player", scenario.player.avatar],
  ...scenario.cast.map((c) => [c.id, c.avatar] as const),
]);
const worldEl = document.getElementById("world")!;
const renderer = new WorldRenderer(worldEl, scenario.layout, avatars);

/* ── panel ──────────────────────────────────────────────────────── */
const portraits = new DiceBearPortraits();
for (const c of scenario.cast) portraits.register(c.id, c.avatar, meterPolarity(c.meter.name));
portraits.register("player", scenario.player.avatar, "static");
const panel = new Panel(document.getElementById("panel")!, scenario, portraits);

/* ── brain selection ────────────────────────────────────────────── */
function makeBrain(config: Config): DramaBrain {
  try {
    if (config.brain === "anthropic") {
      return new AnthropicBrain(getAnthropicKey(), config.anthropicModel);
    }
    if (config.brain === "ollama") {
      return new OllamaBrain(config.ollamaUrl, config.ollamaModel);
    }
  } catch (err) {
    showCaption(`Falling back to the offline brain: ${err instanceof Error ? err.message : err}`);
  }
  return new ScriptedBrain(scenario);
}

/* ── drama manager ──────────────────────────────────────────────── */
async function perform(reply: Reply): Promise<void> {
  const token = renderer.token(reply.speaker);
  const state = world.characters.get(reply.speaker);
  if (state) {
    state.speaking = true;
    if (reply.banter) {
      // face the partner, not the guest
      const other = [...world.characters.values()].find(
        (c) => c.id !== reply.speaker && c.id !== "player",
      );
      if (other) state.facing = Math.atan2(other.y - state.y, other.x - state.x);
    }
  }
  token?.showSpeech(reply.muffled ? "muffled" : "speaking");
  try {
    if (reply.muffled) {
      // out of earshot: only the "…" over their head, no words
      await new Promise((r) => setTimeout(r, 1500 + Math.min(1200, reply.line.length * 12)));
    } else {
      await panel.speak(reply);
    }
  } finally {
    token?.showSpeech("none");
    if (state) state.speaking = false;
  }
}

const drama = new DramaManager(
  scenario,
  makeBrain(cfg),
  () => computeEarshot(world),
  (castId) => canHear(world, castId, world.player.x, world.player.y, TALK_RADIUS),
  perform,
);
drama.mode = cfg.mode;
drama.vibes = loadVibes(scenario.id);
panel.setBrainLabel(drama.brainLabel);
panel.setMetersVisible(cfg.showMeters);

/* ── ambient life: idle errands + NPC initiative during lulls ───── */
const ambient = new AmbientLife(world, scenario.layout, scenario.cast.map((c) => c.id));
let currentHearers = new Set<string>();
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
// first initiative comes early — the hosts don't wait to be spoken to
let nextInitiativeAt = performance.now() + rand(12_000, 22_000);

drama.bus.on("event", (e) => {
  if (e.kind === "busy" && !e.busy) {
    nextInitiativeAt = performance.now() + rand(22_000, 40_000);
    // whoever just took part in the exchange stays with the conversation
    ambient.engage([...currentHearers]);
  }
});

/* ── watch mode: the guest is performed by the brain ────────────── */
let guestBusy = false;
let nextGuestActAt = performance.now() + rand(6_000, 12_000);

function applyGuestControl(): void {
  const ai = cfg.guest === "ai";
  world.autoPilot = ai;
  if (!ai) world.player.intent = undefined;
  sayInput.disabled = ai;
  whisperBtn.disabled = ai;
  sayInput.placeholder = ai
    ? "Watch mode — the guest speaks for themselves (⚙ to take back control)"
    : "Say something… (Enter to send, Esc to move with WASD)";
  if (ai) nextGuestActAt = performance.now() + rand(4_000, 9_000);
}

async function guestCycle(): Promise<void> {
  const act = await drama.guestAct();
  if (!act || drama.ended || cfg.guest !== "ai") return;
  if (act.room && world.hasRoom(act.room)) {
    const target = world.roomTarget(act.room);
    if (target) {
      const intent = { kind: "point" as const, x: target.x, y: target.y };
      world.player.intent = intent;
      // amble over (or give up after a while), then say the line
      await new Promise<void>((resolve) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          if (world.player.intent !== intent || Date.now() - t0 > 10_000) {
            clearInterval(iv);
            resolve();
          }
        }, 250);
      });
    }
  }
  if (drama.busy || drama.ended || cfg.guest !== "ai") return;
  await deliverGuestLine(act.line, false);
}

function ambientMood() {
  return {
    values: { ...drama.meters },
    polarity: Object.fromEntries(
      scenario.cast.map((c) => [c.id, meterPolarity(c.meter.name)]),
    ),
    tension: drama.tension,
  };
}

/* ── stage overlays ─────────────────────────────────────────────── */
const captionEl = document.getElementById("caption")!;
const sfxEl = document.getElementById("sfx")!;
const endingEl = document.getElementById("ending")!;
let captionTimer = 0;

function showCaption(text: string): void {
  captionEl.textContent = text;
  captionEl.classList.remove("hidden");
  window.clearTimeout(captionTimer);
  captionTimer = window.setTimeout(() => captionEl.classList.add("hidden"), 6500);
}

function showSfx(text: string): void {
  sfxEl.textContent = text;
  sfxEl.classList.remove("hidden");
  sfxEl.style.animation = "none";
  void sfxEl.offsetWidth; // restart the pop animation
  sfxEl.style.animation = "";
  window.setTimeout(() => sfxEl.classList.add("hidden"), 1400);
}

function showEnding(title: string, caption: string): void {
  world.frozen = true;
  endingEl.innerHTML = "";
  const card = document.createElement("div");
  card.className = "ending-card";
  const h1 = document.createElement("h1");
  h1.textContent = title;
  const p = document.createElement("p");
  p.textContent = caption;
  const actions = document.createElement("div");
  actions.className = "ending-actions";
  const again = document.createElement("button");
  again.textContent = "Run it back";
  again.title = "Same cast, same flat, fresh evening";
  again.onclick = () => location.reload();
  const fresh = document.createElement("button");
  fresh.textContent = "New evening…";
  fresh.title = "Back to the setup screen";
  fresh.className = "ghost";
  fresh.onclick = () => {
    requestNewGame();
    location.reload();
  };
  actions.append(fresh, again);
  card.append(h1, p, actions);
  endingEl.appendChild(card);
  endingEl.classList.remove("hidden");
  sayInput.disabled = true;
  sendBtn.disabled = true;
}

/**
 * Where a retreat lands: the named room if this flat has it; in a swapped
 * apartment without it, the room farthest from the guest (same dramatic
 * shape — away); else the authored point (scenario's own flat).
 */
function retreatSpot(
  room: string | undefined,
  target: { x: number; y: number } | undefined,
): { x: number; y: number } | undefined {
  if (room) {
    const t = world.roomTarget(room);
    if (t) return t;
    let best: { x: number; y: number } | undefined;
    let bestD = -1;
    for (const r of scenario.layout.rooms) {
      const rt = world.roomTarget(r.id);
      if (!rt) continue;
      const d = Math.hypot(rt.x - world.player.x, rt.y - world.player.y);
      if (d > bestD) {
        bestD = d;
        best = rt;
      }
    }
    if (best) return best;
  }
  return target;
}

function applyPoses(values: Record<string, number>): void {
  for (const c of scenario.cast) {
    const bands = archetypes[c.archetype]?.poseBands ?? [];
    const v = values[c.id] ?? 0;
    let pose: Pose = "neutral";
    for (const band of bands) if (v >= band.min) pose = band.pose;
    renderer.token(c.id)?.setPose(pose);
    const state = world.characters.get(c.id);
    if (state) state.pose = pose;
  }
}

drama.bus.on("event", (e: DramaEvent) => {
  switch (e.kind) {
    case "meters":
      panel.setMeters(e.values, e.tension);
      applyPoses(e.values);
      break;
    case "caption":
      showCaption(e.text);
      break;
    case "sfx":
      showSfx(e.text);
      break;
    case "behaviour": {
      const c = world.characters.get(e.actor);
      if (!c) break;
      switch (e.effect) {
        case "approach-player": // beat-table alias for follow
        case "follow":
          c.intent = { kind: "follow" };
          break;
        case "goto-room":
          if (e.room && world.hasRoom(e.room)) c.intent = { kind: "room", roomId: e.room };
          break;
        case "stop":
          c.intent = undefined;
          break;
        case "retreat-to-point": {
          const spot = retreatSpot(e.room, e.target) ?? { x: c.x, y: c.y };
          c.intent = { kind: "point", x: spot.x, y: spot.y };
          break;
        }
      }
      break;
    }
    case "ending":
      showEnding(e.title, e.caption);
      break;
    case "busy":
      panel.setBusy(e.busy);
      sendBtn.disabled = e.busy;
      break;
  }
});

/* ── input bar ──────────────────────────────────────────────────── */
const sayInput = document.getElementById("say") as HTMLInputElement;
const sendBtn = document.getElementById("send") as HTMLButtonElement;
const whisperBtn = document.getElementById("whisper-toggle") as HTMLButtonElement;
let whispering = false;

whisperBtn.onclick = () => {
  whispering = !whispering;
  document.body.classList.toggle("whispering", whispering);
  whisperBtn.textContent = whispering ? "🤫 whisper" : "🗣 speak";
  panel.setEarshot(computeEarshot(world), whispering);
};

/** one path for both the keyboard and the AI-driven guest */
function deliverGuestLine(line: string, whisper: boolean): Promise<void> {
  panel.addPlayerBubble(line, whisper);
  // whoever hears you drops their errand and stays with the conversation
  const earshot = computeEarshot(world);
  ambient.engage(whisper ? earshot.whisperHearers : earshot.hearers);
  return drama.submit(line, whisper);
}

function send(): void {
  const line = sayInput.value.trim();
  if (!line || drama.busy || drama.ended) return;
  sayInput.value = "";
  void deliverGuestLine(line, whispering);
}
sendBtn.onclick = send;
sayInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") send();
  if (e.key === "Escape") sayInput.blur();
  e.stopPropagation();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !isTyping() && !drama.ended) {
    sayInput.focus();
    e.preventDefault();
  }
});
worldEl.addEventListener("pointerdown", () => sayInput.blur());

/** While the settings drawer or help overlay is open the keyboard belongs
 *  to it (WASD must type into prompts, not walk); otherwise only a focused
 *  field — the say box — captures it. */
function isTyping(): boolean {
  if (!settingsEl.classList.contains("hidden")) return true;
  if (help.isOpen()) return true;
  const el = document.activeElement;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}
bindMovement(world, isTyping);
applyGuestControl();

/* ── how to play / how to "win" ─────────────────────────────────── */
const help = initHelp(scenario);
(document.getElementById("help-btn") as HTMLButtonElement).onclick = help.open;
// first evening ever: open the field guide once, uninvited
if (!localStorage.getItem("facade.helpSeen")) {
  localStorage.setItem("facade.helpSeen", "1");
  help.open();
}

// every room must be walkable-to; a broken flat is a bug, not a vibe
const layoutIssues = world.layoutProblems();
if (layoutIssues.length) {
  console.warn(`layout ${apartment?.id ?? scenario.id}:`, layoutIssues);
  showCaption(`⚠ This flat is mis-built: ${layoutIssues[0]}`);
}

/* ── settings drawer ────────────────────────────────────────────── */
const settingsEl = document.getElementById("settings")!;
const settingsBtn = document.getElementById("settings-btn") as HTMLButtonElement;

function renderSettings(): void {
  const key = getAnthropicKey();
  settingsEl.innerHTML = `
    <h3>Brain &amp; scenario</h3>
    <label>NPC brain</label>
    <select id="cfg-brain">
      <option value="scripted" ${cfg.brain === "scripted" ? "selected" : ""}>Scripted (offline demo)</option>
      <option value="anthropic" ${cfg.brain === "anthropic" ? "selected" : ""}>Anthropic API</option>
      <option value="ollama" ${cfg.brain === "ollama" ? "selected" : ""}>Ollama (local)</option>
    </select>
    <label>NPC mode</label>
    <select id="cfg-mode">
      <option value="drama" ${cfg.mode === "drama" ? "selected" : ""}>Authored drama — replies gated by character state</option>
      <option value="responsive" ${cfg.mode === "responsive" ? "selected" : ""}>Responsive — always answer, match the guest's tone</option>
    </select>
    <label>The guest</label>
    <select id="cfg-guest">
      <option value="human" ${cfg.guest === "human" ? "selected" : ""}>You — keyboard &amp; typing</option>
      <option value="ai" ${cfg.guest === "ai" ? "selected" : ""}>AI-driven — watch the evening unfold</option>
    </select>
    <label>Anthropic model</label>
    <input type="text" id="cfg-amodel" value="${cfg.anthropicModel}" list="anthropic-models" />
    <datalist id="anthropic-models">
      <option value="claude-opus-5"></option>
      <option value="claude-sonnet-5"></option>
      <option value="claude-haiku-4-5"></option>
    </datalist>
    <label>Anthropic API key</label>
    <input type="password" id="cfg-akey" placeholder="${key ? "•••••••• (saved)" : "sk-ant-…"}" autocomplete="off" />
    <div class="note">Stored only in this browser's localStorage; sent only to api.anthropic.com.</div>
    <label>Ollama URL</label>
    <input type="text" id="cfg-ourl" value="${cfg.ollamaUrl}" />
    <div class="row">
      <div>
        <label>Ollama model</label>
        <select id="cfg-omodel"></select>
      </div>
      <button id="cfg-refresh" class="ghost" title="Refresh the model list">↻</button>
    </div>
    <div class="note" id="cfg-onote"></div>
    <label>Scenario</label>
    <select id="cfg-scenario">
      ${listScenarios()
        .map((s) => `<option value="${s.id}" ${s.id === scenario.id ? "selected" : ""}>${s.title}</option>`)
        .join("")}
    </select>
    <label>Apartment</label>
    <select id="cfg-apartment">
      <option value="scenario" ${cfg.apartment === "scenario" ? "selected" : ""}>The scenario's own flat</option>
      ${listApartments()
        .map((a) => `<option value="${a.id}" ${cfg.apartment === a.id ? "selected" : ""}>${a.title}</option>`)
        .join("")}
    </select>
    <details class="vibes" ${vibesHaveContent(drama.vibes) ? "open" : ""}>
      <summary>Tonight's vibe — director's notes (LLM brains read these)</summary>
      <div class="vibes-tools">
        <button type="button" id="vibes-clear-all" class="ghost mini" title="Blank every note below — personalities fall back to the authored characters (takes effect on Apply)">Clear all notes</button>
      </div>
      <label class="vibe-label">The evening <button type="button" class="mini-clear" data-clear="vibe-scenario" title="Blank this note (takes effect on Apply)">✕</button></label>
      <textarea id="vibe-scenario" rows="2" placeholder="e.g. A storm outside keeps flickering the lights; everyone is pretending harder than usual.">${escapeHtml(drama.vibes.scenario ?? "")}</textarea>
      ${scenario.cast
        .map(
          (c) => `<label class="vibe-label">${c.name} <button type="button" class="mini-clear" data-clear="vibe-${c.id}" title="Blank ${c.name}'s personality note — back to the authored character (takes effect on Apply)">✕</button></label>
      <textarea id="vibe-${c.id}" rows="2" placeholder="e.g. ${c.name} is spoiling for it tonight.">${escapeHtml(drama.vibes.cast[c.id] ?? "")}</textarea>`,
        )
        .join("\n")}
      <label class="vibe-label">The guest <button type="button" class="mini-clear" data-clear="vibe-player" title="Blank this note (takes effect on Apply)">✕</button></label>
      <textarea id="vibe-player" rows="2" placeholder="e.g. The guest is here to stir the pot and get someone to finally say it.">${escapeHtml(drama.vibes.player ?? "")}</textarea>
      <div class="beats-head">Story beats — when they fire</div>
      <div class="note">Conditions over ${scenario.cast.map((c) => `${c.id}.${c.meter.name}`).join(", ")} and tension (0–12), with earshot(${scenario.cast.map((c) => c.id).join("|")}). Blank or unchanged = the scenario's default.</div>
      ${scenario.beats
        .map(
          (b) => `<label>${b.type === "ending" ? `ending — ${b.title ?? b.id}` : `${b.type} — ${b.id}`}</label>
      <input type="text" class="beat-when" id="beat-${b.id}" value="${escapeHtml(drama.vibes.beats?.[b.id] ?? b.when)}" spellcheck="false" />`,
        )
        .join("\n")}
      <div class="note error hidden" id="beats-error">Fix the highlighted beat conditions (hover one for the reason), or blank them to get the default back.</div>
    </details>
    <div class="check">
      <input type="checkbox" id="cfg-meters" ${cfg.showMeters ? "checked" : ""} />
      <label for="cfg-meters">show meters (drama-feel purists: off)</label>
    </div>
    <div class="actions">
      <button id="cfg-new-evening" class="ghost left" title="Back to the setup screen — cast, flat, the lot">New evening…</button>
      <button id="cfg-cancel" class="ghost">Close</button>
      <button id="cfg-apply">Apply</button>
    </div>
  `;

  const modelSelect = settingsEl.querySelector<HTMLSelectElement>("#cfg-omodel")!;
  const modelNote = settingsEl.querySelector<HTMLElement>("#cfg-onote")!;
  const urlInput = settingsEl.querySelector<HTMLInputElement>("#cfg-ourl")!;

  // beat conditions are checked as you type — meter names and all
  const beatVocab: BeatVocabulary = {
    paths: new Set([...scenario.cast.map((c) => `${c.id}.${c.meter.name}`), "tension"]),
    cast: new Set(scenario.cast.map((c) => c.id)),
  };
  for (const input of settingsEl.querySelectorAll<HTMLInputElement>("input.beat-when")) {
    input.oninput = () => {
      const err = validateBeatExpression(input.value, beatVocab);
      input.classList.toggle("invalid", !!err);
      input.title = err ?? "";
      if (!err) settingsEl.querySelector("#beats-error")!.classList.add("hidden");
    };
  }

  // clearing personalities: one note, or the whole slate (persists on Apply)
  for (const btn of settingsEl.querySelectorAll<HTMLButtonElement>("button.mini-clear")) {
    btn.onclick = () => {
      const area = settingsEl.querySelector<HTMLTextAreaElement>(`#${btn.dataset.clear}`);
      if (area) {
        area.value = "";
        area.focus();
      }
    };
  }
  settingsEl.querySelector<HTMLButtonElement>("#vibes-clear-all")!.onclick = () => {
    for (const area of settingsEl.querySelectorAll<HTMLTextAreaElement>("details.vibes textarea")) {
      area.value = "";
    }
  };

  function fillModels(models: string[]): void {
    const wanted = modelSelect.value || cfg.ollamaModel;
    const names = models.length ? [...models] : [];
    if (wanted && !names.includes(wanted)) names.unshift(wanted);
    modelSelect.innerHTML = names
      .map((m) => `<option value="${m}" ${m === wanted ? "selected" : ""}>${m}</option>`)
      .join("");
  }

  let refreshSeq = 0;
  async function refreshModels(): Promise<void> {
    const seq = ++refreshSeq; // stale responses must not clobber newer ones
    modelNote.textContent = "Looking for local models…";
    try {
      // embedding-only models can't perform NPCs
      const models = (await listOllamaModels(urlInput.value.trim())).filter(
        (m) => !/embed/i.test(m),
      );
      if (seq !== refreshSeq) return;
      fillModels(models);
      modelNote.textContent = models.length
        ? ""
        : "Ollama is running but has no chat models — try: ollama pull qwen2.5vl:7b";
    } catch {
      if (seq !== refreshSeq) return;
      fillModels([]);
      modelNote.textContent = `Ollama unreachable at ${urlInput.value.trim()} — is \`ollama serve\` running?`;
    }
  }

  fillModels([]); // show the saved choice immediately, then refresh live
  void refreshModels();
  settingsEl.querySelector<HTMLButtonElement>("#cfg-refresh")!.onclick = () => void refreshModels();
  urlInput.onchange = () => void refreshModels();
  settingsEl.querySelector<HTMLButtonElement>("#cfg-cancel")!.onclick = () =>
    settingsEl.classList.add("hidden");
  settingsEl.querySelector<HTMLButtonElement>("#cfg-new-evening")!.onclick = () => {
    requestNewGame();
    location.reload();
  };
  settingsEl.querySelector<HTMLButtonElement>("#cfg-apply")!.onclick = () => {
    // beat overrides gate the whole apply — nothing changes while one is broken
    const beatOverrides: Record<string, string> = {};
    let beatsInvalid = false;
    for (const b of scenario.beats) {
      const input = settingsEl.querySelector<HTMLInputElement>(`#beat-${b.id}`);
      if (!input) continue;
      const expr = input.value.trim();
      const err = validateBeatExpression(expr, beatVocab);
      input.classList.toggle("invalid", !!err);
      if (err) {
        input.title = err;
        beatsInvalid = true;
        continue;
      }
      if (expr && expr !== b.when) beatOverrides[b.id] = expr;
    }
    if (beatsInvalid) {
      settingsEl.querySelector("#beats-error")!.classList.remove("hidden");
      settingsEl.querySelector<HTMLDetailsElement>("details.vibes")!.open = true;
      settingsEl
        .querySelector<HTMLInputElement>("input.beat-when.invalid")
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }

    cfg.brain = settingsEl.querySelector<HTMLSelectElement>("#cfg-brain")!.value as Config["brain"];
    cfg.mode = settingsEl.querySelector<HTMLSelectElement>("#cfg-mode")!.value as Config["mode"];
    cfg.guest = settingsEl.querySelector<HTMLSelectElement>("#cfg-guest")!.value as Config["guest"];
    cfg.anthropicModel = settingsEl.querySelector<HTMLInputElement>("#cfg-amodel")!.value.trim();
    cfg.ollamaUrl = settingsEl.querySelector<HTMLInputElement>("#cfg-ourl")!.value.trim();
    // an empty select (list still loading / unreachable) must not wipe the model
    cfg.ollamaModel =
      settingsEl.querySelector<HTMLSelectElement>("#cfg-omodel")!.value.trim() || cfg.ollamaModel;
    cfg.showMeters = settingsEl.querySelector<HTMLInputElement>("#cfg-meters")!.checked;
    const newKey = settingsEl.querySelector<HTMLInputElement>("#cfg-akey")!.value.trim();
    if (newKey) setAnthropicKey(newKey);
    const newScenario = settingsEl.querySelector<HTMLSelectElement>("#cfg-scenario")!.value;
    const newApartment = settingsEl.querySelector<HTMLSelectElement>("#cfg-apartment")!.value;
    const scenarioChanged = newScenario !== cfg.scenario;
    const apartmentChanged = newApartment !== cfg.apartment;
    cfg.scenario = newScenario;
    cfg.apartment = newApartment;
    saveConfig(cfg);
    if (scenarioChanged) {
      // vibes edits belong to the outgoing scenario's cast — discard, as before
      location.reload();
      return;
    }
    const vibes = {
      scenario: settingsEl.querySelector<HTMLTextAreaElement>("#vibe-scenario")!.value.trim() || undefined,
      player: settingsEl.querySelector<HTMLTextAreaElement>("#vibe-player")!.value.trim() || undefined,
      cast: Object.fromEntries(
        scenario.cast
          .map((c) => [
            c.id,
            settingsEl.querySelector<HTMLTextAreaElement>(`#vibe-${c.id}`)?.value.trim() ?? "",
          ])
          .filter(([, v]) => v),
      ),
      beats: Object.keys(beatOverrides).length ? beatOverrides : undefined,
    };
    saveVibes(scenario.id, vibes);
    drama.vibes = vibes;
    if (apartmentChanged) {
      // same evening, different flat — notes are saved, re-house and restart
      location.reload();
      return;
    }
    drama.setBrain(makeBrain(cfg));
    drama.mode = cfg.mode;
    applyGuestControl();
    panel.setBrainLabel(drama.brainLabel);
    panel.setMetersVisible(cfg.showMeters);
    settingsEl.classList.add("hidden");
  };
}

settingsBtn.onclick = () => {
  if (settingsEl.classList.contains("hidden")) {
    world.clearInput(); // a held WASD key must not keep the player walking
    renderSettings();
    settingsEl.classList.remove("hidden");
  } else {
    settingsEl.classList.add("hidden");
  }
};

/* ── game loop ──────────────────────────────────────────────────── */
// dev console handle for debugging/playtest scripting
(window as unknown as { __facade: unknown }).__facade = { world, drama, scenario, ambient };

let last = performance.now();
let earshotTick = 0;
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  world.update(dt);
  ambient.update(dt, ambientMood(), () => drama.busy || drama.ended);
  renderer.update(world, now / 1000);
  earshotTick += dt;
  if (earshotTick > 0.15) {
    earshotTick = 0;
    const earshot = computeEarshot(world);
    currentHearers = new Set(earshot.hearers);
    panel.setEarshot(earshot, whispering);
    if (now > nextInitiativeAt && !drama.busy && !drama.ended && !guestBusy) {
      nextInitiativeAt = now + 600_000; // re-armed by the busy:false handler
      void drama.initiative().then((fired) => {
        // blocked (brain hiccup, unreachable guest): try again shortly
        if (!fired) nextInitiativeAt = performance.now() + rand(6_000, 12_000);
      });
    }
    if (
      cfg.guest === "ai" &&
      now > nextGuestActAt &&
      !drama.busy &&
      !drama.ended &&
      !guestBusy
    ) {
      guestBusy = true;
      void guestCycle().finally(() => {
        guestBusy = false;
        nextGuestActAt = performance.now() + rand(16_000, 30_000);
      });
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

drama.start();

function vibesHaveContent(v: {
  scenario?: string;
  player?: string;
  cast: Record<string, string>;
  beats?: Record<string, string>;
}): boolean {
  return !!(
    v.scenario ||
    v.player ||
    Object.values(v.cast).some(Boolean) ||
    Object.keys(v.beats ?? {}).length
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
