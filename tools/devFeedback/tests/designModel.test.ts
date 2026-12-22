import { assert, assertEquals } from "@std/assert";
import {
  briefComment,
  DESIGN_TAG,
  designIntent,
  type DesignKey,
  designRows,
  headRound,
  movingParts,
  pendingRows,
  placeLetter,
  ROW_CHIPS,
  tagPlace,
  tagWords,
  transitionSheet,
} from "../overlay/designModel.ts";

const key = (name: string, extra: Partial<DesignKey> = {}): DesignKey => ({
  key: name,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
});
const ready = { ready: true, count: 3, current: 1, typing: false, onControl: false };

Deno.test("designIntent: digits show a place, up and down wrap, Enter picks, Esc discards", () => {
  assertEquals(designIntent(key("2"), ready), { kind: "select", place: 2 });
  assertEquals(designIntent(key("0"), ready), { kind: "select", place: 0 });
  assertEquals(designIntent(key("4"), ready), null);
  assertEquals(designIntent(key("ArrowDown"), { ...ready, current: 3 }), {
    kind: "select",
    place: 0,
  });
  assertEquals(designIntent(key("ArrowUp"), { ...ready, current: 0 }), {
    kind: "select",
    place: 3,
  });
  assertEquals(designIntent(key("ArrowDown"), ready), { kind: "select", place: 2 });
  assertEquals(designIntent(key("ArrowUp"), ready), { kind: "select", place: 0 });
  assertEquals(designIntent(key("Enter"), ready), { kind: "pick" });
  assertEquals(designIntent(key("Escape"), ready), { kind: "discard" });
  assertEquals(designIntent(key("R"), ready), { kind: "revise" });
  // Side by side is gone with the floating layer, so C means nothing now.
  assertEquals(designIntent(key("c"), ready), null);
  assertEquals(designIntent(key("C"), ready), null);
  // The sideways arrows moved the old switcher and move nothing in a vertical list.
  assertEquals(designIntent(key("ArrowLeft"), ready), null);
  assertEquals(designIntent(key("ArrowRight"), ready), null);
});

Deno.test("designIntent: a modifier, a field, a control and a phase that is not ready take nothing", () => {
  for (const modifier of ["altKey", "ctrlKey", "metaKey"] as const) {
    assertEquals(designIntent(key("1", { [modifier]: true }), ready), null);
    assertEquals(designIntent(key("Escape", { [modifier]: true }), ready), null);
  }
  assertEquals(designIntent(key("1"), { ...ready, typing: true }), null);
  assertEquals(designIntent(key("Enter"), { ...ready, onControl: true }), null);
  assertEquals(designIntent(key("ArrowDown"), { ...ready, onControl: true }), null);
  // The brief and the wait answer Escape only.
  assertEquals(designIntent(key("1"), { ...ready, ready: false }), null);
  assertEquals(designIntent(key("Escape"), { ...ready, ready: false }), { kind: "discard" });
  // Escape works from a field too: it closes the design.
  assertEquals(designIntent(key("Escape"), { ...ready, typing: true }), { kind: "discard" });
  // A shifted R is not R, and a number past the round is not a place.
  assertEquals(designIntent(key("R", { shiftKey: true }), ready), null);
  assertEquals(designIntent(key("9"), ready), null);
  for (const hostile of ["__proto__", "constructor", "Dead", "", "ß", "٣"]) {
    assertEquals(designIntent(key(hostile), ready), null);
  }
});

Deno.test("placeLetter, briefComment and the transition sheet", () => {
  assertEquals([0, 1, 2, 27].map(placeLetter), ["Original", "A", "B", "Z"]);
  assertEquals(briefComment("", 3), "Design mode: propose 3 variation(s) of this element.");
  assert(briefComment("  tighter  ", 2).endsWith("Brief: tighter"));
  assertEquals(briefComment("x".repeat(9_000), 3).length, 4_000);
  const sheet = transitionSheet(
    `${
      `[data-nv="fb-abc123-0a1b2c-r1-v1"]`.repeat(4)
    }{color:var(--primary);padding:var(--space-4)}\n` +
      `${`[data-nv="fb-abc123-0a1b2c-r1-v1"]`.repeat(4)} span{opacity:var(--opacity-dimmed)}`,
  );
  // Timed by the page's own tokens, instant under reduced motion, and no literal duration.
  assert(sheet.includes("var(--duration-swap)") && sheet.includes("var(--ease-standard)"));
  assert(sheet.includes("data-reduced-motion") && sheet.includes("prefers-reduced-motion"));
  assert(!/\d+m?s\b/.test(sheet.replaceAll("--duration-swap", "")));
});

Deno.test("transitionSheet: only the parts and properties a round changes get a transition", () => {
  const scope = `[data-nv="fb-abc123-0a1b2c-r1-v1"]`.repeat(4);
  const css = `${scope}{color:var(--primary)}\n${scope} span{padding:var(--space-4)}`;
  const parts = movingParts(css);
  assertEquals([...parts.keys()].length, 2);
  const sheet = transitionSheet(css);
  assert(!sheet.includes("*"), "no rule over every descendant");
  assert(sheet.includes("color") && sheet.includes("padding"));
  assert(!sheet.includes("background"));
  // A round that sets nothing a transition can time moves nothing, so there is no sheet.
  assertEquals(transitionSheet(""), "");
  assertEquals(movingParts("").size, 0);
  assertEquals(transitionSheet("body{color:red}"), "");
});

Deno.test("designIntent: on a refused round R goes back to the brief, and nothing else acts", () => {
  const refused = {
    ready: false,
    refused: true,
    count: 0,
    current: 0,
    typing: false,
    onControl: false,
  };
  assertEquals(designIntent(key("r"), refused), { kind: "revise" });
  assertEquals(designIntent(key("R"), refused), { kind: "revise" });
  assertEquals(designIntent(key("Escape"), refused), { kind: "discard" });
  // Keys that need a round do nothing, and a modified or typed R is not read.
  for (const name of ["Enter", "1", "0", "ArrowUp", "ArrowDown", "c", "C"]) {
    assertEquals(designIntent(key(name), refused), null, name);
  }
  assertEquals(designIntent(key("r", { ctrlKey: true }), refused), null);
  assertEquals(designIntent(key("r", { altKey: true }), refused), null);
  assertEquals(designIntent(key("R", { shiftKey: true }), refused), null);
  assertEquals(designIntent(key("r"), { ...refused, typing: true }), null);
  // Other phases without a round do not take R.
  assertEquals(designIntent(key("r"), { ...refused, refused: false }), null);
});

const window = { width: 800, height: 600 };
const tag = { width: 160, height: DESIGN_TAG.height };

Deno.test("tagPlace: above the element, flipped below with no room above, inside with none either way", () => {
  const above = tagPlace({ x: 100, y: 200, width: 120, height: 40 }, tag, window);
  assertEquals(above.side, "above");
  assertEquals(above.top, 200 - DESIGN_TAG.gap - DESIGN_TAG.height);
  assertEquals(above.left, 100);
  // No room above: the tag drops below the element and clears it by the gap.
  const below = tagPlace({ x: 100, y: 10, width: 120, height: 40 }, tag, window);
  assertEquals(below.side, "below");
  assertEquals(below.top, 10 + 40 + DESIGN_TAG.gap);
  // An element that fills the window leaves no room outside, so the tag sits inside its top edge.
  const inside = tagPlace({ x: 0, y: 0, width: 800, height: 600 }, tag, window);
  assertEquals(inside.side, "inside");
  assert(inside.top >= DESIGN_TAG.edge && inside.top + tag.height <= 600);
  // It sits at the element's top end corner, not on the start corner where the logo is.
  assertEquals(inside.left, 800 - tag.width - DESIGN_TAG.gap);
  // With the panel beside the window, the corner is the window's own end, and never under the panel.
  const beside = tagPlace({ x: 0, y: 0, width: 1500, height: 600 }, tag, { ...window, left: 280 });
  assertEquals(beside.side, "inside");
  assert(beside.left >= 280 && beside.left + tag.width <= 800);
});

Deno.test("tagPlace: a busy place (a pin, page text) is skipped: above, then below, then beside", () => {
  const box = { x: 300, y: 300, width: 120, height: 40 };
  const none = () => false;
  assertEquals(tagPlace(box, tag, window, none).side, "above");
  // A pin above: the tag goes below the element instead.
  const pinAbove = (area: { top: number; bottom: number }) => area.bottom <= 300;
  assertEquals(tagPlace(box, tag, window, pinAbove).side, "below");
  // Text above and below: the tag goes beside the element, at its end.
  const band = (area: { top: number; bottom: number }) => area.bottom <= 300 || area.top >= 340;
  const beside = tagPlace(box, tag, window, band);
  assertEquals(beside.side, "end");
  assertEquals(beside.left, 300 + 120 + DESIGN_TAG.gap);
  // Busy everywhere: the first place that fits is taken, never none and never outside the window.
  const everywhere = tagPlace(box, tag, window, () => true);
  assertEquals(everywhere.side, "above");
  // A check that throws is the caller's fault, but a check that is never asked changes nothing.
  assertEquals(tagPlace(box, tag, window).side, "above");
});

Deno.test("tagPlace: a window that starts after the panel keeps the tag out of it", () => {
  const away = tagPlace({ x: 10, y: 200, width: 50, height: 30 }, tag, { ...window, left: 280 });
  assertEquals(away.side, "above");
  assertEquals(away.left, 284);
});

Deno.test("tagPlace: the tag stays inside the window for any number, hostile ones included", () => {
  const boxes = [
    { x: -500, y: -500, width: 10, height: 10 },
    { x: 5_000, y: 5_000, width: 10, height: 10 },
    { x: 790, y: 590, width: 400, height: 400 },
    { x: Number.NaN, y: Number.POSITIVE_INFINITY, width: Number.NaN, height: -4 },
  ];
  for (const box of boxes) {
    for (const size of [tag, { width: 0, height: 0 }, { width: 4_000, height: 400 }]) {
      const place = tagPlace(box, size, window);
      assert(Number.isFinite(place.left) && Number.isFinite(place.top), JSON.stringify(box));
      assert(place.left >= DESIGN_TAG.edge && place.top >= DESIGN_TAG.edge);
      assert(["above", "below", "end", "start", "inside"].includes(place.side));
    }
  }
  // A tag wider than the window is held to the start edge, never to a negative place.
  assertEquals(
    tagPlace({ x: 300, y: 300, width: 10, height: 10 }, { width: 4_000, height: 24 }, window).left,
    DESIGN_TAG.edge,
  );
});

Deno.test("tagWords: the kind of thing picked and the look shown, never the words of the page twice", () => {
  assertEquals(
    tagWords("Button · Get started", { label: "B", title: "Quiet outline" }),
    "Button · B: Quiet outline",
  );
  assertEquals(tagWords("Button · Get started", null), "Button · Original");
  assertEquals(tagWords("Heading", null), "Heading · Original");
  assertEquals(tagWords("", { label: "A", title: "x" }), " · A: x");
});

Deno.test("designRows: the original first, then each variation with its key, reason and chips", () => {
  const rows = designRows([
    {
      label: "A",
      title: "Bigger, lifted",
      reason: "More room and a soft shadow.",
      tokens: ["--space-6", "--shadow-card"],
      props: ["Button size: lg"],
    },
    { label: "B", title: "Quiet outline", reason: "Calmer.", tokens: [], props: [] },
  ], 2);
  assertEquals(rows.map((row) => row.key), ["0", "1", "2"]);
  assertEquals(rows.map((row) => row.selected), [false, false, true]);
  assertEquals(rows[0]?.title, "Original");
  assertEquals(rows[0]?.chips, []);
  assertEquals(rows[1]?.chips.map((chip) => chip.kind), ["prop", "token", "token"]);
  // A token chip drops its leading dashes, as the kit writes them in prose.
  assertEquals(rows[1]?.chips[1]?.text, "space-6");
  assertEquals(rows[2]?.reason, "Calmer.");
});

Deno.test("designRows: many chips are counted in one, and a place that does not exist selects nothing", () => {
  const tokens = Array.from({ length: ROW_CHIPS + 3 }, (_, index) => `--space-${index}`);
  const [, row] = designRows([
    { label: "A", title: "Dense", reason: "Tighter.", tokens, props: [] },
  ], 9);
  assertEquals(row?.chips.length, ROW_CHIPS + 1);
  assertEquals(row?.chips.at(-1)?.text, "+3");
  const none = designRows([], 0);
  assertEquals(none.length, 1);
  assertEquals(none[0]?.selected, true);
  assertEquals(
    designRows([{ label: "A", title: "t", reason: "r", tokens: [], props: [] }], 9)
      .some((each) => each.selected),
    false,
  );
});

Deno.test("headRound: a round being made is the next one, a round on show is itself, never below 1", () => {
  assertEquals(headRound({ phase: "generating", round: 0, latest: 0 }), 1);
  // A revise runs on top of round 1 while round 1 is still on show.
  assertEquals(headRound({ phase: "generating", round: 1, latest: 1 }), 2);
  assertEquals(headRound({ phase: "generating", round: 1, latest: 3 }), 4);
  assertEquals(headRound({ phase: "ready", round: 2, latest: 2 }), 2);
  assertEquals(headRound({ phase: "picking", round: 2, latest: 3 }), 2);
  assertEquals(headRound({ phase: "brief", round: 0, latest: 0 }), 1);
  assertEquals(headRound({ phase: "ready", round: -4, latest: -4 }), 1);
});

Deno.test("pendingRows: a row for each look still on the way, numbered after the rows that are in", () => {
  assertEquals(pendingRows({ variations: [{}, {}], arriving: 2 }), [
    { place: 3, label: "C" },
    { place: 4, label: "D" },
  ]);
  assertEquals(pendingRows({ variations: [{}], arriving: 1, fromLabel: "B" }), [
    { place: 2, label: "B2" },
  ]);
});

Deno.test("pendingRows: nothing on the way, or an odd count, gives no rows", () => {
  assertEquals(pendingRows({ variations: [{}], arriving: 0 }), []);
  assertEquals(pendingRows({ variations: [{}] }), []);
  assertEquals(pendingRows({ variations: [], arriving: -3 }), []);
  assertEquals(pendingRows({ variations: [], arriving: Number.NaN }), []);
});
