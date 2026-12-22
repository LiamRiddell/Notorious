/// <reference lib="dom" />
/**
 * @module
 *
 * How the harness edits for the board: the kind instances, the edit controller's wiring, the line labels and the sink that carries instances to the scene.
 */
import { messageText } from "../../../packages/app/src/boardMessage.ts";
import { type BoardScene, type SceneBlock } from "@notorious/canvas";
import { labelsOf } from "@notorious/model/blocks";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { KindInstances } from "../../../packages/app/src/blocks/kindInstances.ts";
import { composeBoardEditing } from "../../../packages/app/src/editing/composeBoardEditing.ts";
import type { CanvasInsets } from "../../../packages/app/src/canvasInsets.ts";
import { lineLabelTarget, placeCaret } from "../../../packages/app/src/editing/lineLabels.ts";
import { makeLabelEdits } from "../../../packages/app/src/plugins/pageComposition.ts";
import type { LabelEdits } from "../../../packages/app/src/plugins/linesPart.ts";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import { AltTextEdit } from "../../../packages/app/src/editing/altTextEdit.ts";
import type { KeptSendHost } from "../../../packages/app/src/editing/keptSend.ts";
import { enterRequest } from "../../../packages/app/src/editing/entryRequests.ts";
import { callInput } from "../../../packages/app/src/edits.ts";
import "../pluginComposition.ts";
import { useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import type { FakeBoard } from "../fakeBoard/fakeBoard.ts";
import type { SceneSink } from "../fakeBoard/fakeBoardTypes.ts";

/**
 * What the harness's rail layout keeps, in place of the page's storage.
 */
export const layoutKept = new Map<string, string>();

/**
 * The kind instances of a harness's scene, which run commands on its fake board and open edits
 * through it.
 */
export function kindInstancesFor(
  scene: BoardScene,
  fake: FakeBoard,
): KindInstances {
  return new KindInstances({
    selection: () => scene.selection,
    block: (id) => scene.block(id),
    run: (command, input) =>
      Promise.resolve(
        fake.run([{ command, input: callInput(input) }]),
      ),
    edit: (id, request) => fake.edit(id, request),
    lockedBy: (id) => scene.lockedBy(id),
    // A group's bar is its members' bar, which reads them through the scene (#1794).
    members: (id) => scene.membersOf(id),
    say: (message) => fake.say(messageText(message)),
    later: (callback) => {
      const frame = requestAnimationFrame(callback);
      return () => cancelAnimationFrame(frame);
    },
  });
}

/**
 * The edit controller of a harness's scene, made by the same function the app's board
 * controller calls, running its changes on the fake board, its zoom to read clear of `insets`.
 */
export function editingFor(
  scene: BoardScene,
  fake: FakeBoard,
  instances: KindInstances,
  focusBoard: () => void,
  insets: CanvasInsets,
): EditController {
  const edits = composeBoardEditing({
    scene: () => scene,
    insets,
    instances,
    run: (calls, group) => Promise.resolve(fake.runGroup(calls, group)),
    select: (ids) => fake.select(ids),
    say: (message, action) => fake.say(messageText(message), action),
    focusBoard,
    seq: () => fake.seq,
    lease: (id, phase) => fake.lease(id, phase),
    breakLock: (id) => fake.breakLock(id),
    // Tab in a sticky (#205): the next sticky, selected and opened, as the app's controller does.
    addNext: (id, direction) => {
      const call = {
        command: "board.sticky.add_next",
        input: { from: id, direction },
      };
      const [created] = fake.runForCreated([call]) ?? [];
      if (created === undefined) return;
      fake.select([created]);
      // The person is typing, so the next sticky opens for typing at once, as the controller does.
      edits.enter({ item: "block", id: created }, enterRequest(scene.block(created)));
    },
    // Tab and Enter in a mind map node (#166): the child or sibling, opened, as the app does.
    addMapNode: (id, relation) => {
      const call = { command: `board.mindmap.${relation}`, input: { id } };
      const [created] = fake.runForCreated([call]) ?? [];
      const kind = created === undefined ? undefined : scene.block(created)?.kind;
      if (created === undefined || kind === undefined) return;
      fake.select([created]);
      edits.enter({ item: "block", id: created }, enterRequest(scene.block(created)));
    },
  });
  labelEditingFor(scene, fake, edits, focusBoard);
  altTextEditingFor(scene, fake);
  // An edit the scene, a key or a kind's row asks for opens through the controller.
  fake.onEdit = (id, request) => {
    edits.enter({ item: "block", id }, request ?? enterRequest(scene.block(id)));
  };
  return edits;
}

/**
 * The label edit of a harness's scene (#67), made as the app's board controller makes it, its
 * text sent to the fake board; one edit open at a time with the block edits.
 */
function labelEditingFor(
  scene: BoardScene,
  fake: FakeBoard,
  edits: EditController,
  focusBoard: () => void,
): LabelEdits {
  const labels = makeLabelEdits({
    ...keptSendsOn(fake),
    open: (connector, label, position) => scene.editLabel(connector, label, position),
    close: () => scene.endLabelEdit(),
    labels: (connector) => {
      const line = scene.connector(connector);
      return line === undefined ? undefined : labelsOf(line);
    },
    leaveBlockEdit: () => edits.leave("switch"),
    focusBoard,
    caret: (editor, at) => placeCaret(editor, at, (point) => scene.toScreen(point)),
    newLabelId: () => `l${Math.random().toString(36).slice(2, 12)}`,
  });
  fake.onEditLabel = (connector, label, position, at) =>
    void labels.enter(connector, label, position, at);
  fake.labelEdits = labels;
  // A block edit opening ends the label edit, as in the app.
  edits.subscribe(() => {
    if (edits.phase !== "idle") labels.leave("switch");
  });
  return labels;
}

/**
 * How a harness's label and alt text changes are kept until the fake board takes them (#1325,
 * #1327), as the app's board controller keeps them: run as one change answering the board's
 * answer, sent again later, said, and copied when offered back.
 */
function keptSendsOn(fake: FakeBoard): KeptSendHost {
  return {
    run: (calls) => Promise.resolve(fake.runGroup(calls, null)),
    later: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    say: (message, action) => fake.say(messageText(message), action),
    // A clipboard the page may not write to refuses with a DOMException; the copy is skipped.
    copy: (text) =>
      void navigator.clipboard?.writeText(text).catch((error: unknown) =>
        fallbackWhenExpected(error, undefined, DOMException)
      ),
    refusal: (outcome) => outcome.message,
  };
}

/**
 * The alt text edit of a harness's scene (#180, #1327), made as the app's board controller makes
 * it: the field the store names, its text sent to the fake board.
 */
function altTextEditingFor(scene: BoardScene, fake: FakeBoard): AltTextEdit {
  const altText = new AltTextEdit({
    ...keptSendsOn(fake),
    text: (block) => scene.block(block)?.text,
    show: (block) => useBoardStore.getState().setAltTextFor(block),
  });
  fake.altText = altText;
  return altText;
}

/**
 * The line label Enter or Add text opens on a harness's scene (#67).
 */
export function harnessLineLabel(
  scene: BoardScene,
  fake: FakeBoard,
  add: boolean,
): boolean {
  const target = lineLabelTarget(scene.connectorSelection, (id) => {
    const line = scene.connector(id);
    return line === undefined ? undefined : labelsOf(line);
  }, add);
  if (target === null || fake.labelEdits === null) return false;
  return fake.labelEdits.enter(target.connector, target.label, target.position);
}

/**
 * The sink the fake board answers through: the scene, with the kind instances and the edit told
 * of every selection and patch, as the app's controller tells them.
 */
export function sinkWithInstances(
  scene: BoardScene,
  instances: KindInstances,
  edits: () => EditController | null,
  decorate: (blocks: readonly SceneBlock[]) => readonly SceneBlock[] = (
    blocks,
  ) => blocks,
  lines?: (
    patch: Parameters<SceneSink["apply"]>[0],
    before: readonly string[],
  ) => void,
  tags?: (tags: NonNullable<Parameters<SceneSink["apply"]>[0]["tags"]>) => void,
): SceneSink {
  return {
    apply: (patch) => {
      const before = scene.connectorSelection;
      // Changed tags first, as the board controller takes them, so the blocks get their chips.
      if (patch.tags !== undefined) tags?.(patch.tags);
      // The board link cards carry what the vault knows of their boards, as in the app.
      scene.apply({ ...patch, blocks: decorate(patch.blocks) });
      instances.patched(patch);
      lines?.(patch, before);
      edits()?.patched(patch);
    },
    setSelection: (ids) => {
      scene.setSelection(ids);
      instances.selectionChanged();
    },
    clearPending: () => scene.clearPending(),
    settleInk: (recognized) => scene.settleInk(recognized),
  };
}
