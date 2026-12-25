/**
 * @module
 * The flow along a connector (#514, ADR-0199): which styles flow, where the pattern is at a time,
 * the dash pattern, the light traced into a 2D context, the roster that caps how many move, and
 * the layer's canvas. Hostile times, widths and caps give an honest answer, never a pattern that
 * never ends or a throw.
 */
import { DURATION } from "@notorious/ui/motion";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import { CONNECTOR_WIDTH, connectorPath } from "@notorious/model/blocks";
import {
  drawFlowLine,
  type FlowCanvas,
  type FlowContext,
  flowDash,
  FlowLayer,
  type FlowLayerHost,
  flowOffset,
  FlowRoster,
  flows,
  MAX_FLOWING,
} from "../src/connectorFlow.ts";
import { FALLBACK_LINE_TOKENS } from "../src/lineTokens.ts";

const {
  flowOn: FLOW_ON,
  flowOff: FLOW_OFF,
  flowThickness: FLOW_THICKNESS,
  flowPeriodMs: FLOW_PERIOD_MS,
} = FALLBACK_LINE_TOKENS;

/**
 * A path from one block's right side to another's left side.
 */
function samplePath() {
  return present(
    connectorPath(
      { block: { kind: "note", x: 0, y: 0, w: 200, h: 100 }, anchor: "right" },
      { block: { kind: "note", x: 400, y: 0, w: 200, h: 100 }, anchor: "left" },
      CONNECTOR_WIDTH,
    ),
    "the path",
  );
}

/**
 * A 2D context that records what it is asked to do.
 */
interface RecordingContext extends FlowContext {
  readonly calls: string[];
  dash: number[];
}

/**
 * A 2D context that records each call it is asked for, by name and values.
 */
function recordingContext(): RecordingContext {
  const calls: string[] = [];
  const record = (name: string) => (...values: unknown[]) => {
    calls.push(`${name}(${values.map(String).join(",")})`);
  };
  const dash: number[] = [];
  // Each drawing call is recorded by name; setLineDash also keeps the pattern it was given.
  const context: RecordingContext = {
    calls,
    dash,
    setTransform: record("setTransform"),
    clearRect: record("clearRect"),
    beginPath: record("beginPath"),
    stroke: record("stroke"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    closePath: record("closePath"),
    setLineDash(segments: number[]) {
      context.dash = [...segments];
      calls.push(`setLineDash(${segments.join(",")})`);
    },
    lineDashOffset: 0,
    lineWidth: 0,
    globalAlpha: 1,
    lineCap: "round",
    lineJoin: "round",
    strokeStyle: "",
  };
  return context;
}

Deno.test("flow: forward and backward flow, none does not, and nothing else does", () => {
  assert(flows("forward") && flows("backward") && !flows("none"));
  for (const word of PROTOTYPE_WORDS) assert(!flows(word), word);
});

Deno.test("flow offset: the pattern runs one period in FLOW_PERIOD_MS and starts again without a jump", () => {
  const cycle = (FLOW_ON + FLOW_OFF) * 2;
  assertEquals(flowOffset(0, "forward", 2), -0);
  assertEquals(flowOffset(FLOW_PERIOD_MS / 2, "forward", 2), -cycle / 2);
  assertEquals(flowOffset(FLOW_PERIOD_MS / 2, "backward", 2), cycle / 2);
  // A whole period later it is where it began.
  assertEquals(flowOffset(FLOW_PERIOD_MS * 7, "forward", 2), -0);
  assertEquals(
    flowOffset(FLOW_PERIOD_MS * 7 + 100, "forward", 2),
    flowOffset(100, "forward", 2),
  );
  // Forward and backward mirror each other.
  assertEquals(flowOffset(300, "forward", 5), -flowOffset(300, "backward", 5));
});

Deno.test("flow offset: a time before zero, huge, or no number is still a place in the pattern", () => {
  const cycle = (FLOW_ON + FLOW_OFF) * 2;
  for (const time of [...NUMERIC_EDGES, -1, -FLOW_PERIOD_MS * 3.25, 2 ** 53, 1e300]) {
    const offset = flowOffset(time, "backward", 2);
    assert(Number.isFinite(offset), String(time));
    assert(offset >= 0 && offset <= cycle, `${time} gave ${offset}`);
  }
  // A width that is no number above zero rests the pattern.
  for (const width of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(flowOffset(300, "forward", width), 0, String(width));
  }
});

Deno.test("flow dash: one lit stretch and one dark, in line widths, in the array it is given", () => {
  const scratch = [9, 9, 9, 9];
  const dash = flowDash(4, scratch);
  assert(dash === scratch, "the same array, so a frame allocates none");
  assertEquals(dash, [FLOW_ON * 4, FLOW_OFF * 4]);
  // A width that is no number above zero draws nothing, rather than a pattern that never ends.
  for (
    const width of [
      0,
      -3,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_VALUE,
    ]
  ) {
    assertEquals(flowDash(width, scratch), [0, 1], String(width));
  }
});

Deno.test("flow line: traced as the line is, dashed, shifted by the clock, at a share of its width", () => {
  const path = samplePath();
  const context = recordingContext();
  const scratch = [0, 1];
  drawFlowLine(context, scratch, path, { opacity: 0.5, flow: "forward" }, 4, "#ffffff", 150);
  assertEquals(context.dash, [FLOW_ON * 4, FLOW_OFF * 4]);
  assertEquals(context.lineDashOffset, flowOffset(150, "forward", 4));
  assertEquals(context.lineWidth, 4 * FLOW_THICKNESS);
  assertEquals([context.globalAlpha, context.strokeStyle], [0.5, "#ffffff"]);
  assertEquals(context.calls.at(-1), "stroke()");
  assertEquals(context.calls.includes(`moveTo(${path.lineStart.x},${path.lineStart.y})`), true);
  assertEquals(context.calls.includes(`lineTo(${path.lineEnd.x},${path.lineEnd.y})`), true);
});

Deno.test("flow line: a line that does not flow, or has no length, draws nothing", () => {
  const path = samplePath();
  const context = recordingContext();
  drawFlowLine(context, [0, 1], path, { opacity: 1, flow: "none" }, 2, "#fff", 0);
  assertEquals(context.calls, []);
  drawFlowLine(
    context,
    [0, 1],
    { ...path, line: [path.lineStart] },
    {
      opacity: 1,
      flow: "forward",
    },
    2,
    "#fff",
    0,
  );
  assertEquals(context.calls, []);
});

Deno.test("flow line: hostile widths, times and colors never throw", () => {
  const path = samplePath();
  for (const width of NUMERIC_EDGES) {
    for (const time of NUMERIC_EDGES) {
      const context = recordingContext();
      drawFlowLine(
        context,
        [0, 1],
        path,
        { opacity: 1, flow: "backward" },
        width,
        "</style>",
        time,
      );
      assert(Number.isFinite(context.lineDashOffset), `${width} ${time}`);
    }
  }
});

Deno.test("flow roster: the first MAX_FLOWING on screen move and the rest on screen are counted still", () => {
  const roster = new FlowRoster();
  const bounds = new Map<string, { bounds: { x: number; y: number; w: number; h: number } }>();
  const total = MAX_FLOWING + 10;
  for (let at = 0; at < total; at++) {
    roster.set(`line-${at}`, true);
    bounds.set(`line-${at}`, { bounds: { x: at, y: 0, w: 5, h: 5 } });
  }
  // One flowing far off screen, one with no path.
  roster.set("far", true);
  bounds.set("far", { bounds: { x: 1e6, y: 0, w: 5, h: 5 } });
  roster.set("hidden", true);
  const drawn: string[] = [];
  roster.visit(bounds, { x: -10, y: -10, w: 1000, h: 100 }, MAX_FLOWING, (id) => drawn.push(id));
  assertEquals(drawn.length, MAX_FLOWING);
  assertEquals(drawn[0], "line-0", "in the order they were set");
  assertEquals([roster.shown, roster.refused], [MAX_FLOWING, 10]);
  // Panning to where only a few are on screen moves them all.
  roster.visit(bounds, { x: 0, y: 0, w: 3, h: 3 }, MAX_FLOWING, () => {});
  assertEquals([roster.shown, roster.refused], [4, 0]);
});

Deno.test("flow roster: stopping a flow, clearing, and hostile caps", () => {
  const roster = new FlowRoster();
  const bounds = new Map([["a", { bounds: { x: 0, y: 0, w: 1, h: 1 } }]]);
  const view = { x: 0, y: 0, w: 10, h: 10 };
  roster.set("a", true);
  roster.set("a", true);
  assertEquals(roster.size, 1, "none twice");
  roster.set("a", false);
  roster.set("never", false);
  assertEquals(roster.size, 0);
  roster.visit(bounds, view, MAX_FLOWING, () => assert(false, "nothing flows"));
  assertEquals([roster.shown, roster.refused], [0, 0]);
  // A cap that is no number above zero lets none move and counts the lot as refused.
  roster.set("a", true);
  for (const cap of [0, -1, Number.NaN]) {
    roster.visit(bounds, view, cap, () => assert(false, String(cap)));
    assertEquals([roster.shown, roster.refused], [0, 1], String(cap));
  }
  roster.clear();
  assertEquals([roster.size, roster.shown, roster.refused], [0, 0, 0]);
});

Deno.test("flow roster: ids that name inherited properties are ids and change nothing", () => {
  const roster = new FlowRoster();
  const bounds = new Map<string, { bounds: { x: number; y: number; w: number; h: number } }>();
  for (const word of PROTOTYPE_WORDS) roster.set(word, true);
  const seen: string[] = [];
  roster.visit(bounds, { x: 0, y: 0, w: 1, h: 1 }, MAX_FLOWING, (id) => seen.push(id));
  assertEquals(seen, [], "no bounds, no flow");
  assertEquals(Object.keys({}).length, 0);
  assertEquals(roster.size, new Set(PROTOTYPE_WORDS).size);
});

/**
 * A page element standing in for the board's host, and the canvas it is given.
 */
function fakeHost(context: FlowContext | null) {
  const attributes = new Map<string, string>();
  const style: Record<string, string> = {};
  const canvas: FlowCanvas = {
    width: 0,
    height: 0,
    style,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    getContext: () => context,
    remove: () => void attributes.set("removed", "yes"),
  };
  const host: FlowLayerHost<FlowCanvas> = {
    ownerDocument: { createElement: () => canvas },
    appendChild: () => attributes.set("appended", "yes"),
  };
  return { host, canvas, style, attributes };
}

Deno.test("flow layer: its canvas is hidden from readers, clicks pass through, and a still frame costs nothing", () => {
  const context = recordingContext();
  const { host, canvas, style, attributes } = fakeHost(context);
  const layer = new FlowLayer(host);
  assertEquals(attributes.get("aria-hidden"), "true");
  assertEquals(attributes.get("data-layer"), "connector-flow");
  assertEquals(style["pointerEvents"], "none");
  assertEquals(attributes.get("appended"), "yes");
  // Resting before anything was drawn does nothing.
  layer.rest();
  assertEquals(context.calls, []);
  assert(layer.begin({ x: 100, y: -50, zoom: 0.5 }, { width: 800, height: 600, resolution: 2 }));
  assertEquals([canvas.width, canvas.height], [1600, 1200]);
  assertEquals(context.calls.slice(0, 3), [
    "setTransform(1,0,0,1,0,0)",
    "clearRect(0,0,1600,1200)",
    "setTransform(1,0,0,1,-100,50)",
  ]);
  layer.line(samplePath(), { opacity: 1, flow: "forward" }, 2, "#fff", 0);
  layer.end();
  assertEquals(context.dash, []);
  assertEquals(context.globalAlpha, 1);
  // Clears once when nothing flows any more, then costs nothing.
  context.calls.length = 0;
  layer.rest();
  assertEquals(context.calls, ["setTransform(1,0,0,1,0,0)", "clearRect(0,0,1600,1200)"]);
  layer.rest();
  assertEquals(context.calls.length, 2);
  layer.destroy();
  assertEquals(attributes.get("removed"), "yes");
});

Deno.test("flow layer: a page with no 2D context draws nothing and says so", () => {
  const { host } = fakeHost(null);
  const layer = new FlowLayer(host);
  assertEquals(
    layer.begin({ x: 0, y: 0, zoom: 1 }, { width: 10, height: 10, resolution: 1 }),
    false,
  );
  layer.line(samplePath(), { opacity: 1, flow: "forward" }, 2, "#fff", 0);
  layer.end();
  layer.rest();
});

Deno.test("flow layer: a board of no size or a hostile camera still gets a canvas of at least a pixel", () => {
  const context = recordingContext();
  const { host, canvas } = fakeHost(context);
  const layer = new FlowLayer(host);
  layer.begin({ x: Number.NaN, y: 0, zoom: Number.NaN }, { width: 0, height: -5, resolution: 0 });
  assertEquals([canvas.width, canvas.height], [1, 1]);
});

Deno.test("flow layer: a frame is lit as the tokens it was begun with measure (#1831)", () => {
  assertEquals(FLOW_PERIOD_MS, DURATION["duration-flow"], "one period is the kit's duration");
  const context = recordingContext();
  const layer = new FlowLayer(fakeHost(context).host);
  const size = { width: 10, height: 10, resolution: 1 };
  const tokens = { flowOn: 3, flowOff: 1, flowThickness: 0.25, flowPeriodMs: 200 };
  layer.begin({ x: 0, y: 0, zoom: 1 }, size, tokens);
  layer.line(samplePath(), { opacity: 1, flow: "backward" }, 2, "#fff", 50);
  assertEquals(context.dash, [6, 2]);
  assertEquals(context.lineDashOffset, 2, "a quarter of a period of eight");
  assertEquals(context.lineWidth, 0.5);
  // The next frame reads the theme of its own time.
  layer.begin({ x: 0, y: 0, zoom: 1 }, size);
  layer.line(samplePath(), { opacity: 1, flow: "backward" }, 2, "#fff", 0);
  assertEquals(context.dash, [FLOW_ON * 2, FLOW_OFF * 2]);
});
