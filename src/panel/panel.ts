import type { EarshotState, Reply, Scenario } from "../types";
import { archetypes } from "../scenarios";
import { meterPolarity, type PortraitProvider } from "./portraits";

/**
 * Portrait panel (§3): knows nothing about space. Docked portraits for
 * speaker + listeners, status words, streaming comic bubbles, meters UI.
 */
export class Panel {
  private cards = new Map<string, { root: HTMLElement; status: HTMLElement; slot: HTMLElement }>();
  private bubbleArea: HTMLElement;
  private speakerName: HTMLElement;
  private speakerSlot: HTMLElement;
  private meterRows = new Map<string, { fill: HTMLElement; num: HTMLElement }>();
  private metersBox: HTMLElement;
  private brainBadge: HTMLElement;
  private currentSpeaker = "";
  private typing?: HTMLElement;

  constructor(
    container: HTMLElement,
    private scenario: Scenario,
    private portraits: PortraitProvider,
  ) {
    container.innerHTML = "";

    this.brainBadge = div("brain-badge");
    container.appendChild(this.brainBadge);

    const speakerCard = div("speaker-card");
    this.speakerSlot = div("speaker-portrait");
    this.speakerName = div("speaker-name");
    speakerCard.append(this.speakerSlot, this.speakerName);
    this.bubbleArea = div("bubble-area");
    const speakerRow = div("speaker-row");
    speakerRow.append(speakerCard, this.bubbleArea);
    container.appendChild(speakerRow);

    const dock = div("dock");
    for (const c of scenario.cast) {
      const card = div("dock-card");
      card.dataset.id = c.id;
      const slot = div("dock-portrait");
      slot.appendChild(portraits.element(c.id));
      const name = div("dock-name");
      name.textContent = c.name;
      const status = div("dock-status");
      card.append(slot, name, status);
      dock.appendChild(card);
      this.cards.set(c.id, { root: card, status, slot });
    }
    const you = div("dock-card you");
    const youSlot = div("dock-portrait");
    youSlot.appendChild(portraits.element("player"));
    const youName = div("dock-name");
    youName.textContent = "you";
    const youStatus = div("dock-status");
    youStatus.textContent = "the guest";
    you.append(youSlot, youName, youStatus);
    dock.appendChild(you);
    container.appendChild(dock);

    this.metersBox = div("meters");
    for (const c of scenario.cast) {
      this.metersBox.appendChild(this.meterRow(c.id, `${c.name} · ${c.meter.name}`, meterPolarity(c.meter.name)));
    }
    this.metersBox.appendChild(this.meterRow("tension", "tension", "tension"));
    container.appendChild(this.metersBox);

    this.showIdleSpeaker();
  }

  setBrainLabel(label: string): void {
    this.brainBadge.textContent = `brain: ${label}`;
  }

  setMetersVisible(visible: boolean): void {
    this.metersBox.classList.toggle("hidden", !visible);
  }

  private meterRow(id: string, label: string, flavor: string): HTMLElement {
    const row = div("meter-row");
    const name = div("meter-label");
    name.textContent = label;
    const track = div("meter-track");
    const fill = div(`meter-fill ${flavor}`);
    track.appendChild(fill);
    const num = div("meter-num");
    row.append(name, track, num);
    this.meterRows.set(id, { fill, num });
    return row;
  }

  /** reaction shots: listener faces + status words track the meters */
  setMeters(values: Record<string, number>, tension: number): void {
    for (const c of this.scenario.cast) {
      const v = values[c.id] ?? 0;
      this.portraits.setValue(c.id, v);
      const row = this.meterRows.get(c.id);
      if (row) {
        row.fill.style.width = `${Math.min(100, (v / 12) * 100)}%`;
        row.num.textContent = String(Math.round(v));
      }
      const words = archetypes[c.archetype]?.statusWords ?? [];
      const idx = Math.min(words.length - 1, Math.floor(v / 2));
      const card = this.cards.get(c.id);
      if (card && words.length) card.status.textContent = words[idx];
    }
    const t = this.meterRows.get("tension");
    if (t) {
      t.fill.style.width = `${Math.min(100, (tension / 12) * 100)}%`;
      t.num.textContent = String(Math.round(tension));
    }
  }

  /** earshot controls docking: grey out who can't hear you (§6) */
  setEarshot(earshot: EarshotState, whisperMode: boolean): void {
    const hearing = new Set(whisperMode ? earshot.whisperHearers : earshot.hearers);
    for (const [id, card] of this.cards) {
      card.root.classList.toggle("out-of-earshot", !hearing.has(id));
    }
  }

  setBusy(busy: boolean): void {
    if (busy) {
      if (!this.typing) {
        this.typing = div("bubble typing");
        this.typing.innerHTML = "<span></span><span></span><span></span>";
        this.bubbleArea.appendChild(this.typing);
        this.bubbleArea.scrollTop = this.bubbleArea.scrollHeight;
      }
    } else {
      this.typing?.remove();
      this.typing = undefined;
    }
  }

  private showIdleSpeaker(): void {
    this.speakerSlot.innerHTML = "";
    this.speakerName.textContent = this.scenario.title;
    this.speakerName.classList.add("idle");
  }

  private promoteSpeaker(castId: string): void {
    if (this.currentSpeaker === castId) return;
    this.currentSpeaker = castId;
    const cast = this.scenario.cast.find((c) => c.id === castId);
    this.speakerSlot.innerHTML = "";
    // the dock keeps its card; the big slot borrows the portrait element
    const el = this.portraits.element(castId);
    const dockCard = this.cards.get(castId);
    if (dockCard) dockCard.slot.classList.add("borrowed");
    this.speakerSlot.appendChild(el);
    this.speakerName.textContent = cast?.name ?? castId;
    this.speakerName.classList.remove("idle");
    // return other borrowed portraits to their dock cards
    for (const [id, card] of this.cards) {
      if (id !== castId && card.slot.classList.contains("borrowed")) {
        card.slot.classList.remove("borrowed");
        card.slot.appendChild(this.portraits.element(id));
      }
    }
  }

  /** stream one reply into a comic bubble; resolves when fully typed */
  async speak(reply: Reply): Promise<void> {
    this.setBusy(false);
    this.promoteSpeaker(reply.speaker);
    const cast = this.scenario.cast.find((c) => c.id === reply.speaker);
    const bubble = div(
      "bubble" + (reply.whisper ? " whisper" : "") + (reply.shout ? " shout" : ""),
    );
    const who = document.createElement("b");
    who.textContent = cast?.name ?? reply.speaker;
    const text = document.createElement("span");
    bubble.append(who, text);
    this.appendBubble(bubble);

    const line = reply.line;
    const cps = reply.shout ? 11 : 15; // ms per char
    for (let i = 0; i <= line.length; i++) {
      text.textContent = line.slice(0, i);
      this.bubbleArea.scrollTop = this.bubbleArea.scrollHeight;
      await sleep(cps);
    }
    await sleep(280);
  }

  addPlayerBubble(line: string, whisper: boolean): void {
    const bubble = div("bubble mine" + (whisper ? " whisper" : ""));
    bubble.textContent = line;
    this.appendBubble(bubble);
  }

  private appendBubble(bubble: HTMLElement): void {
    this.bubbleArea.appendChild(bubble);
    while (this.bubbleArea.children.length > 14) {
      this.bubbleArea.firstElementChild?.remove();
    }
    this.bubbleArea.scrollTop = this.bubbleArea.scrollHeight;
  }
}

function div(cls: string): HTMLElement {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
