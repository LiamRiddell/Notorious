/**
 * @module
 * How the presence commands run on the board's screen (ADR-0373): each reaches the open board's
 * presence part through the port, a refusal is thrown by name, and input the command's schema
 * refuses never reaches the part. Ordinary: follow and unfollow, Follow again and Stay here,
 * Bring everyone to me after following stops, Bring to me by name and release, say with and
 * without text, Not now. Hostile: own, unknown and malformed sessions, prototype names, too many
 * sessions, extra fields, and a board with no presence part.
 */
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { PageCommandError, type PluginPort } from "@notorious/app/plugin";
import { PRESENCE_VIEW_COMMANDS } from "../src/presenceCommands.ts";
import { PRESENCE_HANDLERS } from "../src/presenceHandlers.ts";
import { someone, standInPart } from "./presenceHost.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * Runs presence command `name` with `input` through its handler on `port`, its input read against
 * the command's schema first, as the page's runner reads it.
 */
function run(name: string, input: unknown, port: PluginPort): void {
  const handler = PRESENCE_HANDLERS[name];
  const command = PRESENCE_VIEW_COMMANDS.find((one) => one.name === name);
  if (handler === undefined || command === undefined) throw new RangeError(`no ${name}`);
  handler.run(command.input.read(input, "input"), port);
}

/**
 * A part over a board where Ayo (s2) looks at a view.
 */
function withAyo() {
  const made = standInPart("s1");
  made.part.changed([someone("s2", { name: "Ayo", view: { x: 0, y: 0, w: 400, h: 300 } })]);
  return made;
}

Deno.test("presence commands: follow and unfollow someone's view (#153)", () => {
  const { part, port } = withAyo();
  run("app.view.follow", { session: "s2" }, port);
  assertEquals(part.following?.session, "s2");
  run("app.view.unfollow", {}, port);
  assertEquals(part.following, null);
  // Following nobody, Stop changes nothing.
  run("app.view.unfollow", {}, port);
  part.close();
});

Deno.test("presence commands: Follow again goes back after the person's own move, Stay here drops it (#1254)", () => {
  const { part, port, shown } = withAyo();
  assertThrows(
    () => run("app.view.follow_again", {}, port),
    PageCommandError,
    "you moved away from nobody",
  );
  run("app.view.stay_here", {}, port);
  run("app.view.follow", { session: "s2" }, port);
  part.personMoved();
  run("app.view.follow_again", {}, port);
  assertEquals(part.following?.session, "s2");
  part.personMoved();
  run("app.view.stay_here", {}, port);
  assertEquals(shown.shown.awayFrom, null);
  assertThrows(() => run("app.view.follow_again", {}, port), PageCommandError);
  assertThrows(() => run("app.view.follow_again", { session: "s2" }, port), InputError);
  assertThrows(() => run("app.view.stay_here", { now: true }, port), InputError);
  part.close();
});

Deno.test("presence commands: Follow again is refused by name when the leader left (#1254)", () => {
  const { part, port } = withAyo();
  run("app.view.follow", { session: "s2" }, port);
  part.personMoved();
  part.changed([]);
  assertThrows(
    () => run("app.view.follow_again", {}, port),
    PageCommandError,
    "you moved away from nobody",
  );
  part.close();
});

Deno.test("presence commands: Bring everyone to me stops following first, then brings (#151)", () => {
  const { part, port } = withAyo();
  run("app.view.follow", { session: "s2" }, port);
  run("app.view.summon", {}, port);
  assertEquals(part.following, null, "following stopped first");
  assertEquals(part.bringing, { everyone: true, sessions: [] });
  assertThrows(() => run("app.view.summon", { everyone: true }, port), InputError);
  part.close();
});

Deno.test("presence commands: Bring to me names who, release stops it, and bad input is refused (#184)", () => {
  const { part, port } = withAyo();
  run("app.view.summon", { sessions: ["s2", "s3"] }, port);
  assertEquals(part.bringing, { everyone: false, sessions: ["s2", "s3"] });
  run("app.view.release", {}, port);
  assertEquals(part.bringing, null);
  for (const sessions of [[""], [7], "s2", Array.from({ length: 101 }, (_, i) => `s${i}`)]) {
    assertThrows(() => run("app.view.summon", { sessions }, port), InputError);
  }
  assertThrows(() => run("app.view.release", { sessions: ["s2"] }, port), InputError);
  assertThrows(
    () => run("app.view.summon", { sessions: ["s1"] }, port),
    PageCommandError,
    "none of those sessions is anyone else",
  );
  assertEquals(part.bringing, null, "nothing refused ran");
  run("app.view.not_now", {}, port);
  part.close();
});

Deno.test("presence commands: hostile: follow refuses own, unknown and malformed sessions (#153)", async () => {
  const { part, port } = withAyo();
  assertThrows(
    () => run("app.view.follow", { session: "s1" }, port),
    PageCommandError,
    "you cannot follow yourself",
  );
  assertThrows(
    () => run("app.view.follow", { session: "s9" }, port),
    PageCommandError,
    "nobody else on this board has that session",
  );
  for (const input of [{}, { session: "" }, { session: "x".repeat(17) }, { session: 2 }, null]) {
    assertThrows(
      () => run("app.view.follow", input, port),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
  assertThrows(() => run("app.view.follow", { session: "s2", extra: 1 }, port), InputError);
  // Prototype names are plain sessions nobody on the board has, and leave Object.prototype as it was.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS.filter((word) => word.length <= 16)) {
      assertThrows(() => run("app.view.follow", { session: word }, port), PageCommandError);
    }
  });
  assertEquals(part.following, null);
  part.close();
});

Deno.test("presence commands: say opens the input without text, shows the message with it, and says why it refuses (#985)", () => {
  const { part, port, shown } = standInPart("s1");
  run("app.view.say", {}, port);
  assertEquals(shown.shown.chat?.phase, "typing");
  run("app.view.say", { text: "On my way" }, port);
  assertEquals(shown.shown.chat?.text, "On my way");
  for (const text of ["", "a".repeat(81), 7, null, { x: 1 }]) {
    assertThrows(() => run("app.view.say", { text }, port), InputError);
  }
  assertThrows(() => run("app.view.say", { text: "hi", extra: 1 }, port), InputError);
  assertThrows(() => run("app.view.say", { text: "hi" }, port), PageCommandError, "Wait a moment");
  part.close();
});

Deno.test("presence commands: a board with no presence part refuses each by name", () => {
  const none: PluginPort = pluginPortStandIn({
    selectionEdits: NO_SELECTION_EDITS,
  });
  // Each command, with an input it takes, is refused by name for want of the part.
  for (const name of Object.keys(PRESENCE_HANDLERS)) {
    const input = name === "app.view.follow"
      ? { session: "s2" }
      : name === "app.view.float_emoji"
      ? { emoji: "fire" }
      : {};
    assertThrows(() => run(name, input, none), PageCommandError, "this board has no presence");
  }
});
