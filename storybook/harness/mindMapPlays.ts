/// <reference lib="dom" />
/**
 * @module
 * Play steps for mind maps (#166): typing in a shape, Tab adds a child to its right joined by an
 * elbowed line and opens it; typing there and Enter adds a sibling below it, joined from the
 * same parent; Enter in a shape with no parent takes a new line instead. A root's four plus
 * circles each add a child on their side (#1902), one undo step each.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins, MIND_MAPS_FEATURE } from "../../packages/app/src/pagePlugins.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { clickOnCanvas, doubleClickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";

/**
 * The root of the mind map board.
 */
const ROOT = "map-root";

/**
 * Presses `key` in the node being typed in and answers the node it adds, opened for typing.
 */
async function addNode(
  state: Awaited<ReturnType<typeof settledHarness>>,
  from: string,
  key: "Tab" | "Enter",
): Promise<string> {
  const before = new Set(state.blocks().map((block) => block.id));
  await pressOn(await editorOf(from), key);
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    `the node ${key} adds`,
  );
  const made = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "new node",
  );
  const editor = await editorOf(made.id);
  expectTrue(
    document.activeElement === editor.contentDOM,
    "the keyboard in the new node",
  );
  return made.id;
}

/**
 * Types a tree without the mouse: "Launch", Tab, "Design", Enter, "Build", Escape. Leaves the root
 * with two children in a column to its right, each a copy of its shape joined by an elbowed line
 * from the root's right side, each holding what was typed in it.
 */
export async function typeAMindMap(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(ROOT), ROOT),
  );
  await editorOf(ROOT);
  // Tab from the root, type; Enter from the child, type; Escape.
  const child = await addNode(state, ROOT, "Tab");
  typeText(await editorOf(child), "Design");
  await letTypingSend();
  const sibling = await addNode(state, child, "Enter");
  typeText(await editorOf(sibling), "Build");
  await letTypingSend();
  await pressOn(await editorOf(sibling), "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
  // Both children copy the root's outline, in a column 80 to its right, 16 apart.
  const root = expectDefined(
    state.blocks().find((block) => block.id === ROOT),
    ROOT,
  );
  const nodes = [child, sibling].map((id) =>
    expectDefined(state.blocks().find((block) => block.id === id), id)
  );
  expectSameList(
    nodes.map((node) => `${node.kind} ${node.style.shape} ${node.x},${node.y} ${node.text}`),
    [
      `shape round_rectangle ${root.x + root.w + 80},${root.y} Design`,
      `shape round_rectangle ${root.x + root.w + 80},${root.y + root.h + 16} Build`,
    ],
    "the two children, in a column to the root's right",
  );
  // Each joined from the root's right side by an elbowed line.
  const lines = state.connectors().filter((line) => line.from === ROOT);
  expectSameList(
    lines.map((line) => `${line.to} ${line.fromAnchor} ${line.toAnchor} ${line.style?.shape}`),
    [`${child} right left elbowed`, `${sibling} right left elbowed`],
    "an elbowed line from the root to each child",
  );
}

/**
 * Enter in the root, a shape no line comes into, takes a new line: no block is added.
 */
export async function enterInARootTakesALine(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(ROOT), ROOT),
  );
  const editor = await editorOf(ROOT);
  editor.dispatch({ selection: { anchor: editor.state.doc.length } });
  await pressOn(editor, "Enter");
  typeText(editor, "Plan");
  await letTypingSend();
  await pressOn(editor, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
  expectSameList(
    state.blocks().map((block) => block.id),
    [ROOT],
    "no block added",
  );
  const root = expectDefined(
    state.blocks().find((block) => block.id === ROOT),
    ROOT,
  );
  expectSameList([root.text], ["Launch\nPlan"], "a new line in the root");
}

/**
 * The sides a root's plus circles stand on, in the order the scene lists them.
 */
const PLUS_SIDES = ["top", "right", "bottom", "left"] as const;

/**
 * Hovers the root pill and presses each of its four plus circles in turn (#1902): each adds a
 * child on its side, joined from that side to the child's facing side, opened for typing, and one
 * Ctrl+Z takes each away again.
 */
export async function plusCirclesGrowEachWay(): Promise<void> {
  const state = await settledHarness();
  const root = expectDefined(state.blockBounds(ROOT), ROOT);
  const middle = { x: root.x + root.w / 2, y: root.y + root.h / 2 };
  for (const [index, side] of PLUS_SIDES.entries()) {
    // Hover the root so its plus circles show, never its dots.
    await hoverOnCanvas(state.canvas, middle);
    await waitUntil(
      () => (state.overlay()?.mapPluses?.length ?? 0) === 4,
      "the root's plus circles",
    );
    expectSameList([state.overlay()?.dots?.length ?? 0], [0], "plus circles in place of the dots");
    const plus = expectDefined(state.overlay()?.mapPluses?.[index], `the ${side} plus`);
    const camera = state.camera();
    const at = { x: (plus.x - camera.x) * camera.zoom, y: (plus.y - camera.y) * camera.zoom };
    // Press the plus circle on this side; one child is added there.
    const before = new Set(state.blocks().map((block) => block.id));
    await hoverOnCanvas(state.canvas, at);
    await clickOnCanvas(state.canvas, at);
    await waitUntil(() => state.blocks().length === before.size + 1, `the ${side} child`);
    const child = expectDefined(state.blocks().find((block) => !before.has(block.id)), side);
    const line = expectDefined(state.connectors().find((each) => each.to === child.id), "line");
    expectSameList(
      [line.from, line.fromAnchor, `${child.style.mapRoot ?? false}`],
      [ROOT, side, "false"],
      `a child on the ${side}, no root itself`,
    );
    // Leave the child and take it away with one undo, so the next side starts clean.
    await pressOn(await editorOf(child.id), "Escape");
    await waitUntil(() => state.edit().phase === "idle", "the child at rest");
    await pressKey("z", { ctrlKey: true });
    await waitUntil(
      () => state.blocks().length === before.size,
      `one undo takes the ${side} child`,
    );
    await settledHarness();
  }
}

/**
 * A stored map's root while mind maps are held back for quality (ADR-0549): hovering it shows the
 * ordinary connection dots and no plus circle, and pressing a dot adds an ordinary connected block
 * (a block that is no map root, joined by a line), never a control that does nothing. The page is
 * put back afterwards.
 */
export async function heldMapRootShowsDotsNotPluses(): Promise<void> {
  const state = await settledHarness();
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [MIND_MAPS_FEATURE] },
  });
  try {
    const root = expectDefined(state.blockBounds(ROOT), ROOT);
    const middle = { x: root.x + root.w / 2, y: root.y + root.h / 2 };
    // Hover the root: its dots show, no plus circle does.
    await hoverOnCanvas(state.canvas, middle);
    await waitUntil(() => (state.overlay()?.dots?.length ?? 0) > 0, "the root's dots");
    expectSameList([state.overlay()?.mapPluses?.length ?? 0], [0], "no plus circle while held");
    // Press the first dot: one ordinary block is added, joined by a line.
    const dot = expectDefined(state.overlay()?.dots?.[0], "a dot");
    const camera = state.camera();
    const at = { x: (dot.x - camera.x) * camera.zoom, y: (dot.y - camera.y) * camera.zoom };
    const before = new Set(state.blocks().map((block) => block.id));
    await hoverOnCanvas(state.canvas, at);
    await clickOnCanvas(state.canvas, at);
    await waitUntil(() => state.blocks().length === before.size + 1, "an ordinary connected block");
    const added = expectDefined(state.blocks().find((block) => !before.has(block.id)), "added");
    expectTrue(state.connectors().some((line) => line.to === added.id), "joined by a line");
    expectTrue(added.style.mapRoot !== true, "it is no map root");
    // Leave the new block and the pointer away, so the picture is the board at rest.
    await pressKey("Escape");
    await hoverOnCanvas(state.canvas, { x: 40, y: 40 });
    await settledHarness();
  } finally {
    applyPagePlugins(undefined);
  }
}
