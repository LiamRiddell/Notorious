/**
 * @module
 * The frames plugin's Frames panel (#104, ADR-0399): a drop, a drag of selected rows and Alt with
 * Up or Down reorder frames among their level (#139), a dragged row is never text, the rows drawn
 * past 200 frames and past 24 pictures, a frame's picture once painted, a row's click and menu,
 * its Copy link naming the frame and its menu closed for a frame removed while it is open (#1309),
 * and the panel drawn with none, three and many frames, docked only once the board hands it its
 * frames. Hostile: script-shaped names and addresses, and prototype words as frame ids.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { FrameRow, PageCall } from "@notorious/app/plugin";
import { COPY_LINK_INPUT } from "@notorious/commands";
import { draggedFrames, dropCall, stepCall } from "../src/frameRowMoves.ts";
import {
  FRAME_ROW_TYPE,
  frameMenu,
  FramePicture,
  FramesPanel,
  liveMenu,
  OpenFramesPanel,
  ROW_PITCH,
  rowClick,
  rowsInView,
  THUMBNAIL_ROW_PITCH,
  VIRTUAL_ROWS_FROM,
  VIRTUAL_THUMBNAILS_FROM,
} from "../src/framesPanel.tsx";

/**
 * A frame's row with its defaults filled in: on the board's level, named, its content shown.
 */
function row(fields: Partial<FrameRow> & Pick<FrameRow, "id">): FrameRow {
  return { name: fields.id, depth: 0, level: null, hidden: false, ...fields };
}

/**
 * Frames a to c on the board and a1, a2 inside a, as the panel lists them.
 */
function orderRows(): FrameRow[] {
  return [
    row({ id: "a" }),
    row({ id: "a1", depth: 1, level: "a" }),
    row({ id: "a2", depth: 1, level: "a" }),
    row({ id: "b" }),
    row({ id: "c" }),
  ];
}

Deno.test("frames panel: a drop reorders the dragged frames beside the row under it (#139)", () => {
  const rows = orderRows();
  // The third frame of the board dropped above the first.
  assertEquals(dropCall(rows, ["c"], "a", "before"), {
    command: "board.frame.reorder",
    input: { ids: ["c"], frame: "a", place: "before" },
  });
  // A drop on a dragged row, on another level, or with nothing dragged does nothing.
  assertEquals(dropCall(rows, ["c", "b"], "b", "after"), null);
  assertEquals(dropCall(rows, ["a1"], "b", "before"), null);
  assertEquals(dropCall(rows, [], "b", "before"), null);
  assertEquals(dropCall(rows, ["c"], "gone", "before"), null);
});

Deno.test("frames panel: a dragged row carries a type of its own, never text", () => {
  // The board makes a note of dropped text; the row's type is no text type.
  assertEquals(FRAME_ROW_TYPE, "application/x-notorious-frame-row");
  assertFalse(FRAME_ROW_TYPE.includes("text/"));
});

Deno.test("frames panel: dragging a selected row takes every selected frame of its level", () => {
  const rows = orderRows();
  // Not selected: the row alone.
  assertEquals(draggedFrames(rows, "c", new Set(["a", "b"])), ["c"]);
  // Selected: the selected frames of its level, in the panel's order; a1 is on another level.
  assertEquals(draggedFrames(rows, "c", new Set(["c", "a", "a1"])), ["a", "c"]);
  assertEquals(draggedFrames(rows, "gone", new Set()), []);
});

Deno.test("frames panel: Alt with Up or Down moves a frame one place among its level", () => {
  const rows = orderRows();
  assertEquals(stepCall(rows, "b", -1), {
    command: "board.frame.reorder",
    input: { ids: ["b"], frame: "a", place: "before" },
  });
  assertEquals(stepCall(rows, "a2", -1)?.input, { ids: ["a2"], frame: "a1", place: "before" });
  assertEquals(stepCall(rows, "b", 1)?.input, { ids: ["b"], frame: "c", place: "after" });
  // At either end of its level, nothing.
  assertEquals(stepCall(rows, "a", -1), null);
  assertEquals(stepCall(rows, "a2", 1), null);
  assertEquals(stepCall(rows, "gone", 1), null);
});

Deno.test("frames panel: the Thumbnails view draws rows in view past 24, at their own pitch", () => {
  // Ten frames are drawn whole; 500 only round the view, each row a picture high.
  assertEquals(rowsInView(10, 0, 600, THUMBNAIL_ROW_PITCH, VIRTUAL_THUMBNAILS_FROM), {
    first: 0,
    last: 10,
  });
  const many = rowsInView(500, THUMBNAIL_ROW_PITCH * 100, 600, THUMBNAIL_ROW_PITCH, 24);
  assertEquals(many.first, 100 - 8);
  assert(many.last - many.first < 30, `${many.last - many.first} rows drawn`);
  assert(THUMBNAIL_ROW_PITCH > ROW_PITCH);
});

Deno.test("frames panel: a frame's picture shows once painted, its icon until then", () => {
  const painting = renderToStaticMarkup(<FramePicture url="" onClick={() => {}} />);
  assertStringIncludes(painting, 'data-frame-picture="painting"');
  assertFalse(painting.includes("<img"));
  const ready = renderToStaticMarkup(<FramePicture url="blob:1" onClick={() => {}} />);
  assertStringIncludes(ready, 'data-frame-picture="ready"');
  assertStringIncludes(ready, 'src="blob:1"');
  // Script-shaped text in an address is only ever an attribute, escaped.
  const script = 'blob:1" onerror="alert(1)';
  const hostile = renderToStaticMarkup(<FramePicture url={script} onClick={() => {}} />);
  assertFalse(hostile.includes('onerror="alert'));
});

Deno.test("frames panel: past 200 frames only the rows in view are drawn", () => {
  assertEquals(rowsInView(150, 5_000, 600), { first: 0, last: 150 });
  const many = rowsInView(1_000, 100 * ROW_PITCH, 10 * ROW_PITCH);
  assertEquals(many, { first: 92, last: 118 });
  assertEquals(rowsInView(1_000, Number.NaN, -1).first, 0);
  assert(rowsInView(1_000, 1e12, 600).last <= 1_000);
  assert(VIRTUAL_ROWS_FROM === 200);
});

Deno.test("frames panel: a click goes to the frame; Ctrl or Shift adds or takes it out", () => {
  const week = row({ id: "f1", name: "Week one" });
  const none = { ctrlKey: false, metaKey: false, shiftKey: false };
  assertEquals(rowClick(week, false, none), { command: "app.frame.show", input: { frame: "f1" } });
  assertEquals(rowClick(week, false, { ...none, ctrlKey: true }).command, "board.selection.add");
  assertEquals(rowClick(week, true, { ...none, shiftKey: true }).command, "board.selection.remove");
  assertEquals(rowClick(week, true, { ...none, metaKey: true }).command, "board.selection.remove");
});

Deno.test("frames panel: a row's menu hides, adds after, exports, links and deletes, each a command", () => {
  const calls: PageCall[] = [];
  const run = (call: PageCall) => void calls.push(call);
  const shown = frameMenu(row({ id: "f1", name: "A" }), run);
  const hidden = frameMenu(row({ id: "f1", name: "A", hidden: true }), run);
  assertEquals(shown.map((entry) => entry.label), [
    "Hide content",
    "Add frame after",
    "Export as image",
    "Copy link",
    "",
    "Delete",
  ]);
  assertEquals(shown[3]?.icon, "link");
  assertEquals(hidden[0]?.label, "Show content");
  for (const entry of [...shown, hidden[0]]) entry?.run?.();
  assertEquals(calls.map((call) => call.command), [
    "board.frame.hide",
    "app.frame.add_after",
    "app.export.open",
    "app.selection.copy_link",
    "board.block.remove",
    "board.frame.show",
  ]);
  assertEquals(calls[2]?.input, { format: "png", blocks: ["f1"] });
  // Copy link names the frame, so the selection and the view are not what it reads.
  assertEquals(COPY_LINK_INPUT.read(calls[3]?.input, "input").ids, ["f1"]);
  assertEquals(calls[4]?.input, { id: "f1", contents: true });
});

Deno.test("frames panel: a frame removed while its menu is open closes it", async () => {
  const menu = { row: row({ id: "f2" }), anchor: "More" };
  assertEquals(liveMenu(menu, []), null);
  // The menu stays for a frame still listed, and closes once its row has left the list.
  assertEquals(liveMenu(menu, [{ id: "f1" }, { id: "f2" }]), menu);
  assertEquals(liveMenu(menu, [{ id: "f1" }]), null);
  assertEquals(liveMenu(null, [{ id: "f1" }]), null);
  // A frame named like a prototype word is matched by id alone.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(liveMenu({ row: { id: word } }, [{ id: "f1" }]), null, word);
    }
  });
});

/**
 * The open panel drawn on its own for `rows`.
 */
function drawn(rows: readonly FrameRow[]): string {
  return renderToStaticMarkup(
    <OpenFramesPanel
      insets={null}
      surface={{ current: null }}
      run={() => {}}
      source={{ frames: () => rows }}
      revision={0}
    />,
  );
}

Deno.test("frames panel: no frames, three nested and hidden, and 500 drawn in part", () => {
  const none = drawn([]);
  assertStringIncludes(none, "No frames yet");
  // The empty state's words and its one action, Add a frame (§4.12, #1718).
  assertStringIncludes(none, "nui-empty-state");
  assertStringIncludes(none, "Frames group blocks and become slides.");
  assertStringIncludes(none, "Add a frame");
  const three = drawn([
    row({ id: "a", name: "Plan" }),
    row({ id: "b", name: "<script>alert(1)</script>", depth: 1, level: "a" }),
    row({ id: "c", name: "Later", hidden: true }),
  ]);
  assertStringIncludes(three, 'data-frame-count="3"');
  assertStringIncludes(three, "&lt;script&gt;");
  assertStringIncludes(three, "Content hidden");
  const many = drawn(Array.from({ length: 500 }, (_unused, index) => row({ id: `f${index}` })));
  assertStringIncludes(many, 'data-frame-count="500"');
  assert((many.match(/data-frame-row=/g) ?? []).length < 60, "only the rows in view drawn");
});

Deno.test("frames panel: docked, it draws nothing while closed or before the board is open", () => {
  const docked = (frames: { frames(): readonly FrameRow[] } | null) =>
    renderToStaticMarkup(
      <FramesPanel
        insets={null}
        surface={{ current: null }}
        run={() => {}}
        layerOf={() => ""}
        frames={frames}
        framesRevision={0}
      />,
    );
  // A board opens with the panel closed, and before it is open it hands the panel no frames; the
  // open panel over the frames it is handed is drawn above.
  assertEquals(docked({ frames: () => [row({ id: "f1" })] }), "");
  assertEquals(docked(null), "");
});

Deno.test("frames panel: a drop one place away and Alt with Up or Down run the same call (#3436)", () => {
  const rows = orderRows();
  // Row c dropped above b is the call Alt with Up on c runs; b dropped below c is Alt with Down on b.
  assertEquals(dropCall(rows, ["c"], "b", "before"), stepCall(rows, "c", -1));
  assertEquals(dropCall(rows, ["b"], "c", "after"), stepCall(rows, "b", 1));
  // Inside a frame, the same among its own level.
  assertEquals(dropCall(rows, ["a2"], "a1", "before"), stepCall(rows, "a2", -1));
});

Deno.test("frames panel: a drop on the dragged row, a row removed mid-drag and the ends run nothing (#3436)", () => {
  const rows = orderRows();
  assertEquals(dropCall(rows, ["b"], "b", "before"), null);
  assertEquals(dropCall(rows, ["b"], "gone", "after"), null);
  assertEquals(dropCall(rows, ["gone"], "b", "after"), null);
  assertEquals(stepCall(rows, "a", -1), null);
  assertEquals(stepCall(rows, "c", 1), null);
  assertEquals(stepCall(rows, "gone", 1), null);
});

Deno.test("frames panel: a list of 1,000 frames answers a drop at once, names kept as text (#3436)", () => {
  const rows = Array.from({ length: 1000 }, (_, at) => row({ id: `f${at}`, name: `<b>${at}</b>` }));
  const started = performance.now();
  const call = dropCall(rows, ["f999"], "f0", "before");
  assertEquals(call?.input, { ids: ["f999"], frame: "f0", place: "before" });
  assertFasterThan(performance.now() - started, 50, "the time limit");
});
