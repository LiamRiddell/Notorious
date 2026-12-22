/**
 * @module
 * Presenting frames as slides through the plugin's commands and keys (#235, ADR-0396): the
 * registered commands and their inputs, the steps only while presenting, the keys of a
 * presentation (arrows, Space, Page Down, Escape) and no other (F never picks the Frame tool,
 * nothing edits or undoes), and the layer drawn with its counter, progress bar and cover. Hostile
 * input (ids that are not ids, slide numbers that are not numbers, prototype words) is refused by
 * name.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import type { KeyPress, PageCall } from "@notorious/app/plugin";
import { counterText, OpenPresentLayer, PresentLayer } from "../src/presentLayer.tsx";
import type { PresentView } from "../src/presentation.ts";
import { PRESENT_COMMANDS } from "../src/presentCommands.ts";
import { PRESENT_HANDLERS } from "../src/presentHandlers.ts";
import { PresentationsBoardPart } from "../src/presentBoardPart.ts";
import { SLIDE_SHOWN, SlideShownStore } from "../src/slideShown.ts";
import { presentHost, presentPort } from "./presentHost.ts";

const NAMES = [
  "app.view.present",
  "app.present.next",
  "app.present.previous",
  "app.present.go_to",
  "app.present.leave",
];

/**
 * The input each command takes.
 */
const inputOf = (name: string) => name === "app.present.go_to" ? { slide: 1 } : {};

/**
 * A board of three frames with the plugin's part, and the port its handlers run on.
 */
function presentedBoard() {
  const host = presentHost(["f1", "f2", "f3"]);
  const part = new PresentationsBoardPart(host.host, new SlideShownStore());
  const port = presentPort(part);
  const run = (name: string, input: unknown) => {
    const handler = PRESENT_HANDLERS[name];
    assert(handler !== undefined, name);
    handler.run(input, port);
  };
  const available = (name: string, input: unknown) =>
    PRESENT_HANDLERS[name]?.available?.(input, port) ?? true;
  return { ...host, part, run, available };
}

Deno.test("present commands: each is a view command the plugin hands in, with a handler", () => {
  assertEquals(PRESENT_COMMANDS.map((command) => command.name), NAMES);
  assertEquals(Object.keys(PRESENT_HANDLERS), NAMES);
  for (const command of PRESENT_COMMANDS) assertEquals(command.kind, "view", command.name);
});

Deno.test("present commands: app.view.present starts at the first slide or a named frame", () => {
  const board = presentedBoard();
  board.run("app.view.present", {});
  assertEquals(board.part.presenter.active, true);
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f1"));
  board.run("app.view.present", { frame: "f3" });
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f3"));
});

Deno.test("present commands: the steps run only while presenting", () => {
  const board = presentedBoard();
  for (const name of NAMES.slice(1)) {
    assertEquals(board.available(name, inputOf(name)), false, name);
  }
  board.run("app.view.present", {});
  for (const name of NAMES.slice(1)) assertEquals(board.available(name, inputOf(name)), true, name);
  board.run("app.present.next", {});
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f2"));
  board.run("app.present.previous", {});
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f1"));
  board.run("app.present.go_to", { slide: 3 });
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f3"));
  board.run("app.present.leave", {});
  assertEquals(board.part.presenter.active, false);
  assertEquals(board.available("app.present.next", {}), false);
});

Deno.test("present commands: a board with no presentation part refuses by name", () => {
  const port = presentPort(undefined);
  const handler = PRESENT_HANDLERS["app.view.present"];
  assert(handler !== undefined);
  assertThrows(() => handler.run({}, port), Error, "no presentation");
  assertEquals(PRESENT_HANDLERS["app.present.next"]?.available?.({}, port), false);
});

Deno.test("present commands: an id that is no id and a slide that is no number are refused", () => {
  const board = presentedBoard();
  const hostile: unknown[] = [
    { frame: "" },
    { frame: "x".repeat(65) },
    { frame: "a b" },
    { frame: 7 },
    { frame: null },
    { frame: { id: "b1" } },
    ...PROTOTYPE_WORDS.map((word) => ({ frame: `${word}!` })),
  ];
  for (const input of hostile) {
    assertThrows(() => board.run("app.view.present", input), InputError);
  }
  board.run("app.view.present", {});
  const slides: unknown[] = [
    {},
    { slide: 0 },
    { slide: -1 },
    { slide: 1.5 },
    { slide: Number.NaN },
    { slide: Number.POSITIVE_INFINITY },
    { slide: 1_000_001 },
    { slide: "2" },
    { slide: [2] },
  ];
  for (const input of slides) {
    assertThrows(() => board.run("app.present.go_to", input), InputError);
  }
});

/**
 * A key press with no modifier held, or those given.
 */
const press = (key: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...modifiers,
});

/**
 * A board presenting its three frames, its keys' commands logged.
 */
function presentingKeys() {
  const board = presentedBoard();
  board.part.presenter.start();
  return board;
}

Deno.test("present keys: the arrows, Space, Page Down and Enter step on, and back", () => {
  const board = presentingKeys();
  for (const key of ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]) {
    assertEquals(board.part.screenKey(press(key)), "handled", key);
  }
  for (const key of ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]) {
    assertEquals(board.part.screenKey(press(key)), "handled", key);
  }
  assertEquals(board.commands, [
    ...Array<string>(5).fill("app.present.next {}"),
    ...Array<string>(4).fill("app.present.previous {}"),
  ]);
});

Deno.test("present keys: Home and End go to the ends, and Escape leaves", () => {
  const board = presentingKeys();
  assertEquals(board.part.screenKey(press("Home")), "handled");
  assertEquals(board.part.screenKey(press("End")), "handled");
  assertEquals(board.part.screenKey(press("Escape")), "handled");
  assertEquals(board.commands, [
    'app.present.go_to {"slide":1}',
    'app.present.go_to {"slide":1000000}',
    "app.present.leave {}",
  ]);
});

Deno.test("present keys: F never picks the Frame tool, and no other key picks, edits or deletes", () => {
  const board = presentingKeys();
  for (const key of ["f", "F", "v", "h", "s", "t", "Delete", "F2", "a", "1", "Tab", "="]) {
    assertEquals(board.part.screenKey(press(key)), "handled", key);
  }
  assertEquals(board.part.screenKey(press("z", { ctrlKey: true })), "ignored");
  assertEquals(board.part.screenKey(press("a", { ctrlKey: true })), "ignored");
  assertEquals(board.part.screenKey(press("d", { ctrlKey: true })), "ignored");
  assertEquals(board.commands, []);
});

Deno.test("present keys: a held key steps once", () => {
  const board = presentingKeys();
  board.part.screenKey(press("ArrowRight"));
  for (let repeat = 0; repeat < 20; repeat++) {
    board.part.screenKey(press("ArrowRight", { repeat: true }));
  }
  assertEquals(board.commands, ["app.present.next {}"]);
});

Deno.test("present keys: with no presentation every key is the board's own", () => {
  const board = presentedBoard();
  assertEquals(board.part.screenKey(press("f")), null);
  assertEquals(board.part.screenKey(press("ArrowRight")), null);
  assertEquals(board.commands, []);
});

Deno.test("present keys: leaving ends the key capture, and so does the plugin turned off", () => {
  const board = presentingKeys();
  board.part.presenter.leave();
  assertEquals(board.part.screenKey(press("ArrowRight")), null);
  board.part.presenter.start();
  board.part.off();
  assertEquals(board.part.presenter.active, false, "off ends the presentation");
  assertEquals(board.part.screenKey(press("ArrowRight")), null);
  assertEquals(board.commands, []);
});

Deno.test("present part: the slides are read again when the frames change, and closing leaves", () => {
  const board = presentingKeys();
  board.part.presenter.step(1);
  board.frames.splice(1, 1);
  board.part.framesChanged();
  assertEquals(board.cameras.at(-1)?.x, board.fitted("f3"), "the slide at the gone one's place");
  board.part.close();
  assertEquals(board.part.presenter.active, false);
});

const noRun = (_: PageCall) => {};

/**
 * The slide on show with the fields a test cares about.
 */
function slide(fields: Partial<PresentView>): PresentView {
  return {
    frame: "b1",
    index: 0,
    total: 1,
    title: "Frame",
    hole: { x: 0, y: 0, w: 10, h: 10 },
    ...fields,
  };
}

Deno.test("present layer: nothing is drawn when the frames are not presented", () => {
  SLIDE_SHOWN.set(null);
  assertEquals(renderToStaticMarkup(<PresentLayer run={noRun} />), "");
});

Deno.test("present layer: the counter, the progress bar and the cover name the slide", () => {
  const html = renderToStaticMarkup(
    <OpenPresentLayer
      view={slide({
        index: 1,
        total: 5,
        title: "Roadmap",
        hole: { x: 24, y: 40, w: 700, h: 400 },
      })}
      run={noRun}
    />,
  );
  assertStringIncludes(html, "data-presentation");
  assertStringIncludes(html, "2 / 5");
  assertStringIncludes(html, "Slide 2 of 5, Roadmap");
  assertStringIncludes(html, 'aria-valuenow="2"');
  assertStringIncludes(html, 'aria-valuemax="5"');
  assertStringIncludes(html, "width:25%");
  assertStringIncludes(html, "left:24px");
  assertStringIncludes(html, "width:700px");
  assertStringIncludes(html, "Stop presenting");
});

Deno.test("present layer: a title with script-shaped text is escaped, never markup", () => {
  const html = renderToStaticMarkup(
    <OpenPresentLayer view={slide({ title: '<img src=x onerror="alert(1)">' })} run={noRun} />,
  );
  assert(!html.includes("<img"));
  assertStringIncludes(html, "&lt;img");
});

Deno.test("present layer: the counter reads from 1", () => {
  assertEquals(counterText(0, 12), "1 / 12");
  assertEquals(counterText(499, 500), "500 / 500");
});
