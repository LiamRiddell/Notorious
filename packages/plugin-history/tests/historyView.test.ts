/**
 * The History panel's model (#453): the lane graph's points, lanes per writer, branches and
 * merges, the cap on rows, point ids, and the banner words.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { createFormats } from "@notorious/i18n";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  historyPoints,
  indexOfPoint,
  laneAssignments,
  LAST_LANE,
  MAX_GRAPH_ROWS,
  pointId,
  viewingWords,
} from "../src/historyView.ts";
import type { TimelineChange } from "@notorious/app/plugin";
import { changedBlocks } from "./changedBlocks.ts";

const NOON = Date.UTC(2026, 9, 15, 12, 0, 0);
const person = { kind: "person", name: "Ada" } as const;
const agent = (name: string) => ({ kind: "agent", name }) as const;

/**
 * Whether `text` holds a control, zero-width or direction-changing character.
 */
function hasHidden(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x200b && code <= 0x200d) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
  });
}

function change(
  index: number,
  over: Partial<TimelineChange> = {},
): TimelineChange {
  return {
    index,
    time: NOON + index * 1_000,
    author: person,
    note: null,
    thread: null,
    counts: changedBlocks(1),
    ...over,
  };
}

Deno.test("history view: people share the main line and each agent gets a lane", () => {
  const lanes = laneAssignments([
    change(0),
    change(1, { author: agent("Research agent") }),
    change(2, { author: { kind: "person", name: "Grace" } }),
    change(3, { author: agent("Layout agent") }),
    change(4, { author: agent("Research agent") }),
  ]);
  assertEquals(lanes.get("person:Ada"), 0);
  assertEquals(lanes.get("person:Grace"), 0);
  assertEquals(lanes.get("agent:Research agent"), 1);
  assertEquals(lanes.get("agent:Layout agent"), 2);
});

Deno.test("history view: agents past the last lane share it", () => {
  const changes = Array.from(
    { length: 9 },
    (_, index) => change(index, { author: agent(`Agent ${index}`) }),
  );
  const lanes = [...laneAssignments(changes).values()];
  assertEquals(Math.max(...lanes), LAST_LANE);
  assertEquals(lanes.filter((lane) => lane === LAST_LANE).length, 5);
});

Deno.test("history view: points run newest first, the first change of an agent branches off", () => {
  const points = historyPoints([
    change(0),
    change(1, { author: agent("Research agent"), note: "added 12 notes" }),
    change(2, { author: agent("Research agent") }),
  ], { now: NOON, utc: true });
  const ids = points.map((point) => point.id);
  assertEquals(ids, ["day-2", "change-2", "change-1", "change-0"]);
  const first = points.find((point) => point.id === "change-1");
  assertEquals(first?.kind, "branch");
  assertEquals(first?.from, 0);
  assertEquals(first?.lane, 1);
  assertEquals(first?.text, "added 12 notes");
  assertEquals(points.find((point) => point.id === "change-2")?.kind, "change");
  assertEquals(points[0]?.text, "Today");
});

Deno.test("history view: an accepted thread merges back where its newest change is", () => {
  const points = historyPoints([
    change(0),
    change(1, { author: agent("Research agent"), thread: "t1" }),
    change(2, { author: agent("Research agent"), thread: "t1" }),
    change(3),
  ], {
    standings: [{ thread: "t1", state: "accepted", stateAt: NOON }],
    now: NOON,
    utc: true,
  });
  const ids = points.map((point) => point.id);
  assertEquals(ids.indexOf("merge-2") + 1, ids.indexOf("change-2"));
  const merge = points.find((point) => point.id === "merge-2");
  assertEquals(merge?.kind, "merge");
  assertEquals(merge?.lane, 0);
  assertEquals(merge?.from, 1);
  assertEquals(merge?.text, "accepted Research agent's work");
  // Open and discarded threads do not merge.
  for (const state of ["open", "discarded"] as const) {
    const none = historyPoints([
      change(1, { author: agent("A"), thread: "t1" }),
    ], {
      standings: [{ thread: "t1", state, stateAt: null }],
    });
    assertFalse(none.some((point) => point.kind === "merge"));
  }
});

Deno.test("history view: the selected change is marked, others are not", () => {
  const points = historyPoints([change(0), change(1)], {
    selected: 0,
    now: NOON,
    utc: true,
  });
  assertEquals(
    points.filter((point) => point.selected === true).map((point) => point.id),
    [
      "change-0",
    ],
  );
});

Deno.test("history view: hundreds of points stay under the row cap and count what is left out", () => {
  const changes = Array.from(
    { length: 700 },
    (_, index) => change(index, { time: NOON - (700 - index) * 3_600_000 }),
  );
  const points = historyPoints(changes, { now: NOON, utc: true });
  assert(points.length <= MAX_GRAPH_ROWS + 1);
  const last = points[points.length - 1];
  assertEquals(last?.kind, "label");
  assert(last?.text.endsWith("changes are not shown"));
  const shown = points.filter((point) => point.kind === "change").length;
  assertEquals(
    last?.text.startsWith(`${(700 - shown).toLocaleString("en-US")} earlier`),
    true,
  );
  // Newest is first.
  assertEquals(
    points.find((point) => point.kind === "change")?.id,
    "change-699",
  );
});

Deno.test("history view: changes before the window are counted in the last line", () => {
  const points = historyPoints([change(10)], { earlier: 1, now: NOON });
  assertEquals(
    points[points.length - 1]?.text,
    "1 earlier change is not shown",
  );
  assertEquals(historyPoints([], {}), []);
});

Deno.test("history view: a change with no recorded time has no clock and no day label", () => {
  const points = historyPoints([change(0, { time: 0 })], { now: NOON });
  assertEquals(points.map((point) => point.kind), ["change"]);
  assertEquals(points[0]?.time, undefined);
});

Deno.test("history view: point ids round trip and nothing else reads as a change", () => {
  assertEquals(indexOfPoint(pointId(0)), 0);
  assertEquals(indexOfPoint(pointId(123_456)), 123_456);
  for (
    const bad of [
      "merge-3",
      "day-1",
      "earlier",
      "change--1",
      "change-01",
      "change-1e3",
      "change-",
      "",
      "change-9007199254740993",
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
    ]
  ) {
    assertEquals(indexOfPoint(bad), null);
  }
});

Deno.test("history view: a writer with a hostile name draws as clean text on a lane of its own", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const points = historyPoints([
        change(0),
        change(1, { author: agent(word), note: word, thread: word }),
      ], {
        standings: [{ thread: word, state: "accepted", stateAt: 1 }],
        now: NOON,
      });
      for (const point of points) {
        assertFalse(hasHidden(point.author ?? ""));
        assert(point.text.length <= 400);
      }
      assertEquals(points.find((point) => point.id === "change-1")?.lane, 1);
    }
  });
});

Deno.test("history view: a writer and an agent with the same name keep separate lanes", () => {
  const lanes = laneAssignments([
    change(0, { author: person }),
    change(1, { author: agent("Ada") }),
  ]);
  assertEquals(lanes.get("person:Ada"), 0);
  assertEquals(lanes.get("agent:Ada"), 1);
});

Deno.test("history view: changes out of order are laid out by their index", () => {
  const points = historyPoints([change(2), change(0), change(1)], {
    now: NOON,
    utc: true,
  });
  assertEquals(
    points.filter((point) => point.kind !== "label").map((point) => point.id),
    [
      "change-2",
      "change-1",
      "change-0",
    ],
  );
});

Deno.test("history view: the banner says when, and that it is read only", () => {
  assertEquals(
    viewingWords(Date.UTC(2026, 9, 4, 14, 32, 5), true),
    `Viewing ${
      createFormats("en", { timeZone: "UTC" }).dateTime(Date.UTC(2026, 9, 4, 14, 32, 5), "monthDay")
    } · read only`,
  );
  assertEquals(viewingWords(null), "Viewing an earlier version · read only");
  assertEquals(viewingWords(0), "Viewing an earlier version · read only");
  assertEquals(
    viewingWords(Number.NaN),
    "Viewing an earlier version · read only",
  );
});

/**
 * The words on the row of one change.
 */
function rowText(over: Partial<TimelineChange>): string {
  const point = historyPoints([change(0, over)], { now: NOON, utc: true })
    .find((each) => each.id === "change-0");
  return point?.text ?? "";
}

const NOTHING = { added: 0, changed: 0, removed: 0 };
const ADDED_FOUR = { blocks: { ...NOTHING, added: 4 }, connectors: NOTHING };
const DELETED_FOUR = {
  blocks: { ...NOTHING, removed: 4 },
  connectors: { ...NOTHING, removed: 1 },
};

Deno.test("history view: a row says what the change did and which device it is from (#4448)", () => {
  assertEquals(
    rowText({ counts: ADDED_FOUR, device: null, thisDevice: true }),
    "added 4 blocks · from this device",
  );
  assertEquals(
    rowText({ counts: DELETED_FOUR, device: null, thisDevice: true }),
    "deleted 4 blocks and 1 line · from this device",
  );
  assertEquals(
    rowText({ counts: ADDED_FOUR, device: "Sam's laptop", thisDevice: false }),
    "added 4 blocks · from Sam's laptop",
  );
  // This device is told as this one, whatever it is named.
  assertEquals(
    rowText({ counts: ADDED_FOUR, device: "Sam's laptop", thisDevice: true }),
    "added 4 blocks · from this device",
  );
});

Deno.test("history view: the ledger's device stands beside the writer's name", () => {
  // The change says Grace wrote it; the ledger says the phone signed it.
  const [point] = historyPoints([
    change(0, {
      author: { kind: "person", name: "Grace" },
      note: "added 2 notes",
      device: "Phone",
      thisDevice: false,
    }),
  ], { now: NOON, utc: true }).filter((each) => each.id === "change-0");
  assertEquals(point?.text, "added 2 notes · from Phone");
  assertEquals(point?.author?.startsWith("Grace"), true);
});

Deno.test("history view: another device with no name is another device, and one nobody vouches for is not told", () => {
  for (
    const device of [null, undefined, "", "   ", "\u200b\u202e", "\u3164", "\u2800", "\ufe0f"]
  ) {
    const why = JSON.stringify(device);
    assertEquals(
      rowText({ note: "moved", device, thisDevice: false }),
      "moved · from another device",
      why,
    );
    assertEquals(rowText({ note: "moved", device }), "moved", why);
  }
});

Deno.test("history view: a name keeps the characters its emoji and its script need", () => {
  for (const device of ["Ada's \u2764\ufe0f phone", "\u0645\u06cc \ufe0f", "\uff30\uff23 2"]) {
    assertEquals(
      rowText({ note: "moved", device, thisDevice: false }),
      `moved · from ${device}`,
    );
  }
});

Deno.test("history view: security: another device named as this one never passes for it", () => {
  for (
    const device of [
      "This device",
      "THIS DEVICE",
      "this device",
      "  this device  ",
      "th\u200bis device",
      "\u202ethis device",
      // Characters that draw nothing, which a shown name may keep: an emoji needs some of them.
      "this\u034f device",
      "this\ufe0f device",
      "this\u{e0020} device",
      "this\u115f device",
      // Characters that draw a gap, beside the space or in its place.
      "this device\u3164",
      "this device\u2800",
      "this\u2800device",
      "this\u3164device",
      "this\u00a0device",
      // A format sign no emoji needs, and a musical sign whose picture is blank.
      "this\ufff9 device",
      "this\u{1d159} device",
      // Wide letters, which are the same letters.
      "\uff54\uff48\uff49\uff53 device",
    ]
  ) {
    assertEquals(
      rowText({ note: "moved", device, thisDevice: false }),
      "moved · from another device",
      JSON.stringify(device),
    );
  }
});

Deno.test("history view: security: a name padded until it is cut never passes for this device", () => {
  for (const unseen of ["\u034f", "\u3164", "\u2800", "\ufe0f", "\u{e0020}"]) {
    for (let length = 1; length <= 200; length++) {
      const pad = unseen.repeat(length);
      for (
        const device of [
          pad,
          `this device${pad}`,
          `${pad}this device`,
          `this${pad} device`,
          `this devic${pad}e`,
        ]
      ) {
        assertEquals(
          rowText({ note: "moved", device, thisDevice: false }),
          "moved · from another device",
          `${length} of ${JSON.stringify(unseen)} in ${JSON.stringify(device.replace(pad, "_"))}`,
        );
      }
    }
  }
  // What the cut leaves, typed out.
  for (const device of ["this device\u2026", "This dev\u2026", "this device..."]) {
    assertEquals(
      rowText({ note: "moved", device, thisDevice: false }),
      "moved · from another device",
      device,
    );
  }
});

Deno.test("history view: a name that only starts like this device's words is shown", () => {
  for (const device of ["This", "this device 2", "Thistle\u2026"]) {
    assertEquals(rowText({ note: "moved", device, thisDevice: false }), `moved · from ${device}`);
  }
  const long = `This device belongs to ${"Sam ".repeat(20)}`;
  assertEquals(
    rowText({ note: "moved", device: long, thisDevice: false }),
    `moved · from ${long.slice(0, 47).trimEnd()}\u2026`,
  );
});

Deno.test("history view: boundary: the longest note keeps the whole of the longest device name", () => {
  const device = "d".repeat(48);
  const text = rowText({ note: "n".repeat(160), device, thisDevice: false });
  assertEquals(text, `${"n".repeat(160)} · from ${device}`);
});

Deno.test("history view: a hostile device name is said as plain, short text", () => {
  for (
    const device of [
      "<script>alert(1)</script>",
      "Phone\u202eenohp",
      "Ph\u200bone\n\tx",
      "x".repeat(500),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const text = rowText({ note: "moved", device, thisDevice: false });
    assert(!hasHidden(text), JSON.stringify(device));
    assert([...text].length <= "moved · from ".length + 48, JSON.stringify(device));
    assert(text.startsWith("moved · from "), JSON.stringify(device));
  }
});
