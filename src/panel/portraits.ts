import { createAvatar } from "@dicebear/core";
import { openPeeps } from "@dicebear/collection";
import type { AvatarRecipe } from "../types";
import { meterPolarity } from "../scenarios";

export type MeterPolarity = ReturnType<typeof meterPolarity> | "static";
export { meterPolarity };

export interface PortraitProvider {
  /** a mounted element ~1:1 aspect; caller sizes via CSS */
  element(id: string): HTMLElement;
  /** meter 0..12 drives the expression (reaction shots) */
  setValue(id: string, value: number): void;
}

/**
 * M1: DiceBear Open Peeps portraits. Expression comes from an ordered
 * face-part sequence indexed by the meter value, with a 300ms crossfade.
 * Valid part names are read from openPeeps.schema at runtime — versions
 * drift, so nothing is trusted from the scenario JSON without a check.
 */

function schemaEnum(prop: string): string[] {
  const p = (openPeeps.schema.properties as Record<string, unknown> | undefined)?.[prop] as
    | { items?: { enum?: unknown[] } }
    | undefined;
  return (p?.items?.enum ?? []).filter((v): v is string => typeof v === "string");
}

const FACES = schemaEnum("face");
const HEADS = schemaEnum("head");
const FACIAL_HAIR = schemaEnum("facialHair");

/** desired sequences low→high, filtered to what this DiceBear version ships */
function sequence(polarity: MeterPolarity): string[] {
  const want =
    polarity === "hostile"
      ? ["smile", "calm", "serious", "solemn", "suspicious", "contempt", "concerned", "veryAngry", "rage"]
      : polarity === "warm"
        ? ["suspicious", "solemn", "calm", "smile", "explaining", "smileBig", "awe"]
        : ["calm"];
  const have = want.filter((f) => FACES.includes(f));
  if (have.length) return have;
  console.warn(`openPeeps.schema has none of the wanted faces for ${polarity}; using defaults`);
  return FACES.length ? [FACES[0]] : ["calm"];
}

interface Entry {
  root: HTMLElement;
  recipe: AvatarRecipe;
  seq: string[];
  idx: number;
  cache: Map<number, string>;
}

export class DiceBearPortraits implements PortraitProvider {
  private entries = new Map<string, Entry>();

  register(id: string, recipe: AvatarRecipe, polarity: MeterPolarity): void {
    const root = document.createElement("div");
    root.className = "portrait crossfade";
    const entry: Entry = { root, recipe, seq: sequence(polarity), idx: -1, cache: new Map() };
    this.entries.set(id, entry);
    this.applyExpression(entry, 0, true);
  }

  element(id: string): HTMLElement {
    return this.entries.get(id)?.root ?? document.createElement("div");
  }

  setValue(id: string, value: number): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const t = Math.max(0, Math.min(1, value / 12));
    this.applyExpression(entry, Math.round(t * (entry.seq.length - 1)));
  }

  private svgFor(entry: Entry, idx: number): string {
    const cached = entry.cache.get(idx);
    if (cached) return cached;
    const r = entry.recipe;
    const head = HEADS.includes(r.head) ? [r.head] : undefined;
    if (!head) console.warn(`avatar head "${r.head}" not in this openPeeps version`);
    const facialHair = r.facialHair && FACIAL_HAIR.includes(r.facialHair) ? [r.facialHair] : undefined;
    const hex = /^[a-fA-F0-9]{6}$/;
    // part names are validated against openPeeps.schema at runtime, so the
    // compile-time literal unions are cast away here
    const options: Record<string, unknown> = {
      seed: `facade-${entry.recipe.head}-${entry.recipe.skin}`,
      size: 128,
      face: [entry.seq[idx]],
      ...(head ? { head } : {}),
      ...(facialHair ? { facialHair, facialHairProbability: 100 } : { facialHairProbability: 0 }),
      ...(hex.test(r.skin) ? { skinColor: [r.skin] } : {}),
      ...(hex.test(r.clothing) ? { clothingColor: [r.clothing] } : {}),
      accessoriesProbability: r.accessories ? 100 : 0,
      maskProbability: 0,
    };
    const svg = createAvatar(openPeeps, options as Parameters<typeof createAvatar>[1]).toString();
    entry.cache.set(idx, svg);
    return svg;
  }

  private applyExpression(entry: Entry, idx: number, immediate = false): void {
    if (idx === entry.idx) return;
    entry.idx = idx;
    const layer = document.createElement("div");
    layer.className = "portrait-layer";
    layer.innerHTML = this.svgFor(entry, idx);
    if (immediate) {
      entry.root.innerHTML = "";
      layer.style.opacity = "1";
      entry.root.appendChild(layer);
      return;
    }
    layer.style.opacity = "0";
    entry.root.appendChild(layer);
    requestAnimationFrame(() => {
      layer.style.opacity = "1";
    });
    const old = Array.from(entry.root.children).slice(0, -1) as HTMLElement[];
    window.setTimeout(() => old.forEach((n) => n.remove()), 340);
  }
}
