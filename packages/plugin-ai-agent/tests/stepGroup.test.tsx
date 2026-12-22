/**
 * @module
 * The steps in the chat (stepGroup.tsx, agentMessage.tsx, agent chat step 9), rendered on the
 * server: a row in each state, the group open while the turn runs and folded after it, Show where a
 * step touched blocks and nowhere else, the caret and the shimmer, and the words and steps a
 * stopped or failed turn keeps under its notice. Hostile paths: script-shaped names, a turn of 200
 * steps, a step id that is a prototype word. The keys, the hover ring and the motion are played in
 * the stories.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_RUN_STEPS, RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { AgentReply, LiveTurnLine, StreamingReply, SystemLine } from "../src/agentMessage.tsx";
import { StreamApplier } from "../src/chatLive.ts";
import type { StepAbout, StepLine } from "../src/chatSession.ts";
import { ChatStore } from "../src/chatStore.ts";
import { StepGroup, StepRow } from "../src/stepGroup.tsx";
import { MessageLog } from "../src/messageLog.tsx";

const SHOW = () => Promise.resolve("shown" as const);

/**
 * What a step is about, with the fields a test names.
 */
function about(over: Partial<StepAbout> = {}): StepAbout {
  return {
    tool: "board_block_move",
    title: "Move a block",
    ids: ["a", "b", "c"],
    total: 3,
    label: "",
    kind: "",
    kinds: [["sticky", 3]],
    names: [],
    ...over,
  };
}

/**
 * A step of the board `B1`.
 */
function step(id: string, state: StepLine["state"], over: Partial<StepLine> = {}): StepLine {
  return { id, name: "call_tool", state, board: "B1", about: about(), ...over };
}

Deno.test("a row in each state: working breathes, done checks, refused warns with its sentence and has no Show", () => {
  const working = renderToStaticMarkup(<StepRow step={step("c1", "running")} show={SHOW} />);
  assertStringIncludes(working, "Moving 3 stickies");
  assertStringIncludes(working, 'data-look="working"');
  assertStringIncludes(working, "nui-working-icon");
  const done = renderToStaticMarkup(<StepRow step={step("c1", "done")} show={SHOW} />);
  assertStringIncludes(done, "Moved 3 stickies");
  assertStringIncludes(done, 'data-look="done"');
  assertStringIncludes(done, 'data-step-show="c1"');
  assertStringIncludes(done, "Show on the board: Moved 3 stickies");
  const refused = renderToStaticMarkup(
    <StepRow step={step("c1", "refused", { sentence: "That board is locked." })} show={SHOW} />,
  );
  assertStringIncludes(refused, "That board is locked.");
  assertStringIncludes(refused, 'data-look="warning"');
  assertFalse(refused.includes("data-step-show"));
});

Deno.test("a step that named no blocks, or of a chat outside a board, has no Show", () => {
  assertFalse(
    renderToStaticMarkup(
      <StepRow step={step("c1", "done", { about: about({ ids: [] }) })} show={SHOW} />,
    ).includes("data-step-show"),
  );
  assertFalse(
    renderToStaticMarkup(<StepRow step={step("c1", "done", { board: null })} show={SHOW} />)
      .includes("data-step-show"),
  );
});

Deno.test("the group is open while the turn runs and folded after it, with its count, and nothing for no steps", () => {
  const steps = [step("c1", "done"), step("c2", "running"), step("c3", "refused")];
  const open = renderToStaticMarkup(<StepGroup steps={steps} open show={SHOW} />);
  assertStringIncludes(open, "3 steps");
  assertStringIncludes(open, 'aria-expanded="true"');
  assertEquals(open.split("data-step-row=").length - 1, 3);
  const folded = renderToStaticMarkup(<StepGroup steps={steps} open={false} show={SHOW} />);
  assertStringIncludes(folded, "3 steps");
  assertStringIncludes(folded, 'aria-expanded="false"');
  assertFalse(folded.includes("data-step-row"));
  assertEquals(renderToStaticMarkup(<StepGroup steps={[]} open show={SHOW} />), "");
  assertStringIncludes(
    renderToStaticMarkup(<StepGroup steps={[step("c1", "done")]} open={false} show={SHOW} />),
    "1 step",
  );
});

Deno.test("a finished reply holds its steps folded above its words", () => {
  const markup = renderToStaticMarkup(
    <AgentReply text="All moved." model="Sam" steps={[step("c1", "done")]} show={SHOW} />,
  );
  assertStringIncludes(markup, "All moved.");
  assertStringIncludes(markup, "1 step");
  assert(markup.indexOf("data-step-group") < markup.indexOf("All moved."));
  assertFalse(renderToStaticMarkup(<AgentReply text="Hi" model="Sam" />).includes("step-group"));
});

Deno.test("the live reply shows steps with the words and a caret, and Thinking shimmers until either comes", () => {
  const chat = new ChatStore();
  const run = "run-0123456789-b";
  const head = { run, version: RUN_PROGRESS_VERSION };
  const thinking = renderToStaticMarkup(<LiveTurnLine live={chat.live} model="Sam" turn={1} />);
  assertStringIncludes(thinking, "nui-thinking-shimmer");
  assertFalse(thinking.includes("nui-streaming-caret"));
  const frames: Array<() => void> = [];
  const applier = new StreamApplier(chat.live, run, (call) => {
    frames.push(call);
    return () => {};
  }, "B1");
  applier.hear("run.step.start", { ...head, at: 1, step: "c1", name: "call_tool", count: 1 });
  applier.stop();
  const withSteps = renderToStaticMarkup(
    <LiveTurnLine live={chat.live} model="Sam" turn={1} />,
  );
  assertStringIncludes(withSteps, "data-step-group");
  assertFalse(withSteps.includes("nui-thinking-shimmer"));
  assertFalse(withSteps.includes("nui-streaming-caret"));
  const written = renderToStaticMarkup(
    <StreamingReply blocks={["Moving ", "them"]} model="Sam" />,
  );
  assertStringIncludes(written, "nui-streaming-caret");
  assertStringIncludes(written, 'aria-hidden="true"');
  const over = renderToStaticMarkup(<StreamingReply blocks={["x"]} model="Sam" ended />);
  assertStringIncludes(over, 'data-leaving="true"');
});

Deno.test("a stopped turn keeps what the agent wrote and did above the notice", () => {
  const chat = new ChatStore();
  const turn = chat.beginTurn("Go", [], "Sam");
  assert(turn !== "busy");
  const run = "run-0123456789-c";
  const head = { run, version: RUN_PROGRESS_VERSION };
  const applier = new StreamApplier(chat.live, run, () => () => {}, "B1");
  applier.hear("run.text", { ...head, at: 1, text: "Moving the notes " });
  applier.hear("run.step.start", { ...head, at: 2, step: "c1", name: "call_tool", count: 1 });
  applier.stop();
  chat.requestStop();
  chat.endTurn(turn, { ok: false, text: "", code: null });
  const line = chat.snapshot().session.lines.at(-1);
  assert(line?.kind === "system");
  assertEquals(line.text, "Moving the notes ");
  assertEquals(line.steps.map((each) => each.state), ["closed"]);
  const markup = renderToStaticMarkup(<SystemLine line={line} />);
  assertStringIncludes(markup, "Moving the notes");
  assertStringIncludes(markup, "1 step");
  assertStringIncludes(markup, "Stopped. What the agent did is kept.");
  assert(markup.indexOf("Moving the notes") < markup.indexOf("Stopped."));
  assertEquals(chat.live.snapshot(), null);
});

Deno.test("a turn with nothing to keep says only its notice", () => {
  const markup = renderToStaticMarkup(
    <SystemLine
      line={{ kind: "system", id: 3, tone: "stopped", code: null, model: "F", text: "", steps: [] }}
    />,
  );
  assertStringIncludes(markup, "Stopped.");
  assertFalse(markup.includes("data-step-group"));
});

Deno.test("hostile: script-shaped names and queries are drawn as text, and a prototype word is only a step id", () => {
  const script = "<img src=x onerror=alert(1)>";
  const markup = renderToStaticMarkup(
    <StepGroup
      open
      show={SHOW}
      steps={[
        step("c1", "done", { about: about({ tool: "board_find", label: script }) }),
        step("c2", "refused", { sentence: "<script>alert(1)</script>" }),
        ...PROTOTYPE_WORDS.map((word) => step(word === "" ? "empty" : word, "done")),
      ]}
    />,
  );
  assertFalse(markup.includes("<img"), markup);
  assertFalse(markup.includes("<script>"), markup);
  assertStringIncludes(markup, "&lt;img src=x onerror=alert(1)&gt;");
  assertStringIncludes(markup, "&lt;script&gt;alert(1)&lt;/script&gt;");
});

Deno.test("hostile: a turn of 200 steps draws 200 rows in order, and the group names the count", () => {
  const steps = Array.from({ length: MAX_RUN_STEPS }, (_, place) => step(`c${place}`, "done"));
  const markup = renderToStaticMarkup(<StepGroup steps={steps} open show={SHOW} />);
  assertEquals(markup.split("data-step-row=").length - 1, MAX_RUN_STEPS);
  assertStringIncludes(markup, "200 steps");
  assert(markup.indexOf('data-step-row="c0"') < markup.indexOf('data-step-row="c199"'));
});

Deno.test("the rows are a labeled list and each Show is a named button", () => {
  const markup = renderToStaticMarkup(
    <StepGroup steps={[step("c1", "done")]} open show={SHOW} />,
  );
  assertStringIncludes(markup, 'role="list"');
  assertStringIncludes(markup, 'aria-label="Steps the agent took"');
  assertStringIncludes(markup, 'role="listitem"');
  assertStringIncludes(markup, '<button type="button" data-step-show="c1"');
});

Deno.test("the log says it is busy while a turn writes into it, and not otherwise (#3121)", () => {
  const chat = new ChatStore();
  const idle = renderToStaticMarkup(
    <MessageLog session={chat.snapshot().session} live={chat.live} />,
  );
  assertFalse(idle.includes("aria-busy"));
  chat.beginTurn("Go", [], "Sam");
  const busy = renderToStaticMarkup(
    <MessageLog session={chat.snapshot().session} live={chat.live} />,
  );
  assertStringIncludes(busy, 'aria-busy="true"');
});

Deno.test("the group and its rows are drawn again only when their steps change, so streaming words cost them nothing", () => {
  for (const part of [StepGroup, StepRow]) {
    assertEquals(Reflect.get(part, "$$typeof"), Symbol.for("react.memo"));
  }
});

Deno.test("a row that can be shown holds its live region on the page before Show says anything, and can take the keyboard", () => {
  const markup = renderToStaticMarkup(<StepRow step={step("c1", "done")} show={SHOW} />);
  assertStringIncludes(markup, 'role="status"');
  assertStringIncludes(markup, 'tabindex="-1"');
  // The region is empty until Show finds the blocks gone.
  assertStringIncludes(markup, 'empty:hidden"></span>');
  assertFalse(markup.includes("These blocks were removed"));
});
