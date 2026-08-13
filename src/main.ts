import "./styles.css";
import { needsNewGame } from "./config";
import { showSetupScreen } from "./setup";

/**
 * Entry gate: a fresh visit (or an explicit "new evening") gets the setup
 * screen — cast, flat, brain — and reloads into the game; otherwise the
 * game module boots straight away with whatever was chosen last time.
 */
if (needsNewGame()) {
  showSetupScreen();
} else {
  void import("./game");
}
