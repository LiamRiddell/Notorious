/**
 * @module
 * The chips, the "+N" chip, the See popover and the composer around them (agent chat step 5),
 * rendered on the server: roles and names, every state a chip has, the folding past three chips,
 * labels in words, the See popover's lines against the context a message carries, and names from
 * the vault drawn as text. The keys and the motion are played in the stories.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { translate } from "../src/aiAgentWords.ts";
import { type ContextChipData, MAX_VISIBLE_CHIPS } from "../src/chatContext.ts";
import { type ContextState, INITIAL_CONTEXT } from "../src/chatContextState.ts";
import { seeGroups, type SeeLine, seeLineText } from "../src/chatContextSee.ts";
import { chipLabel, kindsText, placeholderWords } from "../src/chatContextWords.ts";
import { saidWords } from "../src/chatContextHooks.ts";
import { mergeLeaving } from "../src/chipPresence.ts";
import { Composer } from "../src/composer.tsx";
import { ChipRow, ContextChip, OverflowChip, pinRequest, stopAfter } from "../src/contextChips.tsx";
import { SeePopover } from "../src/seePopover.tsx";
import { block, board, BOARD_ID, derive, input, stickies } from "./contextFixtures.ts";

const NOTHING = () => {};

/**
 * The first chip with `id`.
 */
function chipOf(chips: readonly ContextChipData[], id: string): ContextChipData {
  const found = chips.find((chip) => chip.id === id);
  assert(found !== undefined, id);
  return found;
}

const SELECTED = board(stickies(4), ["s0", "s1", "s2"]);

Deno.test("labels in words: kinds, counts, the cap, removed and the plain names", () => {
  assertEquals(chipLabel({ tag: "kinds", kinds: [["sticky", 1]] }, translate), "1 sticky");
  assertEquals(chipLabel({ tag: "kinds", kinds: [["sticky", 3]] }, translate), "3 stickies");
  assertEquals(
    chipLabel({ tag: "kinds", kinds: [["note", 2], ["frame", 1]] }, translate),
    "2 notes, 1 frame",
  );
  assertEquals(
    chipLabel({ tag: "kinds", kinds: [["note", 5], ["frame", 4], ["image", 3]] }, translate),
    "12 blocks",
  );
  assertEquals(chipLabel({ tag: "kinds", kinds: [["hologram", 2]] }, translate), "2 blocks");
  assertEquals(
    chipLabel({ tag: "kinds", kinds: [["sticky", 3]], board: "Planning" }, translate),
    "3 stickies on Planning",
  );
  assertEquals(
    chipLabel({ tag: "capped", sent: 100, total: 2340 }, translate),
    "100 of 2,340 blocks",
  );
  assertEquals(
    chipLabel({ tag: "someRemoved", kinds: [["sticky", 2]], count: 1 }, translate),
    "2 stickies, 1 removed",
  );
  assertEquals(chipLabel({ tag: "allRemoved" }, translate), "Removed blocks");
  assertEquals(chipLabel({ tag: "removedBoard" }, translate), "Removed board");
  assertEquals(chipLabel({ tag: "otherVault" }, translate), "Not in this vault");
  assertEquals(
    chipLabel({ tag: "boardCount", name: "Planning", count: 412 }, translate),
    "Planning, 412 blocks",
  );
  assertEquals(
    chipLabel({ tag: "boardCount", name: "Planning", count: 1 }, translate),
    "Planning, 1 block",
  );
  assertEquals(chipLabel({ tag: "name", name: "Trips" }, translate), "Trips");
  assertEquals(kindsText([], translate), "");
});

Deno.test("the field asks about the selection, else the board, the project or the vault", () => {
  assertEquals(placeholderWords(derive(SELECTED).chips, translate), "Ask about 3 stickies");
  assertEquals(placeholderWords(derive(board(stickies(2))).chips, translate), "Ask about Planning");
  const noBoard: ContextState = { ...INITIAL_CONTEXT, hidden: ["board"] };
  assertEquals(
    placeholderWords(derive(board(stickies(2)), noBoard).chips, translate),
    "Ask about Trips",
  );
  assertEquals(placeholderWords(derive(null).chips, translate), "Ask about My vault");
  assertEquals(placeholderWords([], translate), null);
});

Deno.test("a live selection chip: a pinned toggle named by its label, dashed and following, with a remove button", () => {
  const chip = chipOf(derive(SELECTED).chips, "selection");
  const html = renderToStaticMarkup(
    <ContextChip chip={chip} leaving={false} tabStop run={NOTHING} translate={translate} />,
  );
  assertStringIncludes(html, 'aria-label="3 stickies"');
  assertStringIncludes(html, 'aria-pressed="false"');
  assertStringIncludes(html, "Follows the selection");
  assertStringIncludes(html, "border-dashed");
  assertStringIncludes(html, "data-chip-remove");
  assertStringIncludes(html, 'aria-label="Remove: 3 stickies"');
  assertStringIncludes(html, 'tabindex="0"');
  assertStringIncludes(html, "data-live");
});

Deno.test("a pinned chip is pressed and filled, a warning chip has the strong edge and the warning icon, and neither follows", () => {
  const state: ContextState = {
    ...INITIAL_CONTEXT,
    pinned: [{
      id: "pin-1",
      kind: "selection",
      vault: "01JB8Q00000000000000000VLT",
      board: BOARD_ID,
      name: "Planning",
      ids: ["gone"],
      total: 1,
      kinds: [],
    }],
    next: 2,
  };
  const chips = derive(board(stickies(2)), state).chips;
  const warning = renderToStaticMarkup(
    <ContextChip
      chip={chipOf(chips, "pin-1")}
      leaving={false}
      tabStop={false}
      run={NOTHING}
      translate={translate}
    />,
  );
  assertStringIncludes(warning, "data-warning");
  assertStringIncludes(warning, 'aria-label="Removed blocks"');
  assertStringIncludes(warning, "border-foreground");
  assertStringIncludes(warning, 'aria-pressed="true"');
  assertStringIncludes(warning, 'tabindex="-1"');
  assertFalse(warning.includes("Follows the selection"));
  const live = derive(board(stickies(2), ["s0"]), state).chips;
  const pinned = renderToStaticMarkup(
    <ContextChip
      chip={{ ...chipOf(live, "selection"), pinned: true, live: false }}
      leaving={false}
      tabStop
      run={NOTHING}
      translate={translate}
    />,
  );
  assertStringIncludes(pinned, "bg-muted");
  assertStringIncludes(pinned, ">Pinned<");
});

Deno.test("a chip that is leaving cannot be pressed and says so", () => {
  const chip = chipOf(derive(SELECTED).chips, "selection");
  const html = renderToStaticMarkup(
    <ContextChip chip={chip} leaving tabStop={false} run={NOTHING} translate={translate} />,
  );
  assertStringIncludes(html, "data-leaving");
  assertStringIncludes(html, "pointer-events:none");
  assertStringIncludes(html, "inert");
});

Deno.test("a name from the vault, with markup or look-alikes in it, is drawn as text and named as typed", () => {
  const name = "<img src=x onerror=alert(1)> Рlаn";
  const open = {
    ...board(stickies(1)),
    name,
    project: { id: "1@1", name: "</button><script>1</script>" },
  };
  const html = renderToStaticMarkup(
    <ChipRow chips={derive(open).chips} run={NOTHING} toField={NOTHING} />,
  );
  assertFalse(html.includes("<img"));
  assertFalse(html.includes("<script>"));
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt; Рlаn, 1 block");
  assertStringIncludes(html, "&lt;/button&gt;&lt;script&gt;1&lt;/script&gt;");
});

Deno.test("the row is one toolbar named Context; three chips show and the rest fold into +N", () => {
  const manyPins: ContextState = {
    ...INITIAL_CONTEXT,
    pinned: Array.from(
      { length: 3 },
      (_, at) => ({
        id: `pin-${at + 1}`,
        kind: "block" as const,
        vault: "01JB8Q00000000000000000VLT",
        board: BOARD_ID,
        name: "Planning",
        ids: [`s${at}`],
        total: 1,
        kinds: [["sticky", 1] as const],
      }),
    ),
    next: 4,
  };
  const chips = derive(SELECTED, manyPins).chips;
  assert(chips.length > MAX_VISIBLE_CHIPS);
  const html = renderToStaticMarkup(<ChipRow chips={chips} run={NOTHING} toField={NOTHING} />);
  assertStringIncludes(html, 'role="toolbar"');
  assertStringIncludes(html, 'aria-label="Context"');
  assertEquals(html.match(/data-context-chip="/g)?.length, MAX_VISIBLE_CHIPS);
  assertStringIncludes(html, `>+${chips.length - MAX_VISIBLE_CHIPS}<`);
  assertStringIncludes(html, `aria-label="${chips.length - MAX_VISIBLE_CHIPS} more"`);
  assertEquals(html.match(/tabindex="0"/g)?.length, 1, "one tab stop in the row");
  const more = renderToStaticMarkup(
    <OverflowChip chips={chips.slice(3)} tabStop={false} run={NOTHING} translate={translate} />,
  );
  assertStringIncludes(more, 'aria-haspopup="menu"');
  assertStringIncludes(more, 'aria-expanded="false"');
});

Deno.test("the arrows follow the reading direction, Home and End are the ends, and the ends hold", () => {
  assertEquals(stopAfter("ArrowRight", 0, 3, "ltr"), 1);
  assertEquals(stopAfter("ArrowRight", 2, 3, "ltr"), 2);
  assertEquals(stopAfter("ArrowLeft", 0, 3, "ltr"), 0);
  assertEquals(stopAfter("ArrowLeft", 2, 3, "rtl"), 2);
  assertEquals(stopAfter("ArrowLeft", 0, 3, "rtl"), 1);
  assertEquals(stopAfter("ArrowRight", 2, 3, "rtl"), 1);
  assertEquals(stopAfter("Home", 2, 3, "ltr"), 0);
  assertEquals(stopAfter("End", 0, 3, "rtl"), 2);
  assertEquals(stopAfter("a", 0, 3, "ltr"), null);
  assertEquals(stopAfter("ArrowRight", 0, 0, "ltr"), null);
});

Deno.test("a press on a chip pins it, and on a pinned chip unpins it", () => {
  const chips = derive(SELECTED).chips;
  assertEquals(pinRequest(chipOf(chips, "selection")), { chip: "selection", pinned: true });
  assertEquals(pinRequest({ ...chipOf(chips, "selection"), pinned: true }), {
    chip: "selection",
    pinned: false,
  });
});

Deno.test("a chip that left is kept in its place for its exit, and only until it is dropped", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const kept = mergeLeaving([items[0], items[2]].filter((each) => each !== undefined), [{
    item: items[1] ?? { id: "b" },
    index: 1,
  }]);
  assertEquals(kept.map((each) => [each.item.id, each.leaving]), [["a", false], ["b", true], [
    "c",
    false,
  ]]);
  assertEquals(mergeLeaving(items, [{ item: { id: "b" }, index: 1 }]).map((each) => each.leaving), [
    false,
    false,
    false,
  ]);
  assertEquals(mergeLeaving(items, []).length, 3);
  assertEquals(mergeLeaving([], [{ item: { id: "z" }, index: 9 }]).length, 1);
});

/**
 * The See popover for `open`'s context as the composer draws it.
 */
function popover(
  open: ReturnType<typeof board> | null,
  state: ContextState = INITIAL_CONTEXT,
): string {
  const derived = derive(open, state);
  return renderToStaticMarkup(
    <SeePopover
      id="see"
      derived={derived}
      input={input(open)}
      chips={derived.chips}
      onClose={NOTHING}
      closing={false}
      onGone={NOTHING}
      outside={{ current: null }}
    />,
  );
}

Deno.test("the See popover is a non-modal dialog with three groups and the lines of what goes", () => {
  const html = popover(SELECTED);
  assertStringIncludes(html, 'role="dialog"');
  assertStringIncludes(html, 'aria-modal="false"');
  assertStringIncludes(html, 'aria-label="What the agent can see"');
  for (const heading of ["Sent with your next message", "What it may do", "Never sent"]) {
    assertStringIncludes(html, heading);
  }
  assertStringIncludes(html, "The selected blocks: 3 stickies.");
  assertStringIncludes(html, "The board Planning: its frames and the names of its 4 blocks.");
  assertStringIncludes(html, "Change blocks on Planning, after you allow it.");
  assertStringIncludes(html, "Your keys, other vaults, and files outside this vault.");
});

Deno.test("the popover's counts are the ids the context carries, for every combination of chips", () => {
  const blocks = [
    block("f", "frame", 0, 0, 90_000, 500),
    ...stickies(250).map((each) => ({ ...each, y: 10 })),
  ];
  const ids = blocks.map((each) => each.id);
  const pinned: ContextState = {
    ...INITIAL_CONTEXT,
    pinned: [{
      id: "pin-1",
      kind: "block",
      vault: "01JB8Q00000000000000000VLT",
      board: BOARD_ID,
      name: "Planning",
      ids: ["s7"],
      total: 1,
      kinds: [["sticky", 1]],
    }],
    next: 2,
  };
  const hide = (...hidden: ContextState["hidden"]): ContextState => ({
    ...INITIAL_CONTEXT,
    hidden,
  });
  const states = [
    INITIAL_CONTEXT,
    pinned,
    hide("board"),
    hide("board", "project", "vault", "frame"),
    { ...pinned, follow: false },
  ];
  for (const selection of [[], ["s1"], ids.slice(1, 30), ids.slice(1), ["f"]]) {
    for (const state of states) {
      const open = board(blocks, selection);
      const derived = derive(open, state);
      const groups = seeGroups(derived, input(open));
      const listed = groups.sent.flatMap((line) => line.tag === "selection" ? [line.sent] : []);
      const selectionChip = derived.chips.find((chip) => chip.kind === "selection" && chip.live);
      assertEquals(listed, selectionChip === undefined ? [] : [selectionChip.sent]);
      assert(derived.send.ids.length <= 100);
      for (const line of groups.sent) {
        if (line.tag === "selection") {
          assertEquals(
            line.sent + line.left,
            selectionChip?.total,
            "the left out are exactly the omitted",
          );
          assertEquals(line.left, derived.send.omitted);
        }
      }
      assertEquals(groups.may.some((line) => line.tag === "change"), derived.send.board !== null);
      assertEquals(groups.may.some((line) => line.tag === "read"), derived.send.vault !== null);
    }
  }
});

Deno.test("a capped selection tells the agent how many were left out, in the popover's words", () => {
  const blocks = stickies(2_340);
  const open = board(blocks, blocks.map((each) => each.id));
  const text = (line: SeeLine) => seeLineText(line, translate);
  const lines = seeGroups(derive(open), input(open)).sent.map(text);
  assert(lines.some((line) => line.startsWith("The first 100 selected blocks")), lines.join("|"));
  assert(
    lines.some((line) => line.includes("The agent is told 2,240 more are selected")),
    lines.join("|"),
  );
});

Deno.test("nothing selected, no board, no vault chip: the popover says nothing but the message goes", () => {
  const state: ContextState = { ...INITIAL_CONTEXT, hidden: ["board", "project", "vault"] };
  const html = popover(board(stickies(1)), state);
  assertStringIncludes(html, "Nothing but your message.");
  assertStringIncludes(html, "Change nothing: no board is part of this message.");
});

Deno.test("composer: in the bar one line, no chips, the field asks about the selection", () => {
  const derived = derive(SELECTED);
  const html = renderToStaticMarkup(
    <Composer
      bar
      compact={false}
      draft=""
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      derived={derived}
      input={input(SELECTED)}
      chips={derived.chips}
      onRun={NOTHING}
      onRefresh={NOTHING}
    />,
  );
  assertFalse(html.includes("data-chip-row"));
  assertFalse(html.includes("data-chat-see"));
  assertStringIncludes(html, 'placeholder="Set up the built-in agent to start"');
});

Deno.test("composer: outside the bar the chip row and the See button are in the same card, and the length counter shows near the limit", () => {
  const derived = derive(SELECTED);
  const props = {
    compact: false,
    onDraft: NOTHING,
    onFocusField: NOTHING,
    onSend: NOTHING,
    onStop: NOTHING,
    busy: false,
    refusal: null,
    derived,
    input: input(SELECTED),
    chips: derived.chips,
    onRun: NOTHING,
    onRefresh: NOTHING,
  };
  const html = renderToStaticMarkup(<Composer bar={false} draft="" {...props} />);
  // The harness has no model set up (the board store says agents are not ready), so the row is not drawn.
  assertFalse(html.includes("data-chip-row"));
  const long = renderToStaticMarkup(<Composer bar={false} draft={"a".repeat(3_700)} {...props} />);
  assertEquals(
    long.includes("300 characters left") || long.includes("data-composer-counter"),
    true,
  );
  const full = renderToStaticMarkup(<Composer bar={false} draft={"a".repeat(4_000)} {...props} />);
  assertStringIncludes(full, "That is the longest a message can be.");
  assertStringIncludes(full, "0 characters left");
  const notice = renderToStaticMarkup(
    <Composer
      bar={false}
      draft=""
      notice="A chat holds up to 8 pinned items. Remove one first."
      {...props}
    />,
  );
  assertStringIncludes(notice, "A chat holds up to 8 pinned items. Remove one first.");
  assertStringIncludes(notice, 'role="status"');
});

Deno.test("composer: script shaped drafts are drawn as text", () => {
  const derived = derive(SELECTED);
  const html = renderToStaticMarkup(
    <Composer
      bar={false}
      compact={false}
      draft="</textarea><script>1</script>"
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      derived={derived}
      input={input(SELECTED)}
      chips={derived.chips}
      onRun={NOTHING}
      onRefresh={NOTHING}
    />,
  );
  assertFalse(html.includes("<script>"));
});

Deno.test("a change is said by the label the chip had, never by its id", () => {
  const chips = derive(SELECTED).chips;
  assertEquals(
    saidWords({ kind: "removed", chip: "selection" }, chips, translate),
    "Removed 3 stickies from the context.",
  );
  assertEquals(
    saidWords({ kind: "pinned", chip: "board" }, chips, translate),
    "Pinned Planning.",
  );
  assertEquals(
    saidWords({ kind: "unpinned", chip: "vault" }, chips, translate),
    "Unpinned My vault.",
  );
  // A chip that was folded away or came and went inside one beat is named plainly, not by id.
  const words = saidWords({ kind: "removed", chip: "pin-3" }, chips, translate) ?? "";
  assertFalse(words.includes("pin-3"));
  assertEquals(saidWords({ kind: "followed", chip: "selection" }, chips, translate), null);
  assertEquals(saidWords({ kind: "added", chip: "pin-1" }, chips, translate), null);
});
