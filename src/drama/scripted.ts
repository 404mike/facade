import type { BrainResult, Scenario } from "../types";
import type { BrainTurn, DramaBrain } from "./brain";
import { camelKey } from "./prompt";
import { meterPolarity } from "../scenarios";
import { PROVOKE, WARM, FLATTER, SORE, valenceOf } from "./valence";

/**
 * Deterministic offline brain — a dev/test fallback so the full loop (meters,
 * beats, endings) runs with no API or local model. Not part of the decided
 * stack; AnthropicBrain/OllamaBrain are the real performers.
 */

type MeterKind = "hostile" | "warm";

interface CastInfo {
  id: string;
  name: string;
  archetype: string;
  key: string;
  kind: MeterKind;
  lines: Record<"low" | "mid" | "high" | "crisis", string[]>;
  emotions: Record<"low" | "mid" | "high" | "crisis", string>;
}

const HOSTILE_LINES: Record<string, CastInfo["lines"]> = {
  controlling: {
    low: [
      "Glad you made it. You'll notice the light — I specified the windows myself.",
      "Grace, top-ups. So — you've seen the reclaimed flooring?",
    ],
    mid: [
      "That's one way to see it. People with taste usually see it the other way.",
      "Funny. You were always funny at other people's expense.",
    ],
    high: [
      "No, do go on. Everyone's an expert on my marriage tonight, apparently.",
      "Careful. You're a guest in my flat, not a referee.",
    ],
    crisis: [
      "Right. RIGHT. Since we're all being so refreshingly honest—",
      "Say that again. Slowly. I want Grace to hear exactly how you say it.",
    ],
  },
  brittle: {
    low: [
      "There's a spreadsheet for the boxes but nobody's read it. That's fine. It's fine.",
      "I did little napkins. You have to mark these things properly, don't you?",
    ],
    mid: [
      "Ha! Yes. Well. Saturday's all organised, so there's no point being weird about it.",
      "Could everyone please stop saying 'last' like that? It's just a Tuesday thing.",
    ],
    high: [
      "I am COMPLETELY relaxed. This is me relaxed. Why is everyone looking?",
      "Ten years, and he labels one box 'misc'. MISC, though?",
    ],
    crisis: [
      "Don't. Don't do the kind voice. The kind voice is how things get broken.",
      "Everything is packed and labelled and FINE—",
    ],
  },
};

const WARM_LINES: Record<string, CastInfo["lines"]> = {
  guarded: {
    low: [
      "Wine? It's the good stuff tonight. Apparently we're celebrating.",
      "Mm. He does love a tour.",
    ],
    mid: [
      "You're the first person to ask me that all year, you know.",
      "It's a lovely flat. That's rather the problem, isn't it.",
    ],
    high: [
      "Can I say something I'm not supposed to say at parties?",
      "I used to paint. Actual paintings. Now I choose taps.",
    ],
    crisis: [
      "All right. The truth, then — quickly, while it's just us.",
      "I never wanted any of it. Not the flat. You knew, didn't you.",
    ],
  },
  "free-spirit": {
    low: [
      "Mate! Grab a glass, we're toasting the damp patch. It's been like family.",
      "Ten years in this place. The walls owe me rent, honestly.",
    ],
    mid: [
      "You always could get me talking. Dangerous skill, that.",
      "Between us — Saturday's going to be weirder than Mel's spreadsheet thinks.",
    ],
    high: [
      "Okay. Okay okay okay. There's a thing I haven't said out loud yet.",
      "You know when a joke stops being a joke halfway through? Bit like that.",
    ],
    crisis: [
      "Right, while she's out of the room — I need to tell someone or I'll combust.",
      "I did a thing. A deposit-shaped thing. By the sea.",
    ],
  },
};

const EMOTIONS: Record<MeterKind, CastInfo["emotions"]> = {
  hostile: { low: "hostly", mid: "needled", high: "simmering", crisis: "furious" },
  warm: { low: "wry", mid: "thawing", high: "confiding", crisis: "raw" },
};

const INVITE = /\b(follow me|come with|with me|join me|come along|come on|shall we|let's go|come see|show you|lead the way|this way)\b/i;
const STAY = /\b(stay here|wait here|stay put|don'?t follow|leave me|give (me|us) a (minute|moment)|stay there)\b/i;

/** initiative questions per archetype — always end with the ball in the guest's court */
const APPROACH_LINES: Record<string, string[]> = {
  controlling: [
    "You've got taste — so settle it honestly: the flat. Triumph, yes?",
    "Quick ruling from our guest: the toast — before pudding or after?",
    "You know her better than anyone here. What do I get her that says 'I listen'?",
  ],
  guarded: [
    "Can I ask you something while he's mid-tour? Why do you think we really bought this place?",
    "You've been watching us all evening. What have you spotted? Honestly.",
    "Tell me something true. Anything. It's been wall-to-wall upholstery talk tonight.",
  ],
  "free-spirit": [
    "Right, you're the referee: coast or city — where do you actually land?",
    "Be honest with me. When the band split, whose fault did it look like from the outside?",
    "Ten years in one flat and itchy feet. What would you do — stay or go?",
  ],
  brittle: [
    "You'd tell me if tonight was awful, wouldn't you? Rate it. Out of ten.",
    "Do people change, do you think? Or do they just move flats? Quick answer.",
    "You saw the spreadsheet. Is it too much? Be kind, but be honest.",
  ],
  reckless: [
    "Dare you to say the thing everyone's thinking. Go on — what is it?",
    "If you had to bet on how tonight ends, where's your money?",
  ],
};

/** watch mode: the offline guest is a professional pot-stirrer */
const GUEST_LINES = [
  "So how long has that been going on, then?",
  "Be honest, both of you — is tonight a celebration or a ceasefire?",
  "I heard there's a toast coming. Should I be sitting down for it?",
  "Someone's gone very quiet. What am I missing?",
  "Come on then — tell me the story neither of you ever tells.",
  "Lovely glassware. Which of you chose it, and who lost that argument?",
];

const COMING_LINES: Record<MeterKind, string> = {
  hostile: "Fine — after you. I give the tours here, though.",
  warm: "…All right. Go on then, lead the way.",
};
const STAY_LINES: Record<MeterKind, string> = {
  hostile: "I'll hold the fort. Someone has to host.",
  warm: "I'll be right here.",
};
const REFUSE_LINES: Record<MeterKind, string> = {
  hostile: "I'm not going anywhere. This is my party.",
  warm: "Mm. I think I'll stay by the wine, if it's all the same.",
};

export class ScriptedBrain implements DramaBrain {
  readonly label = "Scripted (offline demo)";
  private cast: CastInfo[];
  private counter = 0;
  private rooms: { id: string; name: string }[];

  constructor(scenario: Scenario) {
    this.rooms = scenario.layout.rooms.map((r) => ({ id: r.id, name: r.name }));
    this.cast = scenario.cast.map((c) => {
      const kind: MeterKind = meterPolarity(c.meter.name);
      const lineSet =
        kind === "hostile"
          ? HOSTILE_LINES[c.archetype] ?? HOSTILE_LINES.controlling
          : WARM_LINES[c.archetype] ?? WARM_LINES.guarded;
      return {
        id: c.id,
        name: c.name,
        archetype: c.archetype,
        key: camelKey(c.id, c.meter.name),
        kind,
        lines: lineSet,
        emotions: EMOTIONS[kind],
      };
    });
  }

  private roomInLine(line: string): string | undefined {
    const lower = line.toLowerCase();
    return this.rooms.find((r) => lower.includes(r.name.toLowerCase()))?.id;
  }

  async respond(turn: BrainTurn): Promise<BrainResult> {
    await new Promise((r) => setTimeout(r, 350)); // pretend to think
    const annotated = turn.messages[turn.messages.length - 1]?.content ?? "";
    // only the quoted guest line — the annotation names the player's room,
    // which must not trigger keyword/room matching
    const line = /"([\s\S]*)"\s*$/.exec(annotated)?.[1] ?? annotated;
    const audible = this.cast.filter((c) => turn.speakers.includes(c.id));

    if (turn.initiative === "guest") {
      const line = GUEST_LINES[this.counter++ % GUEST_LINES.length];
      // head for wherever the prompt last placed one of the cast, so the
      // offline guest talks to people rather than to empty rooms
      let room: string | undefined;
      if (this.counter % 2 === 0) {
        const seen = /- \w+ is in the ([A-Za-z' ]+?)(?: and|\.)/.exec(turn.system);
        room = seen
          ? this.rooms.find((r) => r.name.toLowerCase() === seen[1].trim().toLowerCase())?.id
          : undefined;
      }
      return {
        replies: [{ speaker: "player", line, emotion: "curious", ...(room ? { move: room } : {}) }],
        meters: {},
      };
    }

    if (turn.initiative === "approach") {
      const actor =
        this.cast.find((c) => c.id === turn.initiativeActor) ?? audible[0] ?? this.cast[0];
      const pool = APPROACH_LINES[actor.archetype] ?? APPROACH_LINES.controlling;
      return {
        replies: [
          {
            speaker: actor.id,
            line: pool[this.counter++ % pool.length],
            emotion: "probing",
          },
        ],
        meters: {},
      };
    }

    if (turn.initiative === "banter") {
      // a lull: the cast trade band-appropriate lines with each other
      const replies = audible.map((c, i) => {
        const stated = new RegExp(`\\(${c.key}\\) is now (\\d+)`).exec(turn.system);
        const v = stated ? parseInt(stated[1], 10) : 3;
        const band = v >= 10 ? "crisis" : v >= 7 ? "high" : v >= 4 ? "mid" : "low";
        return {
          speaker: c.id,
          line: c.lines[band][(this.counter + i) % c.lines[band].length],
          emotion: c.emotions[band],
        };
      });
      this.counter++;
      const banterMeters: Record<string, number> = {};
      // their private needling slowly heats the room
      if (this.counter % 2 === 0 && turn.meterKeys.includes("tension")) banterMeters.tension = 1;
      return { replies, meters: banterMeters };
    }

    const meters: Record<string, number> = {};
    const bump = (k: string, d: number) => {
      if (!turn.meterKeys.includes(k)) return;
      meters[k] = Math.max(-2, Math.min(2, (meters[k] ?? 0) + d));
    };

    const provoked = PROVOKE.test(line);
    const warm = WARM.test(line);
    const flatter = FLATTER.test(line);
    const sore = SORE.test(line);

    let primary: CastInfo | undefined;
    for (const c of audible) {
      const named = new RegExp(`\\b${c.name}\\b`, "i").test(line);
      if (c.kind === "hostile") {
        if (provoked) {
          bump(c.key, named ? 2 : 2);
          bump("tension", 1);
          primary ??= c;
        } else if (flatter) {
          bump(c.key, -1);
          primary ??= c;
        } else if (sore) {
          bump(c.key, 1);
          bump("tension", 1);
        }
      } else {
        const counterpart = this.cast.find((o) => o.kind === "hostile");
        const counterpartHears = counterpart ? turn.speakers.includes(counterpart.id) : false;
        if (warm) {
          bump(c.key, counterpartHears ? 1 : 2);
          if (!counterpartHears) primary = c;
          primary ??= c;
        } else if (provoked && named) {
          bump(c.key, -1);
        }
      }
      if (named) primary = c;
    }
    if (sore) bump("tension", 1);
    // nobody triggered: rotate the floor so the third voice gets turns too
    primary ??= audible[this.counter % Math.max(1, audible.length)];
    if (!primary) return { replies: [], meters };

    // read the band from the *system prompt's* stated value + our delta
    const stated = new RegExp(`\\(${primary.key}\\) is now (\\d+)`).exec(turn.system);
    const value = (stated ? parseInt(stated[1], 10) : 3) + (meters[primary.key] ?? 0);
    const band = value >= 10 ? "crisis" : value >= 7 ? "high" : value >= 4 ? "mid" : "low";
    const pool = primary.lines[band];
    const replies: { speaker: string; line: string; emotion: string; move?: string }[] = [
      {
        speaker: primary.id,
        line: pool[this.counter++ % pool.length],
        emotion: primary.emotions[band],
      },
    ];

    // invitations: willing characters come along (or head to a named room)
    if (STAY.test(line)) {
      // "wait here" is aimed at whoever is walking with the guest
      const follower = audible.find((c) => turn.following.includes(c.id));
      const target = follower ?? primary;
      replies[0] = { speaker: target.id, line: STAY_LINES[target.kind], emotion: "level", move: "stay" };
    } else if (INVITE.test(line) || this.roomInLine(line)) {
      const willing = primary.kind === "warm" ? value >= 2 : value <= 4 || value >= 7;
      const room = this.roomInLine(line);
      replies[0] = willing
        ? { speaker: primary.id, line: COMING_LINES[primary.kind], emotion: "game", move: room ?? "guest" }
        : { speaker: primary.id, line: REFUSE_LINES[primary.kind], emotion: "flat" };
    }

    const others = audible.filter((c) => c !== primary);
    if (turn.responsive) {
      // responsive mode: EVERYONE in earshot answers, matching the guest's tone
      const v = valenceOf(line);
      const bandFor = (kind: MeterKind): "low" | "mid" | "high" =>
        kind === "hostile"
          ? v === "negative" ? "high" : v === "positive" ? "low" : "mid"
          : v === "negative" ? "low" : v === "positive" ? "high" : "mid";
      if (!replies[0].move) {
        const band2 = bandFor(primary.kind);
        replies[0] = {
          ...replies[0],
          line: primary.lines[band2][this.counter % primary.lines[band2].length],
          emotion: primary.emotions[band2],
        };
      }
      others.forEach((other, i) => {
        const band2 = bandFor(other.kind);
        replies.push({
          speaker: other.id,
          line: other.lines[band2][(this.counter + 1 + i) % other.lines[band2].length],
          emotion: other.emotions[band2],
        });
      });
    } else if (others.length && (provoked || warm) && Math.abs(meters[primary.key] ?? 0) >= 2) {
      // a line that lands hard draws a reaction — rotate who rises to it
      const other = others[this.counter % others.length];
      const otherStated = new RegExp(`\\(${other.key}\\) is now (\\d+)`).exec(turn.system);
      const otherVal = otherStated ? parseInt(otherStated[1], 10) : 3;
      const otherBand = otherVal >= 10 ? "crisis" : otherVal >= 7 ? "high" : otherVal >= 4 ? "mid" : "low";
      replies.push({
        speaker: other.id,
        line: other.lines[otherBand][(this.counter + 1) % other.lines[otherBand].length],
        emotion: other.emotions[otherBand],
      });
    }
    return { replies, meters };
  }
}
