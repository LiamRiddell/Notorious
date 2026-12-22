/**
 * @module
 * The plays of the Mermaid diagram stories (#1263, ADR-0334), with the real Mermaid behind the
 * diagram interface: every diagram Mermaid can read is drawn as a picture from the page's own
 * `blob:` address, fitted in its card; the one it cannot read says so with the line; the diagram
 * whose labels are script-shaped is drawn with them as text, and nothing in the page runs them;
 * a diagram's right-click rows offer its three exports.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, pressKey, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import { DRAWN_DIAGRAMS } from "./mermaidFixtures.ts";
import { openFlyout, pinOnRail, railButton, railReady } from "./railPlays.ts";
import { selectAndSeeToolbar, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

/**
 * How long a play waits for Mermaid to load and draw the board's diagrams, in milliseconds: it
 * loads on the first diagram, so the first story to draw one pays for it.
 */
const DRAWN_LIMIT_MS = 30_000;

/**
 * Waits until `holds`, up to DRAWN_LIMIT_MS, failing with `what` past it.
 */
async function waitForDrawing(holds: () => boolean, what: string): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    const seen = ["ready", "loading", "failed"].map((state) => `${state} ${cards(state).length}`);
    const problems = cards("failed").map((card) => card.textContent ?? "").join(" | ");
    expectTrue(
      performance.now() - started < DRAWN_LIMIT_MS,
      `${what} within 30 seconds (${seen.join(", ")}: ${problems})`,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * The cards drawn in `state`.
 */
function cards(state: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-mermaid-card='${state}']`)];
}

/**
 * Every diagram drawn as a picture, the broken one saying its line, and no label run as script.
 */
export async function diagramsDrawn(): Promise<void> {
  await settledHarness();
  const alerted: unknown[] = [];
  const alert = globalThis.alert;
  globalThis.alert = (message?: unknown) => void alerted.push(message);
  try {
    await waitForDrawing(
      () => cards("ready").length === DRAWN_DIAGRAMS.length && cards("failed").length === 1,
      "every diagram drawn, and the broken one refused",
    );
    for (const card of cards("ready")) {
      const picture = expectDefined(card.querySelector("img") ?? undefined, "a drawing");
      expectTrue(picture.getAttribute("src")?.startsWith("blob:") === true, "from the page");
      await waitUntil(() => picture.complete && picture.naturalWidth > 0, "the drawing decoded");
    }
    const broken = expectDefined(cards("failed")[0], "the broken diagram");
    expectTrue((broken.textContent ?? "").includes("Line 2"), "the broken line named");
    expectTrue((broken.textContent ?? "").includes("can't be drawn"), "said calmly");
    // The script-shaped labels stay text inside a picture: nothing was put in the page or run.
    expectEqual(document.querySelectorAll("img[src='x']").length, 0, "no label became markup");
    expectEqual(alerted.length, 0, "no label ran");
  } finally {
    globalThis.alert = alert;
  }
}

/**
 * A diagram's right-click menu offers its three exports in its Export submenu (ADR-0417, rule N1:
 * the kind's export rows go there, beside Export as image), each the export dialog on the diagram;
 * the dialog itself is the export dialog's own test (exportDiagrams.test.tsx).
 */
export async function diagramExported(): Promise<void> {
  const state = await settledHarness();
  const id = "diagram-flow";
  state.select([id]);
  await rightClickOnCanvas(state.canvas, expectDefined(state.blockOnScreen(id), "the flowchart"));
  await waitUntil(menuOpen, "the right-click menu");
  const rowsOf = (
    panel: HTMLElement | undefined,
  ) => [...(panel?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
  const exportRow = expectDefined(
    rowsOf(menuPanels()[0]).find((row) => (row.textContent ?? "").trim() === "Export"),
    "the Export row",
  );
  exportRow.click();
  await waitUntil(() => menuPanels().length === 2, "the Export submenu");
  const labels = rowsOf(menuPanels()[1]).map((row) => (row.textContent ?? "").trim());
  for (const label of ["Export as SVG", "Export as PNG", "Export Mermaid source"]) {
    expectTrue(labels.some((text) => text.startsWith(label)), `${label} offered`);
  }
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * A selected diagram's bar offers Edit source, Export and Fold before the shared Align, Group and
 * Lock (#1905); Fold runs one command and folds it to its summary strip, which names the type and
 * draws no picture.
 */
export async function diagramBarOffered(): Promise<void> {
  const state = await settledHarness();
  const id = "diagram-flow";
  await selectAndSeeToolbar(state, id);
  const controls = toolbarControls();
  const wanted = ["edit-source.edit-source", "mermaid-export.mermaid-export", "collapse.collapse"];
  for (const control of wanted) expectTrue(controls.includes(control), `${control} offered`);
  expectTrue(
    controls.indexOf("collapse.collapse") < controls.indexOf("lock.lock"),
    "Fold before Lock",
  );
  toolbarControl("collapse.collapse").click();
  await waitUntil(() => cards("folded").length === 1, "the diagram folded to its strip");
  const strip = expectDefined(cards("folded")[0], "the folded card");
  expectEqual(strip.querySelector("img"), null, "no picture in the strip");
  expectTrue((strip.textContent ?? "").trim() !== "", "the type of diagram said");
}

/**
 * The rows of the open flyout, by their ids.
 */
function flyoutRows(): Map<string, HTMLElement> {
  const items = openFlyout()?.querySelectorAll<HTMLElement>("[data-flyout-item]") ?? [];
  return new Map([...items].map((item) => [item.dataset["id"] ?? "", item]));
}

/**
 * The Mermaid diagram's flyout lists the eight starters; Sequence chosen and a click on the empty
 * board places a sequence diagram holding that starter's source, and the slot shows Sequence
 * (#1905, ADR-0466).
 */
export async function startersPlaceTheirSource(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await pinOnRail("mermaid");
  railButton("mermaid").click();
  await waitUntil(() => flyoutRows().size === 8, "the eight starters");
  const labels = [...flyoutRows().values()].map((row) => (row.textContent ?? "").trim());
  expectTrue(labels[0]?.startsWith("Flowchart") === true, "Flowchart first");
  expectTrue(labels[7]?.startsWith("Timeline") === true, "Timeline last");
  expectDefined(flyoutRows().get("sequence"), "the Sequence row").click();
  const before = new Set(state.blocks().map((block) => block.id));
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(() => state.blocks().length === before.size + 1, "the diagram added");
  const added = expectDefined(state.blocks().find((block) => !before.has(block.id)), "it");
  expectEqual(added.kind, "mermaid", "a diagram");
  expectTrue(added.text.startsWith("sequenceDiagram"), "holding the sequence starter");
  expectEqual(railButton("mermaid").getAttribute("aria-label"), "Sequence", "the slot shows it");
}
