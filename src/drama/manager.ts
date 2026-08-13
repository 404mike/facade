import type { Beat, BrainResult, CastMember, DramaEvent, EarshotState, Reply, Scenario, Vibes } from "../types";
import { Bus } from "../bus";
import { archetypes, meterPolarity } from "../scenarios";
import { evaluateBeat } from "./beats";
import { BrainError, type BrainTurn, type DramaBrain } from "./brain";
import { buildGuestPrompt, buildSystemPrompt, camelKey, turnMeterKeys } from "./prompt";
import { valenceOf } from "./valence";
import { meterPolarity as polarityOf } from "../scenarios";

/** responsive mode's guaranteed answer when a brain returns no usable line */
const RESPONSIVE_FALLBACK = {
  hostile: {
    positive: { line: "Well — someone came ready to enjoy themselves. Good.", emotion: "hostly" },
    negative: { line: "Say that again. Slowly.", emotion: "needled" },
    neutral: { line: "Go on. You have my attention.", emotion: "level" },
  },
  warm: {
    positive: { line: "Careful — I might actually start enjoying this party.", emotion: "warming" },
    negative: { line: "That's a bit much, even for tonight.", emotion: "bruised" },
    neutral: { line: "Mm. I'm listening.", emotion: "level" },
  },
} as const;

const RECOVERY_LINES = [
  "The moment curdles; the conversation finds its feet again.",
  "Somewhere a cork squeaks. Everyone pretends that was the interruption.",
  "A beat. The kind estate agents call 'characterful'.",
];

const HISTORY_LIMIT = 20; // ~10 exchanges (§4)

/**
 * The drama manager (§3): plain code, no rendering. Holds meters, the beat
 * table, conversation history; builds prompts, applies deltas, fires beats.
 */
export class DramaManager {
  readonly bus = new Bus<{ event: DramaEvent }>();
  readonly meters: Record<string, number> = {}; // castId → value
  tension: number;
  ended = false;
  busy = false;
  /** "drama" = authored gating; "responsive" = always answer, match the guest's tone */
  mode: "drama" | "responsive" = "drama";
  /** user-authored director's notes, injected into every prompt */
  vibes: Vibes = { cast: {} };

  private history: { role: "user" | "assistant"; content: string }[] = [];
  private fired = new Set<string>();
  private recoveryIdx = 0;
  /** cast currently walking with the guest (drama-owned view of its own emissions) */
  private following = new Set<string>();
  private lastInitiative?: "banter" | "approach";

  constructor(
    private scenario: Scenario,
    private brain: DramaBrain,
    private getEarshot: () => EarshotState,
    /** whether `castId` can hear the player right now, at talking volume */
    private hears: (castId: string) => boolean,
    /** plays a reply (typewriter etc.); resolves when done */
    private perform: (reply: Reply) => Promise<void>,
  ) {
    for (const c of scenario.cast) this.meters[c.id] = c.meter.start;
    this.tension = scenario.tension.start;
  }

  setBrain(brain: DramaBrain): void {
    this.brain = brain;
  }

  get brainLabel(): string {
    return this.brain.label;
  }

  start(): void {
    this.emit({ kind: "caption", text: this.scenario.captions.open });
    this.emitMeters();
  }

  private emit(event: DramaEvent): void {
    this.bus.emit("event", event);
  }

  private emitMeters(): void {
    this.emit({ kind: "meters", values: { ...this.meters }, tension: this.tension });
  }

  async submit(rawLine: string, whisper: boolean): Promise<void> {
    const line = rawLine.trim();
    if (!line || this.busy || this.ended) return;

    const earshot = this.getEarshot();
    const speakers = whisper ? earshot.whisperHearers : earshot.hearers;
    if (!speakers.length) {
      this.emit({
        kind: "caption",
        text: whisper
          ? "You whisper to the empty air. Get closer if you want an audience."
          : "Nobody is near enough to hear you.",
      });
      return;
    }

    this.busy = true;
    this.emit({ kind: "busy", busy: true });

    const responsive = this.mode === "responsive";
    const system = buildSystemPrompt(
      this.scenario,
      { meters: this.meters, tension: this.tension },
      earshot,
      whisper,
      [...this.following],
      responsive,
      undefined,
      this.vibes,
    );
    const userContent = `${this.scenario.player.name} (in the ${earshot.playerRoom}${whisper ? ", whispering" : ""}): "${line}"`;
    const turn: BrainTurn = {
      system,
      messages: [...this.history, { role: "user", content: userContent }],
      meterKeys: turnMeterKeys(this.scenario, speakers),
      speakers,
      rooms: this.scenario.layout.rooms.map((r) => ({ id: r.id, name: r.name })),
      following: [...this.following],
      responsive,
    };

    let result: BrainResult;
    try {
      result = await this.brain.respond(turn);
    } catch (err) {
      const reason = err instanceof BrainError ? err.message : String(err);
      console.warn("brain failure:", reason);
      this.emit({
        kind: "caption",
        text: `${RECOVERY_LINES[this.recoveryIdx++ % RECOVERY_LINES.length]} (${reason})`,
      });
      this.busy = false;
      this.emit({ kind: "busy", busy: false });
      return;
    }

    // history is a readable transcript (§4: last ~10 exchanges) — JSON blobs
    // here starved the model of context and it showed in play
    this.pushHistory(userContent, result);

    // responsive mode guarantees an answer even when the model returns none
    if (responsive && !result.replies.length && speakers.length) {
      const cast = this.scenario.cast.find((c) => c.id === speakers[0]);
      if (cast) {
        const fallback =
          RESPONSIVE_FALLBACK[polarityOf(cast.meter.name)][valenceOf(line)];
        result.replies.push({ speaker: cast.id, ...fallback });
      }
    }

    try {
      await this.performTurn(result, speakers, whisper);
    } finally {
      this.busy = false;
      this.emit({ kind: "busy", busy: false });
    }
  }

  private async performTurn(
    result: BrainResult,
    speakers: string[],
    whisper: boolean,
    initiated?: "banter" | "approach",
  ): Promise<void> {
    this.applyDeltas(result.meters);
    this.emitMeters();

    if (!result.replies.length && !initiated) {
      // the model moved the meters but gave no usable line — play it as a beat
      const loudest = this.scenario.cast.find((c) => speakers.includes(c.id));
      this.emit({
        kind: "caption",
        text: loudest
          ? `${loudest.name} lets it hang in the air.`
          : "The line lands on silence.",
      });
    }

    let muffledCaptionShown = false;
    for (const r of result.replies) {
      const cast = this.scenario.cast.find((c) => c.id === r.speaker);
      if (!cast) continue;
      // NPC-initiated lines are overheard only if the player is in earshot
      const muffled = !!initiated && !this.getEarshot().hearers.includes(r.speaker);
      if (muffled && !muffledCaptionShown) {
        muffledCaptionShown = true;
        const where = this.getEarshot().rooms[r.speaker] ?? "next room";
        this.emit({ kind: "caption", text: `Muffled voices from the ${where.toLowerCase()}.` });
      }
      const hostile = meterPolarity(cast.meter.name) === "hostile";
      const shout =
        ["angry", "furious", "volcanic", "shouting", "raging", "livid"].includes(r.emotion) ||
        (hostile && this.meters[r.speaker] >= 9);
      // persuaded movement starts as the line lands
      if (r.move === "guest") {
        this.following.add(r.speaker);
        this.emit({ kind: "behaviour", actor: r.speaker, effect: "follow" });
      } else if (r.move === "stay") {
        this.following.delete(r.speaker);
        this.emit({ kind: "behaviour", actor: r.speaker, effect: "stop" });
      } else if (r.move) {
        this.following.delete(r.speaker);
        this.emit({ kind: "behaviour", actor: r.speaker, effect: "goto-room", room: r.move });
        const room = this.scenario.layout.rooms.find((x) => x.id === r.move);
        if (room) {
          this.emit({ kind: "caption", text: `${cast.name} makes for the ${room.name.toLowerCase()}.` });
        }
      }
      await this.perform({
        speaker: r.speaker,
        line: r.line,
        emotion: r.emotion,
        whisper: whisper && !shout,
        shout,
        muffled,
        banter: initiated === "banter",
      });
    }

    this.evaluateBeats();
  }

  /**
   * NPC initiative: during a lull the drama moves WITHOUT the guest —
   * either the cast talk to each other (banter) or one of them seeks the
   * guest out and opens on them directly (approach). Fired by the idle
   * timer, never by the player.
   * @returns whether an exchange actually happened
   */
  async initiative(): Promise<boolean> {
    if (this.busy || this.ended) return false;
    const cast = this.scenario.cast;
    if (!cast.length) return false;
    const earshot = this.getEarshot();

    // banter wants two NPCs sharing a room — with a bigger cast, the pair
    // whose meters run hottest has the most to say to each other
    let pair: [CastMember, CastMember] | undefined;
    let best = -Infinity;
    for (let i = 0; i < cast.length; i++) {
      for (let j = i + 1; j < cast.length; j++) {
        if (earshot.rooms[cast[i].id] !== earshot.rooms[cast[j].id]) continue;
        const heat = this.meters[cast[i].id] + this.meters[cast[j].id] + Math.random() * 2;
        if (heat > best) {
          best = heat;
          pair = [cast[i], cast[j]];
        }
      }
    }

    // alternate so the guest keeps getting drawn in
    if (pair && this.lastInitiative === "approach") {
      this.lastInitiative = "banter";
      return this.banterTurn(pair[0].id, pair[1].id, earshot);
    }
    this.lastInitiative = "approach";
    return this.approachTurn(this.pickApproacher());
  }

  /** whoever's meter is running hottest has the most reason to corner you */
  private pickApproacher(): CastMember {
    const scored = this.scenario.cast.map((c) => ({
      c,
      score: this.meters[c.id] + Math.random() * 3,
    }));
    scored.sort((x, y) => y.score - x.score);
    return scored[0].c;
  }

  private async banterTurn(aId: string, bId: string, earshot: EarshotState): Promise<boolean> {
    const a = this.scenario.cast.find((c) => c.id === aId)!;
    const b = this.scenario.cast.find((c) => c.id === bId)!;
    const room = earshot.rooms[aId];

    this.busy = true;
    this.emit({ kind: "busy", busy: true });
    const participants = [aId, bId];
    const bothHeard = participants.every((id) => earshot.hearers.includes(id));
    const system = buildSystemPrompt(
      this.scenario,
      { meters: this.meters, tension: this.tension },
      earshot,
      false,
      [...this.following],
      false,
      { kind: "banter", participants, room },
      this.vibes,
    );
    const marker = `(A lull. ${a.name} and ${b.name} are together in the ${room}; the guest is in the ${earshot.playerRoom} and ${bothHeard ? "can overhear them" : "cannot hear them"}. They talk to each other.)`;
    const turn: BrainTurn = {
      system,
      messages: [...this.history, { role: "user", content: marker }],
      meterKeys: turnMeterKeys(this.scenario, participants),
      speakers: participants,
      rooms: this.scenario.layout.rooms.map((r) => ({ id: r.id, name: r.name })),
      following: [...this.following],
      responsive: false,
      initiative: "banter",
    };
    return this.runInitiativeTurn(turn, marker, "banter");
  }

  private async approachTurn(actor: CastMember): Promise<boolean> {
    this.busy = true;
    this.emit({ kind: "busy", busy: true });

    // stage 1: get within talking distance of the guest
    const walked = !this.hears(actor.id);
    if (walked) {
      this.emit({ kind: "caption", text: `${actor.name} comes looking for you.` });
      this.emit({ kind: "behaviour", actor: actor.id, effect: "follow" });
      this.following.add(actor.id);
      const reached = await waitFor(() => this.hears(actor.id) || this.ended, 9000);
      if (!reached || this.ended) {
        // couldn't corner the guest — drift off, try again later
        this.emit({ kind: "behaviour", actor: actor.id, effect: "stop" });
        this.following.delete(actor.id);
        this.busy = false;
        this.emit({ kind: "busy", busy: false });
        return false;
      }
    }

    // stage 2: open on the guest
    const earshot = this.getEarshot();
    const speakers = earshot.hearers.length ? earshot.hearers : [actor.id];
    const system = buildSystemPrompt(
      this.scenario,
      { meters: this.meters, tension: this.tension },
      earshot,
      false,
      [...this.following],
      false,
      { kind: "approach", actor: actor.id },
      this.vibes,
    );
    const marker = `(A lull. ${actor.name} ${walked ? "crosses the flat to the guest" : "turns to the guest"} and takes the initiative.)`;
    const turn: BrainTurn = {
      system,
      messages: [...this.history, { role: "user", content: marker }],
      meterKeys: turnMeterKeys(this.scenario, speakers),
      speakers,
      rooms: this.scenario.layout.rooms.map((r) => ({ id: r.id, name: r.name })),
      following: [...this.following],
      responsive: false,
      initiative: "approach",
      initiativeActor: actor.id,
    };
    const fired = await this.runInitiativeTurn(turn, marker, "approach");
    // having said their piece, they stand with you (not glued to you) —
    // unless the model sent them somewhere itself
    if (this.following.has(actor.id)) {
      this.emit({ kind: "behaviour", actor: actor.id, effect: "stop" });
      this.following.delete(actor.id);
    }
    return fired;
  }

  /**
   * Watch mode: ask the brain for THE GUEST's next action — a line, and
   * optionally a room to drift to first. The caller walks the guest and
   * then feeds the line through submit(), so the normal pipeline (earshot,
   * replies, meters, beats) runs unchanged.
   */
  async guestAct(): Promise<{ line: string; room?: string } | undefined> {
    if (this.busy || this.ended) return undefined;
    const earshot = this.getEarshot();
    const system = buildGuestPrompt(
      this.scenario,
      { meters: this.meters, tension: this.tension },
      earshot,
      this.vibes,
    );
    const turn: BrainTurn = {
      system,
      messages: [
        ...this.history,
        {
          role: "user",
          content:
            "(The evening continues. As the guest: your next line, and optionally a room to drift to first.)",
        },
      ],
      meterKeys: turnMeterKeys(this.scenario, []),
      speakers: ["player"],
      rooms: this.scenario.layout.rooms.map((r) => ({ id: r.id, name: r.name })),
      following: [],
      responsive: false,
      initiative: "guest",
    };

    this.busy = true;
    this.emit({ kind: "busy", busy: true });
    let result: BrainResult;
    try {
      result = await this.brain.respond(turn);
    } catch (err) {
      console.warn("guest brain failure:", err);
      return undefined;
    } finally {
      this.busy = false;
      this.emit({ kind: "busy", busy: false });
    }
    const r = result.replies.find((x) => x.speaker === "player");
    if (!r) return undefined;
    const room = r.move && r.move !== "guest" && r.move !== "stay" ? r.move : undefined;
    return { line: r.line, room };
  }

  private async runInitiativeTurn(
    turn: BrainTurn,
    marker: string,
    kind: "banter" | "approach",
  ): Promise<boolean> {
    let result: BrainResult;
    try {
      result = await this.brain.respond(turn);
    } catch (err) {
      // ambient turns fail silently — the lull just continues
      console.warn(`${kind} brain failure:`, err);
      this.busy = false;
      this.emit({ kind: "busy", busy: false });
      return false;
    }

    this.pushHistory(marker, result);

    try {
      await this.performTurn(result, turn.speakers, false, kind);
    } finally {
      this.busy = false;
      this.emit({ kind: "busy", busy: false });
    }
    return true;
  }

  /** the record of the exchange the model sees next turn — plain dialogue */
  private pushHistory(userContent: string, result: BrainResult): void {
    const spoken = result.replies
      .map((r) => {
        const cast = this.scenario.cast.find((c) => c.id === r.speaker);
        const move =
          r.move === "guest"
            ? " — and goes along with the guest"
            : r.move === "stay"
              ? " — and stays where they are"
              : r.move
                ? ` — and heads for the ${r.move}`
                : "";
        return `${cast?.name ?? r.speaker} (${r.emotion}): "${r.line}"${move}`;
      })
      .join("\n");
    this.history.push(
      { role: "user", content: userContent },
      { role: "assistant", content: spoken || "(neither of them rises to it)" },
    );
    if (this.history.length > HISTORY_LIMIT) {
      this.history = this.history.slice(-HISTORY_LIMIT);
    }
  }

  private applyDeltas(deltas: Record<string, number>): void {
    for (const [key, d] of Object.entries(deltas)) {
      if (!d) continue;
      if (key === "tension") {
        this.tension = clamp(this.tension + d);
        continue;
      }
      const cast = this.scenario.cast.find((c) => camelKey(c.id, c.meter.name) === key);
      if (!cast) continue;
      const arch = archetypes[cast.archetype];
      const rate = d > 0 ? (arch?.riseRate ?? 1) : (arch?.fallRate ?? 1);
      this.meters[cast.id] = clamp(this.meters[cast.id] + d * rate);
    }
  }

  private evaluateBeats(): void {
    const ctx = {
      value: (path: string): number => {
        if (path === "tension") return this.tension;
        const [castId, meterName] = path.split(".");
        const cast = this.scenario.cast.find((c) => c.id === castId);
        if (!cast || cast.meter.name !== meterName) return NaN;
        return this.meters[castId];
      },
      earshot: (castId: string) => this.hears(castId),
    };

    for (const beat of this.scenario.beats) {
      if (this.fired.has(beat.id) || this.ended) continue;
      // director's notes may rewrite when a beat fires
      const when = this.vibes.beats?.[beat.id]?.trim() || beat.when;
      if (!evaluateBeat(when, ctx)) continue;
      this.fired.add(beat.id);
      this.fireBeat(beat);
      if (this.ended) break;
    }
  }

  private fireBeat(beat: Beat): void {
    if (beat.sfx) this.emit({ kind: "sfx", text: beat.sfx });
    switch (beat.type) {
      case "ending":
        this.ended = true;
        this.emit({
          kind: "ending",
          title: beat.title ?? "The End",
          caption: beat.caption ?? "",
        });
        break;
      case "behaviour":
        if (beat.actor && beat.effect) {
          if (beat.effect === "approach-player") this.following.add(beat.actor);
          else this.following.delete(beat.actor);
          this.emit({
            kind: "behaviour",
            actor: beat.actor,
            effect: beat.effect,
            target: beat.target,
            room: beat.room,
          });
        }
        if (beat.caption) this.emit({ kind: "caption", text: beat.caption });
        break;
      case "caption":
        if (beat.caption) this.emit({ kind: "caption", text: beat.caption });
        break;
    }
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(12, v));
}

function waitFor(cond: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (cond()) {
        clearInterval(iv);
        resolve(true);
      } else if (Date.now() - t0 > timeoutMs) {
        clearInterval(iv);
        resolve(false);
      }
    }, 200);
  });
}
