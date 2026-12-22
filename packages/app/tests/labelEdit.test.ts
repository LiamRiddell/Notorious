/**
 * @module
 * Typing a connector's label in place (the connectors plugin's labelEdit.ts, #67): a new label sends one
 * `board.connector.label` at its place, an unchanged one sends nothing, empty text removes a label
 * and adds nothing new, Enter and Escape both keep the text, Shift+Enter is left to the editor,
 * text past 500 characters is cut with a message, a line removed mid-edit offers the text back,
 * one edit is open at a time, and where Enter and Add text put a label. A label the board cannot
 * be reached for is kept and sent again, a refused one, a label someone removed and a board
 * closed mid-send keep the text, offered back to copy (#1325).
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "../src/edits.ts";
import {
  cutLabel,
  labelCut,
  LabelEditController,
  labelGone,
  labelWords,
  lineGone,
} from "#connectors-page";
import type { LabelEditHost, LabelEditor } from "../src/plugins/linesPart.ts";
import { labelMoveCall, lineLabelTarget, nextLabelPlace } from "../src/editing/lineLabels.ts";
import { RETRY_MS, type RunOutcome, UNREACHABLE } from "../src/editing/sessionSender.ts";

/**
 * An editor that keeps its listeners, so a test can send it keys and typing.
 */
class FakeEditor implements LabelEditor {
  textContent: string | null;
  focused = false;
  readonly listeners = new Map<string, ((event: Event) => void)[]>();

  constructor(text: string) {
    this.textContent = text;
  }

  focus(): void {
    this.focused = true;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((each) => each !== listener));
  }

  contains(): boolean {
    return false;
  }

  /**
   * Sends an event of `type` with `fields` to every listener; answers whether one prevented it.
   */
  send(type: string, fields: Record<string, unknown> = {}): boolean {
    let prevented = false;
    const event = {
      ...fields,
      type,
      stopPropagation: () => {},
      preventDefault: () => {
        prevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) {
      Reflect.apply(listener, undefined, [event]);
    }
    return prevented;
  }
}

/**
 * A host over one line `c1` with the labels given, recording what the edit does.
 */
function setup(labels: { id: string; text: string }[] = []) {
  // What the edit did, kept for the test to read; the board answers each run with the next
  // answer waiting, or takes it.
  const runs: CommandCall[][] = [];
  const answers: (RunOutcome | Error)[] = [];
  const timers: { callback: () => void; ms: number }[] = [];
  const said: string[] = [];
  const offered: string[] = [];
  const copied: string[] = [];
  let lines: Map<string, { id: string; text: string }[]> = new Map([["c1", labels]]);
  let editor: FakeEditor | null = null;
  let closed = 0;
  let leftBlocks = 0;
  // The host opens an editor holding the label's text, and only on a line that is there.
  const host: LabelEditHost = {
    open: (connector, label) => {
      if (!lines.has(connector)) return null;
      editor = new FakeEditor(lines.get(connector)?.find((each) => each.id === label)?.text ?? "");
      return editor;
    },
    close: () => void closed++,
    labels: (connector) => lines.get(connector),
    run: (calls) => {
      runs.push([...calls]);
      const answer = answers.shift() ?? { ok: true, seq: runs.length };
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    later: (callback, ms) => {
      const timer = { callback, ms };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    refusal: (outcome) => `refused: ${outcome.code}`,
    say: (message, action) => {
      said.push(messageText(message));
      if (action !== undefined) offered.push(action.label);
      action?.run();
    },
    leaveBlockEdit: () => void leftBlocks++,
    focusBoard: () => {},
    caret: () => {},
    copy: (text) => void copied.push(text),
    newLabelId: () => "lnew",
  };
  const edits = new LabelEditController(host);
  // What the test reads, and removing the line as another writer would.
  return {
    edits,
    runs,
    said,
    offered,
    copied,
    editor: () => editor ?? new FakeEditor(""),
    closed: () => closed,
    leftBlocks: () => leftBlocks,
    removeLine: () => {
      lines = new Map();
    },
    removeLabel: (id: string) => {
      lines = new Map([["c1", (lines.get("c1") ?? []).filter((each) => each.id !== id)]]);
    },
    answer: (...next: (RunOutcome | Error)[]) => void answers.push(...next),
    timers,
    /**
     * Runs the timers waiting, as RETRY_MS passing would.
     */
    tick: () => {
      for (const timer of timers.splice(0)) timer.callback();
    },
  };
}

/**
 * The board's answer for a run that never reached it.
 */
const UNREACHED: RunOutcome = { ok: false, code: UNREACHABLE, message: "core restarting" };

/**
 * Lets the edit's send run.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("label edit: a new label typed and Enter is one change at its place", async () => {
  const { edits, runs, editor, closed, leftBlocks } = setup();
  assert(edits.enter("c1", null, 0.3));
  assertEquals([edits.editing, editor().focused, leftBlocks()], [true, true, 1]);
  editor().textContent = "yes";
  assert(editor().send("keydown", { key: "Enter" }), "Enter is kept from the board");
  await settle();
  assertEquals(runs, [[{
    command: "board.connector.label",
    input: { id: "c1", label: "lnew", text: "yes", position: 0.3 },
  }]]);
  assertEquals([edits.editing, closed()], [false, 1]);
});

Deno.test("label edit: Escape keeps the text, Shift+Enter is the editor's, nothing changed sends nothing", async () => {
  const { edits, runs, editor } = setup([{ id: "l1", text: "yes" }]);
  edits.enter("c1", "l1", 0.5);
  assertEquals(editor().textContent, "yes");
  assert(!editor().send("keydown", { key: "Enter", shiftKey: true }), "a line break typed");
  assert(edits.editing);
  editor().textContent = "yes\nplease";
  editor().send("keydown", { key: "Escape" });
  await settle();
  assertEquals(runs, [[{
    command: "board.connector.label",
    input: { id: "c1", label: "l1", text: "yes\nplease" },
  }]]);
  // Opened and left as it was: nothing sent.
  edits.enter("c1", "l1", 0.5);
  editor().textContent = "yes";
  edits.leave("press-away");
  await settle();
  assertEquals(runs.length, 1);
});

Deno.test("label edit: emptied, a label is removed; a new one left empty adds nothing", async () => {
  const { edits, runs, editor } = setup([{ id: "l1", text: "yes" }]);
  edits.enter("c1", "l1", 0.5);
  editor().textContent = "  \n ";
  editor().send("keydown", { key: "Enter" });
  await settle();
  assertEquals(runs, [[{
    command: "board.connector.label",
    input: { id: "c1", label: "l1", text: "" },
  }]]);
  edits.enter("c1", null, 0.5);
  editor().textContent = "";
  editor().send("blur");
  await settle();
  assertEquals(runs.length, 1, "nothing sent for a new label left empty");
});

Deno.test("label edit: 500 characters stay; 501 are cut where the typing stopped, with a message", async () => {
  const { edits, runs, said, editor } = setup();
  edits.enter("c1", null, 0.5);
  editor().textContent = "x".repeat(500);
  editor().send("input");
  assertEquals([editor().textContent?.length, said], [500, []]);
  editor().textContent = "x".repeat(499) + "\u{1F600}";
  editor().send("input");
  assertEquals(editor().textContent, "x".repeat(499), "a character is never cut in half");
  assertEquals(said, [labelCut()]);
  edits.leave("enter");
  await settle();
  assertEquals(runs[0]?.[0]?.input["text"], "x".repeat(499));
});

Deno.test("adversarial: a line removed while its label is typed: not sent, the text offered back", async () => {
  const { edits, runs, said, offered, copied, editor, removeLine } = setup([{
    id: "l1",
    text: "yes",
  }]);
  edits.enter("c1", "l1", 0.5);
  editor().textContent = "yes and more";
  removeLine();
  edits.patched();
  await settle();
  assertEquals([edits.editing, runs.length], [false, 0]);
  assertEquals(said, [lineGone()]);
  assertEquals([offered, copied], [["Copy text"], ["yes and more"]]);
});

Deno.test("label edit: one edit at a time; a line not drawn opens none", async () => {
  const { edits, runs, editor } = setup([{ id: "l1", text: "yes" }]);
  edits.enter("c1", "l1", 0.5);
  const first = editor();
  first.textContent = "first";
  edits.enter("c1", null, 0.8);
  await settle();
  assertEquals(runs.length, 1, "the first edit sent as the second opened");
  assertEquals(first.listeners.get("keydown")?.length, 0, "its keys no longer listened to");
  assertEquals(edits.enter("gone", null, 0.5), false);
});

Deno.test("label place: the middle, then the quarters, then the eighths, never on a label", () => {
  assertEquals(nextLabelPlace([]), 0.5);
  assertEquals(nextLabelPlace([0.5]), 0.25);
  assertEquals(nextLabelPlace([0.5, 0.25]), 0.75);
  assertEquals(nextLabelPlace([0.5, 0.26, 0.74]), 0.125);
  assertEquals(nextLabelPlace([Number.NaN, 0.5]), 0.25);
});

Deno.test("label target: Enter on one line opens its first label, Add text a new one", () => {
  // Line c1 has two labels, c2 none, and any other line is not on the board.
  const labels = (id: string) =>
    id === "c1"
      ? [{ id: "a", position: 0.1 }, { id: "b", position: 0.5 }]
      : id === "c2"
      ? []
      : undefined;
  assertEquals(lineLabelTarget(["c1"], labels, false), {
    connector: "c1",
    label: "a",
    position: 0.1,
  });
  assertEquals(lineLabelTarget(["c1"], labels, true), {
    connector: "c1",
    label: null,
    position: 0.25,
  });
  assertEquals(lineLabelTarget(["c2"], labels, false), {
    connector: "c2",
    label: null,
    position: 0.5,
  });
  // Two lines, none, a line gone and prototype names open nothing.
  assertEquals(lineLabelTarget(["c1", "c2"], labels, false), null, "two lines open none");
  assertEquals(lineLabelTarget([], labels, false), null);
  assertEquals(lineLabelTarget(["gone"], labels, false), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(lineLabelTarget([word], labels, false), null);
});

Deno.test("label cut: at 500 characters, never inside a character", () => {
  assertEquals(cutLabel("short"), "short");
  assertEquals(cutLabel("y".repeat(600)).length, 500);
  assertEquals(cutLabel("y".repeat(499) + "\u{1F600}"), "y".repeat(499));
});

Deno.test("label move: one board.connector.label at the place; a place off the line is none", () => {
  assertEquals(labelMoveCall("c1", "l1", 0.25), {
    command: "board.connector.label",
    input: { id: "c1", label: "l1", position: 0.25 },
  });
  assertEquals(labelMoveCall("c1", "label", 0)?.input, { id: "c1", label: "label", position: 0 });
  assertEquals(labelMoveCall("c1", "l1", 1)?.input["position"], 1);
  for (const position of [-0.1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -Infinity]) {
    assertEquals(labelMoveCall("c1", "l1", position), null, `${position}`);
  }
});

Deno.test("label edit: a board that cannot be reached keeps the label and sends it again (#1325)", async () => {
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED, new Error("bridge closed"));
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "yes please";
  board.editor().send("keydown", { key: "Enter" });
  await settle();
  // Not lost: said once with Copy text, and tried again after RETRY_MS.
  assertEquals(board.said, [labelWords().waiting]);
  assertEquals(board.copied, ["yes please"], "Copy text offers the label");
  assertEquals(board.timers.map((timer) => timer.ms), [RETRY_MS]);
  board.tick();
  await settle();
  assertEquals(board.said.length, 1, "a thrown run waits again without saying it twice");
  board.tick();
  await settle();
  assertEquals(board.runs.length, 3, "the same change each time");
  for (const run of board.runs) {
    assertEquals(run, [{
      command: "board.connector.label",
      input: { id: "c1", label: "l1", text: "yes please" },
    }]);
  }
  assertEquals(board.said, [labelWords().waiting, labelWords().saved]);
  assertEquals(board.timers, [], "nothing more to send");
});

Deno.test("label edit: a patch from the board sends a waiting label at once, without waiting RETRY_MS", async () => {
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "now";
  board.edits.leave("enter");
  await settle();
  board.edits.patched();
  await settle();
  assertEquals(board.runs.length, 2, "sent again as the board answered");
  assertEquals(board.timers, [], "the retry timer was let go");
  let undone = false;
  void board.edits.settled().then(() => void (undone = true));
  await settle();
  assert(undone, "undo is not held once the label reached the board");
});

Deno.test("label edit: reopened while its text still waits, the label opens with that text", async () => {
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "kept";
  board.edits.leave("enter");
  await settle();
  board.edits.enter("c1", "l1", 0.5);
  assertEquals(board.editor().textContent, "kept", "the person's latest text, not the board's");
  assertEquals(board.timers, [], "the old change stopped");
  board.editor().textContent = "kept and more";
  board.edits.leave("enter");
  await settle();
  assertEquals(board.runs.map((run) => run[0]?.input["text"]), ["kept", "kept and more"]);
  board.tick();
  await settle();
  assertEquals(board.runs.length, 2, "the first change is never sent over the second");
});

Deno.test("adversarial: a label reopened from waiting text and typed back to the board's is still sent", async () => {
  // The older change may still land, so the edit that took its text sends whatever it ends with.
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "kept";
  board.edits.leave("enter");
  await settle();
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "yes";
  board.edits.leave("enter");
  await settle();
  assertEquals(board.runs.map((run) => run[0]?.input["text"]), ["kept", "yes"]);
});

Deno.test("adversarial: a locked line refuses the label: the board's words, and the text offered back", async () => {
  for (const code of ["locked", "locked_block", "missing", "not_allowed"]) {
    const board = setup([{ id: "l1", text: "yes" }]);
    board.answer({ ok: false, code, message: "Locked by Ana" });
    board.edits.enter("c1", "l1", 0.5);
    board.editor().textContent = "mine";
    board.edits.leave("press-away");
    await settle();
    assertEquals(board.said, [labelWords().refused(`refused: ${code}`)], code);
    assertEquals([board.offered, board.copied], [["Copy text"], ["mine"]], code);
    assertEquals([board.runs.length, board.timers.length], [1, 0], `${code}: not sent again`);
  }
});

Deno.test("adversarial: a label someone else removed while it is typed is not sent, the text offered back", async () => {
  const board = setup([{ id: "l1", text: "yes" }, { id: "l2", text: "no" }]);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "yes and more";
  board.removeLabel("l1");
  board.edits.patched();
  await settle();
  assertEquals([board.edits.editing, board.runs.length], [false, 0]);
  assertEquals(board.said, [labelGone()]);
  assertEquals(board.copied, ["yes and more"]);
  // Another label going leaves an edit open; a new label is never on the board yet.
  board.edits.enter("c1", null, 0.2);
  board.removeLabel("l2");
  board.edits.patched();
  assert(board.edits.editing, "a new label is not gone for not being on the board");
});

Deno.test("adversarial: a board closed mid-send keeps the label until it reaches the board", async () => {
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "closing";
  board.edits.leave("close");
  await settle();
  // The board's scene is gone after close: the retry sends without asking for it.
  board.removeLine();
  board.tick();
  await settle();
  assertEquals(board.runs.map((run) => run[0]?.input["text"]), ["closing", "closing"]);
  assertEquals(board.said, [labelWords().waiting, labelWords().saved]);
});

Deno.test("adversarial: an emptied label the board cannot reach is kept with nothing to copy", async () => {
  const board = setup([{ id: "l1", text: "yes" }]);
  board.answer(UNREACHED);
  board.edits.enter("c1", "l1", 0.5);
  board.editor().textContent = "   ";
  board.edits.leave("enter");
  await settle();
  assertEquals([board.said, board.offered], [[labelWords().waiting], []]);
  board.tick();
  await settle();
  assertEquals(board.runs.map((run) => run[0]?.input["text"]), ["", ""]);
});
