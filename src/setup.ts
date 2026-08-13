import {
  loadConfig,
  saveConfig,
  loadSetup,
  saveSetup,
  clearNewGameFlag,
  type Config,
} from "./config";
import { listApartments, listRoster, listScenarios, meterPolarity } from "./scenarios";
import { DiceBearPortraits } from "./panel/portraits";

const MAX_CAST = 4;

/**
 * The new-game screen: pick the situation (template scenario), the flat,
 * who's coming (1–4 from the roster, in seating order) and the engine
 * basics, then reload into the assembled evening. Deep brain settings
 * (models, keys, URLs) stay in the in-game ⚙ drawer.
 */
export function showSetupScreen(): void {
  const cfg = loadConfig();
  const prior = loadSetup();
  const roster = listRoster();
  const portraits = new DiceBearPortraits();
  for (const c of roster) portraits.register(c.id, c.avatar, meterPolarity(c.meter.name));

  const el = document.getElementById("setup")!;
  document.title = "An evening, assembled — Façade";
  el.classList.remove("hidden");
  el.innerHTML = `
    <div class="setup-card">
      <h1>Set the scene</h1>
      <p class="setup-sub">Pick the situation, the flat, and who's coming. The drama sorts itself out.</p>

      <div class="setup-row">
        <div>
          <label>The situation</label>
          <select id="setup-template">
            ${listScenarios()
              .map((s) => `<option value="${s.id}" ${s.id === cfg.scenario ? "selected" : ""}>${s.title}</option>`)
              .join("")}
          </select>
          <div class="note">Sets the relationship, the secrets in the walls, and the authored beats.</div>
        </div>
        <div>
          <label>The flat</label>
          <select id="setup-apartment">
            <option value="scenario" ${cfg.apartment === "scenario" ? "selected" : ""}>The scenario's own flat</option>
            ${listApartments()
              .map((a) => `<option value="${a.id}" ${cfg.apartment === a.id ? "selected" : ""}>${a.title}</option>`)
              .join("")}
          </select>
        </div>
        <div>
          <label>You are…</label>
          <input type="text" id="setup-guest" maxlength="40" value="${prior?.guestName ?? ""}" placeholder="the guest" />
        </div>
      </div>

      <label class="setup-cast-label">The cast <span id="setup-count" class="setup-count"></span></label>
      <div class="note">Click to invite, click again to uninvite. Order is seating: the first two get the hosts' spots.</div>
      <div id="setup-roster" class="setup-roster"></div>

      <div class="setup-row">
        <div>
          <label>NPC brain</label>
          <select id="setup-brain">
            <option value="scripted" ${cfg.brain === "scripted" ? "selected" : ""}>Scripted (offline demo)</option>
            <option value="anthropic" ${cfg.brain === "anthropic" ? "selected" : ""}>Anthropic API</option>
            <option value="ollama" ${cfg.brain === "ollama" ? "selected" : ""}>Ollama (local)</option>
          </select>
          <div class="note">Models, keys and URLs live in the ⚙ drawer in-game.</div>
        </div>
        <div>
          <label>NPC mode</label>
          <select id="setup-mode">
            <option value="drama" ${cfg.mode === "drama" ? "selected" : ""}>Authored drama</option>
            <option value="responsive" ${cfg.mode === "responsive" ? "selected" : ""}>Responsive</option>
          </select>
        </div>
        <div>
          <label>The guest is</label>
          <select id="setup-guestctl">
            <option value="human" ${cfg.guest === "human" ? "selected" : ""}>You — keyboard &amp; typing</option>
            <option value="ai" ${cfg.guest === "ai" ? "selected" : ""}>AI-driven — watch it unfold</option>
          </select>
        </div>
      </div>
      <div class="check">
        <input type="checkbox" id="setup-meters" ${cfg.showMeters ? "checked" : ""} />
        <label for="setup-meters">show meters</label>
      </div>

      <div class="setup-actions">
        ${localStorage.getItem("facade.config") ? `<button id="setup-back" class="ghost">Back to the evening in progress</button>` : ""}
        <button id="setup-start">Begin the evening</button>
      </div>
    </div>
  `;

  /* cast selection, in click order */
  const templateSel = el.querySelector<HTMLSelectElement>("#setup-template")!;
  const startBtn = el.querySelector<HTMLButtonElement>("#setup-start")!;
  const countEl = el.querySelector<HTMLElement>("#setup-count")!;
  const rosterEl = el.querySelector<HTMLElement>("#setup-roster")!;

  const templateCast = (id: string): string[] =>
    listScenarios().find((s) => s.id === id)?.cast.map((c) => c.id) ?? [];
  let selection: string[] = prior?.castIds.filter((id) => roster.some((r) => r.id === id)) ?? [];
  if (!selection.length) selection = templateCast(templateSel.value);

  const cards = new Map<string, { root: HTMLElement; badge: HTMLElement }>();
  for (const c of roster) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "setup-char";
    const badge = document.createElement("span");
    badge.className = "setup-order";
    const portrait = document.createElement("div");
    portrait.className = "setup-portrait";
    portrait.appendChild(portraits.element(c.id));
    const name = document.createElement("div");
    name.className = "setup-name";
    name.textContent = c.name;
    const tag = document.createElement("div");
    tag.className = "setup-tagline";
    tag.textContent = c.tagline;
    const meter = document.createElement("div");
    meter.className = `setup-meter ${meterPolarity(c.meter.name)}`;
    meter.textContent = `runs on ${c.meter.name}`;
    card.append(badge, portrait, name, tag, meter);
    card.onclick = () => {
      const at = selection.indexOf(c.id);
      if (at >= 0) selection.splice(at, 1);
      else if (selection.length < MAX_CAST) selection.push(c.id);
      else return flashCount();
      refresh();
    };
    rosterEl.appendChild(card);
    cards.set(c.id, { root: card, badge });
  }

  function flashCount(): void {
    countEl.classList.remove("too-many");
    void countEl.offsetWidth;
    countEl.classList.add("too-many");
  }

  function refresh(): void {
    for (const [id, { root, badge }] of cards) {
      const at = selection.indexOf(id);
      root.classList.toggle("selected", at >= 0);
      badge.textContent = at >= 0 ? String(at + 1) : "";
    }
    countEl.textContent = `${selection.length} of ${MAX_CAST} invited`;
    startBtn.disabled = !selection.length;
  }
  refresh();

  templateSel.onchange = () => {
    // a fresh template proposes its own hosts — only if you haven't customized
    const untouched = listScenarios().some((s) => sameSet(selection, s.cast.map((c) => c.id)));
    if (untouched || !selection.length) {
      selection = templateCast(templateSel.value);
      refresh();
    }
  };

  el.querySelector<HTMLButtonElement>("#setup-back")?.addEventListener("click", () => {
    clearNewGameFlag();
    location.reload();
  });

  startBtn.onclick = () => {
    if (!selection.length) return;
    cfg.scenario = templateSel.value;
    cfg.apartment = el.querySelector<HTMLSelectElement>("#setup-apartment")!.value;
    cfg.brain = el.querySelector<HTMLSelectElement>("#setup-brain")!.value as Config["brain"];
    cfg.mode = el.querySelector<HTMLSelectElement>("#setup-mode")!.value as Config["mode"];
    cfg.guest = el.querySelector<HTMLSelectElement>("#setup-guestctl")!.value as Config["guest"];
    cfg.showMeters = el.querySelector<HTMLInputElement>("#setup-meters")!.checked;
    saveConfig(cfg);
    saveSetup({
      castIds: [...selection],
      guestName: el.querySelector<HTMLInputElement>("#setup-guest")!.value.trim(),
    });
    clearNewGameFlag();
    location.reload();
  };
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
