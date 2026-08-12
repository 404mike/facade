import type { Furniture, Layout } from "../types";
import type { CharacterState, World } from "./world";
import { Token } from "./tokens";
import type { AvatarRecipe } from "../types";

const SVG = "http://www.w3.org/2000/svg";
const PALETTE = {
  wall: "#3A342C",
  wallLight: "#4A4238",
  floor: "#C8A272",
  paper: "#F4EFE4",
  accent: "#C77B2C",
  caption: "#F7EFA8",
};

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function furnitureNode(f: Furniture): SVGGElement {
  const g = el("g");
  const add = (n: SVGElement) => g.appendChild(n);
  const base = { x: f.x, y: f.y, width: f.w, height: f.h };
  switch (f.kind) {
    case "sofa": {
      add(el("rect", { ...base, rx: 10, fill: "#8a5a3b" }));
      add(el("rect", { x: f.x + 5, y: f.y + 12, width: f.w - 10, height: f.h - 17, rx: 7, fill: "#a06c48" }));
      add(el("line", { x1: f.x + f.w / 2, y1: f.y + 12, x2: f.x + f.w / 2, y2: f.y + f.h - 5, stroke: "#8a5a3b", "stroke-width": 2 }));
      break;
    }
    case "table":
      add(el("rect", { ...base, rx: 8, fill: "#6e4a2f" }));
      add(el("rect", { x: f.x + 4, y: f.y + 4, width: f.w - 8, height: f.h - 8, rx: 6, fill: "#7d5638" }));
      break;
    case "counter":
      add(el("rect", { ...base, rx: 3, fill: "#5c5148" }));
      add(el("rect", { x: f.x + 3, y: f.y + 3, width: f.w - 6, height: f.h - 6, rx: 2, fill: "#6d6156" }));
      break;
    case "bed": {
      add(el("rect", { ...base, rx: 6, fill: "#7a6a55" }));
      const pillow = f.vertical
        ? { x: f.x + 6, y: f.y + 6, width: f.w - 12, height: 24 }
        : { x: f.x + 6, y: f.y + 6, width: 24, height: f.h - 12 };
      add(el("rect", { ...pillow, rx: 5, fill: PALETTE.paper }));
      const blanket = f.vertical
        ? { x: f.x + 4, y: f.y + 38, width: f.w - 8, height: f.h - 42 }
        : { x: f.x + 38, y: f.y + 4, width: f.w - 42, height: f.h - 8 };
      add(el("rect", { ...blanket, rx: 5, fill: "#7E3B4C" }));
      break;
    }
    case "lamp": {
      const cx = f.x + f.w / 2;
      const cy = f.y + f.h / 2;
      add(el("circle", { cx, cy, r: 68, fill: "url(#lampGlow)" }));
      add(el("circle", { cx, cy, r: 8, fill: "#3a342c" }));
      add(el("circle", { cx, cy, r: 5.5, fill: PALETTE.caption }));
      break;
    }
    case "rug":
      add(el("rect", { ...base, rx: 14, fill: "rgba(244,239,228,.28)", stroke: "rgba(74,66,56,.35)", "stroke-width": 2, "stroke-dasharray": "6 5" }));
      break;
    case "plant": {
      const cx = f.x + f.w / 2;
      const cy = f.y + f.h / 2;
      add(el("circle", { cx, cy, r: f.w / 2, fill: "#4f6b3a" }));
      add(el("circle", { cx: cx - 6, cy: cy - 5, r: f.w / 3.2, fill: "#5d7d44" }));
      add(el("circle", { cx: cx + 6, cy: cy + 4, r: f.w / 3.5, fill: "#43592f" }));
      break;
    }
    case "shelf":
      add(el("rect", { ...base, rx: 2, fill: "#5a4630" }));
      for (let i = 1; i < 4; i++) {
        if (f.vertical) add(el("line", { x1: f.x + 2, y1: f.y + (f.h / 4) * i, x2: f.x + f.w - 2, y2: f.y + (f.h / 4) * i, stroke: "#3d2f1f", "stroke-width": 2 }));
        else add(el("line", { x1: f.x + (f.w / 4) * i, y1: f.y + 2, x2: f.x + (f.w / 4) * i, y2: f.y + f.h - 2, stroke: "#3d2f1f", "stroke-width": 2 }));
      }
      break;
    case "chair":
      add(el("rect", { ...base, rx: 8, fill: "#6e4a2f" }));
      add(el("rect", { x: f.x + 4, y: f.y + 4, width: f.w - 8, height: f.h - 8, rx: 6, fill: "#84603f" }));
      break;
    case "painting":
      add(el("rect", { x: f.x - 2, y: f.y - 2, width: f.w + 4, height: f.h + 4, fill: PALETTE.accent }));
      add(el("rect", { ...base, fill: PALETTE.paper }));
      break;
    case "boxes":
      add(el("rect", { x: f.x, y: f.y + 8, width: f.w * 0.62, height: f.h - 8, rx: 2, fill: "#a3763f" }));
      add(el("rect", { x: f.x + f.w * 0.34, y: f.y, width: f.w * 0.6, height: f.h * 0.72, rx: 2, fill: "#b58449" }));
      add(el("line", { x1: f.x + f.w * 0.34, y1: f.y + f.h * 0.36, x2: f.x + f.w * 0.94, y2: f.y + f.h * 0.36, stroke: "#8a5a2a", "stroke-width": 3 }));
      break;
    case "amp":
      add(el("rect", { ...base, rx: 4, fill: "#26211c" }));
      add(el("rect", { x: f.x + 5, y: f.y + 10, width: f.w - 10, height: f.h - 15, rx: 2, fill: "#3d362e" }));
      add(el("circle", { cx: f.x + 10, cy: f.y + 6, r: 2.2, fill: PALETTE.caption }));
      add(el("circle", { cx: f.x + 18, cy: f.y + 6, r: 2.2, fill: PALETTE.caption }));
      break;
    default:
      add(el("rect", { ...base, fill: "#6e6156" }));
  }
  if (f.label) {
    g.appendChild(
      el("text", {
        x: f.x + f.w / 2, y: f.y + f.h + 13, "text-anchor": "middle",
        "font-size": 10.5, fill: "rgba(58,52,44,.85)", "font-style": "italic",
        class: "furniture-label",
      }, f.label),
    );
  }
  return g;
}

export class WorldRenderer {
  readonly svg: SVGSVGElement;
  private tokens = new Map<string, Token>();
  private roomLabels: SVGTextElement[] = [];

  constructor(
    container: HTMLElement,
    layout: Layout,
    avatars: Map<string, AvatarRecipe>,
  ) {
    this.svg = el("svg", {
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      preserveAspectRatio: "xMidYMid meet",
    });
    container.appendChild(this.svg);

    const defs = el("defs");
    const grad = el("radialGradient", { id: "lampGlow" });
    grad.append(
      el("stop", { offset: "0%", "stop-color": "rgba(247,239,168,.5)" }),
      el("stop", { offset: "60%", "stop-color": "rgba(247,239,168,.18)" }),
      el("stop", { offset: "100%", "stop-color": "rgba(247,239,168,0)" }),
    );
    defs.appendChild(grad);
    this.svg.appendChild(defs);

    // walls fill the frame; rooms are punched-in floors
    this.svg.appendChild(el("rect", { x: 0, y: 0, width: layout.width, height: layout.height, fill: PALETTE.wall, rx: 8 }));
    for (const r of layout.rooms) {
      this.svg.appendChild(el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill: r.floor ?? PALETTE.floor }));
      this.svg.appendChild(el("rect", {
        x: r.x + 1.5, y: r.y + 1.5, width: r.w - 3, height: r.h - 3,
        fill: "none", stroke: "rgba(58,52,44,.35)", "stroke-width": 3,
      }));
    }
    // doors punch through the walls with the floor colour
    for (const d of layout.doors) {
      this.svg.appendChild(el("rect", { x: d.x, y: d.y, width: d.w, height: d.h, fill: "#d9bd8d", rx: 3 }));
    }
    const furnitureLayer = el("g");
    for (const f of layout.furniture) furnitureLayer.appendChild(furnitureNode(f));
    this.svg.appendChild(furnitureLayer);

    for (const r of layout.rooms) {
      const label = el("text", {
        x: r.x + 12, y: r.y + 22, "font-size": 13, fill: "rgba(58,52,44,.75)",
        "font-weight": 700, "letter-spacing": "1.5", class: "room-label",
      }, r.name.toUpperCase());
      this.svg.appendChild(label);
      this.roomLabels.push(label);
    }

    const tokenLayer = el("g");
    this.svg.appendChild(tokenLayer);
    for (const [id, recipe] of avatars) {
      const token = new Token(recipe, id === "player");
      this.tokens.set(id, token);
      tokenLayer.appendChild(token.root);
    }
  }

  token(id: string): Token | undefined {
    return this.tokens.get(id);
  }

  update(world: World, t: number): void {
    for (const [id, token] of this.tokens) {
      const c = world.characters.get(id) as CharacterState;
      if (c) token.update(c, t);
    }
  }
}
