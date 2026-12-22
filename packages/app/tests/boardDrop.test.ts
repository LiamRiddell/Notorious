/**
 * @module
 * Dropping files, links and text from other apps onto the board (#195, ADR-0117): each file is
 * what its bytes say, never its name; pictures and notes go in one change at the drop point inside
 * the frame under it; a table's cells become stickies; one web address or text becomes a note; the
 * 51st file on is refused with the limit; and no drop anywhere in the window is ever left for the
 * webview to open, but text dropped into a field.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  carriesDroppable,
  type DataTransferLike,
  type DropPorts,
  type FileLike,
  handleDrop,
  listenToDrops,
  takesText,
} from "../src/boardDrop.ts";
import {
  droppedAddress,
  droppedFile,
  extensionOf,
  fileText,
  MAX_DROP_FILES,
} from "../src/dropFiles.ts";
import { commaSeparated } from "../src/clipboardTables.ts";
import { MAX_OPERATION_TEXT } from "@notorious/protocol";
import { type AddedItem, type AddPlace, pictureName } from "../src/pictureAdd.ts";
import { MAX_IMAGE_FILE } from "@notorious/model/blocks";

/**
 * The data type a row dragged out of the layers plugin's Layers panel carries (`LAYER_ROW_TYPE`
 * in `@notorious/plugin-layers`, whose own test reads it), which no core package imports.
 */
const LAYER_ROW_TYPE = "application/x-notorious-layer-row";

/**
 * The data type a row dragged out of the frames plugin's Frames panel carries (`FRAME_ROW_TYPE`
 * in `@notorious/plugin-frames`, whose own test reads it, ADR-0399).
 */
const FRAME_ROW_TYPE = "application/x-notorious-frame-row";

/**
 * A PNG's signature and header for a picture `width` by `height`.
 */
function png(width = 64, height = 48): Uint8Array {
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...side(width),
    ...side(height),
    ...[8, 6, 0, 0, 0, 1],
  ]);
}

/**
 * A dropped file with a name and bytes.
 */
function file(name: string, bytes: Uint8Array | string): FileLike {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return {
    name,
    slice: (start, end) => ({ arrayBuffer: () => Promise.resolve(data.slice(start, end).buffer) }),
  };
}

/**
 * A drop's data: its files, and its text by format.
 */
function transfer(files: FileLike[], data: Record<string, string> = {}): DataTransferLike {
  return {
    types: [...(files.length > 0 ? ["Files"] : []), ...Object.keys(data)],
    files,
    dropEffect: "none",
    getData: (format) => data[format] ?? "",
  };
}

/**
 * Ports that record what a drop added, pasted and said.
 */
function recorder() {
  const added: { items: readonly AddedItem[]; place: AddPlace }[] = [];
  const tables: (readonly string[][])[] = [];
  const links: string[] = [];
  const diagrams: string[] = [];
  const said: string[] = [];
  // Every place the board answers is the drop point itself, with no frame under it.
  const ports: DropPorts = {
    ready: () => true,
    boardPoint: (x, y) => ({ x, y }),
    frameAt: () => null,
    show: () => {},
    // What the drop makes is kept for the test to read: notes and pictures, cells, an address.
    add: (items, place) => {
      added.push({ items, place });
      return Promise.resolve();
    },
    pasteTable: (rows) => {
      tables.push(rows);
      return Promise.resolve();
    },
    pasteContent: (content) => {
      if ("url" in content) links.push(content.url);
      if ("as" in content && content.as === "diagram") diagrams.push(content.text);
      return Promise.resolve();
    },
    say: (message) => said.push(messageText(message)),
  };
  return { ports, added, tables, links, diagrams, said };
}

Deno.test("drop files: each is what its bytes say, never its name", () => {
  // Pictures by their bytes, a program named as one refused, text, tables and the rest.
  assertEquals(droppedFile("photo.png", png()).kind, "picture");
  assertEquals(droppedFile("no name", png()).kind, "picture", "a picture whatever its name");
  const program = droppedFile("photo.png", new TextEncoder().encode("MZ\u0090 program"));
  assertEquals([program.kind, program.kind === "refused" ? program.reason : ""], [
    "refused",
    "Notorious shows PNG, JPEG, GIF, WebP, BMP or SVG pictures",
  ]);
  const note = droppedFile("Ideas.md", new TextEncoder().encode("# Ideas\n\nA list"));
  assertEquals(note.kind === "text" ? note.text : null, "# Ideas\n\nA list");
  assertEquals(droppedFile("notes.txt", new Uint8Array([0x4d, 0x5a, 0, 0, 1])).kind, "refused");
  const table = droppedFile("cells.csv", new TextEncoder().encode('a,"b, c"\n1,2'));
  assertEquals(table.kind === "cells" ? table.rows : null, [["a", "b, c"], ["1", "2"]]);
  const tabbed = droppedFile("cells.tsv", new TextEncoder().encode("a\tb\n1\t2"));
  assertEquals(tabbed.kind === "cells" ? tabbed.rows : null, [["a", "b"], ["1", "2"]]);
  const heic = droppedFile("IMG_1.HEIC", new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]));
  assertEquals(
    heic.kind === "refused" ? heic.reason : "",
    "This image format is not supported on this computer",
  );
  const sheet = droppedFile("budget.xlsx", new Uint8Array([0x50, 0x4b, 3, 4]));
  assertEquals(sheet.kind === "refused" ? sheet.reason : "", "Notorious can't add .xlsx files yet");
  const bare = droppedFile("README", new Uint8Array([1]));
  assertEquals(
    bare.kind === "refused" ? bare.reason : "",
    "Notorious can't add files like this yet",
  );
  assertEquals(droppedFile("empty.md", new Uint8Array()).kind, "refused");
});

Deno.test("drop files: names, text and addresses are read without trusting them", () => {
  assertEquals(extensionOf("a.b.PNG"), "png");
  assertEquals(extensionOf("weird.<script>"), "");
  assertEquals(extensionOf("noext"), "");
  assertEquals(fileText(new TextEncoder().encode("\uFEFFhello")), "hello");
  assertEquals(fileText(new Uint8Array([0xff, 0xfe, 0x00])), null);
  assertEquals(fileText(new TextEncoder().encode("tab\tand\nlines\r\n")), "tab\tand\nlines\r\n");
  assertEquals(droppedAddress("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assertEquals(droppedAddress("# a comment\r\nhttp://example.com"), "http://example.com/");
  for (const list of ["javascript:alert(1)", "file:///C:/Windows/win.ini", "a\nb", "", "notaurl"]) {
    assertEquals(droppedAddress(list), null, list);
  }
  assertEquals(droppedAddress("https://a.example\nhttps://b.example"), null, "two addresses");
  assertEquals(commaSeparated('"a ""quoted"" cell",2\r\n3,4'), [['a "quoted" cell', "2"], [
    "3",
    "4",
  ]]);
});

Deno.test("drop: four pictures go in one change at the point, inside the frame there", async () => {
  const { ports, added, said } = recorder();
  const files = ["a", "b", "c", "d"].map((name) => file(`${name}.png`, png()));
  await handleDrop(transfer(files), { point: { x: 10, y: 20 }, frame: "frame-1" }, ports);
  assertEquals(added.length, 1, "one change");
  assertEquals(added[0]?.items.length, 4);
  assertEquals(added[0]?.place, { at: { x: 10, y: 20 }, parent: "frame-1" });
  assertEquals(said, []);
});

Deno.test("drop: a table becomes stickies, text and one address a note, the 51st file refused", async () => {
  const { ports, added, tables, links, said } = recorder();
  await handleDrop(transfer([file("cells.csv", "a,b\n1,2")]), {
    point: { x: 0, y: 0 },
    frame: null,
  }, ports);
  assertEquals(tables, [[["a", "b"], ["1", "2"]]]);
  await handleDrop(transfer([], { "text/plain": "Remember the milk" }), {
    point: { x: 0, y: 0 },
    frame: null,
  }, ports);
  await handleDrop(
    transfer([], { "text/uri-list": "https://example.com", "text/plain": "Example" }),
    { point: { x: 0, y: 0 }, frame: null },
    ports,
  );
  // Text is a note; one web address is pasted as a link card (#181, ADR-0120).
  assertEquals(added.map((change) => change.items.map((item) => "note" in item ? item.note : "")), [
    ["Remember the milk"],
  ]);
  assertEquals(links, ["https://example.com/"]);
  // 51 pictures: the first 50 are added, the 51st refused with the limit.
  const many = Array.from({ length: MAX_DROP_FILES + 1 }, (_, at) => file(`p${at}.png`, png()));
  const counted = recorder();
  await handleDrop(transfer(many), { point: { x: 0, y: 0 }, frame: null }, counted.ports);
  assertEquals(counted.added[0]?.items.length, MAX_DROP_FILES);
  assert(
    counted.said[0]?.includes("p50.png") && counted.said[0]?.includes("50 files"),
    counted.said[0],
  );
  assertEquals(said, []);
});

Deno.test("a file whose read fails for a reason the platform does not give is thrown on", async () => {
  const { ports, added } = recorder();
  const buggy: FileLike = {
    name: "photo.png",
    slice: () => ({ arrayBuffer: () => Promise.reject(new TypeError("a bug in the page")) }),
  };
  await assertRejects(
    () => handleDrop(transfer([buggy]), { point: { x: 0, y: 0 }, frame: null }, ports),
    TypeError,
    "a bug in the page",
  );
  assertEquals(added, []);
});

Deno.test("hostile: a folder, a renamed program and prototype names are refused by name", async () => {
  const { ports, added, said } = recorder();
  const folder: FileLike = {
    name: "Holiday",
    slice: () => ({
      arrayBuffer: () => Promise.reject(new DOMException("not a file", "NotFoundError")),
    }),
  };
  const files = [
    folder,
    file("photo.png", "MZ program"),
    ...PROTOTYPE_WORDS.map((word) => file(word, "x")),
  ];
  await handleDrop(transfer(files), { point: { x: 0, y: 0 }, frame: null }, ports);
  assertEquals(added, []);
  assert(said[0]?.startsWith("Holiday: Notorious can't add folders"), said[0]);
  // Ten megabytes of text become one note, no longer than one edit carries.
  const long = recorder();
  await handleDrop(transfer([], { "text/plain": "x".repeat(10_000_000) }), {
    point: { x: 0, y: 0 },
    frame: null,
  }, long.ports);
  const [item] = long.added[0]?.items ?? [];
  assert(item !== undefined && "note" in item && item.note.length === MAX_OPERATION_TEXT);
});

Deno.test("drop: only drags of files, links and text are the board's", () => {
  assert(carriesDroppable(transfer([file("a.png", png())])));
  assert(carriesDroppable(transfer([], { "text/plain": "x" })));
  assertEquals(carriesDroppable(transfer([], { "application/x-moz-node": "x" })), false);
  assertEquals(carriesDroppable(null), false);
});

/**
 * A board host for the listener: an event target that holds nothing.
 */
class FakeHost extends EventTarget {
  contains(): boolean {
    return false;
  }
}

/**
 * A drag event of `type` carrying `data`, at a place in the window.
 */
function dragEvent(type: string, data: DataTransferLike): Event {
  return Object.assign(new Event(type, { cancelable: true, bubbles: true }), {
    dataTransfer: data,
    clientX: 30,
    clientY: 40,
    relatedTarget: null,
  });
}

Deno.test("drop listener: a drag over the board shows where it lands; a drop anywhere else is stopped", async () => {
  const host = new FakeHost();
  const page = new EventTarget();
  const shown: unknown[] = [];
  const { ports, added } = recorder();
  const stop = listenToDrops(host, { ...ports, show: (drop) => shown.push(drop) }, page);
  const over = dragEvent("dragover", transfer([file("a.png", png())]));
  host.dispatchEvent(over);
  assert(over.defaultPrevented, "the board takes the drag");
  assertEquals(shown, [{ point: { x: 30, y: 40 }, frame: null }]);
  const drop = dragEvent("drop", transfer([], { "text/plain": "Hello" }));
  host.dispatchEvent(drop);
  assert(drop.defaultPrevented);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(added.length, 1);
  // Files dropped outside the board never reach the webview.
  const elsewhere = dragEvent("drop", transfer([file("a.png", png())]));
  page.dispatchEvent(elsewhere);
  assert(elsewhere.defaultPrevented, "stopped, so the window never opens the file");
  stop();
  const after = dragEvent("dragover", transfer([file("a.png", png())]));
  host.dispatchEvent(after);
  assertEquals(after.defaultPrevented, false, "nothing listens once the board is gone");
});

Deno.test("drop: a row dragged out of the Layers or Frames panel is not text for a note", async () => {
  // A layer row once carried its name as plain text, so dropping it on the board made a note.
  for (const type of [LAYER_ROW_TYPE, FRAME_ROW_TYPE]) {
    assertEquals(carriesDroppable(transfer([], { [type]: "Top" })), false, type);
    assert(!type.includes("text/"), type);
    const run = recorder();
    await handleDrop(
      transfer([], { [type]: "Top" }),
      { point: { x: 0, y: 0 }, frame: null },
      run.ports,
    );
    assertEquals(run.added, [], type);
  }
});

/**
 * Stand-ins for the page's nodes, as `takesText` reads them: a node in a text field (`field`)
 * answers `closest("input, textarea")`, and an HTML element says whether it is editable.
 */
class FakeNode {
  parentElement: FakeElement | null = null;
}
class FakeElement extends FakeNode {
  field = false;
  closest(selectors: string): FakeElement | null {
    return selectors === "input, textarea" && this.field ? this : null;
  }
}
class FakeHtmlElement extends FakeElement {
  isContentEditable = false;
}

/**
 * Runs `check` with the stand-ins in place of the page's node classes.
 */
function withNodes(check: () => void): void {
  const fakes = new Map<string, unknown>([
    ["Node", FakeNode],
    ["Element", FakeElement],
    ["HTMLElement", FakeHtmlElement],
  ]);
  const had = new Map([...fakes.keys()].map((name) => [name, Reflect.get(globalThis, name)]));
  for (const [name, fake] of fakes) Reflect.set(globalThis, name, fake);
  try {
    check();
  } finally {
    for (const [name, value] of had) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, value);
    }
  }
}

/**
 * An element made editable as a connector label's editor is (`plaintext-only`), and the text
 * inside it.
 */
function labelEditor(): { editor: FakeHtmlElement; text: FakeNode; child: FakeHtmlElement } {
  const editor = new FakeHtmlElement();
  editor.isContentEditable = true;
  const text = new FakeNode();
  text.parentElement = editor;
  // A line break inside the editor is an element of its own, editable as its editor is.
  const child = new FakeHtmlElement();
  child.isContentEditable = true;
  child.parentElement = editor;
  return { editor, text, child };
}

Deno.test("drop target: every editable target takes dropped text, the label editor included (#1328)", () => {
  withNodes(() => {
    const { editor, text, child } = labelEditor();
    const input = new FakeHtmlElement();
    input.field = true;
    assertEquals(Reflect.apply(takesText, undefined, [editor]), true, "plaintext-only");
    assertEquals(Reflect.apply(takesText, undefined, [child]), true, "inside it");
    assertEquals(Reflect.apply(takesText, undefined, [text]), true, "its text");
    assertEquals(Reflect.apply(takesText, undefined, [input]), true, "a text field");
    // The board's canvas and an element left alone take nothing; neither does a loose text node.
    assertEquals(Reflect.apply(takesText, undefined, [new FakeHtmlElement()]), false);
    assertEquals(Reflect.apply(takesText, undefined, [new FakeElement()]), false);
    assertEquals(Reflect.apply(takesText, undefined, [new FakeNode()]), false);
  });
});

Deno.test("adversarial: drop target: things shaped like an editor are not one", () => {
  withNodes(() => {
    const hostile = [
      null,
      new EventTarget(),
      { isContentEditable: true },
      { closest: () => ({}) },
      { parentElement: { isContentEditable: true } },
      Object.create(null),
    ];
    for (const [index, target] of hostile.entries()) {
      assertEquals(Reflect.apply(takesText, undefined, [target]), false, `target ${index}`);
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(Reflect.apply(takesText, undefined, [{ [word]: true }]), false, word);
    }
  });
  // Where there is no page at all, nothing is a field.
  assertEquals(takesText(new EventTarget()), false);
});

Deno.test("drop listener: text dropped on an open label editor is the editor's, not a new note", async () => {
  const { ports, added } = recorder();
  await new Promise<void>((resolve) => {
    withNodes(() => {
      const host = new FakeHost();
      const page = new EventTarget();
      const stop = listenToDrops(host, ports, page);
      const { editor } = labelEditor();
      const drop = dragEvent("drop", transfer([], { "text/plain": "Hello" }));
      // The editor is where the drop lands; the board's listener reads it as the target.
      Object.defineProperty(drop, "target", { value: editor });
      host.dispatchEvent(drop);
      assertEquals(drop.defaultPrevented, false, "left for the editor to take");
      const guarded = dragEvent("drop", transfer([], { "text/plain": "Hello" }));
      Object.defineProperty(guarded, "target", { value: editor });
      page.dispatchEvent(guarded);
      assertEquals(guarded.defaultPrevented, false, "the window's guard lets it through too");
      // A file dropped there is still the board's: a field takes text, never a file.
      const pictured = dragEvent("drop", transfer([file("a.png", png())]));
      Object.defineProperty(pictured, "target", { value: editor });
      host.dispatchEvent(pictured);
      assert(pictured.defaultPrevented, "a file goes to the board");
      stop();
    });
    setTimeout(resolve, 0);
  });
  assertEquals(added.length, 1, "only the file was added");
});

Deno.test("drop target: files on an editor's place are its own, never added beside it, and outlined by its box", async () => {
  const { ports, added, said } = recorder();
  const taken: string[][] = [];
  const box = { x: 10, y: 20, w: 300, h: 36 };
  const withTarget: DropPorts = {
    ...ports,
    targetAt: (point) =>
      point.x < 0 ? null : {
        box: point.x > 500 ? null : box,
        take: (files) => Promise.resolve(void taken.push(files.map((each) => each.name))),
      },
  };
  await handleDrop(transfer([file("plan.pdf", "%PDF-1.4")]), {
    point: { x: 40, y: 30 },
    frame: null,
  }, withTarget);
  assertEquals(taken, [["plan.pdf"]]);
  assertEquals(added, [], "nothing added beside the place");
  // A place with no box (a plugin turned off) still takes the drop, so nothing is added.
  await handleDrop(
    transfer([file("a.png", png())]),
    { point: { x: 900, y: 0 }, frame: null },
    withTarget,
  );
  assertEquals([taken.length, added.length], [2, 0]);
  // Away from any place the board adds the files itself, and text is never an editor's.
  await handleDrop(
    transfer([file("b.png", png())]),
    { point: { x: -1, y: 0 }, frame: null },
    withTarget,
  );
  await handleDrop(transfer([], { "text/plain": "hello" }), {
    point: { x: 40, y: 30 },
    frame: null,
  }, withTarget);
  assertEquals([taken.length, added.length, said], [2, 2, []]);
});

Deno.test("drop: a .mmd or .mermaid file is a diagram of its source, read as text only (#1905)", async () => {
  const { ports, added, diagrams, said } = recorder();
  const at = { point: { x: 0, y: 0 }, frame: null };
  const source = "flowchart LR\n  a --> b";
  await handleDrop(
    transfer([file("flow.mmd", source), file("Plan.MERMAID", "gantt\n  title x")]),
    at,
    ports,
  );
  assertEquals(diagrams, [source, "gantt\n  title x"]);
  assertEquals([added, said], [[], []]);
  // Whatever it opens with, the extension says it is a diagram; Mermaid shows the problem.
  await handleDrop(transfer([file("odd.mmd", "just words")]), at, ports);
  assertEquals(diagrams.at(-1), "just words");
  assertEquals(droppedFile("flow.mmd", new TextEncoder().encode("x")).kind, "diagram");
});

Deno.test("hostile: a diagram file of 50,001 characters, binary bytes or nothing is refused by name (#1905)", async () => {
  const { ports, diagrams, said } = recorder();
  const at = { point: { x: 0, y: 0 }, frame: null };
  const exact = `flowchart LR\n${"a".repeat(50_000 - 13)}`;
  assertEquals(exact.length, 50_000);
  await handleDrop(transfer([file("fits.mmd", exact)]), at, ports);
  assertEquals(diagrams.length, 1);
  await handleDrop(transfer([file("big.mmd", `${exact}x`)]), at, ports);
  assertEquals(diagrams.length, 1, "50,001 characters make no diagram");
  assert(said[0]?.startsWith("big.mmd: Longer than 50,000 characters"), said[0]);
  await handleDrop(transfer([file("blank.mmd", "  \n ")]), at, ports);
  assertEquals(said[1], "blank.mmd: This file is empty");
  await handleDrop(transfer([file("binary.mermaid", "MZ\u0000\u0001 program")]), at, ports);
  assertEquals(said[2], "binary.mermaid: This file is not text");
  // A script in the source is only text; the diagram interface draws it safely.
  const script = "flowchart LR\n  a[<script>alert(1)</script>] --> b";
  await handleDrop(transfer([file("evil.mmd", script)]), at, ports);
  assertEquals(diagrams.length, 2);
});

Deno.test("hostile: a 2 GB file is read only as far as the picture limit and a byte, refused by name, and writes nothing (#1739)", async () => {
  const { ports, added, said, tables } = recorder();
  const requested: number[] = [];
  // A stand-in for a 2 GB file: it hands out only the bytes asked for, and notes how far it was asked.
  const huge = (name: string, head: Uint8Array): FileLike => ({
    name,
    slice: (start, end) => {
      requested.push(end - start);
      const bytes = new Uint8Array(end - start);
      bytes.set(head.subarray(0, Math.min(head.length, end - start)));
      return { arrayBuffer: () => Promise.resolve(bytes.buffer) };
    },
  });
  const at = { point: { x: 0, y: 0 }, frame: null };
  await handleDrop(transfer([huge("big.png", png())]), at, ports);
  assertEquals(added, []);
  assert(said[0]?.startsWith("big.png: "), said[0]);
  await handleDrop(transfer([huge("big.csv", new TextEncoder().encode("a,b\n1,2\n"))]), at, ports);
  // Whatever its size, a file is asked for no more than the picture limit and one byte.
  assertEquals(requested.length, 2);
  for (const length of requested) assertEquals(length, MAX_IMAGE_FILE + 1);
  // A table read from the first part of a huge file is no more than a paste holds.
  assert(tables.length <= 1);
  assertEquals(added, []);
});

Deno.test("hostile: a name that climbs out of the vault is only a refusal's label and a plain image title (#1739)", async () => {
  const names = [
    "../../vault.json.png",
    "..\\..\\Windows\\System32\\evil.png",
    "C:\\Windows\\evil.png",
    "/etc/passwd.png",
    "evil\u0000.png",
    "evil\u202Egnp.exe.png",
    "<img src=x onerror=alert(1)>.png",
  ];
  const { ports, added, said } = recorder();
  await handleDrop(
    transfer(names.map((name) => file(name, png()))),
    { point: { x: 0, y: 0 }, frame: null },
    ports,
  );
  // The drop hands the names on as they are; the image keeps only what `pictureName` leaves of one.
  assertEquals(added[0]?.items.length, names.length);
  for (const name of names) {
    const kept = pictureName(name);
    for (const bad of ["\\", "/", "\u0000", "\u202E"]) {
      assert(!kept.includes(bad), JSON.stringify(kept));
    }
    assert(!kept.includes(".."), kept);
  }
  assertEquals(said, []);
  // A file that is no picture under such a name is refused by that name, and nothing is written.
  const refused = recorder();
  await handleDrop(transfer([file("../../evil.exe", "MZ")]), {
    point: { x: 0, y: 0 },
    frame: null,
  }, refused.ports);
  assertEquals(refused.added, []);
  assert(refused.said[0]?.startsWith("../../evil.exe: "), refused.said[0]);
});

Deno.test("hostile: script-shaped text and addresses are only a note's text, never a link or a run (#1739)", async () => {
  const at = { point: { x: 0, y: 0 }, frame: null };
  const script = "<script>alert(1)</script><img src=x onerror=alert(2)>";
  const text = recorder();
  await handleDrop(transfer([], { "text/plain": script }), at, text.ports);
  const [note] = text.added[0]?.items ?? [];
  assert(note !== undefined && "note" in note && note.note === script);
  assertEquals(text.links, []);
  const addresses = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:x",
  ];
  for (const address of addresses) {
    assertEquals(droppedAddress(address), null, address);
    const dropped = recorder();
    const data = { "text/uri-list": address, "text/plain": address };
    await handleDrop(transfer([], data), at, dropped.ports);
    assertEquals(dropped.links, [], address);
  }
  // A Markdown file holding a script is a note of its text.
  const markdown = recorder();
  await handleDrop(transfer([file("evil.md", script)]), at, markdown.ports);
  const [kept] = markdown.added[0]?.items ?? [];
  assert(kept !== undefined && "note" in kept && kept.note === script);
});

Deno.test("hostile: 1,000 files read 50, say the rest are left out, and plan in under 100 ms before any write (#1739)", async () => {
  const { ports, added, said } = recorder();
  let read = 0;
  const counted = Array.from({ length: 1_000 }, (_, at): FileLike => {
    const inner = file(`p${at}.png`, png());
    return {
      name: inner.name,
      slice: (start, end) => {
        read++;
        return inner.slice(start, end);
      },
    };
  });
  const started = performance.now();
  await handleDrop(transfer(counted), { point: { x: 0, y: 0 }, frame: null }, ports);
  assertFasterThan(performance.now() - started, 100, "planning 50 files takes under 100 ms");
  assertEquals(read, MAX_DROP_FILES);
  assertEquals(added.length, 1);
  assertEquals(added[0]?.items.length, MAX_DROP_FILES);
  assert(said[0]?.includes("p50.png") && said[0]?.includes("(and 949 more)"), said[0]);
});
