/**
 * @module
 * An image's alt text edit (../src/editing/altTextEdit.ts, #1327): changed text is one
 * `board.image.alt_text`, untouched text sends nothing, an image removed while the field is open
 * offers the typed text back, closing the board mid-edit sends what was typed, a refusal (a
 * locked image, a lock someone holds) offers the text back, an unreachable board gets it again,
 * someone else's change reaches the open field instead of being overwritten, and the field's own
 * rule for that change (`boardTextChange`).
 */
// The image is the images plugin's kind (ADR-0388); a stand-in shows a picture as it does.
import { messageText } from "../src/boardMessage.ts";
import "./imagesStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_ALT_TEXT } from "@notorious/model/blocks";
import type { CommandCall } from "../src/edits.ts";
import {
  AltTextEdit,
  altTextImageGone,
  type AltTextView,
  altTextWords,
} from "../src/editing/altTextEdit.ts";
import { RETRY_MS, type RunOutcome, UNREACHABLE } from "../src/editing/sessionSender.ts";
import { boardTextChange } from "../src/altTextField.tsx";

/**
 * A host over images by id with their alt text, recording what the edit does.
 */
function setup(images: Record<string, string> = { image: "A gate" }) {
  // The board, what was run and said, and the timers waiting, for the test to read and drive.
  const board = new Map(Object.entries(images));
  const runs: CommandCall[][] = [];
  const answers: RunOutcome[] = [];
  const said: string[] = [];
  const copied: string[] = [];
  const shown: (string | null)[] = [];
  const timers: (() => void)[] = [];
  const edit = new AltTextEdit({
    text: (block) => board.get(block),
    show: (block) => void shown.push(block),
    run: (calls) => {
      runs.push([...calls]);
      // The board takes a change unless an answer waits; a taken one sets the alt text.
      const answer = answers.shift() ?? { ok: true, seq: runs.length };
      if (answer.ok) {
        for (const call of calls) board.set(`${call.input["id"]}`, `${call.input["text"]}`);
      }
      return Promise.resolve(answer);
    },
    later: (callback) => {
      timers.push(callback);
      return () => void timers.splice(timers.indexOf(callback), 1);
    },
    say: (message, action) => {
      said.push(messageText(message));
      action?.run();
    },
    copy: (text) => void copied.push(text),
    refusal: (outcome) => `refused: ${outcome.code}`,
  });
  const views: (AltTextView | null)[] = [];
  edit.subscribe(() => views.push(edit.view()));
  return { edit, board, runs, answers, said, copied, shown, timers, views };
}

/**
 * Lets the edit's send run.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * The text each run set.
 */
function textsOf(runs: readonly CommandCall[][]): unknown[] {
  return runs.map((run) => run[0]?.input["text"]);
}

Deno.test("alt text: changed text is one change, untouched text sends nothing", async () => {
  const run = setup();
  assert(run.edit.open("image"));
  assertEquals(run.edit.view(), { block: "image", board: "A gate", draft: "A gate" });
  assertEquals(run.shown, ["image"]);
  run.edit.typed("A gate at dusk");
  run.edit.done("A gate at dusk");
  await settle();
  assertEquals(run.runs, [[{
    command: "board.image.alt_text",
    input: { id: "image", text: "A gate at dusk" },
  }]]);
  assertEquals([run.edit.view(), run.shown], [null, ["image", null]]);
  // Opened and closed as it was: nothing sent.
  run.edit.open("image");
  run.edit.done("A gate at dusk");
  run.edit.open("image");
  run.edit.leave("close");
  await settle();
  assertEquals(run.runs.length, 1);
  assertEquals(run.edit.open("gone"), false, "no field for an image not on the board");
});

Deno.test("alt text: emptied text clears the alt text; text past the limit is cut", async () => {
  const run = setup();
  run.edit.open("image");
  run.edit.typed("");
  run.edit.done("");
  run.edit.open("image");
  run.edit.typed("y".repeat(MAX_ALT_TEXT + 10));
  run.edit.done("y".repeat(MAX_ALT_TEXT + 10));
  await settle();
  assertEquals(textsOf(run.runs), ["", "y".repeat(MAX_ALT_TEXT)]);
});

Deno.test("adversarial: an image removed while its alt text is typed: not sent, the text offered back", async () => {
  const run = setup();
  run.edit.open("image");
  run.edit.typed("A gate at dusk");
  run.board.delete("image");
  run.edit.patched();
  await settle();
  assertEquals([run.edit.view(), run.runs.length], [null, 0]);
  assertEquals(run.shown, ["image", null], "the field closed");
  assertEquals([run.said, run.copied], [[altTextImageGone()], ["A gate at dusk"]]);
  // Untouched, the field just closes: there is nothing of the person's to give back.
  const quiet = setup();
  quiet.edit.open("image");
  quiet.board.delete("image");
  quiet.edit.patched();
  assertEquals([quiet.edit.view(), quiet.said], [null, []]);
});

Deno.test("adversarial: closing the board or opening another image mid-edit sends what was typed", async () => {
  const run = setup({ image: "", other: "" });
  run.edit.open("image");
  run.edit.typed("typed, then the board closed");
  run.edit.leave("close");
  run.edit.open("other");
  run.edit.typed("typed, then another image");
  run.edit.open("image");
  await settle();
  assertEquals(textsOf(run.runs), ["typed, then the board closed", "typed, then another image"]);
  assertEquals(run.edit.view()?.block, "image");
});

Deno.test("adversarial: a locked image refuses the alt text: the board's words, the text offered back", async () => {
  for (const code of ["locked_block", "locked", "not_allowed", "missing"]) {
    const run = setup();
    run.answers.push({ ok: false, code, message: "Locked" });
    run.edit.open("image");
    run.edit.typed("mine");
    run.edit.done("mine");
    await settle();
    assertEquals(run.said, [altTextWords().refused(`refused: ${code}`)], code);
    assertEquals([run.copied, run.timers.length], [["mine"], 0], code);
    assertEquals(run.board.get("image"), "A gate", `${code}: the board keeps its alt text`);
  }
});

Deno.test("alt text: an unreachable board gets the text again, and reopening takes it back", async () => {
  const run = setup();
  const unreached: RunOutcome = { ok: false, code: UNREACHABLE, message: "core restarting" };
  run.answers.push(unreached, unreached);
  run.edit.open("image");
  run.edit.typed("kept");
  run.edit.done("kept");
  await settle();
  assertEquals([run.said, run.copied], [[altTextWords().waiting], ["kept"]]);
  run.timers.splice(0).forEach((retry) => retry());
  await settle();
  assertEquals([textsOf(run.runs), run.timers.length > 0], [["kept", "kept"], true]);
  // Opened again while it waits, the field opens with the person's text, not the board's.
  run.edit.open("image");
  assertEquals(run.edit.view(), { block: "image", board: "A gate", draft: "kept" });
  assertEquals(run.timers, [], "the old change stopped");
  run.edit.done("kept");
  await settle();
  assertEquals(run.board.get("image"), "kept", "sent from the reopened field, unchanged");
  assertEquals(RETRY_MS > 0, true);
});

Deno.test("adversarial: alt text reopened from waiting text and typed back to the board's is still sent", async () => {
  // The older change may still land, so the field that took its text sends whatever it ends with.
  const run = setup();
  run.answers.push({ ok: false, code: UNREACHABLE, message: "core restarting" });
  run.edit.open("image");
  run.edit.typed("kept");
  run.edit.done("kept");
  await settle();
  run.edit.open("image");
  run.edit.typed("A gate");
  run.edit.done("A gate");
  await settle();
  assertEquals(textsOf(run.runs), ["kept", "A gate"]);
  assertEquals(run.board.get("image"), "A gate");
});

Deno.test("alt text: someone else's change reaches the open field and is never overwritten unseen", async () => {
  const run = setup();
  run.edit.open("image");
  run.board.set("image", "Theirs");
  run.edit.patched();
  assertEquals(run.edit.view(), { block: "image", board: "Theirs", draft: "A gate" });
  // Untouched, the field took their text: Done with it sends nothing.
  run.edit.done("Theirs");
  await settle();
  assertEquals(run.runs, []);
  // Untouched and closed before the field took it: still nothing over their change.
  run.edit.open("image");
  run.board.set("image", "Theirs again");
  run.edit.patched();
  run.edit.done("Theirs");
  await settle();
  assertEquals(run.runs, [], "the opened text was not the person's, so nothing was sent");
  // A patch that did not change the alt text tells the field nothing.
  run.edit.open("image");
  const before = run.views.length;
  run.edit.patched();
  assertEquals(run.views.length, before);
});

Deno.test("alt text field: the board's change is taken when untouched and shown when typed into", () => {
  assertEquals(boardTextChange("A gate", "A gate", "A gate"), "same");
  assertEquals(boardTextChange("A gate", "A gate", "Theirs"), "take");
  assertEquals(boardTextChange("Mine", "A gate", "Theirs"), "show");
  assertEquals(boardTextChange("Theirs", "A gate", "Theirs"), "show", "even when it matches");
  assertEquals(boardTextChange("", "", ""), "same");
  assertEquals(boardTextChange("Mine", "A gate", ""), "show", "an alt text removed is shown");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(boardTextChange(word, word, word), "same", word);
    assertEquals(boardTextChange("Mine", word, `${word}!`), "show", word);
  }
});

Deno.test("adversarial: alt text holding script and prototype names is sent as it reads", async () => {
  const run = setup({ image: "" });
  for (const text of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS, "‮gate", "\u0000"]) {
    run.edit.open("image");
    run.edit.typed(text);
    run.edit.done(text);
  }
  await settle();
  assertEquals(textsOf(run.runs), [
    "<script>alert(1)</script>",
    ...PROTOTYPE_WORDS,
    "‮gate",
    "\u0000",
  ]);
  // Ended twice, or typed into with no field open, does nothing more.
  run.edit.leave("close");
  run.edit.typed("nothing open");
  run.edit.done("nothing open");
  await settle();
  assertEquals(run.runs.length, PROTOTYPE_WORDS.length + 3);
});
