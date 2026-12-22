/**
 * The registry an actor falls back on (#1667): every command in Notorious is built when the first
 * actor without a registry of its own needs it, never when the actor's module loads. A board
 * worker is given its own registry, so building a second, full one at import held about a third
 * of a board worker's command memory twice for nothing.
 */
import { assertEquals } from "@std/assert";
import { CommandRegistry, createRegistry } from "@notorious/commands";
import { Board } from "@notorious/model";

/**
 * Runs `body` counting how many times a registry is filled with commands.
 */
async function registryFills(body: () => Promise<void>): Promise<number> {
  const original = CommandRegistry.prototype.register;
  let fills = 0;
  CommandRegistry.prototype.register = function (...commands) {
    fills++;
    return Reflect.apply(original, this, commands);
  };
  try {
    await body();
  } finally {
    CommandRegistry.prototype.register = original;
  }
  return fills;
}

Deno.test("default registry: loading the actor builds no registry, and one given is the only one used", async () => {
  const fills = await registryFills(async () => {
    const { BoardActor } = await import("../src/boardActor.ts");
    const board = Board.create();
    new BoardActor("given", board, { registry: createRegistry() });
  });
  // The one the test gave, filled once; the module's own default was never built.
  assertEquals(fills, 1);
});

Deno.test("default registry: an actor with none of its own builds the default once, and a second shares it", async () => {
  const fills = await registryFills(async () => {
    const { BoardActor } = await import("../src/boardActor.ts");
    new BoardActor("first", Board.create());
    new BoardActor("second", Board.create());
  });
  assertEquals(fills, 1);
});
