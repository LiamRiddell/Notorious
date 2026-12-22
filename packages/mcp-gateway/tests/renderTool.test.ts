/**
 * The render tool (renderTool.ts, #660, ADR-0142): `board_clipboard_copy_image` is offered only
 * with a render runner, refuses a board out of scope or not in the vault before any window is
 * asked, answers the window's picture as MCP image content ahead of its sentence, and passes a
 * refusal through by its code. `board_export_pdf` answers its PDF as an embedded resource with its
 * page counts (#236). The commands are the export extras plugin's, handed in here as stand-ins
 * (`renderStandIns.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { RenderedImage } from "@notorious/protocol";
import {
  AgentSession,
  checkSentence,
  documentSentence,
  fileSentence,
  imageSentence,
  McpGateway,
  mcpResult,
  type RenderOutcome,
  type RenderRunner,
  type Scope,
} from "../module.ts";
import { renderRegistry } from "./renderStandIns.ts";

const VAULT = "01JB8Q00000000000000000VLT";
const MINE = "01JB8Q00000000000000000BRD";
const OTHERS = "01JB8Q00000000000000000XYZ";
const BLOCK = "01JB8Q00000000000000000BLK";
const TOOL = "board_clipboard_copy_image";

const PICTURE: RenderedImage = {
  data: "iVBORw0KGgo=",
  width: 240,
  height: 120,
  scale: 2,
  scaledDown: false,
};

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A runner that records every call and answers `outcome`.
 */
function recordingRunner(outcome: RenderOutcome) {
  const calls: unknown[][] = [];
  const runner: RenderRunner = (command, board, input, vault) => {
    calls.push([command, board, input, vault]);
    return Promise.resolve(outcome);
  };
  return { runner, calls };
}

/**
 * A gateway with `render`, and a session on it with `scope`.
 */
function setUp(scope: Scope, render: RenderRunner | undefined) {
  const gateway = new McpGateway({
    registry: renderRegistry(),
    boards: { list: () => [{ id: MINE, name: "Trip" }] },
    connect: () => {
      throw new Error("no board connections in these tests");
    },
    ...(render === undefined ? {} : { render }),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

let nextId = 10;

/**
 * Calls a tool and answers its raw result.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: unknown,
): Promise<Record<string, unknown>> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  return isRecord(result) ? result : {};
}

/**
 * The names of the tools a session is offered.
 */
async function toolNames(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/list", params: {} },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const tools = isRecord(result) && Array.isArray(result["tools"]) ? result["tools"] : [];
  return tools.flatMap((tool) =>
    isRecord(tool) && typeof tool["name"] === "string" ? [tool["name"]] : []
  );
}

/**
 * The refusal code of a result, or null when it is not a refusal.
 */
function codeOf(result: Record<string, unknown>): unknown {
  const content = result["structuredContent"];
  return result["isError"] === true && isRecord(content) ? content["code"] : null;
}

const WHOLE: Scope = { readOnly: false, boards: "all", vault: VAULT };
const READER: Scope = { readOnly: true, boards: [MINE], vault: VAULT };

Deno.test("render tool: offered only with a runner, to readers too", async () => {
  const without = setUp(WHOLE, undefined);
  assert(!(await toolNames(without.gateway, without.session)).includes(TOOL));
  const { runner } = recordingRunner({ ok: true, image: PICTURE });
  const reader = setUp(READER, runner);
  assert((await toolNames(reader.gateway, reader.session)).includes(TOOL));
  const result = await call(reader.gateway, reader.session, TOOL, { board: MINE, blocks: [BLOCK] });
  assertEquals(result["isError"], undefined);
});

Deno.test("render tool: the picture comes first as image content, then its sentence", async () => {
  const { runner, calls } = recordingRunner({ ok: true, image: PICTURE });
  const { gateway, session } = setUp(WHOLE, runner);
  const result = await call(gateway, session, TOOL, { board: MINE, blocks: [BLOCK], scale: 3 });
  assertEquals(calls, [["board.clipboard.copy_image", MINE, { blocks: [BLOCK], scale: 3 }, VAULT]]);
  assertEquals(result["content"], [
    { type: "image", data: PICTURE.data, mimeType: "image/png" },
    { type: "text", text: "A 240 by 120 pixel PNG at 2 pixels a board unit." },
  ]);
  assertEquals(result["structuredContent"], {
    width: 240,
    height: 120,
    scale: 2,
    scaledDown: false,
  });
});

Deno.test("render tool: out of scope, a board not in the vault, no runner, all refused", async () => {
  const { runner, calls } = recordingRunner({ ok: true, image: PICTURE });
  const reader = setUp(READER, runner);
  const elsewhere = await call(reader.gateway, reader.session, TOOL, {
    board: OTHERS,
    blocks: [BLOCK],
  });
  assertEquals(codeOf(elsewhere), "not_allowed");
  const whole = setUp(WHOLE, runner);
  const absent = await call(whole.gateway, whole.session, TOOL, { board: OTHERS, blocks: [BLOCK] });
  assertEquals(codeOf(absent), "no_board");
  assertEquals(calls, [], "no window is asked for a board refused up front");
  const without = setUp(WHOLE, undefined);
  const none = await call(without.gateway, without.session, TOOL, { board: MINE, blocks: [BLOCK] });
  assertEquals(codeOf(none), "not_allowed");
});

Deno.test("render tool: a refusal from the window passes through by its code", async () => {
  for (const code of ["no_board", "missing", "too_large", "rate_limited"] as const) {
    const { runner } = recordingRunner({ ok: false, code, message: "the window said no" });
    const { gateway, session } = setUp(WHOLE, runner);
    const result = await call(gateway, session, TOOL, { board: MINE, blocks: [BLOCK] });
    assertEquals(codeOf(result), code);
    assertEquals(result["content"], [{
      type: "text",
      text: `Refused (${code}): the window said no`,
    }]);
  }
});

Deno.test("render tool: hostile input is refused before any window is asked", async () => {
  const { runner, calls } = recordingRunner({ ok: true, image: PICTURE });
  const { gateway, session } = setUp(WHOLE, runner);
  const hostile: unknown[] = [
    { board: MINE },
    { board: MINE, blocks: [] },
    { board: MINE, blocks: [BLOCK, BLOCK] },
    { board: MINE, blocks: [BLOCK], scale: 0 },
    { board: MINE, blocks: [BLOCK], scale: 5 },
    { board: MINE, blocks: [BLOCK], scale: 1.5 },
    { board: MINE, blocks: [BLOCK], scale: "2" },
    { board: MINE, blocks: ["<script>alert(1)</script>"] },
    { board: MINE, blocks: Array.from({ length: 100_000 }, () => BLOCK) },
    ...PROTOTYPE_WORDS.map((word) => ({ board: word, blocks: [BLOCK] })),
    ...PROTOTYPE_WORDS.map((word) => ({ board: MINE, blocks: [BLOCK], [word]: 1 })),
  ];
  await expectPrototypeUntouched(async () => {
    for (const args of hostile) {
      const result = await call(gateway, session, TOOL, args);
      assertEquals(result["isError"], true, JSON.stringify(args).slice(0, 80));
    }
  });
  assertEquals(calls, []);
});

Deno.test("render tool: a block named like a prototype word reaches the window as text", async () => {
  const { runner, calls } = recordingRunner({ ok: false, code: "missing", message: "not here" });
  const { gateway, session } = setUp(WHOLE, runner);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const result = await call(gateway, session, TOOL, { board: MINE, blocks: [word] });
      assert(codeOf(result) === "missing" || codeOf(result) === "invalid", word);
    }
  });
  for (const [, , input] of calls) {
    assert(isRecord(input) && Array.isArray(input["blocks"]));
    assertEquals(typeof input["blocks"][0], "string");
  }
});

Deno.test("imageSentence: the size, the scale rounded, and a scaled down picture", () => {
  assertEquals(
    imageSentence({ width: 1, height: 1, scale: 1, scaledDown: false }),
    "A 1 by 1 pixel PNG at 1 pixels a board unit.",
  );
  assertEquals(
    imageSentence({ width: 8192, height: 300, scale: 0.123456, scaledDown: true }),
    "A 8192 by 300 pixel PNG, scaled down to 0.12 pixels a board unit to fit.",
  );
  assertEquals(
    imageSentence({ width: 10, height: 10, scale: 2.5, scaledDown: false }),
    "A 10 by 10 pixel PNG at 2.5 pixels a board unit.",
  );
});

Deno.test("mcpResult: pictures go ahead of the text, and a result without any is unchanged", () => {
  const text = { type: "text" as const, text: "hello" };
  const image = { type: "image" as const, data: "AAAA", mimeType: "image/png" as const };
  assertEquals(mcpResult({ content: [text] }), { content: [text] });
  assertEquals(mcpResult({ content: [text], images: [image], isError: false }), {
    content: [image, text],
    isError: false,
  });
  assertEquals(mcpResult({ content: [], images: [] }), { content: [] });
});

Deno.test("render tool: a PDF comes first as an embedded resource, then its pages (#236)", async () => {
  const document = { data: "JVBERi0=", pages: 3, scaledDown: 1 };
  const { runner, calls } = recordingRunner({ ok: true, document });
  const { gateway, session } = setUp(WHOLE, runner);
  const result = await call(gateway, session, "board_export_pdf", { board: MINE, scale: 1 });
  assertEquals(calls, [["board.export.pdf", MINE, { scale: 1 }, VAULT]]);
  assertEquals(result["content"], [
    {
      type: "resource",
      resource: {
        uri: `notorious://boards/${MINE}/export.pdf`,
        mimeType: "application/pdf",
        blob: "JVBERi0=",
      },
    },
    { type: "text", text: "A PDF of 3 pages; 1 scaled down to fit 8,192 pixels." },
  ]);
  assertEquals(result["structuredContent"], { pages: 3, scaledDown: 1 });
  assertEquals(
    documentSentence({ pages: 1, scaledDown: 0 }),
    "A PDF of one page, a frame or the selection on each.",
  );
  // A refusal passes through by its code, as a picture's does.
  const refused = recordingRunner({ ok: false, code: "too_large", message: "past 16 MB" });
  const other = setUp(WHOLE, refused.runner);
  const answer = await call(other.gateway, other.session, "board_export_pdf", { board: MINE });
  assertEquals(codeOf(answer), "too_large");
});

Deno.test("render tool: a diagram's SVG or source comes first as text, then what it is (#1263)", async () => {
  const svg = '<svg width="20" height="10"></svg>';
  const file = {
    name: "Flow chart.svg",
    mimeType: "image/svg+xml" as const,
    text: svg,
    width: 20,
    height: 10,
  };
  const { runner, calls } = recordingRunner({ ok: true, file });
  const { gateway, session } = setUp(WHOLE, runner);
  const input = { board: MINE, block: BLOCK, format: "svg" };
  const result = await call(gateway, session, "board_mermaid_export", input);
  assertEquals(calls, [["board.mermaid.export", MINE, { block: BLOCK, format: "svg" }, VAULT]]);
  assertEquals(result["content"], [
    {
      type: "resource",
      resource: {
        uri: `notorious://boards/${MINE}/Flow%20chart.svg`,
        mimeType: "image/svg+xml",
        text: svg,
      },
    },
    { type: "text", text: "The diagram drawn as SVG, 20 by 10 pixels, Flow chart.svg." },
  ]);
  assertEquals(result["structuredContent"], {
    name: "Flow chart.svg",
    mimeType: "image/svg+xml",
    width: 20,
    height: 10,
  });
  assertEquals(
    fileSentence({ name: "Flowchart.mmd", mimeType: "text/vnd.mermaid" }),
    "The Mermaid source of the diagram, Flowchart.mmd.",
  );
  // A format no diagram is answered in is refused before any window is asked.
  const other = recordingRunner({ ok: true, file });
  const refused = setUp(WHOLE, other.runner);
  const bad = await call(refused.gateway, refused.session, "board_mermaid_export", {
    board: MINE,
    block: BLOCK,
    format: "gif",
  });
  assertEquals(codeOf(bad), "invalid");
  assertEquals(other.calls, []);
});

Deno.test("render tool: the runner is told which boards a limited agent may see", async () => {
  // A board link card in a picture shows its board's name and preview, so the window needs to know
  // which boards the reader may see (ADR-0072 addendum): the whole scope's list, or nothing for
  // an agent that sees every board.
  const seen: (readonly string[] | undefined)[] = [];
  const runner: RenderRunner = (_command, _board, _input, _vault, visible) => {
    seen.push(visible);
    return Promise.resolve({ ok: true, image: PICTURE });
  };
  const limited = setUp({ readOnly: false, boards: [MINE, OTHERS], vault: VAULT }, runner);
  await call(limited.gateway, limited.session, TOOL, { board: MINE, blocks: [BLOCK] });
  const whole = setUp(WHOLE, runner);
  await call(whole.gateway, whole.session, TOOL, { board: MINE, blocks: [BLOCK] });
  const reader = setUp(READER, runner);
  await call(reader.gateway, reader.session, "board_export_image", { board: MINE });
  assertEquals(seen, [[MINE, OTHERS], undefined, [MINE]]);
  // A scope widened mid-session is read afresh on the next call, never remembered.
  limited.session.widen({ readOnly: false, boards: "all", vault: VAULT });
  await call(limited.gateway, limited.session, TOOL, { board: MINE, blocks: [BLOCK] });
  assertEquals(seen[3], undefined);
});

Deno.test("render tool: a source check answers its sentence and structure, and refuses a hostile source first (#1905)", async () => {
  const found = {
    type: "Flowchart",
    problems: [{ message: "Expecting 'NODE'", line: 2, column: 9 }],
  };
  const { runner, calls } = recordingRunner({ ok: true, check: found });
  const { gateway, session } = setUp(WHOLE, runner);
  const source = "flowchart LR\n  a -->";
  const result = await call(gateway, session, "board_mermaid_check", { board: MINE, source });
  assertEquals(calls, [["board.mermaid.check", MINE, { source }, VAULT]]);
  assertEquals(result["content"], [{
    type: "text",
    text: "The source does not read as a Flowchart. line 2, column 9: Expecting 'NODE'",
  }]);
  assertEquals(result["structuredContent"], found);
  // The sentences: a source that reads, a problem with a line alone, and one with no place.
  assertEquals(
    checkSentence({ type: "Gantt chart", problems: [] }),
    "The source reads as a Gantt chart.",
  );
  assertEquals(
    checkSentence({ type: "Pie chart", problems: [{ message: "bad", line: 3, column: null }] }),
    "The source does not read as a Pie chart. line 3: bad",
  );
  assertEquals(
    checkSentence({
      type: "Mermaid diagram",
      problems: [{ message: "bad", line: null, column: null }],
    }),
    "The source does not read as a Mermaid diagram. bad",
  );
  // An empty, oversized or script-shaped source is refused before any window is asked.
  const other = recordingRunner({ ok: true, check: found });
  const refused = setUp(WHOLE, other.runner);
  for (const bad of ["", "x".repeat(50_001), "a[<script>x</script>]", "a[<b onclick=1>]"]) {
    const answer = await call(refused.gateway, refused.session, "board_mermaid_check", {
      board: MINE,
      source: bad,
    });
    assertEquals(codeOf(answer), "invalid");
  }
  assertEquals(other.calls, []);
});
