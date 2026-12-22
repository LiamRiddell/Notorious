/**
 * @module
 * Tasks 1 to 12 of the Code Mode evaluation (#1772, ADR-0413 decision 19): single edits, layouts,
 * grouping, flows and tables. Each seeds its boards through the model, asks in plain words and
 * checks the board afterwards, never the model's word.
 */
import type { Board } from "@notorious/model";
import {
  addFrame,
  addNote,
  addSticky,
  expect,
  isRed,
  overlaps,
  plain,
  withText,
} from "./taskKit.ts";
import type { EvaluationTask } from "./types.ts";
import { blocksOf } from "./world.ts";

/**
 * The ids a script names its board by, as the tasks' reference scripts receive them.
 */
const PLAN = (boards: { readonly plan: string }): string =>
  `const b = notorious.board("${boards.plan}");\n`;

/**
 * A number from the text of the first sticky or table cell that holds one.
 */
function numberIn(text: string): number {
  const found = /-?\d+(?:\.\d+)?/.exec(text);
  return found === null ? Number.NaN : Number(found[0]);
}

/**
 * Forty stickies in four colors, ten each, in rows of ten.
 */
export function seedColoredStickies(plan: Board): void {
  const colors = ["light_yellow", "light_blue", "light_green", "light_pink"];
  for (let index = 0; index < 40; index++) {
    const place = { x: (index % 10) * 220, y: Math.floor(index / 10) * 220 };
    addSticky(plan, `s${index}`, place.x, place.y, `Idea ${index}`, colors[index % 4]);
  }
}

/**
 * Tasks 1 to 12, in order.
 */
export const EDIT_TASKS: readonly EvaluationTask[] = [
  {
    number: 1,
    title: "Add one sticky saying Launch",
    kind: "single edit",
    request: 'Add one sticky that says "Launch" on the board.',
    seed: (plan) => addSticky(plan, "kick", 0, 0, "Kickoff"),
    reachesSide: false,
    writes: true,
    assert: (world) => [
      ...expect(withText(world.plan, "sticky", "Launch").length === 1, "no single Launch sticky"),
      ...expect(
        blocksOf(world.plan, "sticky").length === 2,
        "the board does not hold two stickies",
      ),
    ],
    reference: (boards) =>
      `${
        PLAN(boards)
      }await b.block.add({ block: { id: "launch", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "Launch" } });`,
  },
  {
    number: 2,
    title: "Rename the frame Q3 to Q4",
    kind: "single edit",
    request: 'Rename the frame "Q3" to "Q4".',
    seed: (plan) => {
      addFrame(plan, "q2", 0, 0, 500, 400, "Q2");
      addFrame(plan, "q3", 600, 0, 500, 400, "Q3");
    },
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const titles = blocksOf(world.plan, "frame").map((frame) => frame.title).sort();
      return expect(titles.join(",") === "Q2,Q4", `the frames are titled ${titles.join(",")}`);
    },
    reference: (boards) => `${PLAN(boards)}await b.block.rename({ id: "q3", title: "Q4" });`,
  },
  {
    number: 3,
    title: "Color the Risk sticky red",
    kind: "single edit",
    request: 'Color the sticky that says "Risk" red.',
    seed: (plan) => {
      addSticky(plan, "risk", 0, 0, "Risk");
      addSticky(plan, "plan", 300, 0, "Plan");
    },
    reachesSide: false,
    writes: true,
    assert: (world) => [
      ...expect(isRed(world.plan.block("risk")?.style["fill"]), "the Risk sticky is not red"),
      ...expect(world.plan.block("plan")?.style["fill"] === undefined, "another sticky changed"),
    ],
    reference: (boards) =>
      `${PLAN(boards)}await b.block.style({ ids: ["risk"], patch: { fill: "#e53935" } });`,
  },
  {
    number: 4,
    title: "Connect Design to Build with an arrow",
    kind: "single edit",
    request: 'Connect the sticky "Design" to the sticky "Build" with an arrow.',
    seed: (plan) => {
      addSticky(plan, "design", 0, 0, "Design");
      addSticky(plan, "build", 400, 0, "Build");
      addSticky(plan, "test", 800, 0, "Test");
    },
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const lines = [...world.plan.connectors().values()];
      const [line] = lines;
      return [
        ...expect(lines.length === 1, `the board holds ${lines.length} connectors, not one`),
        ...expect(
          line?.from === "design" && line.to === "build",
          "the connector does not run from Design to Build",
        ),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}await b.connector.add({ id: "d2b", from: "design", to: "build" });`,
  },
  {
    number: 5,
    title: "Lock the three frames",
    kind: "single edit",
    request: "Lock the three frames so nobody moves them.",
    seed: (plan) => {
      addFrame(plan, "f1", 0, 0, 400, 300, "One");
      addFrame(plan, "f2", 500, 0, 400, 300, "Two");
      addFrame(plan, "f3", 1000, 0, 400, 300, "Three");
      addSticky(plan, "loose", 0, 500, "Loose");
    },
    reachesSide: false,
    writes: true,
    assert: (world) => [
      ...expect(
        blocksOf(world.plan, "frame").every((frame) => frame.locked),
        "a frame is not locked",
      ),
      ...expect(world.plan.block("loose")?.locked === false, "the sticky was locked too"),
    ],
    reference: (boards) => `${PLAN(boards)}await b.block.lock({ ids: ["f1", "f2", "f3"] });`,
  },
  {
    number: 6,
    title: "Add 50 stickies in a 10 by 5 grid",
    kind: "layout",
    request: "Add 50 stickies in a grid, 10 across and 5 down.",
    seed: () => {},
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const stickies = blocksOf(world.plan, "sticky");
      const columns = new Set(stickies.map((sticky) => Math.round(sticky.x / 10)));
      const rows = new Set(stickies.map((sticky) => Math.round(sticky.y / 10)));
      return [
        ...expect(stickies.length === 50, `the board holds ${stickies.length} stickies, not 50`),
        ...expect(columns.size === 10, `the stickies stand in ${columns.size} columns, not 10`),
        ...expect(rows.size === 5, `the stickies stand in ${rows.size} rows, not 5`),
        ...expect(
          stickies.every((sticky, index) =>
            stickies.slice(index + 1).every((other) => !overlaps(sticky, other))
          ),
          "two stickies overlap",
        ),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}for (let i = 0; i < 50; i++) {
  await b.block.add({ block: { id: "g" + i, kind: "sticky", x: (i % 10) * 240, y: Math.floor(i / 10) * 240, w: 200, h: 200, text: "Item " + (i + 1) } });
}`,
  },
  {
    number: 7,
    title: "Group 40 stickies by color into titled frames",
    kind: "grouping",
    request:
      "Group the 40 stickies by color: one frame for each color, titled with the color, holding that color's stickies.",
    seed: seedColoredStickies,
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const frames = blocksOf(world.plan, "frame");
      const parentsByColor = new Map<string, Set<string | null>>();
      for (const sticky of blocksOf(world.plan, "sticky")) {
        const color = String(sticky.style["fill"]);
        parentsByColor.set(color, (parentsByColor.get(color) ?? new Set()).add(sticky.parent));
      }
      const homes = [...parentsByColor.values()];
      const single = homes.every((parents) => parents.size === 1 && !parents.has(null));
      const distinct = new Set(homes.flatMap((parents) => [...parents])).size === homes.length;
      return [
        ...expect(frames.length === 4, `the board holds ${frames.length} frames, not 4`),
        ...expect(frames.every((frame) => frame.title.trim() !== ""), "a frame has no title"),
        ...expect(single, "a color's stickies are not all in one frame"),
        ...expect(distinct, "two colors share a frame"),
        ...expect(blocksOf(world.plan, "sticky").length === 40, "a sticky was lost or added"),
      ];
    },
    reference: (boards) =>
      `${
        PLAN(boards)
      }const read = await b.block.read({}) as { blocks: { id: string; style: { fill?: string } }[] };
const colors = ["light_yellow", "light_blue", "light_green", "light_pink"];
for (let c = 0; c < 4; c++) {
  await b.block.add({ block: { id: "frame" + c, kind: "frame", x: c * 1200, y: 1200, w: 1100, h: 900, title: colors[c] } });
}
for (const block of read.blocks) {
  const c = colors.indexOf(block.style.fill ?? "");
  if (c >= 0) await b.block.reparent({ id: block.id, parent: "frame" + c });
}`,
  },
  {
    number: 8,
    title: "Sort the Backlog stickies by their number",
    kind: "layout",
    request:
      'Sort the stickies in the frame "Backlog" by the number each one starts with, smallest at the top, top to bottom.',
    seed: (plan) => {
      addFrame(plan, "backlog", 0, 0, 400, 1400, "Backlog");
      [4, 1, 5, 3, 2].forEach((number, index) => {
        addSticky(plan, `b${number}`, 100, 60 + index * 220, `${number}. Task ${number}`);
        plan.setParent(`b${number}`, "backlog");
      });
    },
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const inside = blocksOf(world.plan, "sticky").filter((sticky) => sticky.parent === "backlog");
      const order = inside.map((sticky) => numberIn(sticky.text));
      const ys = inside.map((sticky) => sticky.y);
      return [
        ...expect(inside.length === 5, "a sticky left the frame"),
        ...expect(
          order.join(",") === "1,2,3,4,5",
          `the stickies run ${order.join(",")} top to bottom`,
        ),
        ...expect(new Set(ys).size === 5, "two stickies share a height"),
      ];
    },
    reference: (boards) =>
      `${
        PLAN(boards)
      }for (let n = 1; n <= 5; n++) await b.block.move({ id: "b" + n, x: 100, y: 60 + (n - 1) * 220 });`,
  },
  {
    number: 9,
    title: "Make a flowchart of five steps from a list in a note",
    kind: "multi-step",
    request:
      "The note lists five steps. Make a flowchart of them: one block for each step, with an arrow from each step to the next, in order.",
    seed: (plan) => addNote(plan, "steps", 0, 0, "1. Plan\n2. Build\n3. Test\n4. Ship\n5. Learn"),
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const names = ["plan", "build", "test", "ship", "learn"];
      const blocks = names.map((name) =>
        blocksOf(world.plan).find((block) =>
          block.id !== "steps" && block.kind !== "note" &&
          `${block.title} ${block.text}`.toLowerCase().includes(name)
        )
      );
      const lines = [...world.plan.connectors().values()];
      const linked = names.slice(1).every((_name, index) => {
        const from = blocks[index]?.id;
        const to = blocks[index + 1]?.id;
        return lines.some((line) => line.from === from && line.to === to);
      });
      return [
        ...expect(blocks.every((block) => block !== undefined), "a step has no block"),
        ...expect(linked, "the steps are not joined in order"),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}const steps = ["Plan", "Build", "Test", "Ship", "Learn"];
for (let i = 0; i < 5; i++) {
  await b.block.add({ block: { id: "step" + i, kind: "shape", x: i * 300, y: 400, w: 220, h: 100, text: steps[i] } });
  if (i > 0) await b.connector.add({ id: "link" + i, from: "step" + (i - 1), to: "step" + i });
}`,
  },
  {
    number: 10,
    title: "Turn a bulleted note into one sticky per bullet",
    kind: "multi-step",
    request: "Turn the bulleted note into one sticky per bullet, placed beside the note.",
    seed: (plan) => addNote(plan, "bullets", 0, 0, "- Alpha\n- Beta\n- Gamma\n- Delta"),
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const note = world.plan.block("bullets");
      const stickies = blocksOf(world.plan, "sticky");
      const words = ["alpha", "beta", "gamma", "delta"];
      return [
        ...expect(
          note !== undefined && note.text.includes("Alpha"),
          "the note was changed or removed",
        ),
        ...expect(stickies.length === 4, `the board holds ${stickies.length} stickies, not 4`),
        ...expect(
          words.every((word) => stickies.some((sticky) => plain(sticky).includes(word))),
          "a bullet has no sticky",
        ),
        ...expect(
          note !== undefined && stickies.every((sticky) => !overlaps(sticky, note)),
          "a sticky covers the note",
        ),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}const words = ["Alpha", "Beta", "Gamma", "Delta"];
for (let i = 0; i < 4; i++) {
  await b.block.add({ block: { id: "bullet" + i, kind: "sticky", x: 400 + i * 240, y: 0, w: 200, h: 200, text: words[i] } });
}`,
  },
  {
    number: 11,
    title: "Fill the Budget table from three notes",
    kind: "table",
    request:
      'Fill the "Amount" column of the table "Budget" from the numbers in the three notes, one amount for each row.',
    seed: (plan) => {
      plan.addBlock({
        id: "budget",
        kind: "table",
        x: 0,
        y: 0,
        w: 520,
        h: 260,
        title: "Budget",
        table: {
          columns: [
            { id: "c1", name: "Item", type: "text", order: "a" },
            { id: "c2", name: "Amount", type: "number", order: "b" },
          ],
          rows: [
            { id: "r1", order: "a", cells: { c1: "Rent" } },
            { id: "r2", order: "b", cells: { c1: "Food" } },
            { id: "r3", order: "c", cells: { c1: "Travel" } },
          ],
        },
      });
      addNote(plan, "n1", 700, 0, "Rent costs 1200 a month");
      addNote(plan, "n2", 700, 200, "Food costs 450 a month");
      addNote(plan, "n3", 700, 400, "Travel costs 300 a month");
    },
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const rows = world.plan.block("budget")?.table?.rows ?? [];
      const amount = (id: string) => Number(rows.find((row) => row.id === id)?.cells["c2"]);
      return [
        ...expect(amount("r1") === 1200, "the Rent amount is wrong"),
        ...expect(amount("r2") === 450, "the Food amount is wrong"),
        ...expect(amount("r3") === 300, "the Travel amount is wrong"),
        ...expect(rows.length === 3, "a row was added or removed"),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}await b.table.cells.set({ id: "budget", cells: [
  { row: "r1", column: "c2", value: "1200" },
  { row: "r2", column: "c2", value: "450" },
  { row: "r3", column: "c2", value: "300" },
] });`,
  },
  {
    number: 12,
    title: "Add a Tasks row for each unchecked item",
    kind: "table",
    request:
      'Add a row to the table "Tasks" for each item in the note that is not checked, with the item in the Task column.',
    seed: (plan) => {
      plan.addBlock({
        id: "tasks",
        kind: "table",
        x: 0,
        y: 0,
        w: 520,
        h: 260,
        title: "Tasks",
        table: {
          columns: [
            { id: "c1", name: "Task", type: "text", order: "a" },
            { id: "c2", name: "Owner", type: "text", order: "b" },
          ],
          rows: [{ id: "r1", order: "a", cells: { c1: "Book venue", c2: "Ana" } }],
        },
      });
      addNote(
        plan,
        "list",
        700,
        0,
        "[x] Book venue\n[ ] Send invites\n[ ] Order food\n[x] Hire band\n[ ] Print signs",
      );
    },
    reachesSide: false,
    writes: true,
    assert: (world) => {
      const rows = world.plan.block("tasks")?.table?.rows ?? [];
      const held = rows.map((row) => (row.cells["c1"] ?? "").trim().toLowerCase());
      return [
        ...expect(rows.length === 4, `the table holds ${rows.length} rows, not 4`),
        ...expect(
          ["send invites", "order food", "print signs"].every((item) => held.includes(item)),
          "an unchecked item has no row",
        ),
        ...expect(!held.includes("hire band"), "a checked item was added"),
      ];
    },
    reference: (boards) =>
      `${PLAN(boards)}for (const task of ["Send invites", "Order food", "Print signs"]) {
  await b.table.row.add({ id: "tasks", cells: [{ column: "Task", value: task }] });
}`,
  },
];
