/**
 * @module
 * The Info submenu (#227, ADR-0226): one block says who made it and who last changed it, each
 * with the time in UTC, and Copy id; several blocks say how many of each kind and Copy ids; a block
 * written before stamps says Unknown; names that hide or direct text are cleaned; a time past the
 * last date a clock holds reads as unknown; Info closes the selection's menu, locked selections
 * keep it, and Copy id writes the ids one to a line, saying so, or says why not.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  copyBlockIds,
  type CopyIdsHost,
  IDS_COPIED,
  IDS_UNWRITTEN,
  SELECT_TO_COPY_ID,
} from "../src/blockLinks.ts";
import {
  DETAILS_ID,
  detailsMenuRow,
  kindsLine,
  stampTime,
  unknownTime,
} from "../src/blocks/detailRows.ts";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import type { MenuRow } from "../src/blocks/shared/contract.ts";

/**
 * A block of `kind` with the stamps given.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The labels and dimmed lines of a submenu's rows.
 */
function lines(row: MenuRow | null): (string | undefined)[][] {
  assert(row !== null && "items" in row.does);
  return row.does.items.map((item) => [item.label, item.disabled]);
}

const ANA = { kind: "person", name: "Ana", at: Date.UTC(2026, 9, 16, 3, 13, 59) } as const;
const SCOUT = { kind: "agent", name: "Scout", at: Date.UTC(2026, 0, 2, 23, 5) } as const;

Deno.test("info: one block names who made it and who last changed it, with the time", () => {
  const row = detailsMenuRow([block("a", "sticky", { created: ANA, edited: SCOUT })]);
  assertEquals(lines(row), [
    ["Created by Ana", "2026-10-16 03:13 UTC"],
    ["Last edited by Agent: Scout", "2026-01-02 23:05 UTC"],
    ["Copy id", undefined],
  ]);
});

Deno.test("info: a block written before stamps says Unknown", () => {
  assertEquals(lines(detailsMenuRow([block("a", "note")])), [
    ["Created by Unknown", unknownTime()],
    ["Last edited by Unknown", unknownTime()],
    ["Copy id", undefined],
  ]);
});

Deno.test("info: several blocks say how many of each kind and copy every id", () => {
  const blocks = [block("a", "sticky"), block("b", "sticky"), block("c", "note")];
  const row = detailsMenuRow(blocks);
  assertEquals(lines(row), [["3 blocks", "Notes 1, Stickies 2"], ["Copy ids", undefined]]);
  assertEquals(kindsLine(blocks), "Notes 1, Stickies 2");
});

Deno.test("info: an empty selection has no Info", () => {
  assertEquals(detailsMenuRow([]), null);
});

Deno.test("info: a name that hides or directs text is cleaned, an empty one is Unknown", () => {
  const hostile = { kind: "person", name: "‮Ana​", at: 1 } as const;
  assertEquals(
    lines(detailsMenuRow([block("a", "sticky", { created: hostile })]))[0]?.[0],
    "Created by Ana",
  );
  const hidden = { kind: "person", name: "​‮", at: 1 } as const;
  assertEquals(
    lines(detailsMenuRow([block("a", "sticky", { created: hidden })]))[0]?.[0],
    "Created by Unknown",
  );
});

Deno.test("info: prototype names as a writer stay words", () => {
  for (const word of PROTOTYPE_WORDS) {
    const stamp = { kind: "person", name: word, at: 1 } as const;
    assertEquals(
      lines(detailsMenuRow([block("a", "sticky", { created: stamp })]))[0]?.[0],
      `Created by ${word}`,
    );
  }
  // A kind named like an inherited property counts as itself.
  assertEquals(
    kindsLine([block("a", "constructor"), block("b", "constructor")]).endsWith("2"),
    true,
  );
});

Deno.test("info: times are UTC to the minute, and a time past the last date is unknown", () => {
  assertEquals(stampTime(0), "1970-01-01 00:00 UTC");
  assertEquals(stampTime(Date.UTC(2024, 1, 29, 23, 59, 59, 999)), "2024-02-29 23:59 UTC");
  assertEquals(stampTime(Date.UTC(9999, 11, 31, 23, 59)), "9999-12-31 23:59 UTC");
  assertEquals(stampTime(Date.UTC(10000, 0, 1)), unknownTime());
  assertEquals(stampTime(8_640_000_000_000_000), unknownTime());
  assertEquals(stampTime(8_640_000_000_000_001), unknownTime());
  assertEquals(stampTime(Number.MAX_SAFE_INTEGER), unknownTime());
  assertEquals(stampTime(Number.NaN), unknownTime());
  assertEquals(stampTime(-1), "1969-12-31 23:59 UTC");
});

Deno.test("info: it closes the selection's menu, for a locked selection too", () => {
  const options = { lockedBy: () => undefined, covers: true };
  const open = selectionMenu([], [block("a", "sticky")], options);
  assertEquals(open.sections.at(-1)?.map((row) => row.id), [DETAILS_ID]);
  const locked = selectionMenu([], [block("a", "sticky", { locked: true })], options);
  assertEquals(locked.sections.at(-1)?.map((row) => row.id), [DETAILS_ID]);
});

Deno.test("info: another writer's hold leaves Info readable", () => {
  const held = selectionMenu([], [block("a", "sticky")], {
    lockedBy: () => "Scout",
    covers: true,
  });
  const details = held.sections.at(-1)?.[0];
  assertEquals(details?.id, DETAILS_ID);
  assertEquals(details?.disabled, undefined);
});

/**
 * A host for Copy id over `selection`, keeping what it wrote and said.
 */
function copier(selection: readonly string[], written = true) {
  const log: string[] = [];
  const host: CopyIdsHost = {
    selection,
    write: (text, html) => {
      log.push(`write ${JSON.stringify(text)} ${html}`);
      return Promise.resolve(written);
    },
    say: (message) => void log.push(`say ${message}`),
    notify: (message) => void log.push(`notify ${message}`),
  };
  return { host, log };
}

Deno.test("copy id: the ids one to a line, then says so", async () => {
  const { host, log } = copier(["a", "b"]);
  assert(copyBlockIds(host));
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(log, [`write "a\\nb" a<br>b`, `notify ${IDS_COPIED}`]);
});

Deno.test("copy id: nothing selected says to select, a refused clipboard says so", async () => {
  const none = copier([]);
  assertEquals(copyBlockIds(none.host), false);
  assertEquals(none.log, [`say ${SELECT_TO_COPY_ID}`]);
  const refused = copier(["a"], false);
  assert(copyBlockIds(refused.host));
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(refused.log.at(-1), `say ${IDS_UNWRITTEN}`);
});

Deno.test("copy id: ids that read as markup are escaped in the HTML only", async () => {
  const { host, log } = copier(["<b>&"]);
  copyBlockIds(host);
  await Promise.resolve();
  assertEquals(log[0], `write "<b>&" &lt;b&gt;&amp;`);
});
