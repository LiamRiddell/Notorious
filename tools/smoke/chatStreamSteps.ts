/**
 * @module
 * The chat stream run on the built app (#3178, `chatStreamPlan.ts`): a provider of the kind
 * `local` is set up at a stand-in model server on this computer (`standInModel.ts`), the 10,000
 * sticky board is open with a note on it, and a message typed into the chat's composer is sent
 * through the fenced stream worker. While the stand-in is still sending the reply a word at a
 * time the run types into the note and reads each key from the keydown to the end of the next
 * frame, then pans the board with the wheel and reads the frames. Each reading is kept for the
 * report and held to its budget in `benchmarks/budgets.json`.
 *
 * ```mermaid
 * flowchart LR
 *   Provider[provider, model] --> Board[10,000 stickies, a note]
 *   Board --> Send[type the question, Enter]
 *   Send --> Words[first words show]
 *   Words --> Keys[keys into the note] --> Pan[wheel pan] --> Whole[whole reply shows]
 * ```
 */
import { boolean, fieldsOf, list, number, optional, read, text } from "@notorious/validation";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  TimeoutError,
} from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import type { BlockRecord } from "./boardSnapshot.ts";
import {
  type ChatStreamReading,
  type ControlReading,
  FIRST_WORDS,
  KEY_GAP_MS,
  PAN_MS,
  QUESTION,
  replyPieces,
  STAND_IN_MODEL,
  TYPED_KEYS,
} from "./chatStreamPlan.ts";
import { BLOCK_PLANS, centerOf, pageOf } from "./everydayPlan.ts";
import { placeBlock, settledCamera } from "./everydaySteps.ts";
import { MODIFIERS, type PageDriver, pause, type Point, waitFor } from "./pageDriver.ts";
import { fitBoard, importGrid } from "./pictureSteps.ts";
import type { StepRecorder } from "./runReport.ts";
import type { ScratchLayout } from "./scratchFolders.ts";
import type { StandIn } from "./standInModel.ts";

/**
 * The chat's composer: the one text field that carries the chat's shortcut, Ctrl+J.
 */
export const COMPOSER = 'textarea[aria-keyshortcuts="Control+J"]';

/**
 * How long the whole reply may take to show after the stand-in sent its last word, and how long
 * the first words may take to show after the message is sent.
 */
export const REPLY_TIMEOUT_MS = 60_000;

/**
 * How far one wheel event scrolls during the pan, and the wait between two.
 */
const PAN_DELTA = 120;
const PAN_EVENT_MS = 16;

/**
 * What a command that changes the app's settings answers: the providers it lists.
 */
const PROVIDERS = fieldsOf({
  providers: optional(list(
    fieldsOf({
      id: text({ max: 64 }),
      kind: text({ max: 40 }),
      address: text({ max: 400 }),
    }),
    { max: 100 },
  )),
});

/**
 * What a provider test answers: whether it listed models, and how many.
 */
const PROVIDER_TEST = fieldsOf({
  test: fieldsOf({ ok: boolean(), models: number({ min: 0, max: 100_000, whole: true }) }),
});

/**
 * Sets a provider of the kind `local` up at the stand-in, reads its models and sets the built-in
 * agent to the stand-in's model, as Settings does.
 */
export async function setUpProvider(page: PageDriver, standIn: StandIn): Promise<void> {
  const added = read(
    PROVIDERS,
    await page.request("command.run", {
      command: "app.provider.add",
      input: { kind: "local", address: standIn.address, label: "Smoke stand-in" },
    }),
    "app.provider.add",
  );
  const provider = (added.providers ?? []).find((each) => each.address === standIn.address);
  if (provider === undefined) {
    throw new InvalidOperationError({ message: "the app did not list the stand-in provider" });
  }
  await waitFor("the stand-in provider listing its model", async () => {
    // A test asks the provider for its models through the model worker and keeps a good list;
    // the agent is turned off when its model is not in that list, so the list comes first.
    const tested = read(
      PROVIDER_TEST,
      await page.request("command.run", {
        command: "app.provider.test",
        input: { provider: provider.id },
      }),
      "app.provider.test",
    );
    return tested.test.ok && tested.test.models >= 1 ? true : null;
  });
  await page.request("command.run", {
    command: "app.agent.model.set",
    input: { provider: provider.id, model: STAND_IN_MODEL },
  });
  // The page learns of a change the core announces; a refresh after the choice makes it announce
  // one, so the chat's composer sees the model and the agent turned on.
  await page.request("command.run", {
    command: "app.provider.refresh",
    input: { provider: provider.id },
  });
}

/**
 * Whether the page's text holds `words`.
 */
async function pageShows(page: PageDriver, words: string): Promise<boolean> {
  const found = await page.evaluate(`document.body.innerText.includes(${JSON.stringify(words)})`);
  return found === true;
}

/**
 * Types `question` into the chat's composer and sends it with Enter. The composer is found with
 * its shortcut's name; when the chat is closed, Ctrl+J opens it first.
 */
export async function askInChat(page: PageDriver, question: string): Promise<void> {
  if (!(await page.showing(COMPOSER, null))) await page.character("j", MODIFIERS.control);
  await waitFor("the chat's composer, ready for a message", async () => {
    const ready = await page.evaluate(
      `(() => { const field = document.querySelector(${JSON.stringify(COMPOSER)});
        if (field === null) return false; field.focus(); return field.readOnly ? false : true; })()`,
    );
    return ready === true ? true : null;
  });
  await page.type(question);
  await page.key("Enter");
}

/**
 * The script that starts reading keys: each keydown records the time to the end of the next frame
 * (the first task after the frame's animation callbacks), as the Storybook probe reads them.
 */
export const START_KEYS_SCRIPT = `(() => {
  globalThis.notoriousStreamKeys = [];
  // The listener is added once, so a second reading does not count each key twice.
  if (globalThis.notoriousStreamListening === true) return true;
  globalThis.notoriousStreamListening = true;
  addEventListener("keydown", (event) => {
    const started = event.timeStamp;
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => globalThis.notoriousStreamKeys?.push(performance.now() - started);
      channel.port2.postMessage(0);
    });
  }, { capture: true });
  return true;
})()`;

/**
 * The script that answers the key times read and stops reading.
 */
export const STOP_KEYS_SCRIPT = `(() => {
  const keys = globalThis.notoriousStreamKeys ?? [];
  globalThis.notoriousStreamKeys = null;
  return keys;
})()`;

/**
 * The script that starts recording the page's frame times.
 */
export const START_FRAMES_SCRIPT = `(() => {
  const frames = [];
  let running = true;
  const tick = (now) => { if (!running) return; frames.push(now); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  globalThis.notoriousStreamFrames = () => { running = false; return frames; };
  return true;
})()`;

/**
 * The numbers `answer` holds, or none when it is not a list of numbers.
 */
function numbersOf(answer: unknown): number[] {
  return Array.isArray(answer)
    ? answer.filter((value): value is number => typeof value === "number")
    : [];
}

/**
 * Opens the note with a double click and types `TYPED_KEYS` into it with a key down and up each,
 * reading each key; leaves the note with Escape. Answers the key times.
 */
export async function typeIntoNote(page: PageDriver, center: Point): Promise<number[]> {
  await page.click(center, 2);
  await waitFor("the note's editor", async () => {
    const focused = await page.evaluate(
      'document.activeElement?.classList.contains("cm-content") === true',
    );
    return focused === true ? true : null;
  });
  await page.evaluate(START_KEYS_SCRIPT);
  for (const key of TYPED_KEYS) {
    await page.character(key);
    await pause(KEY_GAP_MS);
  }
  // The last key's frame is read before the script stops.
  await pause(100);
  const times = numbersOf(await page.evaluate(STOP_KEYS_SCRIPT));
  await page.key("Escape");
  return times;
}

/**
 * Answers the board's first wheel question, "Wheel: pan or zoom?", which a fresh profile asks on
 * its first wheel event: one event is sent, and when the question shows, "Pans the board" is
 * pressed, so the pan that follows moves the camera.
 */
export async function choosePan(page: PageDriver, middle: Point): Promise<void> {
  await page.wheel(middle, PAN_DELTA, MODIFIERS.shift);
  await pause(500);
  if (await page.showing("button", "Pans the board")) await page.press("button", "Pans the board");
}

/**
 * Pans the board sideways with Shift and the wheel (a plain wheel zooms about the pointer, which
 * leaves the camera's center where it was) for `PAN_MS`, two legs one way and one back, while the
 * page's frames are recorded, and answers the frame times. The recorder is stopped even when a
 * wheel event throws.
 */
export async function panBoard(page: PageDriver): Promise<number[]> {
  const bounds = await page.canvasBounds();
  // The floating chat covers the middle of the board, and a wheel over it scrolls the chat, so the
  // wheel is sent over the board's open side, left of the panel and right of the tool rail.
  const middle = { x: bounds.x + 100, y: bounds.y + bounds.height / 2 };
  let frames: number[] = [];
  await choosePan(page, middle);
  await page.evaluate(START_FRAMES_SCRIPT);
  const started = performance.now();
  try {
    while (performance.now() - started < PAN_MS) {
      const leg = Math.floor(((performance.now() - started) / PAN_MS) * 3);
      await page.wheel(middle, leg === 2 ? -PAN_DELTA : PAN_DELTA, MODIFIERS.shift);
      await pause(PAN_EVENT_MS);
    }
  } finally {
    // The frame recorder runs until it is asked for its frames, so a throw still stops it.
    frames = numbersOf(await page.evaluate("globalThis.notoriousStreamFrames()"));
  }
  return frames;
}

/**
 * The last words of the reply, which show once the whole reply has.
 */
function lastWords(): string {
  return replyPieces().slice(-4).join("").trim();
}

/**
 * How long the chat may take to show the newest words after a reading, in milliseconds.
 */
const DRAW_WAIT_MS = 3_000;

/**
 * Whether the chat shows the last two pieces the stand-in has sent: sampled after the keys and
 * after the pan, it shows that the page kept drawing the reply while it was busy. A reply that
 * has ended counts as drawn when the whole of it shows.
 */
export async function drawsLatest(page: PageDriver, standIn: StandIn): Promise<boolean> {
  const sent = standIn.sent();
  const words = replyPieces().slice(Math.max(0, sent - 2), sent).join("").trim();
  if (words === "") return false;
  const shown = await waitFor("the newest words in the chat", async () => {
    return (await pageShows(page, words)) ? true : null;
  }, DRAW_WAIT_MS).then(() => true, (error) => fallbackWhenExpected(error, false, TimeoutError));
  return shown;
}

/**
 * The note the keys are typed into: placed on the 10,000 sticky board the way a person places one.
 */
async function placeNote(page: PageDriver, board: string): Promise<BlockRecord> {
  const bounds = await page.canvasBounds();
  const plan = BLOCK_PLANS[0];
  if (plan === undefined) throw new InvalidOperationError({ message: "the plan has no note" });
  return await placeBlock(page, board, plan, { x: bounds.x, y: bounds.y });
}

/**
 * What the run has ready before the message is sent: the note's place on the page and the camera.
 */
interface Prepared {
  readonly board: string;
  readonly noteAt: Point;
  readonly camera: { readonly x: number; readonly y: number };
}

/**
 * Sets the provider, the board of 10,000 stickies and the note up, and waits for the camera to
 * be kept where it is.
 */
async function prepare(
  page: PageDriver,
  layout: ScratchLayout,
  standIn: StandIn,
  recorder: StepRecorder,
): Promise<Prepared> {
  await recorder.step("set the stand-in provider and its model up", () => {
    return setUpProvider(page, standIn);
  });
  const grid = await recorder.step("import the board of 10,000 stickies", () => {
    return importGrid(page, layout);
  });
  const view = await recorder.step("fit the board", () => fitBoard(page, grid.board));
  const note = await recorder.step("place a note", () => placeNote(page, grid.board));
  const camera = await recorder.step("wait for the camera to settle", () => {
    return settledCamera(page, grid.board);
  });
  return { board: grid.board, noteAt: pageOf(view, centerOf(note)), camera };
}

/**
 * Sends the message and waits for its first words to show; answers whether the stand-in was still
 * sending then.
 */
async function sendAndSeeWords(
  page: PageDriver,
  standIn: StandIn,
  recorder: StepRecorder,
): Promise<boolean> {
  await recorder.step("send the message in the chat", () => askInChat(page, QUESTION));
  return await recorder.step("the first words show while it streams", async () => {
    await waitFor(
      "the first words of the reply",
      async () => (await pageShows(page, FIRST_WORDS)) ? true : null,
      REPLY_TIMEOUT_MS,
    );
    return standIn.streaming();
  });
}

/**
 * Waits for the stand-in to send its last word and the chat to show the whole reply.
 */
async function seeWholeReply(page: PageDriver, standIn: StandIn): Promise<boolean> {
  await waitFor("the whole reply", async () => {
    const shown = standIn.finished() && await pageShows(page, lastWords());
    return shown ? true : null;
  }, REPLY_TIMEOUT_MS);
  return true;
}

/**
 * Reads the control: the same keys and the same pan as the streaming reading, taken before the turn
 * starts so no stream runs, then fits the board again so the note is where it was.
 */
async function measureControl(
  page: PageDriver,
  ready: Prepared,
  recorder: StepRecorder,
): Promise<ControlReading> {
  const keyMs = await recorder.step("control: type with no stream", () => {
    return typeIntoNote(page, ready.noteAt);
  });
  const frames = await recorder.step("control: pan with no stream", () => panBoard(page));
  await recorder.step("control: fit the board again", async () => {
    await fitBoard(page, ready.board);
    await settledCamera(page, ready.board);
  });
  return { keyMs, frames };
}

/**
 * Reads the keystroke and the pan while the stand-in streams a reply the chat sent through the
 * worker, and answers what was read. The board of 10,000 stickies is imported here.
 */
export async function measureChatStream(
  app: RunningApp,
  layout: ScratchLayout,
  standIn: StandIn,
  recorder: StepRecorder,
): Promise<ChatStreamReading> {
  const page = app.page;
  // Everything is set up first; the keys and the pan then both fall inside the stream.
  const ready = await prepare(page, layout, standIn, recorder);
  const control = await measureControl(page, ready, recorder);
  const camera = await recorder.step("the camera before the pan", () => {
    return settledCamera(page, ready.board);
  });
  const wordsWhileStreaming = await sendAndSeeWords(page, standIn, recorder);
  const keyMs = await recorder.step("type into the note", () => typeIntoNote(page, ready.noteAt));
  const streamingAfterKeys = standIn.streaming();
  const renderedAfterKeys = await drawsLatest(page, standIn);
  const frames = await recorder.step("pan the board", () => panBoard(page));
  const streamingAfterPan = standIn.streaming();
  const renderedAfterPan = await drawsLatest(page, standIn);
  const wholeReply = await recorder.step(
    "the whole reply shows",
    () => seeWholeReply(page, standIn),
  );
  const after = await recorder.step("wait for the camera to settle again", () => {
    return settledCamera(page, ready.board);
  });
  // The camera is read last, once the page has kept it, to see that the pan moved it.
  const asked = standIn.asked();
  return {
    control,
    keyMs,
    frames,
    panMoved: after.x !== camera.x || after.y !== camera.y,
    streamingAfterKeys,
    streamingAfterPan,
    wordsWhileStreaming,
    wholeReply,
    renderedAfterKeys,
    renderedAfterPan,
    turns: asked.turns,
    asked: asked.streamed === asked.turns,
  };
}
