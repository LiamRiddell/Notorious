/**
 * @module
 * The reply as it is written, from the core to the screen (chatLive.ts, chatSend.ts, agentMessage.tsx,
 * agent chat step 8, ADR-0538). Real paths: the page follows the run's topic before it asks, the
 * words reach the live store once per frame however many events come, the final reply replaces the
 * streamed words and keeps the steps with none left running. Faults: the stream breaks mid reply, a
 * chunk does not read, the window turns the plugin off mid stream, the topic is refused or never
 * answered, a version nobody knows, an event of another run, script-shaped words. Each ends the turn
 * with its one calm line, keeps the thread, and the next turn works.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BridgeError } from "@notorious/app/plugin";
import { MAX_AGENT_ANSWER } from "@notorious/protocol";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { check, type Schema } from "@notorious/validation";
import {
  APPLY_MARK,
  type Follow,
  followRun,
  type FrameRequest,
  LiveStore,
  StreamApplier,
} from "../src/chatLive.ts";
import { ChatStore } from "../src/chatStore.ts";
import { type CoreRoute } from "../src/chatLive.ts";
import { FOLLOW_WAIT_MS, newRunId, type SendDeps, startSend } from "../src/chatSend.ts";
import { LiveTurnLine } from "../src/agentMessage.tsx";
import { type LiveState, liveText } from "../src/chatStream.ts";
import { board, derive, stickies } from "./contextFixtures.ts";
import { assertFasterThan } from "#test-kit";

/**
 * What the live store holds, which the test expects there.
 */
function stateOf(live: LiveStore): LiveState {
  const state = live.snapshot();
  assert(state !== null, "the live store holds a reply");
  return state;
}

/**
 * A frame the test runs by hand.
 */
function frames() {
  const waiting: Array<() => void> = [];
  const request: FrameRequest = (callback) => {
    waiting.push(callback);
    return () => void waiting.splice(waiting.indexOf(callback), 1);
  };
  return { request, waiting, draw: () => waiting.splice(0).forEach((callback) => callback()) };
}

/**
 * The events of a run, numbered.
 */
function events(run: string) {
  let at = 0;
  const head = { run, version: RUN_PROGRESS_VERSION };
  return {
    text: (text: string) => ({ name: "run.text", data: { ...head, at: ++at, text } }),
    start: (step: string) => ({
      name: "run.step.start",
      data: { ...head, at: ++at, step, name: "board.block.add", count: 1 },
    }),
    end: (step: string, outcome = "done") => ({
      name: "run.step.end",
      data: { ...head, at: ++at, step, outcome, sentence: "" },
    }),
    over: (outcome = "answered") => ({
      name: "run.end",
      data: { ...head, at: ++at, outcome, code: null },
    }),
  };
}

Deno.test("the applier publishes once per frame however many events came, and the profiler gets a mark", () => {
  const live = new LiveStore();
  const frame = frames();
  const applier = new StreamApplier(live, "run-0123456789-a", frame.request);
  let published = 0;
  live.subscribe(() => published++);
  const send = events("run-0123456789-a");
  for (let each = 0; each < 500; each++) {
    const event = send.text("word ");
    applier.hear(event.name, event.data);
  }
  assertEquals(published, 0);
  assertEquals(frame.waiting.length, 1);
  frame.draw();
  assertEquals(published, 1);
  assertEquals(liveText(stateOf(live)).length, 2_500);
  // A frame with nothing heard publishes nothing, and the next event asks for the next frame.
  assertEquals(frame.waiting.length, 0);
  const next = send.text("more");
  applier.hear(next.name, next.data);
  frame.draw();
  assertEquals(published, 2);
  assertEquals(APPLY_MARK, "chat.stream.fold");
});

Deno.test("the applier: an event that changes nothing asks for no frame, and nothing is heard after stop", () => {
  const live = new LiveStore();
  const frame = frames();
  const applier = new StreamApplier(live, "run-0123456789-a", frame.request);
  applier.hear("run.unknown", {});
  applier.hear("__proto__", {});
  assertEquals(frame.waiting.length, 0);
  const send = events("run-0123456789-a");
  const event = send.text("kept");
  applier.hear(event.name, event.data);
  applier.stop();
  // Stop publishes what was pending, takes back the frame, and later events are not heard.
  assertEquals(liveText(stateOf(live)), "kept");
  assertEquals(frame.waiting.length, 0);
  const late = send.text("late");
  applier.hear(late.name, late.data);
  assertEquals(liveText(stateOf(live)), "kept");
  applier.stop();
});

Deno.test("a reply of 100,000 characters streams as one publish per frame and every word arrives once", () => {
  const live = new LiveStore();
  const frame = frames();
  const applier = new StreamApplier(live, "run-0123456789-a", frame.request);
  const send = events("run-0123456789-a");
  let published = 0;
  live.subscribe(() => published++);
  const paragraph = `${"lorem ipsum ".repeat(60)}\n\n`;
  for (let sent = 0; sent < MAX_AGENT_ANSWER; sent += paragraph.length) {
    const event = send.text(paragraph);
    applier.hear(event.name, event.data);
    if (sent % (paragraph.length * 4) === 0) frame.draw();
  }
  frame.draw();
  assert(published < 80);
  assertEquals(liveText(stateOf(live)).length, MAX_AGENT_ANSWER);
});

Deno.test("following a run: the topic is the run's, a refusal is told and never thrown, and a stop before the answer lets the topic go", async () => {
  const live = new LiveStore();
  const topics: string[] = [];
  let released = 0;
  const follow: Follow = (topic) => {
    topics.push(topic);
    return Promise.resolve(() => void released++);
  };
  const failures: unknown[] = [];
  const followed = followRun(follow, "run-0123456789-a", live, (error) => failures.push(error));
  await followed.ready;
  assertEquals(topics, ["run/run-0123456789-a"]);
  followed.stop();
  followed.stop();
  assertEquals(released, 1);
  // A topic the core refuses is told to the handler and the run is still followed, with nothing to hear.
  const refused = followRun(
    () => Promise.reject(new BridgeError("no topic")),
    "run-0123456789-b",
    live,
    (error) => failures.push(error),
  );
  await refused.ready;
  assertEquals(failures.length, 1);
  refused.stop();
  // Stopped before the core answered: the topic is let go as soon as it is followed.
  let late: (off: () => void) => void = () => {};
  const slow = followRun(
    () => new Promise<() => void>((resolve) => late = resolve),
    "run-0123456789-c",
    live,
    () => {},
  );
  slow.stop();
  let lateReleased = 0;
  late(() => void lateReleased++);
  await slow.ready;
  assertEquals(lateReleased, 1);
});

/**
 * A core route whose `app.agent.run` plays `play` with the listener of the topic the page followed,
 * then answers as `answer` says.
 */
function route(
  play: (
    hear: (event: { name: string; data: unknown }) => void,
    run: string,
  ) => void | Promise<void>,
  answer: () => Promise<unknown> = () =>
    Promise.resolve({ answer: { ok: true, text: "Done.", thread: "T1", code: null } }),
  followWith?: Follow,
) {
  let heard: (event: { name: string; data: unknown }) => void = () => {};
  let off = 0;
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const followed: string[] = [];
  const follow: Follow = followWith ?? ((topic, listener) => {
    followed.push(topic);
    heard = listener;
    return Promise.resolve(() => void off++);
  });
  const commands: CoreRoute = {
    follow,
    command: async <Answer,>(
      _command: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ) => {
      asked.push(input);
      await play((event) => heard(event), String(input["run"]));
      const read = check(schema, await answer(), "app.agent.run");
      if (!read.ok) throw new BridgeError("the core answered with something unreadable");
      return read.value;
    },
  };
  const made: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0"])),
    commands: () => commands,
  };
  return { made, asked, followed, offs: () => off };
}

Deno.test("a send follows the run's topic before it asks, streams the words, and the final reply replaces them with the steps closed", async () => {
  const chat = new ChatStore();
  const middle: string[] = [];
  const { made, asked, followed, offs } = route(async (hear, run) => {
    const send = events(run);
    hear(send.text("Adding "));
    hear(send.start("c1"));
    hear(send.start("c2"));
    hear(send.end("c1"));
    hear({ name: "run.snapshot", data: { run, version: RUN_PROGRESS_VERSION, at: 0 } });
    // The frame comes after the words: wait for it, then read what the screen would draw.
    await new Promise((resolve) => setTimeout(resolve, 40));
    middle.push(liveText(stateOf(chat.live)));
    hear(send.over("stopped"));
  });
  chat.setDraft("Add a note");
  const started = startSend(chat, made);
  assert(started.ok);
  await started.done;
  assertEquals(followed.length, 1);
  assertEquals(asked[0]?.["run"], followed[0]?.slice("run/".length));
  assertEquals(middle, ["Adding "]);
  const line = chat.snapshot().session.lines.at(-1);
  assert(line?.kind === "agent");
  // The reply is the answer's whole text, not the streamed words, and no step is left running.
  assertEquals(line.text, "Done.");
  assertEquals(line.steps.map((step) => [step.id, step.state]), [["c1", "done"], ["c2", "closed"]]);
  assertEquals(chat.live.snapshot(), null);
  assertEquals(offs(), 1);
  assertEquals(chat.snapshot().session.turn, null);
});

Deno.test("a stand-in route with no way to follow asks without a run id and shows the reply whole", async () => {
  const chat = new ChatStore();
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const made: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0"])),
    commands: () => ({
      command: <Answer,>(
        _command: string,
        input: Readonly<Record<string, unknown>>,
        schema: Schema<Answer>,
      ) => {
        asked.push(input);
        const read = check(schema, {
          answer: { ok: true, text: "Whole.", thread: null, code: null },
        }, "x");
        return read.ok
          ? Promise.resolve(read.value)
          : Promise.reject(new BridgeError("unreadable"));
      },
    }),
  };
  const started = startSend(chat, made, "Hi");
  assert(started.ok);
  await started.done;
  assertFalse(Object.hasOwn(asked[0] ?? {}, "run"));
  assertEquals(chat.live.snapshot(), null);
  const line = chat.snapshot().session.lines.at(-1);
  assertEquals(line?.kind === "agent" ? line.text : null, "Whole.");
});

Deno.test("fault: the stream breaks mid reply, so the turn ends with the calm line, the thread is kept and the next turn works", async () => {
  const chat = new ChatStore();
  const broken = route(
    (hear, run) => {
      const send = events(run);
      hear(send.text("Half a thought"));
      hear(send.start("c1"));
      hear(send.over("failed"));
    },
    () =>
      Promise.resolve({
        answer: { ok: false, text: "x", thread: "T9", code: "model.unreachable" },
      }),
  );
  const first = startSend(chat, broken.made, "One");
  assert(first.ok);
  await first.done;
  const lines = chat.snapshot().session.lines;
  assertEquals(lines.map((line) => line.kind), ["person", "system"]);
  assertEquals(lines[1]?.kind === "system" ? lines[1].code : null, "model.unreachable");
  assertEquals(chat.live.snapshot(), null);
  assertEquals(chat.snapshot().session.turn, null);
  // The next turn runs and streams again.
  const good = route((hear, run) => void hear(events(run).text("Fine")));
  const second = startSend(chat, good.made, "Two");
  assert(second.ok);
  await second.done;
  assertEquals(chat.snapshot().session.lines.map((line) => line.kind), [
    "person",
    "system",
    "person",
    "agent",
  ]);
});

Deno.test("fault: a chunk that does not read stops the live words, and the final reply still shows whole", async () => {
  const chat = new ChatStore();
  const { made } = route(async (hear, run) => {
    const send = events(run);
    hear(send.text("Fine "));
    hear({ name: "run.text", data: { run, version: 1, at: 5, text: 42 } });
    hear(send.text("never shown"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assertEquals(chat.live.snapshot()?.refused, "unreadable");
    assertEquals(liveText(stateOf(chat.live)), "Fine ");
  });
  const started = startSend(chat, made, "Hi");
  assert(started.ok);
  await started.done;
  const line = chat.snapshot().session.lines.at(-1);
  assertEquals(line?.kind === "agent" ? line.text : null, "Done.");
});

Deno.test("hostile: a version the page does not know is refused by name, another run's events are not heard, and script-shaped words are text", async () => {
  const chat = new ChatStore();
  const script = "<script>alert('x')</script><img src=x onerror=alert(1)>";
  const { made } = route(async (hear, run) => {
    const send = events(run);
    hear({
      name: "run.text",
      data: { run: "run-0123456789-z", version: 1, at: 1, text: "FOREIGN" },
    });
    hear(send.text(script));
    await new Promise((resolve) => setTimeout(resolve, 40));
    const markup = renderToStaticMarkup(
      <LiveTurnLine live={chat.live} model="Sam" turn={1} />,
    );
    assertFalse(markup.includes("<script>"), markup);
    assertFalse(markup.includes("<img"), markup);
    assertStringIncludes(markup, "&lt;script&gt;");
    assertFalse(markup.includes("FOREIGN"));
    hear({ name: "run.text", data: { run, version: 99, at: 2, text: "from the future" } });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assertEquals(chat.live.snapshot()?.refused, "version");
  });
  const started = startSend(chat, made, "Hi");
  assert(started.ok);
  await started.done;
});

Deno.test("fault: the topic is refused or never answered, the turn still runs and the reply shows whole", async () => {
  for (
    const [name, followWith, wait] of [
      ["refused", () => Promise.reject(new BridgeError("no topic")), 0],
      ["never answers", () => new Promise<() => void>(() => {}), FOLLOW_WAIT_MS],
    ] as const
  ) {
    const chat = new ChatStore();
    const { made, asked } = route(() => {}, undefined, followWith);
    const started = startSend(chat, made, "Hi");
    assert(started.ok, name);
    const before = performance.now();
    await started.done;
    assert(performance.now() - before >= wait - 50, name);
    assertEquals(asked.length, 1, name);
    const line = chat.snapshot().session.lines.at(-1);
    assertEquals(line?.kind === "agent" ? line.text : null, "Done.", name);
    assertEquals(chat.live.snapshot(), null, name);
  }
});

Deno.test("fault: the window turns the chat off mid stream, nothing is drawn and a late answer lands nowhere", async () => {
  const chat = new ChatStore();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { made } = route(
    async (hear, run) => {
      hear(events(run).text("Begun"));
      await held;
    },
  );
  const started = startSend(chat, made, "Hi");
  assert(started.ok);
  await new Promise((resolve) => setTimeout(resolve, 40));
  chat.reset();
  assertEquals(chat.live.snapshot(), null);
  assertEquals(chat.snapshot().session.lines, []);
  release();
  await started.done;
  // The turn that ended after the reset is not the running one, so nothing lands.
  assertEquals(chat.snapshot().session.lines, []);
  assertEquals(chat.live.snapshot(), null);
});

Deno.test("a run id is a new random id each time and fits the topic's pattern", () => {
  const ids = new Set(Array.from({ length: 200 }, () => newRunId()));
  assertEquals(ids.size, 200);
  for (const id of ids) assert(/^[A-Za-z0-9_-]{8,64}$/.test(id), id);
});

Deno.test("the live line is Thinking until the first words, then the words under the agent's name", () => {
  const live = new LiveStore();
  assertStringIncludes(
    renderToStaticMarkup(<LiveTurnLine live={live} model="Sam" turn={1} />),
    'data-chat-line="thinking"',
  );
  const frame = frames();
  const applier = new StreamApplier(live, "run-0123456789-a", frame.request);
  assertStringIncludes(
    renderToStaticMarkup(<LiveTurnLine live={live} model="Sam" turn={1} />),
    'data-chat-line="thinking"',
  );
  const event = events("run-0123456789-a").text("First paragraph\n\nSecond");
  applier.hear(event.name, event.data);
  frame.draw();
  const markup = renderToStaticMarkup(<LiveTurnLine live={live} model="Sam" turn={1} />);
  assertStringIncludes(markup, "data-chat-streaming");
  assertStringIncludes(markup, "First paragraph");
  assertStringIncludes(markup, "Second");
  assertFalse(markup.includes('data-chat-line="thinking"'));
});

Deno.test("folding the frames of a 100,000 character reply takes under 4 ms a frame at the 95th percentile in its worst shapes (chat.stream.fold)", () => {
  const paragraph = `${"The quick brown fox jumps over the lazy dog. ".repeat(12)}\n\n`;
  const shapes = [
    paragraph.repeat(Math.ceil(MAX_AGENT_ANSWER / paragraph.length)).slice(0, MAX_AGENT_ANSWER),
    ("a\n\n").repeat(Math.ceil(MAX_AGENT_ANSWER / 3)).slice(0, MAX_AGENT_ANSWER),
    "word ".repeat(Math.ceil(MAX_AGENT_ANSWER / 5)).slice(0, MAX_AGENT_ANSWER),
  ];
  for (const words of shapes) {
    for (const size of [16_000, 400]) {
      const times: number[] = [];
      for (let round = 0; round < 8; round++) {
        const live = new LiveStore();
        const frame = frames();
        const applier = new StreamApplier(live, "run-0123456789-a", frame.request);
        for (let at = 1, start = 0; start < words.length; at++, start += size) {
          const started = performance.now();
          applier.hear("run.text", {
            run: "run-0123456789-a",
            version: RUN_PROGRESS_VERSION,
            at,
            text: words.slice(start, start + size),
          });
          frame.draw();
          times.push(performance.now() - started);
        }
        assertEquals(liveText(stateOf(live)).length, MAX_AGENT_ANSWER);
        // However the reply is shaped, the live row is at most about a hundred blocks.
        assert(stateOf(live).blocks.length <= 110, `${stateOf(live).blocks.length} blocks`);
      }
      const sorted = times.sort((one, other) => one - other);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? Infinity;
      assertFasterThan(
        p95,
        4,
        `95th percentile ${p95.toFixed(3)} ms at ${size} characters a frame`,
      );
    }
  }
});

Deno.test("fault: the reply of a chat that was forgotten never ends the turn of the new chat that has the same number", async () => {
  const chat = new ChatStore();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const old = route(async () => await held);
  const first = startSend(chat, old.made, "Old question");
  assert(first.ok);
  // The plugin is turned off and on: a new chat whose first turn has the number the old one had.
  chat.reset();
  const fresh = route(() => new Promise<void>(() => {}));
  const second = startSend(chat, fresh.made, "New question");
  assert(second.ok);
  assertEquals(second.turn, first.turn);
  // The old reply arrives now, and the new chat's turn is still running with its own line only.
  release();
  await first.done;
  assertEquals(chat.snapshot().session.turn?.id, second.turn);
  assertEquals(chat.snapshot().session.lines.map((line) => line.kind), ["person"]);
});
