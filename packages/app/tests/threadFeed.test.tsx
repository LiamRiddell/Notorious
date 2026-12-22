/**
 * @module
 * The board's record of a vault thread and the side panel's shell (#1442): the feed
 * follows `thread/<id>`, takes the snapshot and each message posted once, and ignores events of
 * another thread, of the wrong shape or heard after it stopped; a refused topic is said in the
 * core's words. The shell offers no Thread tab: the agent chat is the AI agent plugin's.
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_THREAD_PAGE, type ThreadMessageView } from "@notorious/protocol";
import { BridgeError, type TopicListener } from "../src/bridge.ts";
import { PanelShell } from "../src/boardPanel.tsx";
import { ThreadFeed } from "../src/threadFeed.ts";

const THREAD = "01JB8Q00000000000000000TH1";

/**
 * A bridge whose one topic the test speaks on, or which refuses it with `refusal`.
 */
function topicBridge(refusal?: unknown) {
  const heard: { listener: TopicListener | null; topic: string; stopped: number } = {
    listener: null,
    topic: "",
    stopped: 0,
  };
  const bridge = {
    subscribe: (topic: string, listener: TopicListener): Promise<() => void> => {
      if (refusal !== undefined) return Promise.reject(refusal);
      heard.topic = topic;
      heard.listener = listener;
      return Promise.resolve(() => heard.stopped++);
    },
  };
  const say = (name: string, data: unknown) => heard.listener?.({ topic: heard.topic, name, data });
  return { bridge, heard, say };
}

/**
 * A message of the thread.
 */
function message(
  index: number,
  kind: "request" | "message",
  author: { kind: "person" | "agent"; name: string },
  text: string,
): ThreadMessageView {
  return {
    id: `01JB8Q0000000000000000${String(index).padStart(4, "0")}`,
    author,
    at: index,
    kind,
    text,
  };
}

const PERSON = { kind: "person", name: "Sam" } as const;
const MODEL = { kind: "agent", name: "gpt" } as const;

Deno.test("thread feed: the snapshot, then each message once, oldest first", async () => {
  const { bridge, heard, say } = topicBridge();
  const feed = new ThreadFeed(bridge, THREAD);
  feed.start();
  await Promise.resolve();
  assertEquals(heard.topic, `thread/${THREAD}`);
  assertEquals(feed.state.standing, "loading");
  const request = message(1, "request", PERSON, "Plan the week");
  say("thread.snapshot", { thread: THREAD, messages: [request], more: false });
  assertEquals(feed.state.messages, [request]);
  const reply = message(2, "message", MODEL, "Monday: budget.");
  say("thread.message", { thread: THREAD, message: reply });
  say("thread.message", { thread: THREAD, message: reply });
  assertEquals(feed.state.messages, [request, reply], "a message heard twice is kept once");
  feed.stop();
  assertEquals(heard.stopped, 1);
  say("thread.message", { thread: THREAD, message: message(3, "message", MODEL, "late") });
  assertEquals(feed.state.messages.length, 2, "nothing after stop");
});

Deno.test("thread feed: another thread's events, a wrong shape and unknown names are ignored", async () => {
  const { bridge, say } = topicBridge();
  const feed = new ThreadFeed(bridge, THREAD);
  feed.start();
  await Promise.resolve();
  say("thread.snapshot", { thread: "other", messages: [], more: false });
  say("thread.message", { thread: "other", message: message(1, "message", MODEL, "x") });
  say("thread.message", { thread: THREAD, message: { id: "bad" } });
  say("thread.message", {
    thread: THREAD,
    message: { ...message(1, "message", MODEL, ""), text: "" },
  });
  say("thread.snapshot", { thread: THREAD, messages: "all" });
  say("thread.deleted", { thread: THREAD });
  say("__proto__", { thread: THREAD });
  assertEquals(feed.state, { standing: "loading", messages: [], problem: null });
  feed.stop();
});

Deno.test("thread feed: a long thread keeps its latest messages only", async () => {
  const { bridge, say } = topicBridge();
  const feed = new ThreadFeed(bridge, THREAD);
  feed.start();
  await Promise.resolve();
  for (let index = 0; index < MAX_THREAD_PAGE + 5; index++) {
    say("thread.message", {
      thread: THREAD,
      message: message(index, "message", MODEL, `m${index}`),
    });
  }
  assertEquals(feed.state.messages.length, MAX_THREAD_PAGE);
  assertEquals(feed.state.messages.at(-1)?.text, `m${MAX_THREAD_PAGE + 4}`);
  feed.stop();
});

Deno.test("thread feed: a refused topic is said in the core's words; a stop first lets it go", async () => {
  const refused = new ThreadFeed(
    topicBridge(new BridgeError("that vault is not open")).bridge,
    THREAD,
  );
  refused.start();
  for (let index = 0; index < 4; index++) await Promise.resolve();
  assertEquals(refused.state.standing, "failed");
  assertEquals(refused.state.problem, "that vault is not open");
  const { bridge, heard } = topicBridge();
  const early = new ThreadFeed(bridge, THREAD);
  early.start();
  early.start();
  early.stop();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(heard.stopped, 1, "the subscription confirmed after stop is let go at once");
});

Deno.test("side panel: the shell offers Activity and History only, never a Thread tab or Stop", () => {
  const shell = renderToStaticMarkup(
    <PanelShell view="activity" run={() => {}}>body</PanelShell>,
  );
  assertFalse(shell.toLowerCase().includes("thread"), "no Thread tab");
  assertFalse(shell.includes("Stop"), "no Stop");
  assertStringIncludes(shell, "history");
});
