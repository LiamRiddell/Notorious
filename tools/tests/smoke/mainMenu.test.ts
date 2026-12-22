/**
 * Choosing from the main menu keeps asking while the menu does not open, and says so when it
 * never does.
 */
import { assertEquals, assertRejects } from "@std/assert";
import {
  chooseFromMainMenu,
  chooseFromMainMenuThen,
  MENU_ATTEMPTS,
  type MenuPage,
} from "../../smoke/mainMenu.ts";

/**
 * A page whose menu opens on the `opensAt`th press of the button (never, for 0).
 */
function page(opensAt: number, calls: string[]): MenuPage {
  let presses = 0;
  return {
    key: (name) => Promise.resolve(void calls.push(`key ${name}`)),
    press: (selector, name) => {
      calls.push(`press ${name}`);
      if (selector === "button") presses += 1;
      return opensAt === 0 && name === "File"
        ? Promise.reject(new Deno.errors.TimedOut("File"))
        : Promise.resolve();
    },
    showing: () => Promise.resolve(opensAt !== 0 && presses >= opensAt),
    pause: () => Promise.resolve(),
  };
}

Deno.test("main menu: a menu that opens at once is pressed once", async () => {
  const calls: string[] = [];
  await chooseFromMainMenu(page(1, calls), "New board");
  assertEquals(calls, ["key Escape", "press Main menu", "press File", "press New board"]);
});

Deno.test("main menu: a first press that opens nothing is asked again", async () => {
  const calls: string[] = [];
  await chooseFromMainMenu(page(3, calls), "New board");
  assertEquals(calls.filter((call) => call === "press Main menu").length, 3);
  assertEquals(calls.at(-1), "press New board");
});

Deno.test("main menu: a menu that never opens stops after the attempts and throws", async () => {
  const calls: string[] = [];
  await assertRejects(() => chooseFromMainMenu(page(0, calls), "New board"), Deno.errors.TimedOut);
  assertEquals(
    calls.filter((call) => call === "press Main menu").length,
    MENU_ATTEMPTS + 1,
  );
});

Deno.test("main menu: the step before the last row runs after File and before that row", async () => {
  const calls: string[] = [];
  await chooseFromMainMenuThen(
    page(1, calls),
    () => Promise.resolve(void calls.push("armed")),
    "New board",
  );
  assertEquals(calls, ["key Escape", "press Main menu", "press File", "armed", "press New board"]);
});

Deno.test("main menu: the step runs once however many rows are named, and a menu that never opens never arms it", async () => {
  const calls: string[] = [];
  await chooseFromMainMenuThen(
    page(1, calls),
    () => Promise.resolve(void calls.push("armed")),
    "Export",
    "PNG",
  );
  assertEquals(calls.filter((call) => call === "armed").length, 1);
  assertEquals(calls.slice(-2), ["armed", "press PNG"]);
  const never: string[] = [];
  await assertRejects(
    () =>
      chooseFromMainMenuThen(
        page(0, never),
        () => Promise.resolve(void never.push("armed")),
        "New board",
      ),
    Deno.errors.TimedOut,
  );
  assertEquals(never.includes("armed"), false);
});
