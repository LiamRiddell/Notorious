/**
 * @module
 * The Mermaid half of the keystroke probe (#1412): on the 10,000 block board, an agent adds a
 * flowchart of 40 steps and 60 lines beside the blocks, Enter opens its source where it sits, and
 * keys are typed into it at each of KEYSTROKE_ZOOMS, each measured from its `keydown` to the end of
 * the frame showing it (keystrokeProbe.ts), against the canvas.keystroke budget. Each key is sent
 * to the board as it happens; the drawing beside the source follows once typing rests, off the
 * keystroke path. Then keys are typed by a person who pauses (PAUSING_GAP_MS between keys, past
 * the editor's least rest), after three keys the editor learns their rhythm from: a drawing made
 * between two of their keys would make the next wait for Mermaid's layout, so this reading,
 * reported beside the budget's, shows the editor waits for them to stop.
 */
import { delay } from "../../packages/common/module.ts";
import { KEYSTROKE_ZOOMS, type ZoomTyping } from "./blockProbe.ts";
import { EDITOR_FOCUSED, keystrokeStatistics, typeMeasured } from "./keystrokeProbe.ts";
import { showBlockScript } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";

/**
 * The id of the diagram the probe adds.
 */
export const PROBE_DIAGRAM = "probe-diagram";

/**
 * How many steps the probe's flowchart has.
 */
export const PROBE_DIAGRAM_STEPS = 40;

/**
 * The time between two keys of the pausing typist, in milliseconds: past the editor's least rest
 * of 250 ms, so an editor that waited only that long would draw between every two keys.
 */
export const PAUSING_GAP_MS = 300;

/**
 * The probe's flowchart: PROBE_DIAGRAM_STEPS steps in a chain, each also joined to the step
 * seven on, about 60 lines in all, the size of a diagram a person or an agent writes by hand.
 */
export function probeDiagramSource(): string {
  const lines = ["flowchart TD"];
  for (let step = 0; step < PROBE_DIAGRAM_STEPS; step++) {
    const next = step + 1;
    if (next < PROBE_DIAGRAM_STEPS) lines.push(`  s${step}[Step ${step}] --> s${next}`);
    if (step % 2 === 0 && step + 7 < PROBE_DIAGRAM_STEPS) {
      lines.push(`  s${step} -.-> s${step + 7}`);
    }
  }
  return lines.join("\n");
}

/**
 * The probe's diagram as `board.block.add` takes it, at `x` and the board's top.
 */
export function probeDiagramInput(x: number): {
  readonly block: {
    readonly id: string;
    readonly kind: "mermaid";
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly text: string;
  };
} {
  return {
    block: {
      id: PROBE_DIAGRAM,
      kind: "mermaid",
      x: Number.isFinite(x) ? Math.round(x) : 0,
      y: 0,
      w: 640,
      h: 480,
      text: probeDiagramSource(),
    },
  };
}

/**
 * A script for the page that has an agent add the probe's diagram 400 board units to the right of
 * every block. True once the board took it.
 */
export function diagramAddScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    let right = 0;
    for (const block of harness.blocks()) right = Math.max(right, block.x + block.w);
    const input = ${JSON.stringify(probeDiagramInput(0))};
    const block = { ...input.block, x: Math.round(right + 400) };
    return harness.remote([{ command: "board.block.add", input: { block } }], "Agent");
  })()`;
}

/**
 * A script for the page that selects the probe's diagram alone. True once it is selected.
 */
export function diagramSelectScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(PROBE_DIAGRAM)});
    if (block === undefined) return false;
    harness.select([block.id]);
    return true;
  })()`;
}

/**
 * True once the drawing beside the source is made.
 */
export const DIAGRAM_DRAWN = `document.querySelector("[data-mermaid-drawing='drawn']") != null`;

/**
 * Answers a page script's value, failing with `what` when it is null or false.
 */
async function needed<Value>(page: PlaywrightPage, script: string, what: string): Promise<Value> {
  const value = await page.evaluate<Value | null>(script);
  if (value === null || value === false) {
    throw new NotFoundError({ message: `the Mermaid probe found no ${what}` });
  }
  return value;
}

/**
 * Adds the probe's diagram, opens its source with Enter at 100% once its drawing is made, and
 * waits for the keyboard to be in the source.
 */
async function openProbeDiagram(page: PlaywrightPage): Promise<void> {
  await needed<boolean>(page, diagramAddScript(), "diagram added");
  await needed<boolean>(page, showBlockScript(PROBE_DIAGRAM, 1), "diagram at 100%");
  await page.waitForFunction(
    `document.querySelector('[data-block="${PROBE_DIAGRAM}"] [data-mermaid-card="ready"]') != null`,
    undefined,
    { timeout: 60_000, polling: 100 },
  );
  await needed<boolean>(page, diagramSelectScript(), "diagram selected");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.waitForFunction(EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  await page.waitForFunction(DIAGRAM_DRAWN, undefined, { timeout: 30_000, polling: 100 });
}

/**
 * The keys the pausing typist types, measured as `typeMeasured` measures, PAUSING_GAP_MS apart.
 */
async function typePausing(page: PlaywrightPage): Promise<unknown[]> {
  // The editor learns a person's rhythm from their latest keys: three keys first, unmeasured.
  for (let index = 0; index < 3; index++) {
    await page.keyboard.down("x");
    await page.keyboard.up("x");
    await delay(PAUSING_GAP_MS);
  }
  await page.evaluate<boolean>(`(() => { globalThis.notoriousProbeKeys = []; return true; })()`);
  for (let index = 0; index < 12; index++) {
    await page.keyboard.down("x");
    await page.keyboard.up("x");
    await delay(PAUSING_GAP_MS);
  }
  await delay(100);
  return await page.evaluate<unknown[]>(`(() => {
    const keys = globalThis.notoriousProbeKeys ?? [];
    globalThis.notoriousProbeKeys = null;
    return keys;
  })()`);
}

/**
 * What the Mermaid half measured: typing at each zoom against the budget, and the pausing
 * typist's keys at 100%, each landing while a drawing may be made.
 */
export interface MermaidTyping {
  readonly typing: readonly ZoomTyping[];
  readonly pausing: ZoomTyping;
}

/**
 * Adds the probe's diagram, opens its source, types into it at each of KEYSTROKE_ZOOMS measuring
 * each key, then as a person who pauses at 100%, and leaves with Escape.
 */
export async function measureMermaidTyping(page: PlaywrightPage): Promise<MermaidTyping> {
  await openProbeDiagram(page);
  const typing: ZoomTyping[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(page, showBlockScript(PROBE_DIAGRAM, zoom), `diagram at ${zoom * 100}%`);
    await delay(600);
    typing.push({ zoom, statistics: keystrokeStatistics(await typeMeasured(page)) });
  }
  await needed<boolean>(page, showBlockScript(PROBE_DIAGRAM, 1), "diagram at 100%");
  await delay(600);
  // The listener `typeMeasured` added records these keys too.
  const pausing = { zoom: 1, statistics: keystrokeStatistics(await typePausing(page)) };
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  return { typing, pausing };
}
