/**
 * @module
 * A test plugin's block view built from the kit's content loading parts alone (#1719, ADR-0434):
 * its body is a `ContentSwap` over a `Skeleton` drawn from the block's index fields, and its read
 * states are the kit's `Placeholder`. Its kind names and sums up a block from the index fields, so
 * the board's mirror names a pointed block before its content loads. Hostile: script-shaped,
 * direction-overriding and oversized words from a kind, prototype names, a kind that gives none.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { MotionPolicy } from "@notorious/ui/motion";
import { ContentSwap, Placeholder, type PlaceholderState, Skeleton } from "@notorious/ui/react";
import {
  accessibleNameOf,
  accessibleSummaryOf,
  type AccessibleWords,
  MIRROR_TEXT,
  mirrorOf,
} from "../src/boardMirror.ts";

/**
 * A pointed table block as the index holds it: its box, its title and its row count, and no
 * content.
 */
function pointed(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "table",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip budget",
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The test plugin's words for a block, from its index fields.
 */
const TEST_WORDS: AccessibleWords = (kind) =>
  kind === "table"
    ? {
      accessibleName: (block) => block.title ?? "",
      accessibleSummary: () => "Table, 12 rows",
    }
    : undefined;

/**
 * The test plugin's body: the kit's parts only, the skeleton from the index's row count.
 */
function TestBody(
  props: { readonly block: SceneBlock; readonly rows: number; readonly loaded: boolean },
) {
  const { block } = props;
  return (
    <ContentSwap
      ready={props.loaded}
      width={block.w}
      height={block.h}
      motion={new MotionPolicy({ query: null, root: null })}
      skeleton={<Skeleton shape="rows" width={block.w} height={block.h} count={props.rows} />}
    >
      <table>
        <tbody>
          <tr>
            <td>Flights</td>
          </tr>
        </tbody>
      </table>
    </ContentSwap>
  );
}

/**
 * The test plugin's read state card, in the block's box.
 */
function TestReadState(props: { readonly block: SceneBlock; readonly state: PlaceholderState }) {
  return (
    <Placeholder
      state={props.state}
      title="Coming in a later release: Tables"
      description="This table comes from a feature that is not released yet. It is kept as it is"
      width={props.block.w}
      height={props.block.h}
      action={{ label: "Open Labs", run: () => {} }}
    />
  );
}

Deno.test("content kit view: a pointed block draws its skeleton in its stored box", () => {
  const html = renderToStaticMarkup(
    <TestBody block={pointed({ id: "t" })} rows={12} loaded={false} />,
  );
  assertStringIncludes(html, "width:320px;height:240px");
  assertStringIncludes(html, `data-skeleton="rows"`);
  assert(!html.includes("Flights"));
});

Deno.test("content kit view: the content is drawn into the same box", () => {
  const html = renderToStaticMarkup(<TestBody block={pointed({ id: "t" })} rows={12} loaded />);
  assertStringIncludes(html, "width:320px;height:240px");
  assertStringIncludes(html, "Flights");
});

Deno.test("content kit view: an Unreleased block's card never offers Open Labs", () => {
  const html = renderToStaticMarkup(
    <TestReadState block={pointed({ id: "t" })} state="unreleased" />,
  );
  assertStringIncludes(html, "Coming in a later release: Tables");
  assert(!html.includes("Open Labs"));
});

Deno.test("content kit view: the mirror names and sums up a block before its content loads", () => {
  const mirror = mirrorOf([pointed({ id: "t" })], ["t"], TEST_WORDS);
  // Noun, name, then the kind's summary, as every kind reads (#1888); the stand-in summary starts
  // with the noun, which is not said twice.
  assertEquals(mirror.entries[0]?.name, "Table, Trip budget, 12 rows");
  assertEquals(mirror.entries[0]?.description, "1 of 1 on the board");
  assertEquals(mirror.active, mirror.entries[0]?.domId);
});

Deno.test("content kit view: a kind that gives no words is named as before", () => {
  const silent: AccessibleWords = () => ({ accessibleName: () => "", accessibleSummary: () => "" });
  const block = pointed({ id: "t", title: "", text: "First line\nsecond" });
  assertEquals(accessibleNameOf(block, silent), "First line");
  assertEquals(accessibleSummaryOf(block, silent), "");
  assertEquals(accessibleNameOf(block, () => undefined), "First line");
});

Deno.test("content kit view: a kind's words are cleaned and cut as every mirrored text is", () => {
  const hostile: AccessibleWords = () => ({
    accessibleName: () => "‮evil‬<script>alert(1)</script>",
    accessibleSummary: () => "x".repeat(100_000),
  });
  const block = pointed({ id: "t" });
  const name = accessibleNameOf(block, hostile);
  assert(!name.includes("‮"));
  assertEquals(name, "evil<script>alert(1)</script>");
  assert([...accessibleSummaryOf(block, hostile)].length <= MIRROR_TEXT);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(accessibleNameOf(pointed({ id: "p", kind: word, title: "Kept" })), "Kept");
  }
});
