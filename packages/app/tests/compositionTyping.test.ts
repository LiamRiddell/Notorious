/**
 * @module
 * Tests for typing through an input method (#212): every recorded path (a dead key, the Windows
 * emoji panel, macOS press-and-hold, Korean, Japanese and Chinese) replayed through a field's
 * link and sender as CodeMirror reads those events, so the board only ever holds the text a
 * composition ended with, never its letters on the way; the keys a composition takes; and the
 * sender holding its sends while a composition is under way, then sending what it made as one
 * change, or as it reads when the edit ends mid-composition.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { EditorState, type Transaction } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { history } from "@codemirror/commands";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "../src/edits.ts";
import type { FieldView, LeaveReason } from "../src/blocks/shared/contract.ts";
import { belongsToComposition } from "../src/blocks/shared/editorBase.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { SessionLink } from "../src/editing/sessionLink.ts";
import {
  type RunOutcome,
  SEND_MS,
  type SendHost,
  SessionSender,
} from "../src/editing/sessionSender.ts";
import { fakeEditSession } from "./fakeEditing.ts";
import { textCallInput } from "./textCalls.ts";
import {
  COMPOSITION_RECORDINGS,
  type CompositionRecording,
  type RecordedEvent,
} from "./compositionRecordings.ts";

/**
 * A board for one edit's sender: it applies each change it is sent to its text and keeps every
 * text it held, answers when told, and keeps frames and timers for the test to run.
 */
function replayBoard(text: string) {
  const board = { title: "", text, seq: 0 };
  const held: string[] = [];
  const runs: { calls: readonly CommandCall[]; answer: (outcome: RunOutcome) => void }[] = [];
  const waiting: (() => void)[] = [];
  const state = { composing: false };
  const host: SendHost = {
    run: (calls) => new Promise((resolve) => runs.push({ calls, answer: resolve })),
    later: (callback) => queue(waiting, callback),
    frame: (callback) => queue(waiting, callback),
    composing: () => state.composing,
    seq: () => board.seq,
    values: () => ({ title: board.title, text: board.text }),
    remote: () => {},
    refused: () => {},
  };
  /**
   * Applies every change on its way and answers each done.
   */
  const accept = async () => {
    for (let run = runs.shift(); run !== undefined; run = runs.shift()) {
      for (const call of run.calls) board.text = applied(board.text, call);
      held.push(board.text);
      board.seq++;
      run.answer({ ok: true, seq: board.seq });
      await Promise.resolve();
    }
  };
  /**
   * Lets time pass: every frame and timer waiting now runs once, then the board answers.
   */
  const pass = async () => {
    for (const callback of waiting.splice(0)) callback();
    await accept();
  };
  return { board, held, runs, waiting, state, host, accept, pass };
}

/**
 * Keeps `callback` to run when time passes; answers how to cancel it.
 */
function queue(waiting: (() => void)[], callback: () => void): () => void {
  waiting.push(callback);
  return () => {
    const at = waiting.indexOf(callback);
    if (at >= 0) waiting.splice(at, 1);
  };
}

/**
 * `text` with one text command applied, as the board applies it.
 */
function applied(text: string, call: CommandCall): string {
  const input = textCallInput(call);
  const at = input.at ?? 0;
  if (call.command === "board.text.insert") {
    return text.slice(0, at) + (input.text ?? "") + text.slice(at);
  }
  if (call.command === "board.text.delete") {
    return text.slice(0, at) + text.slice(at + (input.length ?? 0));
  }
  return text;
}

/**
 * A field's editor as CodeMirror keeps it while an input method types: its state, and its
 * composition count, -1 outside a composition, 0 once one starts and above 0 once its text has
 * changed the field, which is when CodeMirror says it is composing.
 */
class ReplayView implements FieldView {
  state: EditorState;
  hasFocus = true;
  count = -1;
  readonly dom = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 20 }),
    isConnected: true,
  };
  readonly #updated: (transaction: Transaction, view: ReplayView) => void;

  constructor(text: string, updated: (transaction: Transaction, view: ReplayView) => void) {
    this.state = EditorState.create({ doc: text, extensions: [history()] });
    this.#updated = updated;
  }
  get composing(): boolean {
    return this.count > 0;
  }
  focus(): void {}
  dispatch(...changes: TransactionSpec[]): void {
    const transaction = this.state.update(...changes);
    this.state = transaction.state;
    this.#updated(transaction, this);
  }
  "posAtCoords"(): number {
    return this.state.doc.length;
  }
  requestMeasure(): void {}
}

/**
 * One open edit of a sticky's text holding `text`, its field on screen with the caret at the
 * end: the board, the link, the sender, the field's view and the ways the edit ended.
 */
function openEdit(text: string) {
  const fake = replayBoard(text);
  const left: LeaveReason[] = [];
  const session = fakeEditSession({ entry: "end", opened: { text } });
  const sender = new SessionSender("s1", session.id, ["text"], fake.board, {}, fake.host);
  const link = new SessionLink(session, sender, {
    leave: (reason) => void left.push(reason),
    say: () => {},
    toClient: () => null,
    reveal: () => {},
    placed: () => {},
  });
  const view = new ReplayView(text, (transaction, updated) =>
    link.changed("text", {
      transactions: [transaction],
      state: updated.state,
      selectionSet: transaction.selection !== undefined,
      "docChanged": transaction.docChanged,
      view: updated,
    }));
  link.attach("text", view, bodyField("note.textLabel", ""));
  fake.state.composing = false;
  return { fake, left, sender, link, view };
}

/**
 * Where an input method's composition sits in the field while one is under way.
 */
interface CompositionPlace {
  from: number;
  length: number;
}

/**
 * Replays one recorded event as CodeMirror reads it: a key the composition does not take runs
 * the field's own keys (Escape leaves, Enter breaks the line), a composition's text replaces
 * what it showed before, and its end tells the link before CodeMirror counts it ended, in that
 * order.
 */
function replay(
  event: RecordedEvent,
  edit: ReturnType<typeof openEdit>,
  place: CompositionPlace,
): void {
  const { view, link } = edit;
  const head = view.state.selection.main.head;
  // Each event as CodeMirror and the field's keys take it, then the sender told what it reads.
  if (event.type === "keydown") {
    if (belongsToComposition(event, view.composing)) return;
    if (event.key === "Escape") link.leave("escape");
    if (event.key === "Enter") view.dispatch(view.state.replaceSelection("\n"));
  } else if (event.type === "compositionstart") {
    view.count = 0;
    place.from = head - event.replacing;
    place.length = event.replacing;
  } else if (event.type === "compositionupdate") {
    const userEvent = view.count === 0 ? "input.type.compose.start" : "input.type.compose";
    view.count++;
    const changes = { from: place.from, to: place.from + place.length, insert: event.data };
    view.dispatch({ changes, selection: { anchor: place.from + event.data.length }, userEvent });
    place.length = event.data.length;
  } else if (event.type === "compositionend") {
    link.compositionEnded("text");
    view.count = -1;
  } else {
    const changes = { from: head - event.replacing, to: head, insert: event.data };
    view.dispatch({ changes, selection: { anchor: changes.from + event.data.length } });
  }
  edit.fake.state.composing = view.composing;
}

/**
 * Replays a recording press by press, letting time pass between presses, and answers the edit.
 */
async function replayRecording(recording: CompositionRecording, presses = recording.presses) {
  const edit = openEdit(recording.before);
  const place: CompositionPlace = { from: 0, length: 0 };
  for (const press of presses) {
    for (const event of press) replay(event, edit, place);
    await edit.fake.pass();
  }
  // Time enough for a send that waits SEND_MS after the last frame.
  await edit.fake.pass();
  await edit.fake.pass();
  return edit;
}

for (const recording of COMPOSITION_RECORDINGS) {
  Deno.test(`composition typing: ${recording.path} makes the right text and sends it whole`, async () => {
    const edit = await replayRecording(recording);
    assertEquals(edit.view.state.doc.toString(), recording.after, "the field");
    assertEquals(edit.fake.board.text, recording.after, "the board");
    assertEquals(edit.fake.held, [...recording.committed], "every text the board held");
    assertEquals(edit.left, [], "no key the composition took ended the edit");
    assertFalse(edit.sender.dirty, "nothing left waiting");
  });
}

Deno.test("composition typing: leaving mid-composition sends the text it shows", async () => {
  const japanese = present(COMPOSITION_RECORDINGS.find((item) => item.path.includes("Japanese")));
  // Every press but the Enter that would end the composition.
  const edit = await replayRecording(japanese, japanese.presses.slice(0, -1));
  assertEquals([edit.fake.held, edit.view.composing], [[], true], "nothing sent while composing");
  edit.link.close();
  assertFalse(edit.link.composing(), "an ended edit is never composing");
  edit.fake.state.composing = edit.link.composing();
  const saved = edit.sender.settle();
  await edit.fake.accept();
  assertEquals([await saved, edit.fake.board.text], [true, japanese.after]);
  // The composition's end after the edit ended sends nothing more.
  edit.link.compositionEnded("text");
  await edit.fake.pass();
  assertEquals(edit.fake.held, [japanese.after]);
});

Deno.test("composition typing: a composition's keys are its own, others are the field's", () => {
  assert(belongsToComposition({ isComposing: true, keyCode: 13 }, false), "isComposing");
  assert(belongsToComposition({ isComposing: false, keyCode: 229 }, false), "processed by an IME");
  assert(belongsToComposition({ isComposing: false, keyCode: 27 }, true), "the field composing");
  assertFalse(belongsToComposition({ isComposing: false, keyCode: 27 }, false), "Escape");
  assertFalse(belongsToComposition({ isComposing: false, keyCode: 13 }, false), "Enter");
  // Every key code but 229 alone, however strange, is the field's.
  for (const keyCode of NUMERIC_EDGES) {
    assertEquals(belongsToComposition({ isComposing: false, keyCode }, false), keyCode === 229);
  }
});

Deno.test("composition typing: Escape and Enter mid-composition never leave or break the line", async () => {
  const japanese = present(COMPOSITION_RECORDINGS.find((item) => item.path.includes("Japanese")));
  const escape: RecordedEvent = { type: "keydown", key: "Escape", keyCode: 229, isComposing: true };
  const enter: RecordedEvent = { type: "keydown", key: "Enter", keyCode: 13, isComposing: true };
  const presses = [
    ...japanese.presses.slice(0, 3),
    [escape],
    [enter],
    ...japanese.presses.slice(3),
  ];
  const edit = await replayRecording(japanese, presses);
  assertEquals([edit.left, edit.fake.board.text], [[], japanese.after]);
  // Outside a composition the same keys are the field's again.
  const place: CompositionPlace = { from: 0, length: 0 };
  replay({ type: "keydown", key: "Escape", keyCode: 27, isComposing: false }, edit, place);
  assertEquals(edit.left, ["escape"]);
});

Deno.test("composition typing: hostile composition text still goes in whole, as characters", async () => {
  const hostile = ["<img src=x onerror=alert(1)>", ...PROTOTYPE_WORDS, "аdmin"];
  for (const text of hostile) {
    const recording: CompositionRecording = {
      path: "hostile",
      before: "",
      presses: [[
        { type: "compositionstart", replacing: 0 },
        { type: "compositionupdate", data: text.slice(0, 1) },
        { type: "compositionupdate", data: text },
        { type: "compositionend", data: text },
      ]],
      after: text,
      committed: [text],
    };
    const edit = await replayRecording(recording);
    assertEquals([edit.fake.board.text, edit.fake.held], [text, [text]], text);
  }
});

Deno.test("composition typing: the sender holds while composing and checks again every SEND_MS", async () => {
  const fake = replayBoard("Pack");
  const timers: number[] = [];
  const host: SendHost = {
    ...fake.host,
    frame: undefined,
    later: (callback, ms) => {
      timers.push(ms);
      return queue(fake.waiting, callback);
    },
  };
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, host);
  fake.state.composing = true;
  sender.local(
    "text",
    EditorState.create({ doc: "Pack" }).update({
      changes: { from: 4, insert: "に" },
    }).changes,
  );
  await fake.pass();
  await fake.pass();
  assertEquals([fake.held, timers], [[], [SEND_MS, SEND_MS, SEND_MS]], "held, checked again");
  // The composition ended without a word from the browser: the next check sends it.
  fake.state.composing = false;
  await fake.pass();
  assertEquals(fake.held, ["Packに"]);
});

Deno.test("composition typing: an answer mid-composition waits for the composition to end", async () => {
  const fake = replayBoard("");
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  const type = (from: number, insert: string) =>
    sender.local(
      "text",
      EditorState.create({ doc: "a".repeat(from) }).update({
        changes: { from, insert },
      }).changes,
    );
  type(0, "a");
  for (const callback of fake.waiting.splice(0)) callback();
  assertEquals(fake.runs.length, 1, "the first change on its way");
  // A composition starts while it is on its way; its first letter waits behind the answer.
  fake.state.composing = true;
  type(1, "k");
  await fake.accept();
  assertEquals([fake.held, fake.runs.length], [["a"], 0], "the answer sent nothing composing");
  fake.state.composing = false;
  sender.compositionEnded();
  await fake.pass();
  assertEquals(fake.held, ["a", "ak"]);
  // Nothing typed: a composition's end sends nothing, and a closed sender takes no more.
  sender.compositionEnded();
  sender.close();
  sender.compositionEnded();
  await fake.pass();
  assertEquals([fake.held.length, fake.waiting.length], [2, 0]);
});

Deno.test("composition typing: a host that cannot tell sends as before", async () => {
  const fake = replayBoard("");
  const { composing: _composing, ...plain } = fake.host;
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, plain);
  sender.local(
    "text",
    EditorState.create({ doc: "" }).update({ changes: { from: 0, insert: "x" } }).changes,
  );
  await fake.pass();
  assertEquals(fake.held, ["x"]);
});
