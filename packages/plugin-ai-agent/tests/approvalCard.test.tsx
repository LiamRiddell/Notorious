/**
 * @module
 * The approval card and the turn summary, rendered on the server (approvalCard.tsx,
 * turnSummary.tsx; agent chat step 10): the card in each state with its three buttons, the planned
 * lines in the steps' words and a count for the rest, the line each answer settles into, and the
 * summary row in each state with its Show, Undo and Redo. Names from a vault and a model are drawn as
 * text; a card never takes the keyboard (no autofocus). The keys, the focus ring and the motion are
 * played in the stories.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCard, cardSaying, MAX_PLANNED_LINES, plannedLines } from "../src/approvalCard.tsx";
import type { ApprovalCardState, StepLine, TurnSummaryState } from "../src/chatSession.ts";
import { focusAfter, type TurnActions, TurnSummary } from "../src/turnSummary.tsx";
import { translate } from "../src/aiAgentWords.ts";
import { AskControl, noteShown } from "../src/askControl.tsx";
import { ChatButton } from "../src/chatButton.tsx";
import { chatStore } from "../src/chatStore.ts";
import { applyRunEvent, startLive } from "../src/chatStream.ts";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";

const NOTHING = () => {};

/**
 * A step that is held: the model asked to move `count` stickies.
 */
function held(id: string, count = 3, title = "Move blocks"): StepLine {
  const ids = Array.from({ length: count }, (_, place) => `b${place}`);
  return {
    id,
    name: "call_tool",
    state: "running",
    board: "B1",
    about: {
      tool: "board_block_move",
      title,
      ids,
      total: count,
      label: "",
      kind: "",
      kinds: [["sticky", count]],
      names: [],
    },
  };
}

/**
 * A card in `status` holding `steps`.
 */
function card(
  status: ApprovalCardState["status"],
  steps: readonly string[] = ["c1"],
): ApprovalCardState {
  return { request: "request-1", status, steps };
}

Deno.test("the card waiting: a group with its heading, the planned lines in the steps' words, the note and three buttons, none focused", () => {
  const html = renderToStaticMarkup(
    <ApprovalCard card={card("waiting")} steps={[held("c1")]} board="Planning" answer={NOTHING} />,
  );
  assertStringIncludes(html, 'role="group"');
  assertStringIncludes(html, 'aria-labelledby="approval-request-1"');
  assertStringIncludes(html, "Board agent wants to change Planning");
  assertStringIncludes(html, "Moving 3 stickies");
  assertStringIncludes(html, "Allow once covers the rest of this turn.");
  for (const label of ["Don&#x27;t allow", "Allow once", "Allow for this chat"]) {
    assertStringIncludes(html, label);
  }
  assertEquals(html.split("<button").length - 1, 3);
  // The card's live regions are on the page empty (filled after, so they are heard), and it never
  // takes the keyboard.
  assertStringIncludes(
    html,
    '<span role="alert" class="sr-only" data-approval-announce=""></span>',
  );
  assertFalse(html.includes("wants to change Planning. Allow or"));
  assertFalse(html.includes("autofocus") || html.includes("autoFocus"));
});

Deno.test("the card's answers settle into one line each, in a status region, with no buttons", () => {
  const words: ReadonlyArray<readonly [ApprovalCardState["status"], string]> = [
    ["allowed", "Allowed"],
    ["allowedChat", "Allowed for this chat"],
    ["denied", "Not allowed. The agent was told."],
    ["expired", "Stopped before you answered. Nothing was changed."],
  ];
  for (const [status, said] of words) {
    const html = renderToStaticMarkup(
      <ApprovalCard
        card={card(status)}
        steps={[held("c1")]}
        board="Planning"
        answer={NOTHING}
      />,
    );
    assertStringIncludes(html, said.replace("'", "&#x27;"));
    assertStringIncludes(html, 'role="status"');
    assertFalse(html.includes("<button"), status);
  }
});

Deno.test("the planned lines: one for each held step, the rest counted, and steps the run never told are left out", () => {
  const steps = Array.from({ length: 12 }, (_, place) => held(`c${place}`, place + 1));
  const lines = plannedLines(card("waiting", steps.map((step) => step.id)), steps, translate);
  assertEquals(lines.lines.length, MAX_PLANNED_LINES);
  assertEquals(lines.more, 12 - MAX_PLANNED_LINES);
  assertEquals(lines.lines[0], "Moving 1 sticky");
  assertEquals(plannedLines(card("waiting", ["nope", "__proto__"]), steps, translate), {
    lines: [],
    more: 0,
  });
  const html = renderToStaticMarkup(
    <ApprovalCard
      card={card("waiting", steps.map((step) => step.id))}
      steps={steps}
      board="B"
      answer={NOTHING}
    />,
  );
  assertStringIncludes(html, `${12 - MAX_PLANNED_LINES} more`);
});

Deno.test("hostile: a board and step names that look like markup are drawn as text, and a card of 50 steps is one card", () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(
    <ApprovalCard
      card={card("waiting")}
      steps={[held("c1", 2, hostile)]}
      board={hostile}
      answer={NOTHING}
    />,
  );
  assertFalse(html.includes("<img"));
  assertStringIncludes(html, "&lt;img");
  const many = Array.from({ length: 50 }, (_, place) => held(`c${place}`));
  const big = renderToStaticMarkup(
    <ApprovalCard
      card={card("waiting", many.map((step) => step.id))}
      steps={many}
      board="B"
      answer={NOTHING}
    />,
  );
  assertEquals(big.split('role="group"').length - 1, 1);
});

/**
 * A summary in `state`.
 */
function summary(
  state: TurnSummaryState["summary"],
  blocks = 8,
): TurnSummaryState {
  return { turn: "T-1", board: "B1", blocks, steps: 3, summary: state };
}

const ACTIONS: TurnActions = { undo: NOTHING, redo: NOTHING, show: NOTHING };

Deno.test("the summary row in each state: its words, and the buttons that state offers", () => {
  const render = (turn: TurnSummaryState) =>
    renderToStaticMarkup(<TurnSummary turn={turn} board="Planning" actions={ACTIONS} />);
  const changed = render(summary({ state: "changed" }));
  assertStringIncludes(changed, "Changed 8 blocks on Planning");
  assertStringIncludes(changed, ">Show<");
  assertStringIncludes(changed, ">Undo<");
  assertFalse(changed.includes(">Redo<"));
  assertStringIncludes(render(summary({ state: "changed" }, 1)), "Changed 1 block on Planning");
  assertStringIncludes(render(summary({ state: "changed" }, 0)), "Made 3 changes on Planning");
  const undoing = render(summary({ state: "undoing" }));
  assertStringIncludes(undoing, "Undoing");
  assertStringIncludes(undoing, "disabled");
  const undone = render(summary({ state: "undone", kept: 0 }));
  assertStringIncludes(undone, "Undone. Planning is as it was before this turn.");
  assertStringIncludes(undone, ">Redo<");
  assertFalse(undone.includes(">Undo<"));
  const partly = render(summary({ state: "undone", kept: 2 }));
  assertStringIncludes(partly, "Undone, except 2 blocks someone changed since.");
  assertStringIncludes(partly, ">Show<");
  assertStringIncludes(partly, ">Redo<");
  assertStringIncludes(render(summary({ state: "redoing" })), "Redoing");
  const unavailable = render(summary({ state: "unavailable" }));
  assertStringIncludes(unavailable, "can no longer be undone from here");
  assertFalse(unavailable.includes("<button"));
  assertStringIncludes(
    render(summary({ state: "changed", refused: true })),
    "That could not be undone, so the board is as it was.",
  );
  // The words are in a status region that is on the page already, so each result is heard once.
  assert(changed.includes('role="status"'));
});

Deno.test("the summary row: a board named like markup is drawn as text", () => {
  const html = renderToStaticMarkup(
    <TurnSummary
      turn={summary({ state: "changed" })}
      board="<script>x</script>"
      actions={ACTIONS}
    />,
  );
  assertFalse(html.includes("<script>"));
});

Deno.test("the title bar's button says the agent waits for the person while a card waits, and not after it is answered", () => {
  const event = (status: string) => ({
    run: "run-0123456789-a",
    version: RUN_PROGRESS_VERSION,
    at: status === "waiting" ? 1 : 2,
    request: "request-1",
    status,
    steps: ["c1"],
  });
  try {
    chatStore.live.set(
      applyRunEvent(startLive("run-0123456789-a", "B1"), "run.approval", event("waiting")),
    );
    assertStringIncludes(renderToStaticMarkup(<ChatButton />), "Waiting for you");
    const waiting = chatStore.live.snapshot();
    assert(waiting !== null);
    chatStore.live.set(applyRunEvent(waiting, "run.approval", event("allowed")));
    assertFalse(renderToStaticMarkup(<ChatButton />).includes("Waiting for you"));
  } finally {
    // The window's own store is left as the test found it.
    chatStore.live.set(null);
  }
});

Deno.test("what the card's live regions say: the assertive one when a card begins to wait, the polite one when it is answered, and nothing for a line drawn already answered", () => {
  assertEquals(cardSaying(null, "waiting"), { alert: true, status: false });
  assertEquals(cardSaying("waiting", "waiting"), { alert: true, status: false });
  for (const now of ["allowed", "allowedChat", "denied", "expired"] as const) {
    assertEquals(cardSaying("waiting", now), { alert: false, status: true }, now);
    // A line of an earlier turn that is drawn again says nothing.
    assertEquals(cardSaying(null, now), { alert: false, status: false }, now);
  }
});

Deno.test("where the keyboard goes after a step of the summary: the button the new state offers, or the row", () => {
  assertEquals(focusAfter("undone"), "redo");
  assertEquals(focusAfter("changed"), "undo");
  for (const state of ["undoing", "redoing", "unavailable"] as const) {
    assertEquals(focusAfter(state), "row", state);
  }
});

Deno.test("the edit control: two toggle buttons in a group named for the chat, the chosen one marked, and its live region empty on the page", () => {
  for (
    const [off, chosen] of [[false, "Ask before edits"], [true, "Edit automatically"]] as const
  ) {
    const html = renderToStaticMarkup(<AskControl off={off} turnRunning={false} />);
    assertStringIncludes(html, "data-chat-ask");
    assertStringIncludes(html, "Ask before edits");
    assertStringIncludes(html, "Edit automatically");
    assertStringIncludes(html, 'role="group"');
    assertStringIncludes(html, '<span role="status" class="sr-only" data-chat-ask-said=""></span>');
    assertStringIncludes(html, `data-choice="${off ? "auto" : "ask"}"`);
    assertEquals(html.split("data-ask-choice=").length - 1, 2, chosen);
    assertStringIncludes(html, `data-ask-choice="${off ? "auto" : "ask"}"`);
    assertEquals(html.split('aria-pressed="true"').length - 1, 1, "one choice is pressed");
    // The calm line is said after the choice is made, never at mount.
    assertFalse(html.includes("data-chat-ask-note"));
  }
});

Deno.test("the edit control's calm line: only right after Edit automatically was chosen, and gone once a turn runs or asking is back", () => {
  assert(noteShown("auto", true, false));
  assertFalse(noteShown("auto", false, false), "not when drawn already automatic");
  assertFalse(noteShown("auto", true, true), "not while a turn runs");
  assertFalse(noteShown("ask", true, false), "not when asking");
});
