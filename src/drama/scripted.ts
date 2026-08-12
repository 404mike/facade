import type { BrainResult, Scenario } from "../types";
import type { BrainTurn, DramaBrain } from "./brain";
import { camelKey } from "./prompt";

/**
 * Deterministic offline brain — a dev/test fallback so the full loop (meters,
 * beats, endings) runs with no API or local model. Not part of the decided
 * stack; AnthropicBrain/OllamaBrain are the real performers.
 */

type MeterKind = "hostile" | "warm";

interface CastInfo {
  id: string;
  name: string;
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

const PROVOKE = /\b(pathetic|ridiculous|shut up|liar|lying|fake|fraud|joke|hate|awful|divorce|leave (him|her)|bully|controlling|tacky|cheap|selfish|coward|boring|failure|mess)\b/i;
const WARM = /\b(how are you|are you (ok|okay|all ?right)|tell me|i'm listening|listening|understand|sounds hard|must be hard|talk to me|what do you want|honestly|between us|trust|it's ok|go on|really\?)\b/i;
const FLATTER = /\b(lovely|beautiful|brilliant|impressive|amazing|great (taste|job|career)|stunning|well done|proud|genius)\b/i;
const SORE = /\b(flat|toast|band|move|moving|boxes|lease|saturday|after|wedding|painting|margate|sea)\b/i;

export class ScriptedBrain implements DramaBrain {
  readonly label = "Scripted (offline demo)";
  private cast: CastInfo[];
  private counter = 0;

  constructor(scenario: Scenario) {
    this.cast = scenario.cast.map((c) => {
      const kind: MeterKind = ["aggression", "fraying", "temper"].includes(c.meter.name)
        ? "hostile"
        : "warm";
      const lineSet =
        kind === "hostile"
          ? HOSTILE_LINES[c.archetype] ?? HOSTILE_LINES.controlling
          : WARM_LINES[c.archetype] ?? WARM_LINES.guarded;
      return {
        id: c.id,
        name: c.name,
        key: camelKey(c.id, c.meter.name),
        kind,
        lines: lineSet,
        emotions: EMOTIONS[kind],
      };
    });
  }

  async respond(turn: BrainTurn): Promise<BrainResult> {
    await new Promise((r) => setTimeout(r, 350)); // pretend to think
    const line = turn.messages[turn.messages.length - 1]?.content ?? "";
    const audible = this.cast.filter((c) => turn.speakers.includes(c.id));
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
    primary ??= audible[0];
    if (!primary) return { replies: [], meters };

    // read the band from the *system prompt's* stated value + our delta
    const stated = new RegExp(`\\(${primary.key}\\) is now (\\d+)`).exec(turn.system);
    const value = (stated ? parseInt(stated[1], 10) : 3) + (meters[primary.key] ?? 0);
    const band = value >= 10 ? "crisis" : value >= 7 ? "high" : value >= 4 ? "mid" : "low";
    const pool = primary.lines[band];
    const replies = [
      {
        speaker: primary.id,
        line: pool[this.counter++ % pool.length],
        emotion: primary.emotions[band],
      },
    ];

    const other = audible.find((c) => c !== primary);
    if (other && (provoked || warm) && Math.abs(meters[primary.key] ?? 0) >= 2) {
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
