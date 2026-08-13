/**
 * Tiny safe evaluator for beat conditions from scenario JSON, e.g.
 *   "trip.aggression >= 10"
 *   "grace.openness >= 10 && !earshot(trip)"
 * Grammar: or := and ('||' and)* ; and := unary ('&&' unary)* ;
 * unary := '!' unary | primary ; primary := comparison | '(' or ')' | earshot(id)
 */

export interface BeatContext {
  value(path: string): number; // "trip.aggression" | "tension"
  earshot(castId: string): boolean;
}

type Tok =
  | { t: "num"; v: number }
  | { t: "ident"; v: string }
  | { t: "op"; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const ops = ["&&", "||", ">=", "<=", "==", "!=", ">", "<", "!", "(", ")"];
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const op = ops.find((o) => src.startsWith(o, i));
    if (op) { out.push({ t: "op", v: op }); i += op.length; continue; }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: "num", v: parseFloat(src.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[a-zA-Z0-9_.]/.test(src[j])) j++;
      out.push({ t: "ident", v: src.slice(i, j) });
      i = j;
      continue;
    }
    throw new Error(`beat expression: unexpected '${ch}'`);
  }
  return out;
}

export function evaluateBeat(expr: string, ctx: BeatContext): boolean {
  try {
    return evaluateBeatStrict(expr, ctx);
  } catch (err) {
    console.warn(err);
    return false;
  }
}

/**
 * The identifiers a scenario actually has, for editor-side validation:
 * meter paths like "trip.aggression" (plus "tension") and earshot() cast ids.
 */
export interface BeatVocabulary {
  paths: Set<string>;
  cast: Set<string>;
}

/**
 * Syntax-check an expression for the beat editor; returns the problem, or
 * null if the expression is sound. Blank means "use the scenario default"
 * and is always fine. With a vocabulary, unknown meters/cast are errors too
 * (at play time they'd just evaluate to NaN/false, silently).
 */
export function validateBeatExpression(expr: string, vocab?: BeatVocabulary): string | null {
  if (!expr.trim()) return null;
  const ctx: BeatContext = {
    value: (path) => {
      if (vocab && !vocab.paths.has(path)) throw new Error(`unknown meter "${path}"`);
      return 0;
    },
    earshot: (castId) => {
      if (vocab && !vocab.cast.has(castId)) throw new Error(`unknown cast id "${castId}"`);
      return false;
    },
  };
  try {
    evaluateBeatStrict(expr, ctx);
    return null;
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).replace(/^beat expression: /, "");
  }
}

function evaluateBeatStrict(expr: string, ctx: BeatContext): boolean {
  const toks = lex(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (v?: string): Tok => {
    const tok = toks[pos++];
    if (!tok || (v !== undefined && !(tok.t === "op" && tok.v === v))) {
      throw new Error(`beat expression: expected ${v ?? "token"} in "${expr}"`);
    }
    return tok;
  };

  function primary(): boolean {
    const tok = peek();
    if (tok?.t === "op" && tok.v === "(") {
      eat("(");
      const v = or();
      eat(")");
      return v;
    }
    if (tok?.t === "op" && tok.v === "!") {
      eat("!");
      return !primary();
    }
    if (tok?.t === "ident") {
      pos++;
      const next = peek();
      if (next?.t === "op" && next.v === "(") {
        if (tok.v !== "earshot") throw new Error(`beat expression: unknown fn ${tok.v}`);
        eat("(");
        const arg = eat() as Tok;
        if (arg.t !== "ident") throw new Error("earshot() wants a cast id");
        eat(")");
        return ctx.earshot(arg.v);
      }
      // comparison: ident op number
      const opTok = eat() as Tok;
      if (opTok.t !== "op") throw new Error(`beat expression: expected comparison after ${tok.v}`);
      const numTok = eat() as Tok;
      if (numTok.t !== "num") throw new Error("beat expression: expected number");
      const left = ctx.value(tok.v);
      const right = numTok.v;
      switch (opTok.v) {
        case ">=": return left >= right;
        case "<=": return left <= right;
        case ">": return left > right;
        case "<": return left < right;
        case "==": return left === right;
        case "!=": return left !== right;
        default: throw new Error(`beat expression: bad operator ${opTok.v}`);
      }
    }
    throw new Error(`beat expression: unexpected token in "${expr}"`);
  }

  function and(): boolean {
    let v = primary();
    while (peek()?.t === "op" && peek().v === "&&") {
      eat("&&");
      const rhs = primary();
      v = v && rhs;
    }
    return v;
  }

  function or(): boolean {
    let v = and();
    while (peek()?.t === "op" && peek().v === "||") {
      eat("||");
      const rhs = and();
      v = v || rhs;
    }
    return v;
  }

  const result = or();
  if (pos < toks.length) throw new Error(`beat expression: unexpected "${toks[pos].v}" after the expression`);
  return result;
}
