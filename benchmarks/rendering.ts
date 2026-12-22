/**
 * @module
 * The render host benchmark (#564, ADR-0273): the core's share of a picture of a board no window
 * shows. A stand-in hidden window opens at once and answers at once, so what is measured is the
 * core's own work: the render session, the request to the host, the page's calls through the
 * restricted bridge, the picture request and its answer, and the window and session closing.
 * Held to `render.host.core-share` at the 95th percentile. The page's own time (loading the board
 * and painting it) is measured on a real build and reported in ADR-0273; it is not part of this
 * budget because CI has no window.
 *
 * The same stand-in window also measures the core's share of a preview painted in the background
 * for a board nobody opened (#160, ADR-0280): from asking for the board to its picture being kept
 * and announced (two stamps of the board's files, the render session, the picture request and its
 * answer, the check and the write of the picture), held to `render.preview.background.core-share`.
 *
 * Run with `deno task benchmark:rendering [rounds]`.
 */
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { IMAGE_REQUEST } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../packages/core/src/appCore.ts";
import { COPY_IMAGE_COMMAND } from "../packages/core/src/imageRequests.ts";
import { PageBridge } from "../packages/core/src/pageBridge.ts";
import type { RenderOpenOutcome, RenderPort } from "../packages/core/src/renderPort.ts";
import { boardInProject } from "../packages/core/tests/projectKit.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  isNotoriousError,
  TimeoutError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

const BUDGET_ID = "render.host.core-share";
const PREVIEW_BUDGET_ID = "render.preview.background.core-share";
const WARM_ROUNDS = 3;
const PICTURE = { data: "iVBORw==", width: 400, height: 240, scale: 2, scaledDown: false };

/**
 * The bytes of a PNG of `width` by `height`: its signature and header, which is all the core reads.
 */
function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(49);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/**
 * The picture the stand-in window answers a preview request with.
 */
const PREVIEW_PICTURE = {
  data: encodeBase64(pngOf(64, 32)),
  width: 64,
  height: 32,
  scale: 0.1,
  scaledDown: false,
  area: { x: 0, y: 0, w: 640, h: 320 },
};

/**
 * One measured run.
 */
export interface RenderingResult {
  readonly rounds: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  /**
   * The 95th percentile of a preview painted in the background, when it was measured.
   */
  readonly previewP95Ms?: number;
}

/**
 * A host whose hidden window is a page that follows its board and answers at once.
 */
class InstantHost implements RenderPort {
  readonly available = true;
  core: AppCore | null = null;
  readonly #bridges = new Map<string, PageBridge>();

  open(window: string): Promise<RenderOpenOutcome> {
    const core = this.core;
    if (core === null) return Promise.resolve({ kind: "refused", reason: "unavailable" });
    const bridge = new PageBridge(core, { window });
    this.#bridges.set(window, bridge);
    void this.#page(bridge);
    return Promise.resolve({ kind: "opened" });
  }

  close(window: string): Promise<void> {
    this.#bridges.get(window)?.close();
    this.#bridges.delete(window);
    return Promise.resolve();
  }

  async #page(bridge: PageBridge): Promise<void> {
    try {
      const state = await bridge.call("app.state");
      const board = state.ok ? readBoard(state.value) : null;
      if (board === null) return;
      let cursor = (await bridge.next(99_999_999)).cursor;
      await bridge.receive({ type: "subscribe", id: 1, topic: `board/${board}`, after: null });
      while (true) {
        const { events, cursor: next } = await bridge.next(cursor);
        cursor = next;
        for (const event of events) {
          if (event.name !== "board.image.request") continue;
          const request = IMAGE_REQUEST.read(event.data, "request");
          await bridge.call("board.image.answer", {
            request: request.request,
            image: request.preview === undefined ? PICTURE : PREVIEW_PICTURE,
            refusal: null,
          });
        }
      }
    } catch (error) {
      // The bridge closed with the window, which the core says with a refusal of its own; any
      // other failure is logged.
      if (!isNotoriousError(error)) logError(UnexpectedError.from(error));
    }
  }
}

/**
 * The board an app state names as shown.
 */
function readBoard(value: unknown): string | null {
  const vault = typeof value === "object" && value !== null ? Reflect.get(value, "vault") : null;
  const board = typeof vault === "object" && vault !== null ? Reflect.get(vault, "board") : null;
  return typeof board === "string" ? board : null;
}

/**
 * The times of `rounds` pictures, each through a new render window.
 */
export async function measureRender(rounds: number): Promise<number[]> {
  const root = await Deno.makeTempDir({ prefix: "notorious-render-bench-" });
  const host = new InstantHost();
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Benchmark",
      defaultLocation: join(root, "Documents"),
      renders: host,
      renderLimits: { lingerMs: 0 },
    },
    () => newId(),
  );
  host.core = core;
  try {
    const opened = await core.createVault("Bench", join(root, "Documents"));
    const board = (await boardInProject(core, "Board")).board ?? "";
    const vault = opened.vault?.id ?? "";
    const times: number[] = [];
    for (let round = -WARM_ROUNDS; round < rounds; round++) {
      const started = performance.now();
      const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
      const took = performance.now() - started;
      if (!got.ok) {
        throw new InvalidOperationError({ message: "the benchmark's picture was refused" });
      }
      if (round >= 0) times.push(took);
      // The window ends a moment after its picture; the next round starts a new one.
      while (core.hasWindow("render-" + (round + WARM_ROUNDS + 1))) {
        await new Promise((done) => setTimeout(done, 1));
      }
    }
    return times;
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true }).catch((error: unknown) =>
      fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
    );
  }
}

/**
 * A core with an instant stand-in window whose painter waits for nothing, so what is timed is the
 * core's own work, and a way to hear which boards were painted.
 */
async function previewCore(root: string, host: InstantHost): Promise<{
  readonly core: AppCore;
  readonly painted: Map<string, () => void>;
}> {
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Benchmark",
      defaultLocation: join(root, "Documents"),
      renders: host,
      renderLimits: { lingerMs: 0 },
      previewTiming: {
        idleMs: 0,
        startDelayMs: 0,
        busyRetryMs: 1,
        gapMs: 0,
        checkGapMs: 0,
        rescanMs: 3_600_000,
        maxAttempts: 100_000,
      },
    },
    () => newId(),
  );
  host.core = core;
  const painted = new Map<string, () => void>();
  core.listen((event) => {
    if (event.type === "vault.preview") painted.get(event.board)?.();
  });
  return { core, painted };
}

/**
 * Makes a board holding one note, once the board holds it (an empty board gets no picture).
 */
async function boardWithANote(core: AppCore, name: string): Promise<string> {
  const board = (await boardInProject(core, name)).board ?? "";
  const block = { id: newId(), kind: "note", x: 0, y: 0, w: 320, h: 120, text: "x" };
  await core.run(board, [{ command: "board.block.add", input: { block } }], null, null);
  while ((await core.openBoard(board)).blocks.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return board;
}

/**
 * The times of `rounds` previews painted in the background for boards that were never opened,
 * each from asking for the board to its picture being kept and announced.
 */
export async function measurePreview(rounds: number): Promise<number[]> {
  const root = await Deno.makeTempDir({ prefix: "notorious-preview-bench-" });
  const host = new InstantHost();
  const { core, painted } = await previewCore(root, host);
  try {
    await core.createVault("Bench", join(root, "Documents"));
    const times: number[] = [];
    for (let round = -WARM_ROUNDS; round < rounds; round++) {
      const board = await boardWithANote(core, `Board ${round}`);
      const done = new Promise<void>((resolve) => painted.set(board, resolve));
      const started = performance.now();
      if (!core.hintBoardPreview(board).queued) {
        throw new InvalidOperationError({ message: "the board was refused" });
      }
      // A picture that never comes ends the run instead of hanging it.
      const late = new Promise((_, reject) =>
        setTimeout(() => reject(new TimeoutError({ message: "no preview in 10 s" })), 10_000)
      );
      await Promise.race([done, late]);
      if (round >= 0) times.push(performance.now() - started);
    }
    return times;
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true }).catch((error: unknown) =>
      fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
    );
  }
}

/**
 * Runs the measurement `rounds` times.
 */
export async function run(rounds = 30): Promise<RenderingResult> {
  const sorted = (await measureRender(rounds)).sort((left, right) => left - right);
  const previews = (await measurePreview(rounds)).sort((left, right) => left - right);
  return {
    rounds,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    previewP95Ms: roundToTenth(percentile(previews, 95)),
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: RenderingResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no render was measured" },
    {
      id: PREVIEW_BUDGET_ID,
      value: result.previewP95Ms ?? Number.NaN,
      unmeasured: "no background preview was measured",
    },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = await run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
