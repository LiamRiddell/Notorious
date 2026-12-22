/**
 * @module
 * The core commands a card's own control runs as the person's (`CardActions.runApp`): getting the
 * update and restoring a trashed document from a placeholder. The core answers; a refusal is said
 * as the notice and nothing is thrown, so a control never leaves the screen as it was without a
 * word. Getting the update shows the app as the core answers after.
 */
import { APP_SNAPSHOT } from "@notorious/protocol";
import { unknownValue } from "@notorious/validation";
import type { Bridge } from "./bridge.ts";
import type { CardAppCommand } from "./blocks/shared/cardActions.ts";
import { sayUpdateRefusal } from "./linkOpening.ts";
import { sayRefusal } from "./navigation.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * Runs `command` with `input` through `bridge`, saying a refusal as the notice. An input that is
 * no object runs as an empty one.
 */
export function runAppCommand(bridge: Bridge, command: CardAppCommand, input: unknown): void {
  const object = typeof input === "object" && input !== null ? { ...input } : {};
  const done = command === "app.update.install"
    ? bridge.command(command, object, APP_SNAPSHOT).then((app) =>
      useAppStore.getState().setApp(app)
    )
    : bridge.command(command, object, unknownValue()).then(() => {});
  // Getting the update opens a page in the browser: if that cannot be done the notice offers the
  // address (ADR-0676).
  void done.catch(command === "app.update.install" ? sayUpdateRefusal : sayRefusal);
}
