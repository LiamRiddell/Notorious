/**
 * @module
 * A pointed block's body (#1670): its skeleton from the derived summary in its stored box, its
 * content in the same box once it arrives, and the Unreadable card when the load failed. Hostile:
 * a flooded summary, a box that is not a number, script-shaped content.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { renderToStaticMarkup } from "react-dom/server";
import { PointedContent, type SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { InvalidOperationError, IOError, type NotoriousError } from "@notorious/validation/errors";
import { placeholderCommand, PointedBody } from "../src/blocks/shared/pointedBody.tsx";
import { WithMessages } from "../src/withMessages.tsx";
import { CardActionsContext } from "../src/blocks/shared/cardActions.ts";

/**
 * A pointed table block, 320 by 240, as the index holds it.
 */
function table(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip budget",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A holder whose one load answers `answer`, or fails, once a frame has asked for it.
 */
async function holder(
  answer: string | null,
  failure: NotoriousError = new IOError({ message: "the vault moved" }),
): Promise<PointedContent<string>> {
  const content = new PointedContent<string>({
    timers: { after: () => () => {} },
    load: () => answer === null ? Promise.reject(failure) : Promise.resolve(answer),
  });
  content.frame({ x: 0, y: 0, w: 1000, h: 1000 }, 1, 1, [
    { id: "t", x: 0, y: 0, w: 320, h: 240, selected: false, editing: false, pinned: false },
  ]);
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  return content;
}

/**
 * The body drawn to markup.
 */
function draw(content: PointedContent<string>, block = table(), count = 12): string {
  return renderToStaticMarkup(
    <WithMessages slice="blockViews">
      <PointedBody
        block={block}
        content={content}
        summary={{ shape: "rows", count }}
        render={(value) => <p>{value}</p>}
      />
    </WithMessages>,
  );
}

Deno.test("pointed body: before its content loads, its skeleton in its stored box", () => {
  const content = new PointedContent<string>({ load: () => new Promise(() => {}) });
  const html = draw(content);
  assertStringIncludes(html, `data-skeleton="rows"`);
  assertStringIncludes(html, "width:320px;height:240px");
  assertStringIncludes(html, `aria-busy="true"`);
});

Deno.test("pointed body: its content is drawn into the same box", async () => {
  const html = draw(await holder("Flights"));
  assertStringIncludes(html, "Flights");
  assertStringIncludes(html, "width:320px;height:240px");
});

Deno.test("pointed body: a failed load is the Unreadable card in the box", async () => {
  const html = draw(await holder(null));
  assertStringIncludes(html, `data-placeholder-state="unreadable"`);
  assertStringIncludes(html, "width:320px;height:240px");
});

Deno.test("pointed body: a flooded summary and a hostile box stay inside the block", async () => {
  const content = new PointedContent<string>({ load: () => new Promise(() => {}) });
  const flooded = draw(content, table(), 1e9);
  assert((flooded.match(/<span/g) ?? []).length <= 400);
  const broken = draw(content, table({ w: Number.NaN, h: Infinity }));
  assertStringIncludes(broken, "width:0;height:0");
  const script = draw(await holder("<script>alert(1)</script>"));
  assert(!script.includes("<script>"));
});

Deno.test("pointed body: content not synced here yet is the Arriving card, offering nothing", async () => {
  const arriving = new InvalidOperationError({ code: "content.arriving", message: "not synced" });
  const html = draw(await holder(null, arriving));
  assertStringIncludes(html, `data-placeholder-state="arriving"`);
  assertStringIncludes(html, "Arriving from another device");
  assertStringIncludes(html, "width:320px;height:240px");
  assert(!html.includes("<button"), "an Arriving block waits on its own");
});

Deno.test("pointed body: content newer than this build asks for the update, and Update gets it", async () => {
  const newer = new InvalidOperationError({ code: "content.update-required", message: "newer" });
  const content = await holder(null, newer);
  const ran: string[] = [];
  const html = renderToStaticMarkup(
    <CardActionsContext.Provider
      value={{
        run: (command) => ran.push(command),
        runApp: (command) => ran.push(command),
        naming: null,
      }}
    >
      <WithMessages slice="blockViews">
        <PointedBody
          block={table()}
          content={content}
          summary={{ shape: "rows", count: 3 }}
          render={(value) => <p>{value}</p>}
        />
      </WithMessages>
    </CardActionsContext.Provider>,
  );
  assertStringIncludes(html, `data-placeholder-state="updateRequired"`);
  assertStringIncludes(html, "Update Notorious to work with");
  assertStringIncludes(html, ">Update<");
  assertStringIncludes(html, "width:320px;height:240px");
  // The content itself is never drawn under the update words.
  assert(!html.includes("<p>"));
});

/**
 * The body drawn with the settings words as well, so a plugin is named by its display name.
 */
function drawNamed(content: PointedContent<string>, block = table()): string {
  return renderToStaticMarkup(
    <WithMessages slice="settings">
      <WithMessages slice="blockViews">
        <PointedBody
          block={block}
          content={content}
          summary={{ shape: "rows", count: 3 }}
          render={(value) => <p>{value}</p>}
        />
      </WithMessages>
    </WithMessages>,
  );
}

Deno.test("pointed body: content in the trash is the Trashed card in the box, offering Restore", async () => {
  const trashed = new InvalidOperationError({ code: "content.trashed", message: "in the trash" });
  const html = draw(await holder(null, trashed), table({ content: { asset: "A".repeat(26) } }));
  assertStringIncludes(html, `data-placeholder-state="trashed"`);
  assertStringIncludes(html, "This is in the trash");
  assertStringIncludes(html, ">Restore<");
  assertStringIncludes(html, "width:320px;height:240px");
  assertFalse(html.includes("<p>"), "the content is never drawn from the trash");
  // A block with no pointer has nothing to restore, so offers nothing.
  assertFalse(draw(await holder(null, trashed)).includes("<button"));
});

Deno.test("pointed body: a plugin that is off is Plugin off with Open Labs, named when its words are in", async () => {
  const off = new InvalidOperationError({ code: "content.plugin-off", message: "off" });
  // A kind no plugin owns names nothing, whether or not Labs' words are in (they are, once any
  // earlier draw has loaded them).
  const unnamed = draw(await holder(null, off), table({ kind: "nobodysKind" }));
  assertStringIncludes(unnamed, `data-placeholder-state="pluginOff"`);
  assertStringIncludes(unnamed, "The plugin that shows this is turned off");
  assertStringIncludes(unnamed, ">Open Labs<");
  const named = drawNamed(await holder(null, off));
  assertStringIncludes(named, "Tables is turned off");
  assertStringIncludes(named, "width:320px;height:240px");
});

Deno.test("pointed body: a plugin held back until its release is Unreleased, offering nothing", async () => {
  const held = new InvalidOperationError({ code: "content.unreleased", message: "held" });
  const named = drawNamed(await holder(null, held));
  assertStringIncludes(named, `data-placeholder-state="unreleased"`);
  assertStringIncludes(named, "Coming in a later release: Tables");
  assertFalse(named.includes("<button"), "nothing turns an unreleased plugin on");
  assertStringIncludes(
    draw(await holder(null, held), table({ kind: "nobodysKind" })),
    "not released yet",
  );
});

Deno.test("pointed body: a type of a newer version is Newer, naming no plugin and offering nothing", async () => {
  const newer = new InvalidOperationError({ code: "content.newer", message: "newer" });
  const html = drawNamed(await holder(null, newer));
  assertStringIncludes(html, `data-placeholder-state="newer"`);
  assertStringIncludes(html, "Made in a newer version of Notorious");
  assertFalse(html.includes("<button"));
});

Deno.test("pointed body: a hostile kind says no plugin of its own, and an unknown code is Unreadable", async () => {
  const off = new InvalidOperationError({ code: "content.plugin-off", message: "off" });
  const kinds = [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "\u202eevil", "x".repeat(500)];
  for (const kind of kinds) {
    const html = drawNamed(await holder(null, off), table({ kind }));
    assertStringIncludes(html, "The plugin that shows this is turned off");
    assertFalse(html.includes("<script>"), kind);
    assertFalse(html.includes("x".repeat(20)), "a kind's text is never said");
  }
  // The code decides, never the message: an error that only says it is a state is Unreadable.
  for (const message of ["content.trashed", "content.plugin-off", "newer"]) {
    const odd = new InvalidOperationError({ code: "content.unreadable", message });
    assertStringIncludes(draw(await holder(null, odd)), `data-placeholder-state="unreadable"`);
  }
});

Deno.test("pointed body: Restore and Update run the person's own core commands, and Restore only on its own document", () => {
  const asset = "A".repeat(26);
  assertEquals(placeholderCommand("restore", table({ content: { asset } })), {
    command: "vault.asset.restore",
    input: { assets: [asset] },
  });
  assertEquals(placeholderCommand("restore", table()), null);
  assertEquals(placeholderCommand("update", table()), {
    command: "app.update.install",
    input: {},
  });
});

/**
 * The styles of every `data-content-swap` box in `html`, the box nothing around a block may see
 * change.
 */
function swapBoxes(html: string): string[] {
  return [...html.matchAll(/data-content-swap="[a-z]+"[^>]*style="([^"]*)"/g)].map((found) =>
    found[1] ?? ""
  );
}

Deno.test("pointed body: a document with far more rows than its summary said lands in the same box, with no jump", async () => {
  const draws = (content: PointedContent<string>) =>
    renderToStaticMarkup(
      <WithMessages slice="blockViews">
        <PointedBody
          block={table()}
          content={content}
          summary={{ shape: "rows", count: 3 }}
          render={(value) => (
            <ol>
              {Array.from({ length: 5_000 }, (_unused, row) => <li key={row}>{value} {row}</li>)}
            </ol>
          )}
        />
      </WithMessages>,
    );
  const before = swapBoxes(
    draws(new PointedContent<string>({ load: () => new Promise(() => {}) })),
  );
  const after = swapBoxes(draws(await holder("row")));
  assertEquals(before.length, 1);
  assertEquals(after, before, "the box is the stored one before and after the document lands");
  assertStringIncludes(after[0] ?? "", "width:320px;height:240px");
  // The box clips what does not fit, so 5,000 rows add nothing to the block's height.
  assertStringIncludes(draws(await holder("row")), "overflow-hidden");
});
