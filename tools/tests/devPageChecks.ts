/**
 * @module
 * What is true of the development page, checked once for all that promise it: the tests on the
 * real page (`devPageScenarios.test.ts`, `pageDevOnlyApp.test.ts`) and the steps of
 * `e2e/scenarios/dev/dev-page.feature` (`e2e/steps/devPage.ts`).
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { join } from "@std/path";
import { firstSeen } from "../../e2e/runner/watch.ts";
import { PAGE_SERVER_PERMISSIONS } from "../pageLive.ts";
import { BUILD_LIMIT_MS, type DevTab, NOTE_ID, ROOT, savePart } from "./realDevPage.ts";

/**
 * Whether the page shows `words` to a person.
 */
export function shows(words: string): string {
  return `document.body.innerText.includes(${JSON.stringify(words)})`;
}

/**
 * Waits until the page server sends a page built with `words`, and then for the open tab to have
 * heard of that build, so a reload it asks for has begun.
 */
export async function untilBuilt(address: string, words: string): Promise<void> {
  const deadline = Date.now() + BUILD_LIMIT_MS;
  while (!(await (await fetch(address)).text()).includes(words)) {
    assert(Date.now() < deadline, `no page was built with "${words}"`);
    await new Promise((done) => setTimeout(done, 250));
  }
  await new Promise((done) => setTimeout(done, 2_000));
}

/**
 * Every element of the page's body the app did not draw. React marks each element it draws. Beside
 * those the app has its root, its two scripts, the lane its banners go in, the stack its toasts go
 * in, and what the board's scene makes inside the canvas: its canvases and its own hidden layers.
 */
const NOT_THE_APP = `[...document.body.querySelectorAll("*")]
  .filter((element) => !Object.keys(element).some((key) => key.startsWith("__reactFiber$")))
  .filter((element) => !element.matches(
    'body > #root, body > script, body > .nui-banner-lane[data-banner-lane="window"], ' +
      'body > .nui-toast-stack[data-toast-stack], ' +
      '.nui-canvas canvas, .nui-canvas [aria-hidden="true"], .nui-canvas [data-live-style]'))
  .map((element) => element.outerHTML.slice(0, 200))`;

/**
 * Every attribute that says where in the source an element was written.
 */
const SOURCE_PLACES = `[...document.querySelectorAll("*")]
  .flatMap((element) => [...element.attributes])
  .filter(({ name, value }) => /-src$|source/.test(name) || /\\.tsx?(:\\d|$)/.test(value))
  .map(({ name, value }) => name + "=" + value.slice(0, 200))`;

/**
 * Checks that the page holds the app and nothing else.
 */
export async function assertOnlyTheApp(tab: DevTab): Promise<void> {
  assertEquals(await tab.page.evaluate<string[]>(NOT_THE_APP), []);
  assertEquals(
    await tab.page.evaluate<number>(`document.body.querySelectorAll("script").length`),
    2,
    "the app is two scripts",
  );
}

/**
 * Checks that no element says where in the source it was written.
 */
export async function assertNoSourcePlaces(tab: DevTab): Promise<void> {
  assertEquals(await tab.page.evaluate<string[]>(SOURCE_PLACES), []);
}

/**
 * Checks that the console was told once, and only once, why the page reloaded.
 */
export async function assertSaidWhyOnce(tab: DevTab): Promise<void> {
  const why = (await tab.said()).filter((line) => line.includes("reloaded"));
  assertEquals(why.length, 1, why.join("\n"));
  assertMatch(
    why[0] ?? "",
    /^This change could not be applied in place, so the page reloaded: \S.+/,
  );
}

/**
 * Saves new words in a part Home shows, in the copy at `copy`, and answers the words.
 */
export async function saveHomePart(copy: string): Promise<string> {
  const words = "Saved while it ran";
  await savePart(
    copy,
    "packages/app/src/homeStartRow.tsx",
    (source) => source.replace(`{translate("home.start.title")}`, `{"${words}"}`),
  );
  return words;
}

/**
 * Saves new words in a part an open board shows, in the copy at `copy`, and answers the words.
 */
export async function saveBoardPart(copy: string): Promise<string> {
  const words = "Saved on the open board";
  await savePart(
    copy,
    "packages/app/src/boardChrome.tsx",
    (source) =>
      source.replace(/(data-board-zoom=""\s+data-region="view"\s+>)/, `$1<p>${words}</p>`),
  );
  return words;
}

/**
 * Saves new words in a part Home shows, with a change no page can swap in: a file that makes a
 * React context, since a second one would lose its readers. Answers the words.
 */
export async function saveUnpatchable(copy: string): Promise<string> {
  const words = "Arrived by a reload";
  await savePart(
    copy,
    "packages/app/src/homeBoards.tsx",
    (source) =>
      source.replace(`{translate("home.recent.title")}`, `{"${words}"}`) +
      `\nimport { createContext } from "react";\nexport const Made = createContext(0);\n`,
  );
  return words;
}

/**
 * Sends a script's question to the open board and answers every one that came back changed. The
 * two names are the ones the board once answered. Beside them it asks by every other name the page
 * listens for that no browser has, so an answer under a new name is found too. Each goes out from
 * the canvas and rises to the document, where the board listened, and to the window; it names the
 * note by its id, or the place in the window the board draws it at.
 */
const ASK_THE_BOARD = `(async () => {
  const own = (type) => !(("on" + type) in window) && !(("on" + type) in document);
  const names = new Set(["notorious:board-inspect", "notorious:board-picture",
    ...[...window.testHeard].filter(own)]);
  const canvas = document.querySelector(".nui-canvas canvas");
  const box = canvas.getBoundingClientRect();
  const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const sent = [];
  for (const name of names) {
    for (const question of [{ id: ${JSON.stringify(NOTE_ID)} }, { at }]) {
      const detail = { ...question, answer: null };
      const before = JSON.stringify(detail);
      canvas.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
      sent.push({ name, detail, before });
    }
  }
  await new Promise((done) => setTimeout(done, 1000));
  return sent.filter(({ detail, before }) => JSON.stringify(detail) !== before)
    .map(({ name, detail }) => name + " " + JSON.stringify(detail).slice(0, 300));
})()`;

/**
 * Asks the open board what it draws, as a script on the page would, and answers every question
 * that came back changed. It goes on asking for a while before it answers none, since a listener
 * may be added a moment after the board is drawn.
 */
export async function askTheBoard(tab: Pick<DevTab, "page">): Promise<string[]> {
  const answered = await firstSeen(async () => {
    const answers = await tab.page.evaluate<string[]>(ASK_THE_BOARD);
    return answers.length === 0 ? null : answers;
  });
  return answered ?? [];
}

/**
 * Checks that `output`, all the task printed, has no word about the agent the task once started:
 * its program, or either name it was given.
 */
export function assertNoWordOfAnAgent(output: string): void {
  assertEquals(output.match(/claude|dev agent|developer agent/i), null, output);
}

/**
 * Checks that the task may run no program it does not need: its page server may run none, and the
 * task names none but Deno itself.
 */
export async function assertRunsOnlyDeno(): Promise<void> {
  // The page server may run no program at all, and the task holds no word for one but Deno itself.
  assertEquals(
    PAGE_SERVER_PERMISSIONS.filter((flag) => /^(--allow-run|--allow-all$|-A$)/.test(flag)),
    [],
  );
  const files = [join(ROOT, "tools", "pageLive.ts"), join(ROOT, "tools", "pageDev.ts")];
  for await (const entry of Deno.readDir(join(ROOT, "tools", "devLive"))) {
    if (entry.isFile && entry.name.endsWith(".ts")) {
      files.push(join(ROOT, "tools", "devLive", entry.name));
    }
  }
  let commands = 0;
  for (const file of files) {
    const text = await Deno.readTextFile(file);
    for (const found of text.matchAll(/new Deno\.Command\(\s*([^,]*?)\s*,/g)) {
      assertEquals(found[1], "Deno.execPath()", `${file} starts only Deno`);
      commands += 1;
    }
    assertEquals(
      text.match(/claude|dev agent|NOTORIOUS_DEV_AGENT/i),
      null,
      `${file} names no agent`,
    );
  }
  // The bundler's older path, the style build and the page server; a fourth is a new program.
  assertEquals(commands, 3);
}

/**
 * Checks that `output`, all the task printed on a machine with no program on its PATH, tells of no
 * program that could not be started, and of nothing but the build and the address.
 */
export function assertStartedNothingElse(output: string): void {
  // With no program on PATH, a program started by name would fail and say so; none did. The
  // bundler and the page server are started by their own full paths.
  assertEquals(output.match(/NotFound|NotCapable|Failed to spawn|No such file/), null);
  assertEquals(
    output.split("\n").filter((line) => line.trim() !== "").length,
    2,
    output,
  );
}
