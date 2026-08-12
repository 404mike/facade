/** Shared keyword read of the guest's line — used by the scripted brain and
 * by responsive mode's guaranteed-answer fallback. */

export const PROVOKE = /\b(pathetic|ridiculous|shut up|liar|lying|fake|fraud|joke|hate|awful|divorce|leave (him|her)|bully|controlling|tacky|cheap|selfish|coward|boring|failure|mess|stupid|idiot|useless|embarrassing)\b/i;
export const WARM = /\b(how are you|are you (ok|okay|all ?right)|tell me|i'm listening|listening|understand|sounds hard|must be hard|talk to me|what do you want|honestly|between us|trust|it's ok|go on|really\?|love|great to see|missed you|glad)\b/i;
export const FLATTER = /\b(lovely|beautiful|brilliant|impressive|amazing|great (taste|job|career)|stunning|well done|proud|genius|wonderful|fantastic)\b/i;
export const SORE = /\b(flat|toast|band|move|moving|boxes|lease|saturday|after|wedding|painting|margate|sea)\b/i;

export type Valence = "positive" | "negative" | "neutral";

export function valenceOf(line: string): Valence {
  if (PROVOKE.test(line)) return "negative";
  if (WARM.test(line) || FLATTER.test(line)) return "positive";
  return "neutral";
}
