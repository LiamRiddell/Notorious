/**
 * @module
 * Copy, cut and paste on the board (#126): a copy writes the fragment, simple HTML carrying it and
 * the blocks as Markdown; a paste finds the fragment again from either and runs one
 * `board.blocks.paste` at the pointer, the middle of the view or a point asked for, 24 units
 * further each time without moving, into the frame selected or under the point; cut removes what
 * it copied as one change; a copy made on one board pastes on another with its connector; and the
 * keys, a text field and hostile clipboards are left alone or refused.
 */
import { messageText } from "../src/boardMessage.ts";
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ConnectorPath,
  FALLBACK_THEME,
  type ImageContext,
  type Point,
  type SceneBlock,
  type SceneConnector,
} from "@notorious/canvas";
import { DEFAULT_CAPS, NO_STYLE, pathBetween } from "@notorious/model/blocks";
import {
  BoardClipboard,
  CLIPBOARD_PASTE_COMMAND,
  CLIPBOARD_REFUSED,
  type ClipboardPorts,
  COPIED_AS_IMAGE,
  CUT_LOCKED_KEPT,
  IMAGE_SCALED_DOWN,
  IMAGE_UNWRITTEN,
  imageSourceOf,
  IN_PLACE,
  IN_PLACE_WINDOW,
  NOTHING_IN_PLACE,
  PASTE_COMMAND,
  PASTE_IN_PLACE_COMMAND,
  PASTE_STEP,
  pastedPictures,
  SELECT_TO_COPY_IMAGE,
  type SystemClipboard,
} from "../src/boardClipboard.ts";
import {
  type ClipboardData,
  clipboardFragment,
  FRAGMENT_ATTRIBUTE,
  FRAGMENT_TYPE,
  fragmentInHtml,
  fromBase64Url,
  toBase64Url,
} from "../src/clipboardFormats.ts";
import { externalContent } from "../src/externalContent.ts";
import { boardTakes, handleClipboardEvent } from "../src/clipboardEvents.ts";
import type { CommandCall } from "../src/edits.ts";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import { MAX_COORDINATE } from "@notorious/protocol";
import {
  MAX_PASTED_HTML,
  MAX_PASTED_TEXT,
  TOO_MANY_CELLS,
  TOO_MUCH_TEXT,
} from "@notorious/commands";
import { FRAGMENT_VERSION, NEWER_FRAGMENT_MESSAGE, readFragment } from "@notorious/model/fragment";

/**
 * A block of a kind at a place, with text.
 */
function block(
  id: string,
  kind: string,
  place: { x: number; y: number; w?: number; h?: number },
  fields: Partial<SceneBlock> = {},
): SceneBlock {
  return {
    id,
    kind,
    x: place.x,
    y: place.y,
    w: place.w ?? 200,
    h: place.h ?? 160,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A clipboard as the browser's copy and paste events carry one.
 */
function memoryClipboard(): ClipboardData & { readonly formats: Map<string, string> } {
  const formats = new Map<string, string>();
  return {
    formats,
    getData: (format) => formats.get(format) ?? "",
    setData: (format, data) => void formats.set(format, data),
  };
}

/**
 * A board of two connected stickies, a frame and a note in it, with ports that record what the
 * clipboard asks.
 */
function boardWith(
  start: {
    selection?: readonly string[];
    pointer?: Point | null;
    locked?: readonly string[];
  } = {},
) {
  // The board, then what the test may change, then ports that record each request.
  const locked = new Set(start.locked ?? []);
  const blocks: SceneBlock[] = [
    block("s1", "sticky", { x: 0, y: 0 }, { text: "Flights" }),
    block("s2", "sticky", { x: 300, y: 0 }, { text: "Hotels", title: "Stay" }),
    block("f1", "frame", { x: 0, y: 400, w: 800, h: 600 }, { title: "Plan" }),
    block("n1", "note", { x: 100, y: 500 }, { text: "<script>x</script>", parent: "f1" }),
  ].map((each) => locked.has(each.id) ? { ...each, locked: true } : each);
  const connectors: SceneConnector[] = [{ id: "c1", from: "s1", to: "s2", label: "" }];
  const created: readonly string[] = ["p1"];
  const state = {
    selection: start.selection ?? ["s1", "s2"],
    pointer: start.pointer === undefined ? { x: 1000, y: 1000 } : start.pointer,
    ready: true,
    tool: "select",
    created,
  };
  const offers: { readonly message: string; readonly action: EditAction }[] = [];
  const goes: string[] = [];
  const actions: (EditAction | undefined)[] = [];
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const shown: (readonly string[])[] = [];
  const ports: ClipboardPorts = {
    board: null,
    selection: () => state.selection,
    blocks: () => blocks,
    connectors: () => connectors,
    pointer: () => state.pointer,
    center: () => ({ x: -500, y: -500 }),
    ready: () => state.ready,
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve(state.created);
    },
    select: (ids) => {
      state.selection = ids;
    },
    selectAndShow: (ids) => void shown.push(ids),
    say: (message, action) => {
      said.push(messageText(message));
      actions.push(action);
    },
    offer: (message, action) => void offers.push({ message, action }),
    goTo: (board, blocks) => void goes.push(`${board} ${blocks.join(",")}`),
    tool: () => state.tool,
  };
  return { state, runs, said, shown, ports, offers, actions, goes };
}

/**
 * The input of the last paste a board ran.
 */
function lastPaste(runs: readonly CommandCall[][]): Readonly<Record<string, unknown>> {
  const call = present(runs.at(-1)?.[0], "a paste");
  assertEquals(call.command, PASTE_COMMAND);
  return call.input;
}

Deno.test("clipboard: a copy writes the fragment, HTML carrying it and Markdown", () => {
  const { ports } = boardWith();
  const data = memoryClipboard();
  assert(new BoardClipboard(ports).copy(data));
  const fragment = readFragment(JSON.parse(present(data.formats.get(FRAGMENT_TYPE))));
  assert(fragment.ok);
  assertEquals(fragment.fragment.blocks.map((one) => one.id), ["s1", "s2"]);
  assertEquals(fragment.fragment.connectors.length, 1);
  // Pasted into a plain text editor: each sticky's text, a blank line apart, titles as headings.
  assertEquals(data.formats.get("text/plain"), "Flights\n\n## Stay\n\nHotels");
  const html = present(data.formats.get("text/html"));
  assert(html.startsWith(`<div ${FRAGMENT_ATTRIBUTE}="`));
  assertEquals(
    JSON.parse(present(fragmentInHtml(html))),
    JSON.parse(present(data.formats.get(FRAGMENT_TYPE))),
  );
});

Deno.test("clipboard: nothing selected copies nothing and leaves the clipboard as it was", () => {
  const { ports } = boardWith({ selection: [] });
  const data = memoryClipboard();
  data.setData("text/plain", "kept");
  assertEquals(new BoardClipboard(ports).copy(data), false);
  assertEquals([...data.formats.keys()], ["text/plain"]);
});

Deno.test("clipboard: Markdown is in reading order and HTML keeps script-shaped text as text", () => {
  const { ports } = boardWith({ selection: ["f1"] });
  const data = memoryClipboard();
  new BoardClipboard(ports).copy(data);
  assertEquals(data.formats.get("text/plain"), "## Plan\n\n<script>x</script>");
  const html = present(data.formats.get("text/html"));
  assert(html.includes("&lt;script&gt;x&lt;/script&gt;"));
  assert(!html.includes("<script>"));
});

Deno.test("clipboard: base64url carries any text and refuses what is not it", () => {
  for (const text of ["", "plain", "\u{1F600} ü € \u0000", "x".repeat(10_000)]) {
    assertEquals(fromBase64Url(toBase64Url(text)), text);
  }
  assertEquals(toBase64Url("\u{1F600}").includes("="), false);
  for (const bad of ["a+b", "not base64!", "%%", "/x"]) assertEquals(fromBase64Url(bad), null);
  // Bytes that are not UTF-8 text.
  assertEquals(fromBase64Url("_w"), null);
});

Deno.test("clipboard: a paste lands centered on the pointer, 24 further each time it stays", async () => {
  const { ports, runs, shown, state } = boardWith();
  const data = memoryClipboard();
  const clipboard = new BoardClipboard(ports);
  clipboard.copy(data);
  for (let paste = 0; paste < 3; paste++) assert(clipboard.paste(data));
  await Promise.resolve();
  const points = runs.map((calls) => present(calls[0]).input["at"]);
  assertEquals(points, [
    { x: 1000, y: 1000 },
    { x: 1000 + PASTE_STEP, y: 1000 + PASTE_STEP },
    { x: 1000 + 2 * PASTE_STEP, y: 1000 + 2 * PASTE_STEP },
  ]);
  assertEquals(shown.length, 3, "the pasted blocks selected and shown each time");
  // Moved, the next paste starts again where the pointer is; off the board, the view's middle.
  state.pointer = { x: 10, y: 10 };
  clipboard.paste(data);
  state.pointer = null;
  clipboard.paste(data);
  await Promise.resolve();
  assertEquals(runs.slice(3).map((calls) => present(calls[0]).input["at"]), [
    { x: 10, y: 10 },
    { x: -500, y: -500 },
  ]);
});

Deno.test("clipboard: into the one frame selected at the copy's offset, or the frame under the point", async () => {
  const { ports, runs, state } = boardWith({ selection: ["n1"] });
  const data = memoryClipboard();
  const clipboard = new BoardClipboard(ports);
  clipboard.copy(data);
  // The note sat 100, 100 from its frame's corner; pasted into the frame, it sits there again.
  state.selection = ["f1"];
  clipboard.paste(data);
  await Promise.resolve();
  assertEquals(lastPaste(runs)["parent"], "f1");
  assertEquals(lastPaste(runs)["at"], { x: 200, y: 580 });
  // With nothing selected and the pointer in the frame, the paste joins it.
  state.selection = [];
  state.pointer = { x: 600, y: 900 };
  clipboard.paste(data);
  await Promise.resolve();
  assertEquals([lastPaste(runs)["parent"], lastPaste(runs)["at"]], ["f1", { x: 600, y: 900 }]);
  // The frame itself copied and still selected is not pasted into itself.
  state.selection = ["f1"];
  clipboard.copy(data);
  clipboard.paste(data);
  await Promise.resolve();
  assertEquals(lastPaste(runs)["at"], { x: 600 + PASTE_STEP, y: 900 + PASTE_STEP });
});

Deno.test("clipboard: cut copies, then removes everything copied as one change", async () => {
  const { ports, runs, state } = boardWith({ selection: ["f1"] });
  const data = memoryClipboard();
  assert(new BoardClipboard(ports).cut(data));
  await Promise.resolve();
  assertEquals(state.selection, []);
  assertEquals(runs.length, 1, "one change");
  // The frame goes with what it holds, in one call, as Delete takes it (#142).
  assertEquals(present(runs[0]).map((call) => [call.command, call.input]), [
    ["board.block.remove", { id: "f1", contents: true }],
  ]);
  assert(present(data.formats.get("text/plain")).includes("Plan"));
});

Deno.test("clipboard: a cut copies locked blocks, removes the rest and says so", async () => {
  const { ports, runs, said, state } = boardWith({ selection: ["s1", "s2"], locked: ["s2"] });
  const data = memoryClipboard();
  assert(new BoardClipboard(ports).cut(data));
  await Promise.resolve();
  const text = present(data.formats.get("text/plain"));
  assert(text.includes("Flights") && text.includes("Hotels"), "both copied");
  assertEquals(runs.length, 1, "one change");
  assertEquals(present(runs[0]).map((call) => call.input["id"]), ["s1"]);
  assertEquals(state.selection, ["s2"], "the locked one stays selected");
  assertEquals(said, [CUT_LOCKED_KEPT]);
});

Deno.test("clipboard: a cut of only locked blocks copies them and removes nothing", async () => {
  const { ports, runs, said, state } = boardWith({ selection: ["s1"], locked: ["s1"] });
  const data = memoryClipboard();
  assert(new BoardClipboard(ports).cut(data), "the cut is taken, so the copy is written");
  await Promise.resolve();
  assert(present(data.formats.get("text/plain")).includes("Flights"));
  assertEquals(runs, [], "no change");
  assertEquals(state.selection, ["s1"]);
  assertEquals(said, [CUT_LOCKED_KEPT]);
});

Deno.test("clipboard: a cut takes a frame and keeps the locked block inside it in place", async () => {
  const { ports, runs, said, state } = boardWith({ selection: ["f1", "s1"], locked: ["n1"] });
  const data = memoryClipboard();
  assert(new BoardClipboard(ports).cut(data));
  await Promise.resolve();
  // As Delete does (#142): the frame goes, the locked note it held stays where it is.
  assertEquals(present(runs[0]).map((call) => call.input), [{ id: "f1", contents: true }, {
    id: "s1",
  }]);
  assertEquals(state.selection, []);
  assertEquals(said, [CUT_LOCKED_KEPT]);
  assert(present(data.formats.get("text/plain")).includes("Plan"), "the frame was copied");
});

Deno.test("clipboard: a cut of a frame and a block inside it removes the frame once", async () => {
  const { ports, runs, said } = boardWith({ selection: ["n1", "f1"] });
  assert(new BoardClipboard(ports).cut(memoryClipboard()));
  await Promise.resolve();
  assertEquals(present(runs[0]).map((call) => call.input), [{ id: "f1", contents: true }]);
  assertEquals(said, []);
});

Deno.test("clipboard: a copy on one board pastes on another with its connector", async () => {
  const first = boardWith();
  const second = boardWith({ selection: [] });
  const data = memoryClipboard();
  new BoardClipboard(first.ports).copy(data);
  // Only the HTML survived, as when a custom format is dropped on the way.
  const html = memoryClipboard();
  html.setData("text/html", present(data.formats.get("text/html")));
  assert(new BoardClipboard(second.ports).paste(html));
  await Promise.resolve();
  const read = readFragment(lastPaste(second.runs)["fragment"]);
  assert(read.ok);
  assertEquals([read.fragment.blocks.length, read.fragment.connectors.length], [2, 1]);
});

Deno.test("clipboard: a newer copy is refused by name; empty text from elsewhere is left alone", async () => {
  const { ports, runs, said } = boardWith();
  const clipboard = new BoardClipboard(ports);
  const data = memoryClipboard();
  clipboard.copy(data);
  const newer = {
    ...JSON.parse(present(data.formats.get(FRAGMENT_TYPE))),
    version: FRAGMENT_VERSION + 1,
  };
  data.setData(FRAGMENT_TYPE, JSON.stringify(newer));
  assert(clipboard.paste(data));
  await Promise.resolve();
  assertEquals([runs.length, said], [0, [NEWER_FRAGMENT_MESSAGE]]);
  const text = memoryClipboard();
  text.setData("text/plain", " \n\t ");
  text.setData("text/html", "   ");
  assertEquals(clipboard.paste(text), false);
});

Deno.test("clipboard: hostile clipboards are read as nothing or refused, never thrown", async () => {
  await expectPrototypeUntouched(async () => {
    // Each hostile clipboard is pasted; none may reach the board or change a prototype.
    const { ports, runs } = boardWith();
    const clipboard = new BoardClipboard(ports);
    const hostile = [
      `{"__proto__":{"polluted":true}}`,
      `{"format":"notorious.fragment","version":1,"blocks":[{"x":NaN}]}`,
      "not json",
      "x".repeat(30 * 1024 * 1024),
    ];
    for (const value of hostile) {
      const data = memoryClipboard();
      data.setData(FRAGMENT_TYPE, value);
      clipboard.paste(data);
    }
    const html = memoryClipboard();
    html.setData("text/html", `<div ${FRAGMENT_ATTRIBUTE}="${toBase64Url("[1,2")}"><script>`);
    assertEquals(clipboardFragment(html), undefined);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(clipboardFragment({ getData: () => word, setData: () => {} }), undefined);
    }
    const throwing: ClipboardData = {
      getData: () => {
        throw new DOMException("denied", "NotAllowedError");
      },
      setData: () => {},
    };
    assertEquals(clipboardFragment(throwing), undefined);
    await Promise.resolve();
    assertEquals(runs, [], "nothing hostile reached the board");
  });
});

Deno.test("clipboard: while an edit is open or a gesture runs, the clipboard is not the board's", () => {
  const { ports, state } = boardWith();
  state.ready = false;
  const clipboard = new BoardClipboard(ports);
  const data = memoryClipboard();
  assertEquals([clipboard.copy(data), clipboard.cut(data), clipboard.paste(data)], [
    false,
    false,
    false,
  ]);
  assertEquals(data.formats.size, 0);
});

Deno.test("clipboard: the menu's rows ask the browser, and a refused read says so", async () => {
  const { ports, said, runs } = boardWith();
  const asked: string[] = [];
  let clipboard: BoardClipboard | null = null;
  const system: SystemClipboard = {
    request: (kind) => {
      asked.push(`${kind} ${clipboard?.asked(kind) === true}`);
      return kind === "copy";
    },
    readHtml: () => Promise.resolve(null),
    writeImage: () => Promise.resolve(false),
    writeLink: () => Promise.resolve(false),
  };
  clipboard = new BoardClipboard(ports, system);
  clipboard.request("copy");
  clipboard.request("cut");
  assertEquals(asked, ["copy true", "cut true"]);
  assertEquals(clipboard.asked("copy"), false, "only while the browser makes the event");
  await clipboard.pasteFromSystem({ x: 5, y: 5 });
  assertEquals(said, ["Couldn't write the clipboard", CLIPBOARD_REFUSED]);
  assertEquals(runs, []);
});

Deno.test("clipboard events: the board takes them unless a field, an editor or a menu has the keyboard", () => {
  const { ports, runs } = boardWith();
  const clipboard = new BoardClipboard(ports);
  const event = (data: ClipboardData | null) => {
    let prevented = false;
    return {
      prevented: () => prevented,
      value: {
        target: null,
        clipboardData: data,
        preventDefault: () => {
          prevented = true;
        },
      },
    };
  };
  assertEquals(boardTakes(null), true);
  // No clipboard data at all: nothing to do.
  const empty = event(null);
  handleClipboardEvent(clipboard, "copy", empty.value);
  assertEquals([empty.prevented(), runs.length], [false, 0]);
  // A copy the board makes is not passed on; nor is a paste of text from another app (#193).
  const data = memoryClipboard();
  const copy = event(data);
  handleClipboardEvent(clipboard, "copy", copy.value);
  assertEquals(copy.prevented(), true);
  const text = memoryClipboard();
  text.setData("text/plain", "words");
  const paste = event(text);
  handleClipboardEvent(clipboard, "paste", paste.value);
  assertEquals(paste.prevented(), true);
  // An empty one is left to the page.
  const blank = event(memoryClipboard());
  handleClipboardEvent(clipboard, "paste", blank.value);
  assertEquals(blank.prevented(), false);
});

/**
 * A clipboard of the browser's holding `html` to read, or refusing with null, on a clock the
 * test moves.
 */
function inPlaceClipboard(ports: ClipboardPorts, html: string | null = null) {
  const clock = { now: 0 };
  const system: SystemClipboard = {
    request: () => true,
    readHtml: () => Promise.resolve(html),
    writeImage: () => Promise.resolve(false),
    writeLink: () => Promise.resolve(false),
  };
  return { clock, clipboard: new BoardClipboard(ports, system, () => clock.now) };
}

/**
 * A copy of `selection` on the board `boardWith` makes.
 */
function copied(selection: readonly string[]): ClipboardData & {
  readonly formats: Map<string, string>;
} {
  const data = memoryClipboard();
  assert(new BoardClipboard(boardWith({ selection }).ports).copy(data));
  return data;
}

/**
 * Only the plain text of a copy, as the browser's paste event for Ctrl+Shift+V carries it.
 */
function plainOnly(data: ClipboardData): ClipboardData & { readonly formats: Map<string, string> } {
  const plain = memoryClipboard();
  plain.setData("text/plain", data.getData("text/plain"));
  return plain;
}

/**
 * Lets the reads and runs a paste starts settle.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

Deno.test("paste in place: Ctrl+Shift+V pastes where the blocks were copied, with no at", async () => {
  const { ports, runs, shown } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports);
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  assert(clipboard.paste(copied(["s1", "s2"])), "the board takes the paste");
  await settle();
  const input = lastPaste(runs);
  assertEquals("at" in input, false, "no point: the copy's own place");
  assertEquals(input["parent"], null, "no frame under the copy's middle");
  assertEquals(shown, [["p1"]], "selected and shown, off screen or not");
});

Deno.test("paste in place: the frame under the copy's middle, or the one selected around it", async () => {
  // The note copied from inside the frame goes back into it.
  const board = boardWith({ selection: [] });
  const first = inPlaceClipboard(board.ports);
  first.clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  first.clipboard.paste(copied(["n1"]));
  await settle();
  assertEquals(lastPaste(board.runs)["parent"], "f1");
  // The one frame selected takes it when the copy's middle is inside it.
  const framed = boardWith({ selection: ["f1"] });
  const second = inPlaceClipboard(framed.ports);
  second.clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  second.clipboard.paste(copied(["n1"]));
  await settle();
  assertEquals(lastPaste(framed.runs)["parent"], "f1");
  // A copy whose middle is outside the selected frame goes by what is under its middle.
  const outside = boardWith({ selection: ["f1"] });
  const third = inPlaceClipboard(outside.ports);
  third.clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  third.clipboard.paste(copied(["s1"]));
  await settle();
  assertEquals(lastPaste(outside.runs)["parent"], null);
});

Deno.test("paste in place: a frame pasted over itself does not go inside itself", async () => {
  const { ports, runs } = boardWith({ selection: ["f1"] });
  const { clipboard } = inPlaceClipboard(ports);
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  clipboard.paste(copied(["f1"]));
  await settle();
  assertEquals(lastPaste(runs)["parent"], null);
});

Deno.test("paste in place: plain text in the event, the copy read through the browser", async () => {
  const html = present(copied(["s1"]).formats.get("text/html"));
  const { ports, runs } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports, html);
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  assert(clipboard.paste(plainOnly(copied(["s1"]))), "taken, though it holds plain text only");
  await settle();
  assertEquals("at" in lastPaste(runs), false);
});

Deno.test("paste in place: nothing to read says so; a refused read says so", async () => {
  const empty = boardWith({ selection: [] });
  const none = inPlaceClipboard(empty.ports, "");
  none.clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  none.clipboard.paste(memoryClipboard());
  await settle();
  assertEquals([empty.runs, empty.said], [[], [NOTHING_IN_PLACE]]);
  const refusing = boardWith({ selection: [] });
  const refused = inPlaceClipboard(refusing.ports, null);
  refused.clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  refused.clipboard.paste(memoryClipboard());
  await settle();
  assertEquals([refusing.runs, refusing.said], [[], [CLIPBOARD_REFUSED]]);
});

Deno.test("paste as is: Ctrl+Shift+V with text from another app pastes its plain text (#193)", async () => {
  for (const html of ["", null, "<b>no copy of blocks</b>"]) {
    const { ports, runs, said } = boardWith({ selection: [], pointer: { x: 10, y: 20 } });
    const { clipboard } = inPlaceClipboard(ports, html);
    clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
    const data = memoryClipboard();
    data.setData("text/plain", "# Plan\nhttps://example.com");
    assert(clipboard.paste(data));
    await settle();
    assertEquals(said, []);
    assertEquals(present(runs.at(-1)?.[0]), {
      command: CLIPBOARD_PASTE_COMMAND,
      input: {
        text: "# Plan\nhttps://example.com",
        asIs: true,
        at: { x: 10, y: 20 },
        parent: null,
      },
    });
  }
});

Deno.test("paste text: Ctrl+V with text, HTML or an address from another app makes one note", async () => {
  const { ports, runs, shown } = boardWith({ selection: ["s1"], pointer: { x: 10, y: 20 } });
  const clipboard = new BoardClipboard(ports);
  const pasted = async (formats: Record<string, string>) => {
    const data = memoryClipboard();
    for (const [format, value] of Object.entries(formats)) data.setData(format, value);
    assert(clipboard.paste(data), "taken");
    await settle();
    const call = present(runs.at(-1)?.[0]);
    assertEquals(call.command, CLIPBOARD_PASTE_COMMAND);
    return call.input;
  };
  // Plain text, at the pointer, with a sticky selected: a new note, the sticky kept.
  assertEquals(await pasted({ "text/plain": "Hello\nWorld" }), {
    text: "Hello\nWorld",
    at: { x: 10, y: 20 },
    parent: null,
  });
  assertEquals(shown.at(-1), ["p1"], "the note selected and shown");
  // HTML before plain text; a lone address before both, as Edge's link format writes it.
  assertEquals(
    (await pasted({ "text/plain": "Plan", "text/html": "<h1>Plan</h1>" }))["html"],
    "<h1>Plan</h1>",
  );
  const link = await pasted({
    "text/plain": "https://example.com",
    "text/html": "<a href='https://example.com'>Example</a>",
  });
  assertEquals([link["text"], link["html"]], ["https://example.com", undefined]);
  // Each paste without moving lands 24 further.
  assertEquals(link["at"], { x: 10 + 2 * PASTE_STEP, y: 20 + 2 * PASTE_STEP });
  // Into the frame under the point, or the one frame selected.
  const framed = boardWith({ selection: [], pointer: { x: 400, y: 600 } });
  const inFrame = new BoardClipboard(framed.ports);
  const words = memoryClipboard();
  words.setData("text/plain", "words");
  inFrame.paste(words);
  await settle();
  assertEquals(present(framed.runs.at(-1)?.[0]).input["parent"], "f1");
  const selected = boardWith({ selection: ["f1"], pointer: null });
  new BoardClipboard(selected.ports).paste(words);
  await settle();
  assertEquals(present(selected.runs.at(-1)?.[0]).input, {
    text: "words",
    at: { x: 400, y: 700 },
    parent: "f1",
  });
});

Deno.test("paste text: too much is said and not sent; an open edit keeps its paste", async () => {
  const { ports, runs, said, state } = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(ports);
  const huge = memoryClipboard();
  huge.setData("text/plain", "x".repeat(2 * MAX_PASTED_TEXT + 1));
  assert(clipboard.paste(huge));
  const markup = memoryClipboard();
  markup.setData("text/html", "<p>".repeat(MAX_PASTED_HTML / 3 + 1));
  assert(clipboard.paste(markup));
  await settle();
  assertEquals([runs, said], [[], [TOO_MUCH_TEXT, TOO_MUCH_TEXT]]);
  // While an edit is open the editor takes the paste.
  state.ready = false;
  const words = memoryClipboard();
  words.setData("text/plain", "words");
  assertEquals(clipboard.paste(words), false);
});

Deno.test("paste text: the menu's Paste here pastes HTML from another app at its point", async () => {
  const { ports, runs } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports, "<ul><li>a</li></ul>");
  await clipboard.pasteFromSystem({ x: 5, y: 6 });
  assertEquals(present(runs.at(-1)?.[0]).input, {
    html: "<ul><li>a</li></ul>",
    at: { x: 5, y: 6 },
    parent: null,
  });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(externalContent({ getData: () => word, setData: () => {} }), { html: word });
  }
});

Deno.test("paste in place: only the paste Ctrl+Shift+V makes, and only soon after it", async () => {
  const { ports, runs } = boardWith({ selection: [], pointer: { x: 1000, y: 1000 } });
  const { clipboard, clock } = inPlaceClipboard(ports);
  // A key whose event never came does not turn a later Ctrl+V into a paste in place.
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  clock.now = IN_PLACE_WINDOW + 1;
  clipboard.paste(copied(["s1"]));
  await settle();
  assertEquals(lastPaste(runs)["at"], { x: 1000, y: 1000 });
  // Another clipboard key after it makes the paste a plain one.
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  clipboard.keyPressed("app.board.paste");
  clipboard.paste(copied(["s1"]));
  await settle();
  assertEquals("at" in lastPaste(runs), true);
  // A paste in place is used up by its event.
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  clipboard.paste(copied(["s1"]));
  clipboard.paste(copied(["s1"]));
  await settle();
  assertEquals("at" in lastPaste(runs), true, "the second paste is at the pointer");
  // Hostile command names are plain keys.
  for (
    const word of [...PROTOTYPE_WORDS, "app.board.paste_in_place ", "APP.BOARD.PASTE_IN_PLACE"]
  ) {
    clipboard.keyPressed(word);
    clipboard.paste(copied(["s1"]));
    await settle();
    assertEquals("at" in lastPaste(runs), true, word);
  }
});

Deno.test("paste in place: while the clipboard is not the board's, the key is forgotten", async () => {
  const { ports, runs, state } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports);
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  state.ready = false;
  assertEquals(clipboard.paste(copied(["s1"])), false);
  state.ready = true;
  clipboard.paste(copied(["s1"]));
  await settle();
  assertEquals("at" in lastPaste(runs), true);
});

Deno.test("paste in place: a copy past the board's edge is refused by name, never moved", async () => {
  const data = copied(["s1"]);
  const read = readFragment(JSON.parse(present(data.formats.get(FRAGMENT_TYPE))));
  assert(read.ok);
  const far = MAX_COORDINATE + 1;
  const { fragment } = read;
  data.setData(
    FRAGMENT_TYPE,
    JSON.stringify({
      ...fragment,
      blocks: fragment.blocks.map((one) => ({ ...one, x: far })),
      origin: { ...fragment.origin, bounds: { ...fragment.origin.bounds, x: far } },
    }),
  );
  const { ports, runs, said } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports);
  clipboard.keyPressed(PASTE_IN_PLACE_COMMAND);
  clipboard.paste(data);
  await settle();
  assertEquals(runs, []);
  assertEquals(said.length, 1);
  assert(present(said[0]).length > 0);
});

Deno.test("paste in place: the menu's row reads the clipboard and pastes in place", async () => {
  const html = present(copied(["n1"]).formats.get("text/html"));
  const { ports, runs } = boardWith({ selection: [] });
  const { clipboard } = inPlaceClipboard(ports, html);
  await clipboard.pasteFromSystem(IN_PLACE);
  assertEquals(lastPaste(runs)["parent"], "f1");
  assertEquals("at" in lastPaste(runs), false);
});

/**
 * A clipboard holding spreadsheet cells, as Excel or Google Sheets write them.
 */
function cells(rows: readonly (readonly string[])[]) {
  const data = memoryClipboard();
  data.setData("text/plain", rows.map((row) => row.join("\t")).join("\r\n") + "\r\n");
  data.setData(
    "text/html",
    `<table>${
      rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")
    }</table>`,
  );
  return data;
}

Deno.test("paste cells: a block of cells is one paste of stickies, offering Paste as text", async () => {
  const board = boardWith({ selection: [], pointer: { x: 10, y: 20 } });
  board.state.created = ["c1", "c2", "c3", "c4", "c5", "c6"];
  const clipboard = new BoardClipboard(board.ports);
  assert(clipboard.paste(cells([["a", "b"], ["c", "d"], ["e", "f"]])));
  await settle();
  assertEquals(present(board.runs.at(-1)?.[0]), {
    command: CLIPBOARD_PASTE_COMMAND,
    input: { table: [["a", "b"], ["c", "d"], ["e", "f"]], at: { x: 10, y: 20 }, parent: null },
  });
  assertEquals(board.shown.at(-1), board.state.created, "every sticky selected");
  const [offer] = board.offers;
  assertEquals(offer?.message, "Pasted 6 stickies");
  assertEquals(offer?.action.label, "Paste as text");
  // Paste as text removes the stickies and pastes one note, as one change, in the same place.
  board.state.created = ["n1"];
  offer?.action.run();
  await settle();
  const change = present(board.runs.at(-1));
  assertEquals(change.map((call) => call.command), [
    ...["c1", "c2", "c3", "c4", "c5", "c6"].map(() => "board.block.remove"),
    CLIPBOARD_PASTE_COMMAND,
  ]);
  assertEquals(change.at(-1)?.input, {
    table: [["a", "b"], ["c", "d"], ["e", "f"]],
    as: "text",
    at: { x: 10, y: 20 },
    parent: null,
  });
});

Deno.test("paste cells: a single cell is one sticky with no offer; empty cells paste nothing", async () => {
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  const one = memoryClipboard();
  one.setData("text/plain", "42\r\n");
  one.setData("text/html", "<table><tr><td>42</td></tr></table>");
  assert(clipboard.paste(one));
  await settle();
  assertEquals(present(board.runs.at(-1)?.[0]).input["table"], [["42"]]);
  assertEquals(board.offers, []);
  const empty = memoryClipboard();
  empty.setData("text/html", "<table><tr><td> </td></tr></table>");
  assertEquals(clipboard.paste(empty), false);
});

Deno.test("paste cells: past the limits nothing is pasted, with an offer to paste as text", async () => {
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  const wide = Array.from({ length: 50 }, () => Array.from({ length: 101 }, () => "x"));
  assert(clipboard.paste(cells(wide)));
  await settle();
  assertEquals([board.runs, board.said], [[], [TOO_MANY_CELLS]]);
  const asText = present(board.actions.at(-1));
  assertEquals(asText.label, "Paste as text");
  asText.run();
  await settle();
  assertEquals(present(board.runs.at(-1)?.[0]).input["as"], "text");
});

Deno.test("paste lines: lines pasted as one note offer to split them, first with the sticky tool", async () => {
  for (const tool of ["select", "sticky"]) {
    const board = boardWith({ selection: [], pointer: { x: 0, y: 0 } });
    board.state.tool = tool;
    const clipboard = new BoardClipboard(board.ports);
    const lines = memoryClipboard();
    lines.setData("text/plain", "a\nb\n\nc\nd");
    assert(clipboard.paste(lines));
    await settle();
    const offer = present(board.offers[0]);
    assertEquals(offer.message, "Pasted as one note");
    assertEquals(offer.action.label, tool === "sticky" ? "Make 4 stickies" : "Split into stickies");
    offer.action.run();
    await settle();
    const change = present(board.runs.at(-1));
    assertEquals(change.map((call) => call.command), [
      "board.block.remove",
      CLIPBOARD_PASTE_COMMAND,
    ]);
    assertEquals(change[1]?.input, {
      text: "a\nb\n\nc\nd",
      as: "lines",
      at: { x: 0, y: 0 },
      parent: null,
    });
  }
  // One line, an address, or text pasted as it is offer nothing.
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  for (const plain of ["one line", "https://example.com"]) {
    const data = memoryClipboard();
    data.setData("text/plain", plain);
    clipboard.paste(data);
  }
  await settle();
  assertEquals(board.offers, []);
});

Deno.test("paste a block link: pasted as text, offering to go to its blocks (#225)", async () => {
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  const link = `notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1,n2`;
  const data = memoryClipboard();
  data.setData("text/plain", ` ${link}\n`);
  assert(clipboard.paste(data));
  await settle();
  const offer = present(board.offers[0]);
  assertEquals([offer.message, offer.action.label], ["Pasted a block link", "Go to block"]);
  offer.action.run();
  assertEquals(board.goes, ["01JABCDEFGHJKMNPQRSTVWXYZ0 n1,n2"]);
  // Look-alikes and other addresses offer nothing to go to.
  const plain = boardWith({ selection: [] });
  const other = new BoardClipboard(plain.ports);
  for (const text of [`${link}/x`, link.replace("n1", "nı"), "notorious://boards/../blocks/n1"]) {
    const look = memoryClipboard();
    look.setData("text/plain", text);
    other.paste(look);
  }
  await settle();
  assertEquals(
    [plain.offers.filter((each) => each.message === "Pasted a block link"), plain.goes],
    [
      [],
      [],
    ],
  );
});

Deno.test("paste lines: splitting 5,001 lines makes nothing and says the limit", async () => {
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  const lines = memoryClipboard();
  lines.setData(
    "text/plain",
    Array.from({ length: 5_001 }, (_, index) => `idea ${index}`).join("\n"),
  );
  clipboard.paste(lines);
  await settle();
  const before = board.runs.length;
  present(board.offers[0]).action.run();
  await settle();
  assertEquals([board.runs.length, board.said.at(-1)], [before, TOO_MANY_CELLS]);
});

/**
 * A 2D context that paints nowhere.
 */
function silentContext(): ImageContext {
  const nothing = () => {};
  // Every field a painter sets, and every call it makes, doing nothing.
  return {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: nothing,
    closePath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    quadraticCurveTo: nothing,
    bezierCurveTo: nothing,
    rect: nothing,
    roundRect: nothing,
    arc: nothing,
    ellipse: nothing,
    fill: nothing,
    stroke: nothing,
    fillRect: nothing,
    fillText: nothing,
    measureText: (text: string) => ({ width: text.length }),
    save: nothing,
    restore: nothing,
    translate: nothing,
    rotate: nothing,
    scale: nothing,
    clip: nothing,
  };
}

/**
 * A board whose clipboard paints images on a canvas that records nothing and writes them through
 * `written`, which answers whether the clipboard took the PNG.
 */
function imageBoard(
  selection: readonly string[],
  written: (png: Promise<Blob>) => Promise<boolean> = (png) => png.then(() => true),
) {
  const board = boardWith({ selection });
  const notices: string[] = [];
  const pngs: Blob[] = [];
  // The board's ports, with images painted from its blocks on a canvas that paints nothing.
  const ports: ClipboardPorts = {
    ...board.ports,
    image: (ids) =>
      imageSourceOf(ids, {
        drawn: board.ports.blocks(),
        connectors: board.ports.connectors(),
        paths: new Map(),
        theme: FALLBACK_THEME,
      }),
    notify: (message) => void notices.push(message),
    nextFrame: () => Promise.resolve(),
    canvas: (width, height) => ({
      context: silentContext(),
      png: () => Promise.resolve(new Blob([`${width}x${height}`], { type: "image/png" })),
    }),
  };
  // A clipboard that keeps each PNG it takes.
  const system: SystemClipboard = {
    request: () => true,
    readHtml: () => Promise.resolve(null),
    writeLink: () => Promise.resolve(true),
    writeImage: async (png) => {
      const ok = await written(png);
      if (ok) pngs.push(await png);
      return ok;
    },
  };
  return { ...board, notices, pngs, clipboard: new BoardClipboard(ports, system) };
}

Deno.test("copy as image: the selection and what its frames hold, at twice the scale", async () => {
  const board = imageBoard(["f1", "s1"]);
  await board.clipboard.copyImage();
  // s1 (0, 0, 200 by 160) and the frame (0, 400, 800 by 600) holding n1: 800 by 1000, 16 round.
  assertEquals(await present(board.pngs[0]).text(), "1664x2064");
  assertEquals(board.notices, [COPIED_AS_IMAGE]);
});

Deno.test("copy as image: nothing selected, an open edit, a refusing clipboard", async () => {
  const none = imageBoard([]);
  await none.clipboard.copyImage();
  assertEquals([none.said, none.pngs], [[SELECT_TO_COPY_IMAGE], []]);
  const editing = imageBoard(["s1"]);
  editing.state.ready = false;
  await editing.clipboard.copyImage();
  assertEquals([editing.said, editing.pngs, editing.notices], [[], [], []]);
  const refusing = imageBoard(["s1"], () => Promise.resolve(false));
  await refusing.clipboard.copyImage();
  assertEquals([refusing.said, refusing.notices], [[IMAGE_UNWRITTEN], []]);
  // A board that is not drawn has nothing to paint.
  const undrawn = boardWith({ selection: ["s1"] });
  await new BoardClipboard({ ...undrawn.ports, image: () => null }).copyImage();
  assertEquals(undrawn.said, [SELECT_TO_COPY_IMAGE]);
});

Deno.test("copy as image: a huge selection is scaled down to fit and says so", async () => {
  const board = imageBoard(["s1", "s2"]);
  // Two blocks a million units apart: the image is held to 8,192 pixels.
  const far = { ...present(board.ports.blocks()[1]), x: 1_000_000 };
  const blocks = [present(board.ports.blocks()[0]), far];
  const clipboard = new BoardClipboard({
    ...board.ports,
    blocks: () => blocks,
    image: (ids) =>
      imageSourceOf(ids, {
        drawn: blocks,
        connectors: [],
        paths: new Map(),
        theme: FALLBACK_THEME,
      }),
    notify: (message) => void board.notices.push(message),
    nextFrame: () => Promise.resolve(),
    canvas: (width, height) => ({
      context: silentContext(),
      png: () => Promise.resolve(new Blob([`${width}x${height}`], { type: "image/png" })),
    }),
  }, {
    request: () => true,
    readHtml: () => Promise.resolve(null),
    writeImage: () => Promise.resolve(true),
    writeLink: () => Promise.resolve(true),
  });
  await clipboard.copyImage();
  assertEquals(board.notices, [IMAGE_SCALED_DOWN]);
});

Deno.test("imageSourceOf: frames' contents at any depth, connectors inside only, loops end", () => {
  const drawn = [
    block("f1", "frame", { x: 0, y: 0 }),
    block("f2", "frame", { x: 0, y: 0 }, { parent: "f1" }),
    block("n1", "note", { x: 0, y: 0 }, { parent: "f2" }),
    block("out", "note", { x: 0, y: 0 }),
    block("a", "frame", { x: 0, y: 0 }, { parent: "b" }),
    block("b", "frame", { x: 0, y: 0 }, { parent: "a" }),
  ];
  const path: ConnectorPath = {
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
    lineStart: { x: 0, y: 0 },
    lineEnd: { x: 1, y: 1 },
    via: [],
    line: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    runs: null,
    caps: [],
    width: 2,
    angle: 0,
    bounds: { x: 0, y: 0, w: 1, h: 1 },
  };
  // A frame taken takes what it holds; a loop of frames ends; only lines inside come.
  const source = imageSourceOf(["f1", "a"], {
    drawn,
    connectors: [
      { id: "in", from: "n1", to: "f2", label: "" },
      { id: "across", from: "n1", to: "out", label: "" },
      { id: "free", from: "n1", to: { x: 5, y: 5 }, label: "" },
    ],
    paths: new Map([["in", path], ["across", path], ["free", path]]),
    theme: FALLBACK_THEME,
  });
  assertEquals(source.blocks.map((one) => one.id), ["f1", "f2", "n1", "a", "b"]);
  assertEquals(source.paths.length, 1);
  assertEquals(
    imageSourceOf(PROTOTYPE_WORDS, {
      drawn,
      connectors: [],
      paths: new Map(),
      theme: FALLBACK_THEME,
    }).blocks,
    [],
  );
});

Deno.test("clipboard: a pasted screenshot becomes an image at the pointer (#195)", async () => {
  const { ports, runs } = boardWith({ pointer: { x: 120, y: 80 } });
  const pasted: { names: string[]; at: Point }[] = [];
  const clipboard = new BoardClipboard({
    ...ports,
    addPictures: (files, at) => {
      pasted.push({ names: files.map((file) => file.name), at });
      return Promise.resolve();
    },
  });
  const screenshot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "image.png", {
    type: "image/png",
  });
  const data = { ...memoryClipboard(), files: [screenshot] };
  assertEquals(clipboard.paste(data), true, "the board takes the paste");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(pasted, [{ names: ["image.png"], at: { x: 120, y: 80 } }]);
  assertEquals(runs, [], "no blocks pasted as text");
  // A file that is not a picture is left to the rest of the paste.
  const other = { ...memoryClipboard(), files: [new File(["x"], "a.txt", { type: "text/plain" })] };
  assertEquals(pastedPictures(other), []);
  assertEquals(pastedPictures(memoryClipboard()), []);
});

Deno.test("bulk stickies: one paste of lines at the middle of the view, in the choice, all selected (#655)", async () => {
  const board = boardWith({ selection: [] });
  board.state.created = ["p1", "p2"];
  const clipboard = new BoardClipboard({
    ...board.ports,
    sticky: () => ({ color: "pink", size: "M" }),
  });
  await clipboard.bulkStickies("Flights\n\nHotel");
  // The view's middle, not the pointer: the pointer is over the panel.
  assertEquals(board.runs, [[{
    command: CLIPBOARD_PASTE_COMMAND,
    input: {
      text: "Flights\n\nHotel",
      as: "lines",
      sticky: { color: "pink", size: "M" },
      at: { x: -500, y: -500 },
      parent: null,
    },
  }]]);
  assertEquals(board.shown, [["p1", "p2"]]);
  assertEquals(board.offers, [], "nothing to offer");
  // With a frame selected, they go into it.
  const framed = boardWith({ selection: ["f1"] });
  await new BoardClipboard(framed.ports).bulkStickies("a");
  assertEquals(Reflect.get(Object(framed.runs[0]?.[0]?.input), "sticky"), undefined, "no choice");
  assertEquals(Reflect.get(Object(framed.runs[0]?.[0]?.input), "parent"), "f1");
});

Deno.test("bulk stickies: boundary and hostile: nothing but space, 5,001 lines, too much text", async () => {
  const board = boardWith({ selection: [] });
  const clipboard = new BoardClipboard(board.ports);
  await clipboard.bulkStickies(" \r\n\t\u2028");
  const many = Array.from({ length: 5_001 }, (_, line) => `idea ${line}`).join("\n");
  await clipboard.bulkStickies(many);
  await clipboard.bulkStickies("x".repeat(1_000_001));
  assertEquals(board.runs, [], "nothing sent");
  assertEquals(board.said, [TOO_MANY_CELLS, TOO_MUCH_TEXT]);
  // Exactly 5,000 lines are sent, and script-shaped lines are text.
  await clipboard.bulkStickies(
    many.split("\n").slice(0, 4_999).concat("<img onerror=x>").join("\n"),
  );
  assertEquals(board.runs.length, 1);
});

Deno.test("paste cells and lines: stickies take the sticky tool's color and size, a note none (#655)", async () => {
  const board = boardWith({ selection: [], pointer: { x: 10, y: 20 } });
  const sticky = { color: "blue", size: "L" } as const;
  const clipboard = new BoardClipboard({ ...board.ports, sticky: () => sticky });
  // Cells pasted as stickies carry the choice; Paste as text, one note, does not.
  board.state.created = ["c1", "c2"];
  assert(clipboard.paste(cells([["a", "b"]])));
  await settle();
  assertEquals(Reflect.get(Object(board.runs.at(-1)?.[0]?.input), "sticky"), sticky);
  board.offers[0]?.action.run();
  await settle();
  assertEquals(Reflect.get(Object(board.runs.at(-1)?.at(-1)?.input), "sticky"), undefined);
  // Lines pasted as one note carry none; Split into stickies does.
  board.state.created = ["n1"];
  const lines = memoryClipboard();
  lines.setData("text/plain", "one\ntwo");
  assert(clipboard.paste(lines));
  await settle();
  assertEquals(Reflect.get(Object(board.runs.at(-1)?.[0]?.input), "sticky"), undefined);
  board.offers.at(-1)?.action.run();
  await settle();
  assertEquals(Reflect.get(Object(board.runs.at(-1)?.at(-1)?.input), "sticky"), sticky);
});

Deno.test("paste an address: embed is asked for only while Link previews is on, and only for an address (#182)", async () => {
  const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const sent = async (
    on: boolean | undefined,
    content: Parameters<BoardClipboard["pasteContent"]>[0],
  ) => {
    const board = boardWith({ selection: [], pointer: { x: 10, y: 20 } });
    const ports = on === undefined ? board.ports : { ...board.ports, embedVideos: () => on };
    await new BoardClipboard(ports).pasteContent(content);
    return Reflect.get(Object(board.runs.at(-1)?.[0]?.input), "embed");
  };
  // On: an address, as text or as a dropped link, asks for an embed.
  assertEquals(await sent(true, { text: video }), true);
  assertEquals(await sent(true, { url: video }), true);
  // Off, or no setting at all: nothing is asked, so it is the plain card as before.
  assertEquals(await sent(false, { text: video }), undefined);
  assertEquals(await sent(undefined, { text: video }), undefined);
  // Cells, lines and HTML are never an address, so they ask for none, on or off.
  assertEquals(await sent(true, { table: [["a", "b"]] }), undefined);
  assertEquals(await sent(true, { text: "one\ntwo", as: "lines" }), undefined);
  assertEquals(await sent(true, { html: "<p>hello</p>" }), undefined);
});

Deno.test("clipboard: an image cuts a line to the clipping frames among its blocks (#1102)", () => {
  // A clipping frame with a card in it, a card outside, and a line between them.
  const frame = block("f1", "frame", { x: 0, y: 0, w: 300, h: 300 }, { clip: true });
  const inside = block("in", "sticky", { x: 10, y: 100, w: 20, h: 20 }, { parent: "f1" });
  const outside = block("out", "sticky", { x: 600, y: 100, w: 20, h: 20 });
  const connector = { id: "c1", from: "in", to: "out", label: "" };
  const path = pathBetween({ x: 30, y: 110 }, { x: 600, y: 110 }, 2, DEFAULT_CAPS);
  const paths = new Map(path === null ? [] : [["c1", path] as const]);
  const source = (ids: string[], drawn: SceneBlock[]) =>
    imageSourceOf(ids, { drawn, connectors: [connector], paths, theme: FALLBACK_THEME });
  // With the frame in the picture the line is cut to it; without it, nothing cuts the line.
  const withFrame = source(["f1", "out"], [frame, inside, outside]);
  assertEquals(withFrame.paths[0]?.clip, [{ x: 0, y: 0, w: 300, h: 300 }]);
  const without = source(["in", "out"], [inside, outside]);
  assertEquals(without.paths[0]?.clip, undefined);
  // A connector whose path is gone, or one named like a prototype word, adds nothing.
  assertEquals(
    imageSourceOf(["f1", "out"], {
      drawn: [frame, inside, outside],
      connectors: [{ ...connector, id: "__proto__" }],
      paths,
      theme: FALLBACK_THEME,
    }).paths,
    [],
  );
});

Deno.test("clipboard: a fragment dropped at a point has its top start there, in the frame under its middle (#3431)", async () => {
  const { ports, runs, shown, state } = boardWith({ selection: ["s1", "s2"] });
  const data = memoryClipboard();
  const clipboard = new BoardClipboard(ports);
  clipboard.copy(data);
  const value = present(clipboardFragment(data), "the copy");
  const bounds = readFragment(value).ok ? { w: 500, h: 160 } : { w: 0, h: 0 };
  // The copy of the two stickies is 500 by 160: dropped at 100, 100, its middle is 350, 180.
  state.selection = ["f1"];
  await clipboard.dropFragment(value, { x: 100, y: 100 });
  assertEquals(lastPaste(runs)["at"], { x: 100 + bounds.w / 2, y: 100 + bounds.h / 2 });
  // The selected frame does not take it, and a second drop at the same point is not stepped.
  assertEquals(lastPaste(runs)["parent"], undefined);
  await clipboard.dropFragment(value, { x: 100, y: 100 });
  assertEquals(lastPaste(runs)["at"], { x: 350, y: 180 });
  assertEquals(shown.length, 2, "each drop selects and shows what it adds");
  // With no point it is pasted centered on the middle of the view, as a Place with no point is.
  state.selection = [];
  await clipboard.dropFragment(value);
  assertEquals(lastPaste(runs)["at"], { x: -500, y: -500 });
  // Dropped with its middle in the frame, it joins the frame.
  await clipboard.dropFragment(value, { x: 200, y: 600 });
  assertEquals(lastPaste(runs)["parent"], "f1");
});

Deno.test("clipboard: hostile: a dropped fragment that is not one, or a newer one, is said and adds nothing (#3431)", async () => {
  const { ports, runs, said } = boardWith();
  const clipboard = new BoardClipboard(ports);
  for (
    const value of [null, undefined, 7, "x", [], { blocks: [] }, JSON.parse('{"__proto__":{}}')]
  ) {
    await clipboard.dropFragment(value, { x: 0, y: 0 });
  }
  assertEquals(runs.length, 0);
  assertEquals(said.length, 7);
  await clipboard.dropFragment({ format: "notorious.fragment", vault: 99 }, { x: 0, y: 0 });
  assertEquals(said.at(-1), NEWER_FRAGMENT_MESSAGE);
  assertEquals(runs.length, 0);
});
