import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { callersOf, MOST_FUNCTIONS, selfTimes } from "../scripts/cpuProfileSummary.ts";

const NODES = [
  {
    id: 1,
    callFrame: {
      functionName: "draw",
      url: "http://x/scene.js",
      lineNumber: 4,
    },
  },
  { id: 2, callFrame: { functionName: "", url: "", lineNumber: -1 } },
  { id: 3, callFrame: { functionName: "(idle)", url: "" } },
];

Deno.test("self times: the most time first, summed over samples, in milliseconds", () => {
  const profile = {
    nodes: NODES,
    samples: [1, 2, 1, 3, 1],
    timeDeltas: [2_000, 500, 2_000, 100, 1_000],
  };
  assertEquals(selfTimes(profile), [
    { name: "draw", where: "scene.js:4", milliseconds: 5 },
    { name: "(anonymous)", where: "", milliseconds: 0.5 },
    { name: "(idle)", where: "", milliseconds: 0.1 },
  ]);
  assertEquals(selfTimes(profile, 1).length, 1);
});

Deno.test("self times: a profile that is not one, or a bad limit, gives something safe", () => {
  for (
    const value of [
      null,
      undefined,
      7,
      "profile",
      [],
      {},
      { nodes: 1 },
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(selfTimes(value), []);
  }
  const profile = { nodes: NODES, samples: [1], timeDeltas: [1_000] };
  for (const most of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(selfTimes(profile, most).length, 1, String(most));
  }
  assertEquals(MOST_FUNCTIONS > 0, true);
});

Deno.test("self times: hostile samples and times count for nothing", () => {
  const profile = {
    nodes: [...NODES, null, 5, { id: 9 }, {
      id: 8,
      callFrame: { functionName: 7 },
    }],
    samples: [99, 1, 1, 1, 8, "x", null],
    timeDeltas: [5, -3, Number.NaN, "7", 4_000, 1, 1],
  };
  assertEquals(selfTimes(profile), [{
    name: "(anonymous)",
    where: "",
    milliseconds: 4,
  }]);
});

Deno.test("cpu profile: the callers of a function are the chains above it, most time first", () => {
  const frame = (functionName: string, lineNumber: number) => ({
    functionName,
    url: "http://x/a.js",
    lineNumber,
  });
  const profile = {
    nodes: [
      { id: 1, callFrame: frame("root", 1), children: [2, 3] },
      { id: 2, callFrame: frame("add", 5), children: [4] },
      { id: 3, callFrame: frame("show", 9), children: [5] },
      { id: 4, callFrame: frame("measure", 0), children: [] },
      { id: 5, callFrame: frame("measure", 0), children: [] },
    ],
    // Four milliseconds under add, three under show, and some time in add itself.
    samples: [4, 5, 4, 5, 5, 2],
    timeDeltas: [1000, 1000, 3000, 1000, 1000, 500],
  };
  const chains = callersOf(profile, "measure", 2);
  assertEquals(chains.map((one) => one.milliseconds), [4, 3]);
  assertEquals(chains[0]?.chain, ["add a.js:5", "root a.js:1"]);
  assertEquals(chains[1]?.chain, ["show a.js:9", "root a.js:1"]);
  assertEquals(callersOf(profile, "measure", 1).map((one) => one.chain.length), [1, 1]);
  assertEquals(callersOf(profile, "measure", 2, 1).length, 1);
  assertEquals(callersOf(profile, "nothing"), []);
});

Deno.test("cpu profile: callers of a profile that is no profile, or with a bad depth, are none", () => {
  for (
    const hostile of [null, undefined, 3, "x", [], {}, { nodes: 1, samples: [], timeDeltas: [] }]
  ) {
    assertEquals(callersOf(hostile, "measure"), []);
  }
  assertEquals(callersOf({ nodes: [], samples: [], timeDeltas: [] }, "measure", 0), []);
  assertEquals(callersOf({ nodes: [], samples: [], timeDeltas: [] }, "measure", Number.NaN), []);
});
