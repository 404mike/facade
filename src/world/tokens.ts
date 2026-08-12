import type { AvatarRecipe, Pose } from "../types";
import type { CharacterState } from "./world";

const SVG = "http://www.w3.org/2000/svg";

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/**
 * Top-down character model (§6): shoulder ellipse + head circle + nose-tip
 * facing triangle + two hands + feet peeking mid-stride. Drawn facing +x,
 * rotated to the character's facing. Walk = scale-bob + counter-swing.
 */
export class Token {
  readonly root: SVGGElement;
  private body: SVGGElement;
  private feet: [SVGEllipseElement, SVGEllipseElement];
  private handsLayer: SVGGElement;
  private speech: SVGGElement;
  private speechText: SVGTextElement;
  private ring?: SVGCircleElement;
  private pose: Pose = "neutral";
  private recipe: AvatarRecipe;
  private idle = Math.random() * Math.PI * 2;

  constructor(recipe: AvatarRecipe, isPlayer: boolean) {
    this.recipe = recipe;
    this.root = el("g", { class: "token" });

    this.root.appendChild(
      el("ellipse", { cx: 0, cy: 6, rx: 16, ry: 10, fill: "rgba(30,24,16,.25)" }),
    );

    if (isPlayer) {
      this.ring = el("circle", {
        cx: 0, cy: 0, r: 19, fill: "none",
        stroke: "#F7EFA8", "stroke-width": 2.5, opacity: 0.9,
      });
      this.root.appendChild(this.ring);
    }

    this.body = el("g");
    this.root.appendChild(this.body);

    const skin = "#" + recipe.skin;
    const top = "#" + recipe.clothing;
    const hair = recipe.hairColor ?? "#241d16";

    const f1 = el("ellipse", { cx: -4, cy: -7, rx: 4, ry: 3, fill: "#241d16" });
    const f2 = el("ellipse", { cx: -4, cy: 7, rx: 4, ry: 3, fill: "#241d16" });
    this.feet = [f1, f2];
    this.body.append(f1, f2);

    this.handsLayer = el("g");
    this.body.appendChild(this.handsLayer);

    // shoulders: wide across the facing axis
    this.body.appendChild(el("ellipse", { cx: 0, cy: 0, rx: 11, ry: 17, fill: top }));
    this.body.appendChild(
      el("ellipse", { cx: -1.5, cy: 0, rx: 9.5, ry: 15, fill: "rgba(255,255,255,.08)" }),
    );

    // hair behind head, head, nose
    const hairKind = recipe.hair ?? "short";
    if (hairKind !== "bald") {
      if (hairKind === "long") {
        this.body.appendChild(el("ellipse", { cx: -4, cy: 0, rx: 11, ry: 13, fill: hair }));
      } else {
        this.body.appendChild(el("circle", { cx: -2.5, cy: 0, r: 9.5, fill: hair }));
      }
      if (hairKind === "bun") {
        this.body.appendChild(el("circle", { cx: -13, cy: 0, r: 4.5, fill: hair }));
      }
    }
    this.body.appendChild(el("circle", { cx: 0, cy: 0, r: 9, fill: skin }));
    if (hairKind !== "bald") {
      // fringe cap so the hair reads from above
      this.body.appendChild(
        el("path", {
          d: "M -9 0 A 9 9 0 0 1 -1 -8.9 L -1 8.9 A 9 9 0 0 1 -9 0 Z",
          fill: hair,
          opacity: 0.95,
          transform: "translate(-1.5 0)",
        }),
      );
    }
    this.body.appendChild(el("path", { d: "M 13 0 L 8 -3.5 L 8 3.5 Z", fill: skin }));

    this.setPose("neutral", true);

    // screen-space speech indicator ("…" while speaking; faded when muffled)
    this.speech = el("g", { class: "speech", opacity: 0 });
    const bubble = el("rect", {
      x: -16, y: -46, width: 32, height: 20, rx: 9,
      fill: "#F4EFE4", stroke: "#4A4238", "stroke-width": 1.5,
    });
    const tail = el("path", {
      d: "M -2 -27 L 4 -27 L 0 -20 Z",
      fill: "#F4EFE4", stroke: "none",
    });
    this.speechText = el("text", {
      x: 0, y: -31, "text-anchor": "middle",
      "font-size": 13, "font-weight": 700, fill: "#4A4238",
    });
    this.speechText.textContent = "…";
    this.speech.append(bubble, tail, this.speechText);
    this.root.appendChild(this.speech);
  }

  setPose(pose: Pose, force = false): void {
    if (pose === this.pose && !force) return;
    this.pose = pose;
    const skin = "#" + this.recipe.skin;
    this.handsLayer.innerHTML = "";
    const hand = (x: number, y: number, r = 3.8) =>
      this.handsLayer.appendChild(el("circle", { cx: x, cy: y, r, fill: skin }));
    switch (pose) {
      case "carryingDrink":
        hand(1, -15);
        hand(10, 6);
        this.handsLayer.appendChild(
          el("circle", { cx: 12.5, cy: 6, r: 3, fill: "#7E3B4C", stroke: "#F4EFE4", "stroke-width": 1 }),
        );
        break;
      case "pointing":
        this.handsLayer.appendChild(
          el("rect", { x: 6, y: 4, width: 13, height: 3.6, rx: 1.8, fill: skin }),
        );
        hand(19, 5.8, 3.2);
        hand(1, -15);
        break;
      case "armsCrossed":
        this.handsLayer.appendChild(
          el("rect", { x: 6.5, y: -8, width: 4.5, height: 16, rx: 2.2, fill: skin, transform: "rotate(12)" }),
        );
        hand(8.5, -4);
        hand(8.5, 4);
        break;
      case "handsOnHips":
        hand(-1, -19);
        hand(-1, 19);
        break;
      default:
        hand(1, -15);
        hand(1, 15);
    }
  }

  showSpeech(state: "none" | "speaking" | "muffled"): void {
    this.speech.setAttribute("opacity", state === "none" ? "0" : "1");
    this.speechText.textContent = "…";
    this.speech.setAttribute("class", state === "muffled" ? "speech muffled" : "speech");
  }

  update(c: CharacterState, t: number): void {
    this.root.setAttribute("transform", `translate(${c.x.toFixed(1)} ${c.y.toFixed(1)})`);
    const deg = (c.facing * 180) / Math.PI;
    let bob = 1 + Math.sin(t * 1.4 + this.idle) * 0.015;
    let swing = 0;
    if (c.moving) {
      bob = 1 + Math.sin(c.walkPhase * 2) * 0.055;
      swing = Math.sin(c.walkPhase) * 5;
      const stride = Math.sin(c.walkPhase) * 4.5;
      this.feet[0].setAttribute("transform", `translate(${stride} 0)`);
      this.feet[1].setAttribute("transform", `translate(${-stride} 0)`);
    } else {
      this.feet[0].setAttribute("transform", "translate(0 0)");
      this.feet[1].setAttribute("transform", "translate(0 0)");
    }
    this.body.setAttribute("transform", `rotate(${(deg + swing).toFixed(1)}) scale(${bob.toFixed(3)} ${bob.toFixed(3)})`);
  }
}
