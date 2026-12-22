/**
 * @module
 * How the model menu runs its commands (modelCommands.ts, #3852): the core answers a choice of model
 * with the app as it now is and no event, so the answer is read against the app snapshot and shown,
 * and the chip then reads the new model. A refusal, no route and an answer that does not read show
 * nothing and say why; hostile answers never reach the app.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type AppSnapshot, BridgeError } from "@notorious/app/plugin";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { chipState } from "../src/modelMenuData.ts";
import { runAppCommand } from "../src/modelCommands.ts";

const PROVIDER = "01JABCDEFGHJKMNPQRSTVWXYZ0";

/**
 * An app whose built-in agent uses `model`; only the fields the chip reads are present.
 */
function appWith(model: string): AppSnapshot {
  const agents = [{ id: "board", name: "Board agent", model: { provider: PROVIDER, model } }];
  return Object.assign(Object.create(null), { agents });
}

/**
 * A route that answers with `answer` read against the schema the caller names, as a bridge does, and
 * keeps what it was asked.
 */
function route(answer: AppSnapshot | Error) {
  const asked: Array<{ name: string; input: unknown; schema: unknown }> = [];
  return {
    asked,
    command: (
      name: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<AppSnapshot>,
    ) => {
      asked.push({ name, input, schema });
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
}

Deno.test("a choice of model shows the app the core answered, and the chip reads the new model", async () => {
  const shown: AppSnapshot[] = [];
  const core = route(appWith("scripted-demo-fast"));
  await runAppCommand(core, (app) => shown.push(app), "app.agent.model.set", {
    provider: PROVIDER,
    model: "scripted-demo-fast",
  });
  assertEquals(core.asked.length, 1);
  assertEquals(core.asked[0]?.name, "app.agent.model.set");
  // The answer is read as the app, which the board's route and the window's port both accept.
  assert(core.asked[0]?.schema === APP_SNAPSHOT);
  assertEquals(shown.length, 1);
  assertEquals(chipState(shown[0])?.kind, "model");
  assertEquals(chipState(shown[0]), {
    kind: "model",
    name: "scripted-demo-fast",
    provider: PROVIDER,
  });
});

Deno.test("a refusal or no answer shows nothing and rejects with the reason", async () => {
  const shown: AppSnapshot[] = [];
  const gone = new BridgeError("the core refused app.agent.model.set");
  await assertRejects(
    () => runAppCommand(route(gone), (app) => shown.push(app), "app.agent.model.set", {}),
    BridgeError,
    "refused",
  );
  assertEquals(shown, []);
});

Deno.test("no route is refused by name and shows nothing", async () => {
  const shown: AppSnapshot[] = [];
  await assertRejects(
    () => runAppCommand(null, (app) => shown.push(app), "app.model.favorite", {}),
    BridgeError,
    "app.model.favorite",
  );
  assertEquals(shown, []);
});

Deno.test("hostile: answers that are not an app never read as one, and prototype names are input only", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(check(APP_SNAPSHOT, { [word]: appWith("x") }).ok, false, word);
  }
  for (const value of [null, 7, "app", [], { vault: 1 }]) {
    assertEquals(check(APP_SNAPSHOT, value).ok, false, JSON.stringify(value));
  }
});
