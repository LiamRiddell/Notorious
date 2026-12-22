import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  drawingFiles,
  extractPath,
  MAX_NUDGE,
  pathKey,
  readSpecification,
  renderModules,
} from "../icons.ts";

const base = () => ({
  set: "phosphor",
  box: 256,
  map: { "x": "x", "check-mark": "check", "close-alias": "x", "chevron-down": "caret-down" },
  alwaysFilled: [],
  restOnly: ["x"],
  weightFor: { "check-mark": "bold" },
  nudge: { "chevron-down": [0, -1] },
  sources: { drawings: { package: "@phosphor-icons/core", version: "2.1.1" } },
});

const SQUARE =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="currentColor">` +
  `<path d="M32,32H224V224H32Z"/></svg>`;

Deno.test("icons tool: reads the real map", async () => {
  const raw = JSON.parse(
    await Deno.readTextFile(new URL("../../packages/ui/icons/phosphor.json", import.meta.url)),
  );
  const specification = readSpecification(raw);
  // Every kit name, the kit's own names and the names moved off ms: symbols (ADR-0420).
  assert(Object.keys(specification.map).length >= 270);
  assertEquals(specification.box, 256);
  assert(drawingFiles(specification).length > 200);
});

Deno.test("icons tool: path keys carry a weight only for weightFor names", () => {
  const specification = readSpecification(base());
  assertEquals(pathKey(specification, "x"), "x");
  assertEquals(pathKey(specification, "check-mark"), "check@bold");
  assertThrows(() => pathKey(specification, "missing"), Error, "no icon named");
  for (const word of PROTOTYPE_WORDS) assertThrows(() => pathKey(specification, word), Error);
});

Deno.test("icons tool: drawing files point at the pinned version, once per key", () => {
  const files = drawingFiles(readSpecification(base()));
  assertEquals(files.length, 3);
  const x = files.find((file) => file.key === "x");
  assertEquals(x?.plain, "https://unpkg.com/@phosphor-icons/core@2.1.1/assets/regular/x.svg");
  assertEquals(x?.filled, "https://unpkg.com/@phosphor-icons/core@2.1.1/assets/fill/x-fill.svg");
  const check = files.find((file) => file.key === "check@bold");
  assertEquals(
    check?.plain,
    "https://unpkg.com/@phosphor-icons/core@2.1.1/assets/bold/check-bold.svg",
  );
});

Deno.test("icons tool: takes the paths out of a drawing and moves them into the kit's box", () => {
  // 256 units become 960: 32 is 120, 224 is 840, and the top sits at -960.
  assertEquals(extractPath(SQUARE, 256), "M120-840h720v720h-720z");
  // Two paths are joined; the second starts with a move relative to the first's close.
  const two = `<svg viewBox="0 0 256 256"><path d="M0,0H256"/><path d="M0,256H256"/></svg>`;
  assertEquals(extractPath(two, 256), "M0-960h960m-960 960h960");
});

Deno.test("icons tool: hostile: refuses drawings that are not plain paths", () => {
  const bad = [
    "",
    "<svg></svg>",
    `<svg><path d=""/></svg>`,
    `<svg><path d="M0 0Z"/><script>alert(1)</script></svg>`,
    `<svg><path d="M0 0Z&quot;/><script>alert(1)</script>"/></svg>`,
    `<svg><path d="url(javascript:alert(1))"/></svg>`,
    `<svg><path d="M0 0" onload="alert(1)"/></svg>`,
    `<svg><circle cx="1" cy="1" r="1"/></svg>`,
    `<path d="M0 0Z"/>`,
    `<svg><path d="${"M0 0".repeat(20_000)}"/></svg>`,
    ...TEXT_EDGES,
  ];
  for (const svg of bad) {
    assertThrows(() => extractPath(svg, 256), Error, undefined, svg.slice(0, 40));
  }
});

Deno.test("icons tool: hostile: refuses a map with bad names, drawings, weights, nudges or version", async () => {
  await expectPrototypeUntouched(() => {
    // Each case breaks one field: its shape, a name or drawing that would reach a URL, a weight,
    // a nudge out of range, a list naming a missing icon, or an inherited name.
    const cases: unknown[] = [
      null,
      "map",
      {},
      { ...base(), set: "material" },
      { ...base(), map: { "Bad Name": "x" } },
      { ...base(), map: { x: "../../etc/passwd" } },
      { ...base(), map: { x: "x?raw=1" } },
      { ...base(), map: { x: "<script>" } },
      { ...base(), map: { x: 7 } },
      { ...base(), sources: { drawings: { package: "evil", version: "2.1.1" } } },
      { ...base(), sources: { drawings: { package: "@phosphor-icons/core", version: "latest" } } },
      {
        ...base(),
        sources: { drawings: { package: "@phosphor-icons/core", version: "1.0.0/../x" } },
      },
      { ...base(), weightFor: { x: "thin" } },
      { ...base(), weightFor: { missing: "bold" } },
      { ...base(), alwaysFilled: ["missing"] },
      { ...base(), alwaysFilled: ["constructor"] },
      { ...base(), restOnly: ["missing"] },
      { ...base(), nudge: { x: [1e9, 0] } },
      { ...base(), nudge: { x: [MAX_NUDGE + 1, 0] } },
      { ...base(), nudge: { x: [0.5, 0] } },
      { ...base(), nudge: { x: [0] } },
      { ...base(), nudge: { x: [0, 0, 0] } },
      { ...base(), nudge: { missing: [1, 0] } },
      { ...base(), box: 0 },
      { ...base(), box: 1e9 },
      JSON.parse(`{"map": {"__proto__": "x"}}`),
      JSON.parse(`{"nudge": {"__proto__": [1, 0]}}`),
    ];
    for (const raw of cases) {
      assertThrows(() => readSpecification(raw), Error, undefined, JSON.stringify(raw));
    }
  });
});

Deno.test("icons tool: the module stores a fill only where it differs and is not restOnly", () => {
  const specification = readSpecification(base());
  const paths = new Map([
    ["x", { plain: "M0 0z", filled: "M1 1z" }],
    ["check@bold", { plain: "M1 1z", filled: "M2 2z" }],
    ["caret-down", { plain: "M3 3z", filled: "M3 3z" }],
  ]);
  const modules = renderModules(specification, paths);
  const text = modules.map + modules.paths;
  assertStringIncludes(text, `"check-mark":"check@bold"`);
  assertStringIncludes(text, `"close-alias":"x"`);
  assertStringIncludes(text, `"check@bold-fill":"M2 2z"`);
  // x is restOnly: its fill is left out; caret-down's fill equals its rest form.
  assert(!text.includes(`"x-fill"`));
  assert(!text.includes(`"caret-down-fill"`));
  assertStringIncludes(text, `"chevron-down":[0,-1]`);
  assertStringIncludes(text, "@phosphor-icons/core@2.1.1");
  assertStringIncludes(text, "MIT License");
  assertStringIncludes(text, `ICON_VIEW_BOX = "0 -960 960 960"`);
});

Deno.test("icons tool: a nudge of zero is left out of the module", () => {
  const specification = readSpecification({ ...base(), nudge: { x: [0, 0] } });
  const text =
    renderModules(specification, new Map([["x", { plain: "M0 0z", filled: "M0 0z" }]])).map;
  assertStringIncludes(text, "Object.freeze({} as const)");
});

Deno.test("icons tool: a refusal names the field or the icon at fault", () => {
  // The message a refused map is thrown with, or "read" when it is accepted.
  const refusal = (raw: unknown) => {
    try {
      readSpecification(raw);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return "read";
  };
  assertEquals(refusal({ ...base(), set: "material" }), "icon map.set: must be phosphor");
  assertEquals(
    refusal({ ...base(), map: { "Bad Name": "x" } }),
    '"Bad Name" is not a kit icon name',
  );
  assertEquals(
    refusal({ ...base(), weightFor: { missing: "bold" } }),
    'weightFor names "missing", which is not in the map',
  );
  assertEquals(
    refusal({ ...base(), nudge: { missing: [1, 0] } }),
    'nudge names "missing", which is not in the map',
  );
  assertStringIncludes(refusal({ ...base(), map: { x: "../x" } }), "icon map.map.x");
  assertEquals(refusal(base()), "read");
});

Deno.test("icons tool: the map's other fields are left unread", () => {
  const specification = readSpecification({ ...base(), notes: { x: "anything" }, grade: 0 });
  assertEquals(Object.keys(specification).sort(), [
    "alwaysFilled",
    "box",
    "map",
    "nudge",
    "restOnly",
    "set",
    "sources",
    "weightFor",
  ]);
});
