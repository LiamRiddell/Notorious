/**
 * @module
 * Where the skip links go (design specification 4.19, #1731): the first block in reading order
 * for any arrangement of a board, a region's announced words for every region and no other name,
 * the skip commands registered as view commands, and a refused skip said and never thrown.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { VIEW_COMMANDS } from "@notorious/commands";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BOARD_STOP, REGION, REGION_ORDER, watchRegions } from "../src/boardFocus.ts";
import { ENGLISH } from "../src/messages/english.ts";
import { PAGE_REGISTRY, PageCommandError } from "../src/pageCommands/pageCommands.ts";
import { REGION_VIEW_HANDLERS } from "../src/regionViewHandlers.ts";
import { firstBlockOf, regionWordsKey, runSkipCommand } from "../src/regionSkips.ts";

/**
 * A block at a place.
 */
const block = (id: string, x: number, y: number, extra: object = {}) => ({
  id,
  kind: "note",
  concealed: false,
  place: { x, y },
  ...extra,
});

Deno.test("first block: the highest, then the leftmost, then the lowest id", () => {
  assertEquals(firstBlockOf([block("a", 50, 10), block("b", 10, 40), block("c", 90, 5)]), "c");
  assertEquals(firstBlockOf([block("a", 50, 10), block("b", 10, 10), block("c", 90, 10)]), "b");
  assertEquals(firstBlockOf([block("z", 0, 0), block("m", 0, 0), block("q", 0, 0)]), "m");
});

Deno.test("first block: the order the items come in does not matter", () => {
  const items = [block("a", 50, 10), block("b", 10, 40), block("c", 90, 5), block("d", 5, 5)];
  for (const order of [items, [...items].reverse(), [items[2], items[0], items[3], items[1]]]) {
    assertEquals(firstBlockOf(order.flatMap((item) => item ?? [])), "d");
  }
});

Deno.test("first block: connectors and blocks a frame hides are passed over", () => {
  const items = [
    block("line", 0, 0, { kind: "connector" }),
    block("hidden", 1, 1, { concealed: true }),
    block("shown", 400, 300),
  ];
  assertEquals(firstBlockOf(items), "shown");
  assertEquals(firstBlockOf([items[0], items[1]].flatMap((item) => item ?? [])), null);
});

Deno.test("first block: a board with none says none, and a block of unknown place comes last", () => {
  assertEquals(firstBlockOf([]), null);
  const unplaced = { id: "u", kind: "note", concealed: false };
  assertEquals(firstBlockOf([unplaced]), "u", "alone, it is the first");
  assertEquals(firstBlockOf([unplaced, block("p", 900, 900)]), "p", "after one with a place");
});

Deno.test("first block: boxes that are not numbers, negative places and huge ones are read as they are", () => {
  const edge = (id: string, x: number, y: number) => block(id, x, y);
  const items = [
    edge("nan", Number.NaN, 0),
    edge("inf", 0, Number.POSITIVE_INFINITY),
    edge("neg", -500, -400),
    edge("huge", 1e308, 1e308),
  ];
  assertEquals(firstBlockOf(items), "neg", "the boxes that are not numbers are not places");
  assertEquals(firstBlockOf(items.slice(0, 2)), "nan", "with no place at all, the first given");
});

Deno.test("region words: every region of the ring has its words and nothing else has", async () => {
  for (const name of REGION_ORDER) {
    const key = regionWordsKey(name);
    assertEquals(key, `regionName.${name}`);
    assert(key !== null && key in ENGLISH, `${name} has words in the catalog`);
  }
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "Board", "bοard", "timer", "title "]) {
      assertEquals(regionWordsKey(word), null, word);
    }
  });
});

Deno.test("skip commands: the board and the first block are registered view commands with no key", () => {
  for (const name of ["app.region.board", "app.region.first_block"]) {
    const command = VIEW_COMMANDS.find((each) => each.name === name);
    assert(command !== undefined, `${name} is a view command`);
    assertEquals(
      command.kind === "view" ? command.keys?.length ?? 0 : 0,
      0,
      `${name} takes no key of its own`,
    );
    assert(PAGE_REGISTRY.get(name) !== undefined, `${name} runs on the page`);
  }
});

/**
 * The words of the nine regions, pinned here so a wrong catalog entry fails.
 */
const REGION_WORDS: Record<string, string> = {
  title: "Title bar",
  tools: "Tool rail",
  people: "Who is here",
  board: "Board",
  toolbar: "Context toolbar",
  panel: "Side panel",
  chat: "Chat",
  view: "Canvas controls",
  toasts: "Notifications",
};

Deno.test("region words: the catalog says each region's name as the plan pins it", () => {
  for (const [region, words] of Object.entries(REGION_WORDS)) {
    assertEquals(Reflect.get(ENGLISH, `regionName.${region}`), words, region);
  }
  assertEquals(Object.keys(REGION_WORDS).sort(), [...REGION_ORDER].sort());
});

Deno.test("skip links: a refusal the page names is said, in the words it carries", () => {
  const said: string[] = [];
  const refusing = {
    commands: () => ({
      run: () => {
        throw new PageCommandError("The board has no blocks yet");
      },
    }),
    say: (message: BoardMessage) => said.push(messageText(message)),
  };
  runSkipCommand(refusing, "app.region.first_block");
  assertEquals(said, ["The board has no blocks yet"]);
  const ran: string[] = [];
  runSkipCommand({
    commands: () => ({ run: (name) => void ran.push(String(name)) }),
    say: () => {},
  }, "app.region.board");
  assertEquals(ran, ["app.region.board"]);
  runSkipCommand(
    { commands: () => null, say: (message) => said.push(messageText(message)) },
    "app.region.board",
  );
  assertEquals(said.length, 1, "no commands yet: the caller says the board is opening");
});

Deno.test("skip links: a fault that is not a refusal is not said, it goes on to the watchdog", () => {
  const said: string[] = [];
  const faulty = {
    commands: () => ({
      run: () => {
        throw new TypeError("not a refusal");
      },
    }),
    say: (message: BoardMessage) => said.push(messageText(message)),
  };
  assertThrows(() => runSkipCommand(faulty, "app.region.board"), TypeError, "not a refusal");
  assertEquals(said, []);
});

/**
 * A part of the page as `boardFocus.ts` reads it: it answers `closest`, `getAttribute`, `matches`
 * and `focus`.
 */
class FakePart {
  focused = 0;
  constructor(readonly region: string | null, readonly keyboard: boolean) {}
  closest(selector: string): FakePart | null {
    return selector === `[${REGION}]` && this.region !== null ? this : null;
  }
  getAttribute(name: string): string | null {
    return name === REGION ? this.region : null;
  }
  matches(selector: string): boolean {
    return selector === ":focus-visible" && this.keyboard;
  }
  focus(): void {
    this.focused++;
  }
}

/**
 * Runs `body` with the page's `HTMLElement` and `document` replaced by stand-ins that find `stop`
 * as the board's own stop, then puts them back.
 */
function withPage(stop: FakePart | null, body: () => void): void {
  const html = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  const documentBefore = Object.getOwnPropertyDescriptor(globalThis, "document");
  Reflect.set(globalThis, "HTMLElement", FakePart);
  Reflect.set(globalThis, "document", {
    querySelector: (selector: string) => selector === `[${BOARD_STOP}]` ? stop : null,
  });
  try {
    body();
  } finally {
    if (html === undefined) Reflect.deleteProperty(globalThis, "HTMLElement");
    else Object.defineProperty(globalThis, "HTMLElement", html);
    if (documentBefore === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", documentBefore);
  }
}

/**
 * A root that hears `focusin` and lets a test send it, and keeps its listeners where a test can
 * count them.
 */
function fakeRoot() {
  const listeners = new Set<(event: Event) => void>();
  return {
    listeners,
    addEventListener: (_type: string, listener: (event: Event) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: Event) => void) =>
      listeners.delete(listener),
    send(part: FakePart) {
      const event = new Event("focusin");
      Object.defineProperty(event, "target", { value: part });
      for (const listener of [...listeners]) listener(event);
    },
  };
}

Deno.test("watchRegions: a name is heard once per keyboard move into a region, and never for the pointer", () => {
  withPage(null, () => {
    const root = fakeRoot();
    const heard: string[] = [];
    const stop = watchRegions(root, (region) => heard.push(region));
    root.send(new FakePart("tools", true));
    root.send(new FakePart("tools", true));
    root.send(new FakePart(null, true));
    root.send(new FakePart("tools", true));
    root.send(new FakePart("board", true));
    root.send(new FakePart("view", false));
    root.send(new FakePart("title", true));
    assertEquals(heard, ["tools", "board", "title"], "view was a press of the pointer");
    stop();
    assertEquals(root.listeners.size, 0, "the listener is gone after cleanup");
    root.send(new FakePart("people", true));
    assertEquals(heard.length, 3, "nothing is heard after cleanup");
  });
});

Deno.test("watchRegions: a hostile data-region names no region and is never heard", () => {
  withPage(null, () => {
    const root = fakeRoot();
    const heard: string[] = [];
    watchRegions(root, (region) => heard.push(region));
    for (const word of ["__proto__", "constructor", "toString", "Board", "bοard", "title "]) {
      root.send(new FakePart(word, true));
    }
    assertEquals(heard, []);
  });
});

/**
 * A port with the items of a board: it answers them and logs what the handler asks of it.
 */
function portOf(items: readonly { id: string; kind: string; place?: { x: number; y: number } }[]) {
  const log: string[] = [];
  const port = {
    selectionSource: () => ({ items: () => items.map((item) => ({ concealed: false, ...item })) }),
    select: (ids: readonly string[]) => void log.push(`select ${ids.join(",")}`),
    showBlocks: (ids: readonly string[]) => void log.push(`show ${ids.join(",")}`),
  };
  return { port, log };
}

/**
 * Runs the handler of `command` on a port the handler may use only for the board's items.
 */
function runHandler(command: "app.region.board" | "app.region.first_block", port: object): void {
  REGION_VIEW_HANDLERS[command].run({}, Object.assign(Object.create(null), port), {});
}

Deno.test("app.region.first_block: selects, shows and focuses the first block, in that order", () => {
  const stop = new FakePart(null, true);
  withPage(stop, () => {
    const { port, log } = portOf([
      { id: "low", kind: "note", place: { x: 0, y: 100 } },
      { id: "high", kind: "note", place: { x: 50, y: 0 } },
    ]);
    runHandler("app.region.first_block", port);
    assertEquals(log, ["select high", "show high"]);
    assertEquals(stop.focused, 1, "the board's stop has the keyboard");
  });
});

Deno.test("app.region.first_block: an empty board still gets the keyboard, and refuses in words", () => {
  const stop = new FakePart(null, true);
  withPage(stop, () => {
    const { port, log } = portOf([]);
    const error = assertThrows(() => runHandler("app.region.first_block", port), PageCommandError);
    assertEquals(error.message, "The board has no blocks yet");
    assertEquals(log, [], "nothing selected");
    assertEquals(stop.focused, 1, "but the keyboard is on the board");
  });
});

Deno.test("app.region.first_block: with no board stop drawn it refuses before it changes anything", () => {
  withPage(null, () => {
    const { port, log } = portOf([{ id: "a", kind: "note", place: { x: 0, y: 0 } }]);
    const error = assertThrows(() => runHandler("app.region.first_block", port), PageCommandError);
    assertEquals(error.message, "The board is not on screen");
    assertEquals(log, [], "no selection and no move of the view");
    assertThrows(() => runHandler("app.region.board", port), PageCommandError, "not on screen");
  });
});
