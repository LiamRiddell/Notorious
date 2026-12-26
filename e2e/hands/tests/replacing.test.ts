/**
 * How the window's person replaces words (#4187): the bar is opened, each field is pressed before
 * its words are typed, and a missing part of the bar fails instead of typing onto the board.
 */
import { assertEquals, assertRejects } from "@std/assert";
import type { MediaLocator, MediaPage } from "../../../tools/launchMedia/playwrightLoader.ts";
import { FindBar } from "../replacing.ts";

/**
 * The find bar of a page that logs what is done to it, and has every control but the one called
 * `missing`.
 */
function barWithout(missing: string | null, log: string[]) {
  const control = (role: string, name: string): MediaLocator => ({
    boundingBox: () => Promise.resolve(null),
    click: (options) => {
      if (name === missing) return Promise.reject(new Error(`no ${name} in ${options?.timeout}`));
      log.push(`press ${role} ${name}`);
      return Promise.resolve();
    },
    waitFor: () => Promise.resolve(),
    first: () => control(role, name),
    or: () => control(role, name),
    count: () => Promise.resolve(name === missing ? 0 : 1),
  });
  const note = (what: string) => (words: string) => {
    log.push(`${what} ${words}`);
    return Promise.resolve();
  };
  const page: Pick<MediaPage, "keyboard" | "getByRole"> = {
    keyboard: { press: note("key"), type: note("type"), down: note("down"), up: note("up") },
    getByRole: (role, options) => control(role, String(options?.name)),
  };
  return new FindBar({ window: () => ({ page }) });
}

Deno.test("replacing: both fields are filled in and Replace all is pressed once", async () => {
  const log: string[] = [];
  await barWithout(null, log).replacesAll("Monday", 'Fri "day"');
  assertEquals(log, [
    "key Control+H",
    "press searchbox Find on the board",
    "type Monday",
    "press textbox Replace with",
    'type Fri "day"',
    "press button Replace all",
  ]);
});

Deno.test("replacing: a bar with a part missing fails and types nothing after it", async () => {
  const log: string[] = [];
  await assertRejects(
    () => barWithout("Replace with", log).replacesAll("Monday", "Friday"),
    Error,
    "no Replace with in 30000",
  );
  assertEquals(log, ["key Control+H", "press searchbox Find on the board", "type Monday"]);
});
