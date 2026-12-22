/**
 * @module
 * A reply the model's length limit cut short (issue #3920): the core's answer says `cut`, the chat's
 * line for it keeps the words and shows a short calm note under them with Continue, only on the last
 * line; Continue is an ordinary message that asks the agent to go on, with the cut reply in the
 * history. A whole reply, a failed turn and a mark that does not read show no note.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { type Bridge, BridgeError } from "@notorious/app/plugin";
import { check, type Schema } from "@notorious/validation";
import { type SendDeps, startSend } from "../src/chatSend.ts";
import { ChatStore } from "../src/chatStore.ts";
import { MessageLog } from "../src/messageLog.tsx";
import { translate } from "../src/aiAgentWords.ts";
import { board, derive, stickies } from "./contextFixtures.ts";

const NOTE = "This reply was cut short because the model reached its length limit.";

/**
 * Stand-in deps whose core answers each question with the next of `answers`, read against the
 * schema the page reads it with; the questions it was asked are kept.
 */
function deps(answers: readonly unknown[]) {
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const commands: Pick<Bridge, "command"> = {
    command: <Answer,>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ) => {
      asked.push(input);
      const read = check(schema, answers[asked.length - 1], command);
      if (!read.ok) {
        return Promise.reject(new BridgeError(`the core answered ${command} unreadably`));
      }
      return Promise.resolve(read.value);
    },
  };
  const made: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0", "s1"])),
    commands: () => commands,
  };
  return { made, asked };
}

/**
 * The core's answer for a reply with `text`, and any `more` it says.
 */
function answered(text: string, more: Readonly<Record<string, unknown>> = {}) {
  return { answer: { ok: true, text, thread: "T1", code: null, ...more } };
}

/**
 * The markup of the chat's log as it stands.
 */
function logOf(chat: ChatStore): string {
  return renderToStaticMarkup(<MessageLog session={chat.snapshot().session} live={chat.live} />);
}

Deno.test("a reply cut at the length limit keeps its words and the chat says so, with Continue", async () => {
  const chat = new ChatStore();
  const { made } = deps([answered("The board has three", { cut: true })]);
  const started = startSend(chat, made, "What is on the board?");
  assert(started.ok);
  await started.done;
  const line = chat.snapshot().session.lines.at(-1);
  assertEquals(line?.kind, "agent");
  assertEquals(line?.kind === "agent" && line.cut, true);
  const markup = logOf(chat);
  assertStringIncludes(markup, "The board has three");
  assertStringIncludes(markup, NOTE);
  assertStringIncludes(markup, 'data-chat-line="cut"');
  assertStringIncludes(markup, "Continue");
});

Deno.test("a whole reply, a failed turn and a cut on a failure show no note", async () => {
  for (
    const answer of [
      answered("All of it."),
      {
        answer: {
          ok: false,
          text: "The model is busy.",
          thread: null,
          code: "model.busy",
          cut: true,
        },
      },
    ]
  ) {
    const chat = new ChatStore();
    const { made } = deps([answer]);
    const started = startSend(chat, made, "Go");
    assert(started.ok);
    await started.done;
    const markup = logOf(chat);
    assertFalse(markup.includes(NOTE));
    assertFalse(markup.includes('data-chat-line="cut"'));
  }
});

Deno.test("Continue is offered on the last line only; an older cut reply keeps the note alone", async () => {
  const chat = new ChatStore();
  const { made } = deps([answered("First half", { cut: true }), answered("Second answer.")]);
  for (const text of ["One", "Two"]) {
    const started = startSend(chat, made, text);
    assert(started.ok);
    await started.done;
  }
  const markup = logOf(chat);
  assertStringIncludes(markup, NOTE);
  assertFalse(markup.includes(">Continue<"));
});

Deno.test("Continue is an ordinary message: the question asks to go on and the cut reply is in the history", async () => {
  const chat = new ChatStore();
  const { made, asked } = deps([
    answered("The board has three", { cut: true }),
    answered("notes."),
  ]);
  const first = startSend(chat, made, "What is on the board?");
  assert(first.ok);
  await first.done;
  const next = startSend(chat, made, translate("agentChat.cut.ask"));
  assert(next.ok);
  await next.done;
  assertEquals(asked[1]?.["question"], "Please continue from where you stopped.");
  assertEquals(asked[1]?.["history"], [
    { role: "user", text: "What is on the board?" },
    { role: "assistant", text: "The board has three" },
  ]);
});

Deno.test("hostile: a cut mark that is not a boolean is an answer that does not read, and ends in the chat's own calm line", async () => {
  for (const cut of ["yes", 1, null, {}, ["length"]]) {
    const chat = new ChatStore();
    const { made } = deps([answered("Half", { cut })]);
    const started = startSend(chat, made, "Go");
    assert(started.ok);
    await started.done;
    const line = chat.snapshot().session.lines.at(-1);
    assertEquals(line?.kind, "system");
    assertFalse(logOf(chat).includes(NOTE));
  }
});

Deno.test("an answer from an older core, with no cut field, reads as a whole reply", async () => {
  const chat = new ChatStore();
  const { made } = deps([{ answer: { ok: true, text: "Done.", thread: "T1", code: null } }]);
  const started = startSend(chat, made, "Go");
  assert(started.ok);
  await started.done;
  assertEquals(chat.snapshot().session.lines.at(-1)?.kind, "agent");
  assertFalse(logOf(chat).includes(NOTE));
});
