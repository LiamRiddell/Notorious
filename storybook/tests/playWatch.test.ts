/**
 * @module
 * The picture job reads a story's play (#3014): a story whose play threw is refused a baseline,
 * and so is one whose play was not watched or never reached its end, while a story that played
 * well is kept as before. The watch runs as the page runs it, on a stand-in global and a stand-in
 * channel; the job is driven with stand-in pages, so no browser is needed.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  PLAY_RECORD,
  PLAY_RESULT,
  playFailure,
  playWatchScript,
  watchPlay,
} from "../scripts/playWatch.ts";
import {
  captureStory,
  keepPicture,
  pictureFailed,
  PLAY_FAILED_PHASE,
  reportLine,
} from "../scripts/screenshots.ts";
import type { PlaywrightPage } from "../scripts/storybookPackages.ts";
import { storyAnswer } from "./storyAnswer.ts";

/**
 * A stand-in for the preview's channel: listeners by event name, and `emit` that calls them.
 */
class FakeChannel {
  readonly listeners = new Map<string, ((payload: unknown) => void)[]>();

  on(name: string, handler: (payload: unknown) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), handler]);
  }

  emit(name: string, payload?: unknown): void {
    for (const handler of this.listeners.get(name) ?? []) handler(payload);
  }
}

/**
 * A page's global with the watch installed, and the channel Storybook then assigns to it.
 */
function watched(): { holder: Record<string, unknown>; channel: FakeChannel } {
  const holder: Record<string, unknown> = {};
  watchPlay(holder);
  const channel = new FakeChannel();
  holder["__STORYBOOK_ADDONS_CHANNEL__"] = channel;
  return { holder, channel };
}

/**
 * What the picture job reads from a page whose watch has heard what `heard` does.
 */
function failureAfter(heard: (holder: Record<string, unknown>, channel: FakeChannel) => void) {
  const { holder, channel } = watched();
  heard(holder, channel);
  return playFailure(holder[PLAY_RECORD]);
}

Deno.test("play watch: a story that played and finished is kept, as before", () => {
  assertEquals(
    failureAfter((_holder, channel) => channel.emit("storyFinished", { status: "success" })),
    null,
  );
  assertEquals(PLAY_RECORD, "__notoriousPlay");
  assert(PLAY_RESULT.includes(PLAY_RECORD));
});

Deno.test("play watch: a play that threw is refused, naming what it said", () => {
  const failure = failureAfter((_holder, channel) => {
    channel.emit("playFunctionThrewException", {
      name: "StoryCheckError",
      message: "expected the keyboard is back on Sort to be <button>, but it was <body>",
    });
    // Storybook then ends the story as `finished` all the same; the watch was told of the throw.
    channel.emit("storyFinished", { status: "error" });
  });
  assertEquals(
    failure,
    "the play threw: expected the keyboard is back on Sort to be <button>, but it was <body>",
  );
});

Deno.test("play watch: each way a story fails on the channel is refused", () => {
  const events: [string, unknown, string][] = [
    ["storyThrewException", { message: "render broke" }, "the story threw: render broke"],
    [
      "storyErrored",
      { title: "no story", message: "missing" },
      "the story could not render: missing",
    ],
    [
      "unhandledErrorsWhilePlaying",
      [{ message: "late reject" }],
      "unhandled errors while it played: late reject",
    ],
  ];
  for (const [name, payload, expected] of events) {
    const failure = failureAfter((_holder, channel) => {
      channel.emit(name, payload);
      channel.emit("storyFinished", { status: "success" });
    });
    assertEquals(failure, expected, name);
  }
  // A story that finished with an error and told nothing else is refused as well.
  assertEquals(
    failureAfter((_holder, channel) => channel.emit("storyFinished", { status: "error" })),
    "the story finished with an error: ",
  );
});

Deno.test("play watch: a play that never reached its end is refused", () => {
  assertEquals(failureAfter(() => {}), "the play did not reach its end");
});

Deno.test("play watch: a page the watch could not listen to is refused, never passed", () => {
  // The record is absent: the script was not installed, or the page answered something else.
  assertEquals(playFailure(null), "the play could not be watched");
  assertEquals(playFailure(undefined), "the play could not be watched");
  assertEquals(playFailure("finished"), "the play could not be watched");
  assertEquals(playFailure({}), "the play could not be watched");
  // The channel never came, or is not one that can be listened to.
  const holder: Record<string, unknown> = {};
  watchPlay(holder);
  assertEquals(playFailure(holder[PLAY_RECORD]), "the play could not be watched");
  holder["__STORYBOOK_ADDONS_CHANNEL__"] = { emit: () => {} };
  assertEquals(playFailure(holder[PLAY_RECORD]), "the play could not be watched");
  holder["__STORYBOOK_ADDONS_CHANNEL__"] = null;
  assertEquals(playFailure(holder[PLAY_RECORD]), "the play could not be watched");
});

Deno.test("play watch: the channel Storybook assigns is the one read back", () => {
  const { holder, channel } = watched();
  assertEquals(holder["__STORYBOOK_ADDONS_CHANNEL__"], channel);
});

Deno.test("play watch: hostile payloads are cut and read as text, and never throw", () => {
  const huge = "x".repeat(1_000_000);
  const failure = failureAfter((_holder, channel) => {
    channel.emit("playFunctionThrewException", { message: huge });
    channel.emit("storyFinished", { status: "error" });
  });
  assert(failure !== null && failure.length < 400, `a failure of ${failure?.length} characters`);
  for (
    const payload of [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      ...NUMERIC_EDGES,
      null,
      undefined,
      [],
      {},
      [null],
    ]
  ) {
    const heard = failureAfter((_holder, channel) => {
      channel.emit("playFunctionThrewException", payload);
      channel.emit("storyFinished", { status: "success" });
    });
    assert(heard !== null && heard.startsWith("the play threw: "), String(payload));
  }
  // A play that fails in a loop keeps only the first few.
  const looping = failureAfter((_holder, channel) => {
    for (let count = 0; count < 100; count++) {
      channel.emit("playFunctionThrewException", { message: `n${count}` });
    }
  });
  assertEquals(looping?.split("; ").length, 5);
  // A payload that is a script-shaped string is only text.
  assertEquals(
    failureAfter((_holder, channel) =>
      channel.emit("storyThrewException", { message: "<img src=x onerror=alert(1)>" })
    ),
    "the story threw: <img src=x onerror=alert(1)>",
  );
});

Deno.test("play watch: a record read from the page is not trusted", () => {
  // The page's answer is read field by field: a missing or mistyped field refuses, never passes.
  assertEquals(playFailure({ watching: true, finished: true, failures: [] }), null);
  assertEquals(
    playFailure({ watching: true, finished: true, failures: [42, {}, null] }),
    "the play failed",
  );
  assertEquals(
    playFailure({ watching: "yes", finished: true, failures: [] }),
    "the play could not be watched",
  );
  assertEquals(
    playFailure({ watching: true, finished: "yes", failures: [] }),
    "the play did not reach its end",
  );
  assertEquals(playFailure({ watching: true, finished: true }), null);
  assertEquals(playFailure({ watching: true, finished: true, failures: "boom" }), null);
  assertEquals(
    playFailure({ watching: true, finished: true, failures: ["a".repeat(10_000)] })?.length,
    300,
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(playFailure(word), "the play could not be watched", word);
    assertEquals(
      playFailure({ watching: true, finished: true, failures: [word] }),
      word.slice(0, 300),
    );
  }
});

Deno.test("play watch: the script runs on its own, as a page runs it, and leaves the page's other globals alone", () => {
  const script = playWatchScript();
  assert(script.startsWith("("), script);
  assert(script.endsWith(")(globalThis);"), script);
  assert(!script.includes("import"), "the script uses nothing from outside");
  const holder: Record<string, unknown> = { kept: 1 };
  new Function("globalThis", script)(holder);
  const channel = new FakeChannel();
  holder["__STORYBOOK_ADDONS_CHANNEL__"] = channel;
  channel.emit("storyFinished", { status: "success" });
  assertEquals(playFailure(holder[PLAY_RECORD]), null);
  assertEquals(holder["kept"], 1);
});

/**
 * A page that settled `finished` and answers the play's record with `record`, and takes a picture.
 */
function pageWithPlay(record: string): PlaywrightPage {
  const nothing = () => Promise.resolve();
  return {
    goto: nothing,
    waitForFunction: nothing,
    evaluate: <Result>(script: string) =>
      Promise.resolve<Result>(JSON.parse(script === PLAY_RESULT ? record : storyAnswer(script))),
    screenshot: () => Promise.resolve(new Uint8Array([1, 2, 3])),
    mouse: { move: nothing, down: nothing, up: nothing, wheel: nothing },
    keyboard: { down: nothing, up: nothing },
    on: () => {},
    close: nothing,
  };
}

const URL_OF_STORY = "http://127.0.0.1:1/iframe.html?id=app-homeboards--sort-opens";

Deno.test("screenshots: a story whose play threw is reported as a failed play, with its picture and why", async () => {
  const shot = await captureStory(
    pageWithPlay(
      '{"watching":true,"finished":true,"failures":["the play threw: expected Sort to be a button"]}',
    ),
    URL_OF_STORY,
  );
  assertEquals(shot.phase, PLAY_FAILED_PHASE);
  assertEquals(shot.picture, new Uint8Array([1, 2, 3]));
  const report = { name: "a.light.png", phase: shot.phase, comparison: undefined };
  assert(pictureFailed(report));
  assertEquals(reportLine(report), "a.light.png: no baseline, story PLAY FAILED");
});

Deno.test("screenshots: a story that played well is captured as it always was", async () => {
  const shot = await captureStory(
    pageWithPlay('{"watching":true,"finished":true,"failures":[]}'),
    URL_OF_STORY,
  );
  assertEquals(shot.phase, "finished");
  assertEquals(pictureFailed({ name: "a.png", phase: shot.phase, comparison: undefined }), false);
});

Deno.test("screenshots: a play that never finished, or a page with no watch, is refused too", async () => {
  for (
    const record of ['{"watching":true,"finished":false,"failures":[]}', "null", '"finished"', "{}"]
  ) {
    const shot = await captureStory(pageWithPlay(record), URL_OF_STORY);
    assertEquals(shot.phase, PLAY_FAILED_PHASE, record);
  }
});

Deno.test("screenshots: --update writes no baseline of a story whose play failed, and does of one that passed", async () => {
  const folder = await Deno.makeTempDir();
  try {
    // Two folders of a temporary run, so the real baselines are never touched.
    const folders = {
      screenshots: new URL(`file:///${folder.replaceAll("\\", "/")}/shots/`),
      baselines: new URL(`file:///${folder.replaceAll("\\", "/")}/base/`),
    };
    await Deno.mkdir(folders.screenshots, { recursive: true });
    await Deno.mkdir(folders.baselines, { recursive: true });
    const options = { update: true, filtered: true, unsteady: new Set<string>() };
    const picture = new Uint8Array([9]);
    const failed = await keepPicture(
      "a--one.light.png",
      picture,
      PLAY_FAILED_PHASE,
      options,
      folders,
    );
    assertEquals(failed.written, undefined);
    assert(pictureFailed(failed));
    const baselineFiles = async () =>
      (await Array.fromAsync(Deno.readDir(folders.baselines))).map((entry) => entry.name);
    assertEquals(await baselineFiles(), [], "no baseline of a half played story");
    const played = await keepPicture("b--two.light.png", picture, "finished", options, folders);
    assertEquals(played.written, true);
    assertEquals(await baselineFiles(), ["b--two.light.png"]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
