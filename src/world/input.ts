import type { World } from "./world";

/** WASD/arrow movement; ignored while the say-box has focus. */
export function bindMovement(world: World, isTyping: () => boolean): void {
  const keymap: Record<string, "up" | "down" | "left" | "right"> = {
    KeyW: "up", ArrowUp: "up",
    KeyS: "down", ArrowDown: "down",
    KeyA: "left", ArrowLeft: "left",
    KeyD: "right", ArrowRight: "right",
  };
  window.addEventListener("keydown", (e) => {
    const dir = keymap[e.code];
    if (!dir || isTyping()) return;
    e.preventDefault();
    world.setInput({ [dir]: true });
  });
  window.addEventListener("keyup", (e) => {
    const dir = keymap[e.code];
    if (!dir) return;
    world.setInput({ [dir]: false });
  });
  window.addEventListener("blur", () => world.clearInput());
}
