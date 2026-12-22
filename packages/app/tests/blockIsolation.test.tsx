/**
 * @module
 * Each block module kept apart from the rest (#95, ADR-0122): the page's failure log, a card that
 * throws drawn as the failed card with Reload block, `app.block.reload`, a toolbar section that
 * throws left off the bar, and an editor loaded on first use, drawn read only while it loads or
 * when its import is refused, and loaded again on the next edit. Hostile throws (no error at all,
 * a value whose own text throws, a huge message) are written as text, never thrown again.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { is } from "@notorious/validation";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  BlockFailureLog,
  failureMessage,
  MAX_FAILURE_MESSAGE,
  MAX_FAILURES_KEPT,
} from "../src/blocks/blockFailures.ts";
import { BlockReloads, MAX_RELOADED_BLOCKS } from "../src/blocks/blockReloads.ts";
import { CardBoundary, reloadBlock } from "../src/blocks/blockBoundary.tsx";
import { BLOCK_RELOADS } from "../src/blocks/blockReloads.ts";
import { BLOCK_FAILURES } from "../src/blocks/blockFailures.ts";
import { SectionBoundary } from "../src/blocks/sectionBoundary.tsx";
import { lazyEditing, moduleLoader } from "../src/blocks/shared/lazyEditor.tsx";
import { BLOCK_VIEWS, preloadEditors } from "../src/blocks/registry.ts";
import type { BlockEditorProps, SceneBlock } from "../src/blocks/shared/contract.ts";
import { fakeEditLink } from "./fakeEditing.ts";
import { reported } from "./reportsHeard.ts";

/**
 * A note with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "Trip",
    text: "flights = 2 * 640",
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
 * Values a module might throw that are no `Error`.
 */
function oddThrows(): unknown[] {
  return [
    "a string",
    0,
    null,
    undefined,
    Symbol("odd"),
    { toString: () => "an object" },
    {
      toString: () => {
        throw new Error("no text either");
      },
    },
    Object.create(null),
  ];
}

Deno.test("block isolation: whatever is thrown is written as text, cut to its limit", () => {
  assertEquals(failureMessage(new RangeError("too big")), "RangeError: too big");
  for (const value of oddThrows()) assertEquals(typeof failureMessage(value), "string");
  assertEquals(failureMessage({ toString: () => "an object" }), "an object");
  assertStringIncludes(failureMessage(Object.create(null)), "object");
  // A value whose conversion throws is named by its type, and so is what its conversion threw.
  const hostile = { toString: () => ({ [Symbol.toPrimitive]: () => "never read" }) };
  assertEquals(failureMessage(hostile), "a thrown object, unreadable (object)");
  assertEquals([...failureMessage("x".repeat(10_000))].length, MAX_FAILURE_MESSAGE);
  // A message is never cut through a character made of two code units.
  assert(failureMessage("😀".repeat(1_000)).isWellFormed());
});

Deno.test("block isolation: the log writes a failure once per block, and again after a reload", async () => {
  const log = new BlockFailureLog();
  const heard: string[] = [];
  const stopThrowing = log.listen(() => {
    throw new Error("a listener that throws stops nothing");
  });
  log.listen((failure) => heard.push(`${failure.part} ${failure.id}`));
  const reports = await reported(() => {
    assert(log.record("card", "note", "n1", new Error("once")));
    assertFalse(log.record("card", "note", "n1", new Error("again")));
    assert(log.record("editor", "note", "n1", "while editing"));
    assert(log.record("card", "note", "n2", 7));
  });
  stopThrowing();
  assertEquals(heard, ["card n1", "editor n1", "card n2"]);
  // Each throw of the listener goes to the page's watchdog, once for each failure written.
  assertEquals(reports.map((report) => report instanceof Error ? report.message : report), [
    "a listener that throws stops nothing",
    "a listener that throws stops nothing",
    "a listener that throws stops nothing",
  ]);
  log.forgetBlock("n1");
  assert(log.record("card", "note", "n1", "after a reload"));
  assertFalse(log.record("card", "note", "n2", "n2 was not reloaded"));
  for (let index = 0; index < MAX_FAILURES_KEPT + 50; index++) {
    log.record("card", "note", `b${index}`, index);
  }
  assertEquals(log.entries().length, MAX_FAILURES_KEPT);
  for (const word of PROTOTYPE_WORDS) assert(log.record("card", word, word, word));
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("block isolation: a card that throws is the failed card, named, with Reload block", () => {
  const failing = block({ id: "isolated-1" });
  const boundary = new CardBoundary({
    block: failing,
    noun: "note",
    part: "card",
    children: "card",
  });
  assertEquals(boundary.render(), "card");
  boundary.state = { ...boundary.state, ...CardBoundary.getDerivedStateFromError() };
  const html = renderToStaticMarkup(<>{boundary.render()}</>);
  assertStringIncludes(html, "This note could not be shown");
  assertStringIncludes(html, "Reload block");
  assertStringIncludes(html, 'data-failed-card="isolated-1"');
  // A changed block gets another try.
  const changed = { ...failing, text: "fixed" };
  boundary.state = { failed: failing };
  const next = new CardBoundary({ block: changed, noun: "note", part: "card", children: "card" });
  next.state = { failed: failing };
  assertEquals(next.render(), "card");
});

Deno.test("block isolation: each throw is written once per block, whatever was thrown", () => {
  const before = BLOCK_FAILURES.entries().length;
  oddThrows().forEach((value, index) => {
    const boundary = new CardBoundary({
      block: block({ id: `odd-${index}` }),
      noun: "note",
      part: "card",
      children: null,
    });
    // React calls setState on a mounted boundary; here it only needs to be callable.
    boundary.setState = () => {};
    boundary.componentDidCatch(value);
    boundary.componentDidCatch(value);
  });
  assertEquals(BLOCK_FAILURES.entries().length - before, oddThrows().length);
});

Deno.test("block isolation: app.block.reload draws the card afresh, and hostile ids stay bounded", () => {
  const command = createRegistry().get("app.block.reload");
  assert(command !== undefined, "registered");
  assert(is(command.input, { block: "n1" }));
  for (
    const bad of [{}, { block: "" }, { block: 7 }, { block: "a".repeat(65) }, { block: "a b" }]
  ) {
    assertFalse(is(command.input, bad), JSON.stringify(bad));
  }
  const before = BLOCK_RELOADS.count("reload-me");
  BLOCK_FAILURES.record("card", "note", "reload-me", "first");
  reloadBlock("reload-me");
  assertEquals(BLOCK_RELOADS.count("reload-me"), before + 1);
  assert(BLOCK_FAILURES.record("card", "note", "reload-me", "written again after the reload"));
  const reloads = new BlockReloads();
  let told = 0;
  const stop = reloads.subscribe(() => told++);
  for (let index = 0; index < MAX_RELOADED_BLOCKS + 10; index++) reloads.reload(`b${index}`);
  stop();
  reloads.reload("after");
  assertEquals(told, MAX_RELOADED_BLOCKS + 10);
  assertEquals(reloads.count("b0"), 0, "the oldest forgotten");
  assertEquals(reloads.count(`b${MAX_RELOADED_BLOCKS + 9}`), 1);
});

Deno.test("block isolation: a toolbar section that throws draws nothing, tried again when new", () => {
  const section = { id: "style.fill" };
  const boundary = new SectionBoundary({ id: "style.fill", section, children: "cells" });
  assertEquals(boundary.render(), "cells");
  boundary.setState = () => {};
  boundary.state = { ...boundary.state, ...SectionBoundary.getDerivedStateFromError() };
  assertEquals(boundary.render(), null);
  boundary.componentDidCatch(new Error("a broken cell"));
  const again = new SectionBoundary({
    id: "style.fill",
    section: { id: "style.fill" },
    children: "cells",
  });
  again.state = { failed: section };
  assertEquals(again.render(), "cells", "a new section is drawn again");
});

Deno.test("block isolation: a loader imports once, refuses quietly and tries again", async () => {
  let calls = 0;
  let refuse = true;
  const loader = moduleLoader("test module", () => {
    calls++;
    return refuse ? Promise.reject("not this time") : Promise.resolve("the module");
  });
  assertEquals(loader.status(), "idle");
  let told = 0;
  loader.subscribe(() => told++);
  const first = loader.load();
  assertEquals(loader.status(), "loading");
  assertEquals(loader.load(), first, "one import at a time");
  assertEquals(await first, undefined, "a refusal answers nothing, never rejects");
  assertEquals(loader.status(), "failed");
  refuse = false;
  assertEquals(await loader.load(), "the module");
  assertEquals(loader.status(), "ready");
  assertEquals(await loader.load(), "the module");
  assertEquals(calls, 2, "a loaded module is never imported again");
  assert(told >= 4);
});

/**
 * An editor that draws its block's text, to tell it from the read-only card.
 */
function TestEditor(props: BlockEditorProps): ReactNode {
  return <p data-test-editor="">{props.block.text}</p>;
}

/**
 * The read-only card drawn while the editor loads.
 */
function TestCard(props: { readonly block: SceneBlock }): ReactNode {
  return <p data-test-card="">{props.block.title}</p>;
}

/**
 * The props an editor is drawn with.
 */
function editorProps(): BlockEditorProps {
  const shown = block();
  return {
    block: shown,
    results: [],
    session: {
      id: "s1",
      target: { item: "block", id: shown.id },
      kind: "note",
      field: "text",
      entry: "end",
      caret: null,
      seed: null,
      opened: {},
    },
    link: fakeEditLink(),
  };
}

Deno.test("block isolation: a lazy editor draws the read-only card until it has loaded", async () => {
  let refuse = true;
  const editing = lazyEditing(
    "note",
    () => refuse ? Promise.reject(new Error("offline")) : Promise.resolve(TestEditor),
    TestCard,
  );
  const draw = () => renderToStaticMarkup(<editing.Editor {...editorProps()} />);
  assertStringIncludes(draw(), "data-test-card");
  await editing.preload();
  assertStringIncludes(draw(), "data-test-card", "a refused import keeps the card");
  refuse = false;
  await editing.preload();
  const html = draw();
  assertStringIncludes(html, "data-test-editor");
  assertStringIncludes(html, "flights = 2 * 640");
});

Deno.test("block isolation: a refused editor load says so on screen, over the read-only card", async () => {
  const editing = lazyEditing(
    "note",
    () => Promise.reject(new Error("the second script was refused")),
    TestCard,
  );
  const draw = () => renderToStaticMarkup(<editing.Editor {...editorProps()} />);
  assertFalse(draw().includes("data-editor-unavailable"), "nothing is said while it loads");
  await editing.preload();
  const html = draw();
  assertStringIncludes(html, "data-test-card", "the card is still there to read");
  assertStringIncludes(html, "data-editor-unavailable");
  assertStringIncludes(html, "Editing could not start");
  assertStringIncludes(html, "Try again");
  assertStringIncludes(html, 'role="alert"');
  assertFalse(
    html.includes("second script was refused"),
    "the reason goes to the log, not the card",
  );
});

Deno.test("block isolation: a notice for a failed editor is mended by a load that works", async () => {
  let refuse = true;
  const editing = lazyEditing(
    "note",
    () => refuse ? Promise.reject(new Error("offline")) : Promise.resolve(TestEditor),
    TestCard,
  );
  const draw = () => renderToStaticMarkup(<editing.Editor {...editorProps()} />);
  await editing.preload();
  assertStringIncludes(draw(), "Editing could not start");
  refuse = false;
  await editing.preload();
  const html = draw();
  assertStringIncludes(html, "data-test-editor");
  assertFalse(html.includes("Editing could not start"));
});

Deno.test("block isolation: every kind with an editor loads it on first use, and preloads", async () => {
  const lazy = Object.values(BLOCK_VIEWS).filter((view) => view.editing?.preload !== undefined);
  assertEquals(
    lazy.map((view) => view.kind),
    Object.values(BLOCK_VIEWS).filter((view) => view.editing !== null).map((view) => view.kind),
  );
  await preloadEditors();
  for (const view of lazy) {
    const Editor = view.editing?.Editor;
    if (Editor === undefined) continue;
    const html = renderToStaticMarkup(
      <Editor {...editorProps()} block={block({ kind: view.kind })} />,
    );
    assertFalse(html.includes("cannot show"), view.kind);
  }
});
