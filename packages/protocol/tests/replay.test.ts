import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  isReplayRequestType,
  MAX_BOARD_TAGS,
  MAX_CHANGED_PAGE,
  MAX_DISCARD_CALLS,
  MAX_LAYER_NAME,
  MAX_LEFT_OUT_PICTURES,
  MAX_REPLAY_ARCHIVE_PIECES,
  MAX_REPLAY_BYTES,
  MAX_REPLAY_SESSIONS,
  MAX_TIMELINE_PAGE,
  parseReplayReply,
  parseReplayRequest,
  REPLAY_ARCHIVE,
  type ReplayReply,
  type ReplayRequest,
  THREAD_ROLES,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";

const REQUESTS: ReplayRequest[] = [
  {
    type: "replay.changed",
    id: 10,
    state: new Uint8Array([1]),
    point: { heads: ["4@18446744073709551615"], at: 1 },
    until: null,
    taken: 2,
    self: { kind: "person", name: "Sam" },
    from: 0,
    count: MAX_CHANGED_PAGE,
  },
  { type: "replay.open", id: 1, session: "r1", board: BOARD, state: new Uint8Array([1]) },
  {
    type: "replay.open",
    id: 1,
    session: "r1",
    board: BOARD,
    state: new Uint8Array([1]),
    archive: [{ name: `${"a".repeat(64)}.hist`, bytes: new Uint8Array([123]) }],
  },
  { type: "replay.timeline", id: 2, session: "r1", from: 0, limit: 50, author: null, thread: null },
  {
    type: "replay.timeline",
    id: 3,
    session: "r1",
    from: 4,
    limit: MAX_TIMELINE_PAGE,
    author: { kind: "agent", name: "Bot" },
    thread: null,
  },
  {
    type: "replay.timeline",
    id: 3,
    session: "r1",
    from: 0,
    limit: 10,
    author: { kind: "agent", name: "Bot" },
    thread: "t-agent_1",
  },
  { type: "replay.seek", id: 4, session: "r_1-x", at: { index: -1 } },
  { type: "replay.seek", id: 5, session: "r1", at: { time: 1_700_000_000_000 } },
  { type: "replay.compare", id: 6, session: "r1", from: { index: 0 }, to: { time: 5 } },
  { type: "replay.close", id: 7, session: "r1" },
  { type: "replay.discard", id: 8, session: "r1", thread: "t-agent_1" },
  {
    type: "replay.discard",
    id: 9,
    session: "r1",
    thread: "t-agent_1",
    self: { kind: "person", name: "Ana" },
  },
];

const REPLIES: ReplayReply[] = [
  { type: "replay.opened", id: 1, session: "r1", board: BOARD, changes: 3 },
  {
    type: "replay.timeline",
    id: 2,
    session: "r1",
    total: 3,
    entries: [
      {
        index: 0,
        time: 0,
        author: null,
        note: null,
        thread: null,
        blocks: 0,
        counts: {
          blocks: { added: 0, changed: 0, removed: 0 },
          connectors: { added: 0, changed: 0, removed: 0 },
        },
      },
      {
        index: 1,
        time: 1000,
        author: { kind: "person", name: "Ana" },
        note: "add",
        thread: null,
        blocks: 1,
        counts: {
          blocks: { added: 0, changed: 1, removed: 0 },
          connectors: { added: 0, changed: 0, removed: 0 },
        },
      },
      {
        index: 2,
        time: 2000,
        author: { kind: "agent", name: "Bot" },
        note: "tidy",
        thread: "t-agent_1",
        blocks: 3,
        counts: {
          blocks: { added: 0, changed: 3, removed: 0 },
          connectors: { added: 0, changed: 0, removed: 0 },
        },
      },
    ],
  },
  {
    type: "replay.frame",
    id: 3,
    session: "r1",
    seq: 1,
    index: -1,
    time: 0,
    clamped: true,
    full: true,
    blocks: [{
      id: "n1",
      kind: "note",
      x: -5,
      y: 2.5,
      w: 10,
      h: 10,
      title: "",
      text: "a\u{1F600}",
      parent: null,
      collapsed: false,
      z: "",
      locked: false,
      lockedBy: null,
      style: {},
    }],
    removed: ["n2"],
    connectors: [{
      id: "c1",
      from: "n1",
      to: "n1",
      label: "",
      z: "",
      fromAnchor: "auto",
      toAnchor: "auto",
    }],
    disconnected: [],
  },
  { type: "replay.superseded", id: 4, session: "r1" },
  {
    type: "replay.compared",
    id: 5,
    session: "r1",
    from: -1,
    to: 2,
    added: ["n1"],
    removed: [],
    moved: [],
    changed: [],
  },
  { type: "replay.closed", id: 6, session: "r1" },
  { type: "replay.changed", id: 11, answer: "unknown" },
  { type: "replay.changed", id: 12, answer: "older" },
  {
    type: "replay.changed",
    id: 13,
    answer: {
      rows: [{
        id: "block:n1:agent:Research",
        writer: { kind: "agent", name: "Research" },
        of: "block",
        item: "n1",
        kinds: ["changed", "moved"],
        at: 3,
        note: null,
      }],
      total: 1,
      writers: [{ writer: { kind: "agent", name: "Research" }, rows: 1 }],
      point: { heads: ["9@1"], at: 4 },
      unplaced: 0,
    },
  },
  {
    type: "replay.discarded",
    id: 7,
    session: "r1",
    calls: [
      { command: "board.block.remove", input: { id: "n1" } },
      { command: "board.text.insert", input: { id: "n2", at: 0, text: "a\u{1F600}" } },
    ],
    afterwards: [
      { command: "board.block.tag", input: { ids: ["n2"], name: "Risk" } },
      { command: "board.block.lock", input: { ids: ["n2"] } },
    ],
    changes: 2,
    restored: 2,
    kept: 0,
    tagsLeftOut: ["Gone"],
    layersLeftOut: [],
    reactionsLeftOut: 1,
    pictures: [`${"a".repeat(64)}.png`],
    picturesLeftOut: { count: 2, blocks: ["p1", "p2"] },
  },
];

Deno.test("replay protocol: every request and reply reads back as it was sent", () => {
  for (const request of REQUESTS) {
    assertEquals(parseReplayRequest(request), { ok: true, value: request });
    assert(isReplayRequestType(request));
  }
  for (const reply of REPLIES) assertEquals(parseReplayReply(reply), { ok: true, value: reply });
});

Deno.test("replay protocol: every message is plain data that survives JSON", () => {
  // The two openings carry bytes, which go to the worker as bytes, not JSON.
  for (const message of [...REQUESTS.slice(3), ...REPLIES]) {
    const copy: unknown = JSON.parse(JSON.stringify(message));
    assertEquals(copy, message);
  }
});

Deno.test("replay protocol: history is its own kind of thread, and sessions are bounded", () => {
  assert(THREAD_ROLES.includes("history"));
  assert(MAX_REPLAY_SESSIONS > 0 && MAX_TIMELINE_PAGE > 0);
  assertEquals(isReplayRequestType({ type: "ping", id: 1 }), false);
  assertEquals(isReplayRequestType(null), false);
  assertEquals(isReplayRequestType({ type: 5 }), false);
});

Deno.test("replay protocol: hostile requests are refused by name, never thrown", () => {
  const seek = { type: "replay.seek", id: 1, session: "r1", at: { index: 0 } };
  const refused: unknown[] = [
    null,
    "replay.seek",
    [],
    { type: "replay.nothing", id: 1 },
    { ...seek, extra: 1 },
    { ...seek, at: { index: 0, time: 1 } },
    { ...seek, at: { index: 0.5 } },
    { ...seek, at: { index: "3" } },
    { ...seek, at: {} },
    { ...seek, at: null },
    { ...seek, id: -1 },
    { ...seek, session: "" },
    { ...seek, session: "r 1" },
    { ...seek, session: `r${String.fromCodePoint(0x430)}` },
    { ...seek, session: "x".repeat(65) },
    { ...seek, session: "../r1" },
    Object.assign(Object.create({ polluted: true }), seek),
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: 0,
      limit: MAX_TIMELINE_PAGE + 1,
      author: null,
      thread: null,
    },
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: 0,
      limit: 0,
      author: null,
      thread: null,
    },
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: -1,
      limit: 1,
      author: null,
      thread: null,
    },
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: 0,
      limit: 1,
      author: { kind: null, name: null },
      thread: null,
    },
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: 0,
      limit: 1,
      author: { kind: "admin", name: null },
      thread: null,
    },
    {
      type: "replay.timeline",
      id: 1,
      session: "r1",
      from: 0,
      limit: 1,
      author: { kind: null, name: "n".repeat(81) },
      thread: null,
    },
    { type: "replay.open", id: 1, session: "r1", board: BOARD, state: new Uint8Array(0) },
    { type: "replay.open", id: 1, session: "r1", board: BOARD, state: [1, 2] },
    {
      type: "replay.open",
      id: 1,
      session: "r1",
      board: "01jb8q00000000000000000ben",
      state: new Uint8Array(1),
    },
  ];
  // A field named after an inherited property is an extra field, refused like any other.
  for (const word of PROTOTYPE_WORDS) refused.push({ ...seek, [word]: 1 });
  for (const value of refused) {
    const parsed = parseReplayRequest(value);
    assertEquals(parsed.ok, false, JSON.stringify(value)?.slice(0, 80));
  }
  for (const edge of NUMERIC_EDGES) {
    const parsed = parseReplayRequest({ ...seek, at: { index: edge } });
    const whole = Number.isSafeInteger(edge);
    assertEquals(parsed.ok, whole, String(edge));
    const time = parseReplayRequest({ ...seek, at: { time: edge } });
    assertEquals(time.ok, Number.isFinite(edge) && Math.abs(edge) <= Number.MAX_SAFE_INTEGER);
  }
});

Deno.test("replay protocol: hostile replies are refused", () => {
  const frame = REPLIES[2];
  assert(frame?.type === "replay.frame");
  const block = present(frame.blocks[0], "block");
  // Frames with a field out of range, a timeline entry by an unknown kind of writer, and types
  // the worker never sends.
  const refused: unknown[] = [
    { ...frame, seq: 0 },
    { ...frame, index: -2 },
    { ...frame, blocks: [{ ...block, kind: "script" }] },
    { ...frame, blocks: [{ ...block, x: Number.NaN }] },
    { ...frame, blocks: [{ ...block, id: "__proto__ " }] },
    { ...frame, blocks: [{ ...block, text: "x".repeat(1_000_001) }] },
    { ...frame, removed: Array.from({ length: 100_001 }, () => "n1") },
    { ...frame, connectors: [{ id: "c1", from: "n1", to: "n1" }] },
    {
      ...REPLIES[1],
      entries: [{
        index: 0,
        time: 0,
        author: { kind: "admin", name: "x" },
        note: null,
        thread: null,
        blocks: 0,
      }],
    },
    { type: "replay.unknown", id: 1, session: "r1" },
    { type: "replay.closed", id: 1 },
  ];
  for (const value of refused) assertEquals(parseReplayReply(value).ok, false);
  const sparse = new Array<unknown>();
  sparse.length = 3;
  assertEquals(parseReplayReply({ ...frame, removed: sparse }).ok, false);
});

Deno.test("replay protocol: a session named after an inherited property is only a name", () => {
  for (const word of PROTOTYPE_WORDS) {
    const parsed = parseReplayRequest({ type: "replay.close", id: 1, session: word });
    assertEquals(parsed.ok, /^[A-Za-z0-9_-]{1,64}$/.test(word));
  }
});

Deno.test("replay protocol: a refusal names the field at fault by its path", () => {
  // A playhead that fits neither form is named by the form it came closest to.
  const seek = { type: "replay.seek", id: 1, session: "r1", at: { index: 0.5 } };
  assertEquals(parseReplayRequest(seek), {
    ok: false,
    problem: { code: "invalid_message", message: "replay.seek.at.index: must be a whole number" },
  });
  const filter = {
    type: "replay.timeline",
    id: 1,
    session: "r1",
    from: 0,
    limit: 1,
    author: { kind: null, name: null },
  };
  assertEquals(parseReplayRequest(filter), {
    ok: false,
    problem: {
      code: "invalid_message",
      message: "replay.timeline.author: names a kind, a name or both",
    },
  });
  // A frame's block is named by its place in the list.
  const frame = REPLIES[2];
  assert(frame?.type === "replay.frame");
  const bad = { ...frame, blocks: [{ ...frame.blocks[0], kind: "script" }] };
  assertEquals(parseReplayReply(bad), {
    ok: false,
    problem: {
      code: "invalid_message",
      message:
        "replay.frame.blocks[0].kind: must be one of note, sticky, frame, boardLink, shape, " +
        "textBlock, stroke, image, group, linkCard, stamp, table, mermaid",
    },
  });
});

Deno.test("replay protocol: an unknown or inherited type is unknown, cut to 64 characters", () => {
  for (const type of ["replay.nothing", "constructor", "__proto__", "x".repeat(10_000)]) {
    const parsed = parseReplayRequest({ type, id: 1, session: "r1" });
    assert(!parsed.ok);
    assertEquals(parsed.problem.code, "unknown_type", type.slice(0, 20));
    assert(parsed.problem.message.length < 120);
  }
  assertEquals(parseReplayReply({ type: "toString", id: 1, session: "r1" }).ok, false);
});

Deno.test("replay protocol: edge: history bytes are bounded and a class instance is refused", () => {
  const open = { type: "replay.open", id: 1, session: "r1", board: BOARD };
  assertEquals(parseReplayRequest({ ...open, state: new Uint8Array(0) }), {
    ok: false,
    problem: { code: "invalid_message", message: "replay.open.state: must hold at least 1 byte" },
  });
  class Close {
    type = "replay.close";
    id = 1;
    session = "r1";
  }
  assertEquals(parseReplayRequest(new Close()).ok, false);
});

Deno.test("replay protocol: a discard names a thread by its pattern, and a plan's commands by theirs", () => {
  const discard = { type: "replay.discard", id: 1, session: "r1", thread: "t-1" };
  for (const thread of ["", "a b", "<script>", "x".repeat(65), 5, null, "t\u200b1"]) {
    assertEquals(parseReplayRequest({ ...discard, thread }).ok, false, `thread ${thread}`);
  }
  // A prototype word fits the pattern: it reads as a name and finds nothing later.
  for (const word of PROTOTYPE_WORDS) {
    if (/^[A-Za-z0-9_-]+$/.test(word)) assert(parseReplayRequest({ ...discard, thread: word }).ok);
  }
  const plan = REPLIES.at(-1);
  assert(plan?.type === "replay.discarded");
  const refused: unknown[] = [
    { ...plan, calls: [{ command: "Board.Block.Remove", input: {} }] },
    { ...plan, calls: [{ command: "x".repeat(65), input: {} }] },
    { ...plan, calls: [{ input: {} }] },
    { ...plan, changes: -1 },
    { ...plan, kept: Number.NaN },
    { ...plan, calls: Array.from({ length: MAX_DISCARD_CALLS + 1 }, () => plan.calls[0]) },
  ];
  for (const value of refused) assertEquals(parseReplayReply(value).ok, false);
});

Deno.test("replay protocol: a discard plan's further run and the names it left out read by their limits", () => {
  const plan = REPLIES.at(-1);
  assert(plan?.type === "replay.discarded");
  const { afterwards: _afterwards, ...withoutAfterwards } = plan;
  const { tagsLeftOut: _tags, ...withoutTags } = plan;
  const refused: unknown[] = [
    withoutAfterwards,
    withoutTags,
    { ...plan, afterwards: [{ command: "Board.Block.Tag", input: {} }] },
    { ...plan, afterwards: Array.from({ length: MAX_DISCARD_CALLS + 1 }, () => plan.calls[0]) },
    { ...plan, tagsLeftOut: ["x".repeat(MAX_LAYER_NAME + 1)] },
    { ...plan, layersLeftOut: Array.from({ length: MAX_BOARD_TAGS + 1 }, () => "Notes") },
    { ...plan, tagsLeftOut: "Gone" },
    { ...plan, layersLeftOut: [5] },
  ];
  for (const value of refused) assertEquals(parseReplayReply(value).ok, false);
  // The most names, each as long as a name may be, and names like inherited properties are data.
  const longest = Array.from({ length: MAX_BOARD_TAGS }, () => "x".repeat(MAX_LAYER_NAME));
  const words = [...PROTOTYPE_WORDS];
  for (const names of [longest, words, ["<script>alert(1)</script>", ""]]) {
    const value = { ...plan, tagsLeftOut: names, layersLeftOut: names };
    assertEquals(parseReplayReply(value), { ok: true, value });
  }
});

Deno.test("replay protocol: a timeline names each change's thread, and narrows to one by its pattern", () => {
  const timeline = {
    type: "replay.timeline",
    id: 1,
    session: "r1",
    from: 0,
    limit: 10,
    author: null,
    thread: "t-1",
  };
  assert(parseReplayRequest(timeline).ok);
  assert(parseReplayRequest({ ...timeline, thread: null }).ok);
  // The worker's request always says whether it narrows to a thread: leaving it out is refused.
  const { thread: _thread, ...without } = timeline;
  assertEquals(parseReplayRequest(without).ok, false);
  const hostile = ["", "a b", "<script>", "x".repeat(65), 5, "t\u200b1", "t\u202e1", "../t1", {}];
  for (const thread of hostile) {
    assertEquals(parseReplayRequest({ ...timeline, thread }).ok, false, `filter ${thread}`);
  }
  const page = REPLIES[1];
  assert(page?.type === "replay.timeline");
  const entry = present(page.entries[2], "entry");
  assertEquals(entry.thread, "t-agent_1");
  for (const thread of hostile) {
    const entries = [{ ...entry, thread }];
    assertEquals(parseReplayReply({ ...page, entries }).ok, false, `entry ${thread}`);
  }
  const { thread: _entryThread, ...older } = entry;
  assertEquals(parseReplayReply({ ...page, entries: [older] }).ok, false);
});

Deno.test("replay protocol: a timeline entry may say whether its device is this one, as true or false only", () => {
  const page = REPLIES[1];
  assert(page?.type === "replay.timeline");
  const entry = present(page.entries[2], "entry");
  const reads = (over: Record<string, unknown>) =>
    parseReplayReply({ ...page, entries: [{ ...entry, ...over }] }).ok;
  assertEquals(reads({ device: null }), true, "a change no device is vouched for");
  assertEquals(reads({ device: null, thisDevice: false }), true);
  assertEquals(reads({ device: "Sam's laptop", thisDevice: true }), true);
  for (const thisDevice of ["true", 1, 0, null, {}, []]) {
    assertEquals(reads({ thisDevice }), false, JSON.stringify(thisDevice));
  }
});

Deno.test("replay archive: pieces named by their hash, within the limits, or refused", () => {
  const name = `${"0".repeat(63)}f.hist`;
  const piece = { name, bytes: new Uint8Array([1]) };
  assert(check(REPLAY_ARCHIVE, []).ok, "a board with no archive sends none");
  assert(check(REPLAY_ARCHIVE, [piece, piece]).ok);
  const refused: unknown[] = [
    [{ name: `${"A".repeat(64)}.hist`, bytes: new Uint8Array([1]) }],
    [{ name: `${"a".repeat(63)}.hist`, bytes: new Uint8Array([1]) }],
    [{ name: `../${"a".repeat(61)}.hist`, bytes: new Uint8Array([1]) }],
    [{ name: `${"a".repeat(64)}.snap`, bytes: new Uint8Array([1]) }],
    [{ name: `${"a".repeat(64)}.hist\u200b`, bytes: new Uint8Array([1]) }],
    [{ name, bytes: new Uint8Array(0) }],
    [{ name, bytes: [1] }],
    [{ name, bytes: new Uint8Array([1]), extra: 1 }],
    Array.from({ length: MAX_REPLAY_ARCHIVE_PIECES + 1 }, () => piece),
    { 0: piece, length: 1 },
    null,
  ];
  for (const word of PROTOTYPE_WORDS) refused.push([{ ...piece, [word]: 1 }]);
  for (const value of refused) {
    assertEquals(check(REPLAY_ARCHIVE, value).ok, false, JSON.stringify(value)?.slice(0, 80));
  }
});

Deno.test("replay archive: the pieces together hold at most a replay's bytes", () => {
  // Two halves of the limit share one buffer, and one byte more goes over.
  const half = new Uint8Array(new ArrayBuffer(MAX_REPLAY_BYTES / 2));
  const name = `${"b".repeat(64)}.hist`;
  assert(check(REPLAY_ARCHIVE, [{ name, bytes: half }, { name, bytes: half }]).ok);
  const over = [{ name, bytes: half }, { name, bytes: half }, { name, bytes: new Uint8Array(1) }];
  assertEquals(check(REPLAY_ARCHIVE, over).ok, false);
});

Deno.test("replay protocol: a discard's reactor and the reactions it left out read by their limits (#894)", () => {
  const discard = { type: "replay.discard", id: 1, session: "r1", thread: "t-1" };
  assert(parseReplayRequest({ ...discard, self: { kind: "agent", name: "Scribe" } }).ok);
  for (const self of [null, 5, "Ana", {}, { kind: "robot", name: "x" }, { kind: "person" }]) {
    assertEquals(parseReplayRequest({ ...discard, self }).ok, false, JSON.stringify(self));
  }
  // A prototype word is an ordinary name.
  for (const word of PROTOTYPE_WORDS) {
    assert(parseReplayRequest({ ...discard, self: { kind: "person", name: word } }).ok, word);
  }
  const plan = REPLIES.at(-1);
  assert(plan?.type === "replay.discarded");
  const { reactionsLeftOut: _left, ...withoutCount } = plan;
  for (
    const value of [withoutCount, { ...plan, reactionsLeftOut: -1 }, {
      ...plan,
      reactionsLeftOut: 1.5,
    }, { ...plan, reactionsLeftOut: "1" }]
  ) {
    assertEquals(parseReplayReply(value).ok, false);
  }
});

Deno.test("replay protocol: the pictures of a plan are names of picture files, within limits", () => {
  const asked = { type: "replay.discard", id: 1, session: "r1", thread: "t-1" };
  const name = `${"a".repeat(64)}.png`;
  assert(parseReplayRequest({ ...asked, gonePictures: [name] }).ok);
  const plan = REPLIES.at(-1);
  assert(plan?.type === "replay.discarded");
  for (const names of [["../../x.png"], [""], [5], name, ["__proto__"]]) {
    const words = JSON.stringify(names);
    assertEquals(parseReplayRequest({ ...asked, gonePictures: names }).ok, false, words);
    assertEquals(parseReplayReply({ ...plan, pictures: names }).ok, false, words);
  }
  const blocks = Array.from({ length: MAX_LEFT_OUT_PICTURES + 1 }, (_, at) => `p${at}`);
  for (
    const picturesLeftOut of [
      undefined,
      { count: -1, blocks: [] },
      { count: 101, blocks },
      { count: 1, blocks: ["not an id"] },
    ]
  ) {
    assertEquals(parseReplayReply({ ...plan, picturesLeftOut }).ok, false);
  }
});

Deno.test("replay protocol: a list of changes is asked for within its limits, or refused", () => {
  const asked = {
    type: "replay.changed",
    id: 1,
    state: new Uint8Array([1]),
    point: { heads: ["1@2"], at: 0 },
    until: null,
    taken: 0,
    self: { kind: "person", name: "Sam" },
    from: 0,
    count: 1,
  };
  assert(parseReplayRequest(asked).ok);
  assert(parseReplayRequest({ ...asked, point: null }).ok, "the present point alone");
  // Each of these changes one field of a request that is otherwise good.
  const refused: Record<string, unknown>[] = [
    { count: 0 },
    { count: MAX_CHANGED_PAGE + 1 },
    { from: -1 },
    { from: 0.5 },
    { taken: Number.NaN },
    { state: new Uint8Array() },
    { state: "bytes" },
    { point: { heads: [], at: 0 } },
    { until: { heads: ["1@2", "3@2"], at: 0 } },
    { self: { kind: "plugin", name: "Sam" } },
    { self: null },
  ];
  for (const change of refused) {
    assert(!parseReplayRequest({ ...asked, ...change }).ok, JSON.stringify(change));
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(!parseReplayRequest({ ...asked, point: { heads: [word], at: 0 } }).ok, word);
    assert(!parseReplayReply({ type: "replay.changed", id: 1, answer: word }).ok, word);
  }
});
