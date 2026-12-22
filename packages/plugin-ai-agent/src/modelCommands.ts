/**
 * @module
 * How the model menu runs the commands that change what the app says: choosing the agent's model
 * (`app.agent.model.set`), a favorite (`app.model.favorite`) and a refreshed list
 * (`app.provider.refresh`). The core answers each of them with the app as it now is and sends no
 * event of its own, so the page must show that answer: one that is read and dropped leaves the chip
 * on the old model after a choice (#3852). The answer is read against the app snapshot, which the
 * board's route and the window's port both accept.
 */
import { type AppSnapshot, BridgeError } from "@notorious/app/plugin";
import { APP_SNAPSHOT } from "@notorious/protocol";
import type { Schema } from "@notorious/validation";

/**
 * The way to the core this reads through: a bridge's `command`, narrowed to the app snapshot.
 */
export interface AppRoute {
  command(
    name: string,
    input: Readonly<Record<string, unknown>>,
    answer: Schema<AppSnapshot>,
  ): Promise<AppSnapshot>;
}

/**
 * Runs `name` through `route` and hands the app the core answered with to `show`. Rejects with the
 * core's reason when it refuses or does not answer, and shows nothing then; a null route is a
 * request the app cannot send now.
 */
export async function runAppCommand(
  route: AppRoute | null,
  show: (app: AppSnapshot) => void,
  name: string,
  input: Readonly<Record<string, unknown>>,
): Promise<void> {
  if (route === null) throw new BridgeError(`${name}: the app cannot reach the core now`);
  show(await route.command(name, input, APP_SNAPSHOT));
}
