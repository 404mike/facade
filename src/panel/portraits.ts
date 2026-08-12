import type { AvatarRecipe } from "../types";
import { meterPolarity } from "../scenarios";

export type MeterPolarity = ReturnType<typeof meterPolarity>;
export { meterPolarity };

export interface PortraitProvider {
  /** a mounted element ~1:1 aspect; caller sizes via CSS */
  element(id: string): HTMLElement;
  /** meter 0..12 drives the expression (reaction shots) */
  setValue(id: string, value: number): void;
}

/**
 * M0 placeholder faces: a flat-vector face whose brows/mouth read the meter.
 * M1 replaces this with DiceBear Open Peeps (same interface).
 */
export class PlaceholderPortraits implements PortraitProvider {
  private nodes = new Map<string, { root: HTMLElement; brows: SVGGElement; mouth: SVGPathElement; polarity: MeterPolarity }>();

  register(id: string, recipe: AvatarRecipe, polarity: MeterPolarity): void {
    const root = document.createElement("div");
    root.className = "portrait";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("x", "0"); bg.setAttribute("y", "0");
    bg.setAttribute("width", "100"); bg.setAttribute("height", "100");
    bg.setAttribute("rx", "10");
    bg.setAttribute("fill", "#" + recipe.clothing);
    const face = document.createElementNS(ns, "circle");
    face.setAttribute("cx", "50"); face.setAttribute("cy", "52"); face.setAttribute("r", "30");
    face.setAttribute("fill", "#" + recipe.skin);
    const hair = document.createElementNS(ns, "path");
    hair.setAttribute("d", "M 20 52 A 30 30 0 0 1 80 52 L 80 40 A 30 22 0 0 0 20 40 Z");
    hair.setAttribute("fill", recipe.hairColor ?? "#241d16");

    const brows = document.createElementNS(ns, "g");
    for (const x of [38, 62]) {
      const b = document.createElementNS(ns, "rect");
      b.setAttribute("x", String(x - 7)); b.setAttribute("y", "40");
      b.setAttribute("width", "14"); b.setAttribute("height", "3.4");
      b.setAttribute("rx", "1.7");
      b.setAttribute("fill", "#241d16");
      b.setAttribute("data-side", x < 50 ? "l" : "r");
      brows.appendChild(b);
    }
    const eyes = document.createElementNS(ns, "g");
    for (const x of [38, 62]) {
      const e = document.createElementNS(ns, "circle");
      e.setAttribute("cx", String(x)); e.setAttribute("cy", "50"); e.setAttribute("r", "3.2");
      e.setAttribute("fill", "#241d16");
      eyes.appendChild(e);
    }
    const mouth = document.createElementNS(ns, "path");
    mouth.setAttribute("stroke", "#241d16");
    mouth.setAttribute("stroke-width", "3");
    mouth.setAttribute("stroke-linecap", "round");
    mouth.setAttribute("fill", "none");

    svg.append(bg, face, hair, brows, eyes, mouth);
    root.appendChild(svg);
    this.nodes.set(id, { root, brows, mouth, polarity });
    this.setValue(id, 0);
  }

  element(id: string): HTMLElement {
    return this.nodes.get(id)?.root ?? document.createElement("div");
  }

  setValue(id: string, value: number): void {
    const n = this.nodes.get(id);
    if (!n) return;
    // mood: -1 (dark) … +1 (open); hostile meters darken as they rise,
    // warm meters brighten as they rise
    const t = Math.max(0, Math.min(1, value / 12));
    const mood = n.polarity === "hostile" ? 0.25 - t * 1.25 : -0.15 + t * 1.15;

    const browAngle = mood < 0 ? -mood * 24 : -mood * 8;
    for (const b of Array.from(n.brows.children) as SVGRectElement[]) {
      const side = b.getAttribute("data-side");
      const cx = side === "l" ? 38 : 62;
      const angle = side === "l" ? browAngle : -browAngle;
      const lift = mood > 0.4 ? -2 : mood < -0.6 ? 1.5 : 0;
      b.setAttribute("transform", `rotate(${angle} ${cx} 41.5) translate(0 ${lift})`);
    }
    const curve = mood * 9; // + = smile
    const open = mood < -0.8 ? 6 : 0; // crisis: mouth opens
    const y = 66;
    if (open) {
      n.mouth.setAttribute("fill", "#241d16");
      n.mouth.setAttribute("d", `M 40 ${y} Q 50 ${y + open + 4} 60 ${y} Q 50 ${y + open + 10} 40 ${y} Z`);
    } else {
      n.mouth.setAttribute("fill", "none");
      n.mouth.setAttribute("d", `M 40 ${y + Math.max(0, -curve) / 2} Q 50 ${y + curve} 60 ${y + Math.max(0, -curve) / 2}`);
    }
  }
}
