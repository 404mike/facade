import type { Scenario } from "./types";
import { meterPolarity } from "./scenarios";

/**
 * "How to win": the honest version. No score — authored endings you steer
 * toward. The overlay teaches the controls, the two flavours of ending
 * (a scene vs a truth), and per-guest field notes derived from tonight's
 * ACTUAL beat table — including who has to be out of earshot — without
 * giving away thresholds.
 */
export function initHelp(scenario: Scenario): { open(): void; isOpen(): boolean } {
  const el = document.getElementById("help")!;

  function fieldNote(castId: string, meterName: string): string {
    const mine = scenario.beats.filter(
      (b) => b.type === "ending" && b.when.includes(`${castId}.`),
    );
    const polarity = meterPolarity(meterName);
    if (polarity === "hostile") {
      return mine.length
        ? "Dangerous when it tops out — soothe it, or stoke it if you came for the scene."
        : "Dangerous when it runs high. Nothing ends on it tonight, but the room feels it.";
    }
    const privacy = mine.map((b) => /!\s*earshot\(\s*([a-zA-Z0-9_-]+)\s*\)/.exec(b.when)?.[1]).find(Boolean);
    if (privacy) {
      const other = scenario.cast.find((c) => c.id === privacy)?.name ?? privacy;
      return `Warms to real attention. Fill it to the brim away from ${esc(other)} and you'll hear the truth.`;
    }
    return mine.length
      ? "Warms to real attention. Top it out and something honest happens."
      : "Warms to real attention. No curtain hangs on it tonight — but trust opens doors.";
  }

  function render(): void {
    const endings = scenario.beats.filter((b) => b.type === "ending").length;
    const notes = scenario.cast
      .map(
        (c) => `<div class="help-note">
          <span class="help-name">${esc(c.name)}</span>
          <span class="setup-meter ${meterPolarity(c.meter.name)}">runs on ${esc(c.meter.name)}</span>
          <div class="help-note-line">${fieldNote(c.id, c.meter.name)}</div>
        </div>`,
      )
      .join("");
    el.innerHTML = `
      <div class="help-card">
        <h1>How to be a good guest</h1>
        <p class="setup-sub">There's no score. There are consequences.</p>

        <div class="help-cols">
          <div>
            <h2>The controls</h2>
            <ul class="help-list">
              <li><b>WASD / arrows</b> — walk. Distance is real: people only hear you up close, and walls do their job.</li>
              <li><b>Enter</b> — say something; <b>Esc</b> gets you back on your feet.</li>
              <li><b>🤫 whisper</b> — only someone standing right with you hears it.</li>
              <li><b>Invite people along</b> — "come see the terrace" works on the willing. So does asking for a minute alone.</li>
              <li>The meters are the stage manager's view. Turn them off in ⚙ and read faces instead.</li>
            </ul>
          </div>
          <div>
            <h2>How evenings end</h2>
            <p>Every ending is authored — tonight can end <b>${endings}</b> way${endings === 1 ? "" : "s"}. Broadly two flavours: a <b>scene</b>, when someone's danger tops out in company; or a <b>truth</b>, when someone's trust fills up while the wrong ears are out of range. Let the whole room simmer unattended and the evening will end itself.</p>
            <p><b>So is it winnable?</b> If you want a win: end the evening on a truth, not broken glass. Notice what each person runs on. Feed it or starve it. And master the essential move — <b>get someone alone</b>: walk them to a quiet room, ask the other one for a minute, whisper the question you actually came to ask.</p>
          </div>
        </div>

        <details class="help-notes" open>
          <summary>Field notes on tonight's guests — spoilers of a sort</summary>
          ${notes}
        </details>

        <div class="setup-actions">
          <button id="help-close">Back to the evening</button>
        </div>
      </div>
    `;
    el.querySelector<HTMLButtonElement>("#help-close")!.onclick = close;
  }

  function open(): void {
    render();
    el.classList.remove("hidden");
  }
  function close(): void {
    el.classList.add("hidden");
  }
  const isOpen = (): boolean => !el.classList.contains("hidden");

  el.addEventListener("pointerdown", (e) => {
    if (e.target === el) close(); // click the dark backdrop to dismiss
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) close();
  });

  return { open, isOpen };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
