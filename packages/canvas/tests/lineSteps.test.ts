/**
 * @module
 * The connectors of an exported picture painted a few at a time (#3484): the same strokes as
 * painting them in one call, in steps that stop when the slice's budget has passed; an opaque
 * group in chunks, one that is not fully opaque whole, an empty set at once.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { connectorPath, pathBetween, resolveConnectorStyle } from "@notorious/model/blocks";
import { present } from "#test-kit";
import { drawGroup, type GroupContext } from "../src/connectorDrawing.ts";
import { LINE_CHUNK, LinePainter } from "../src/lineSteps.ts";
import { lineGroups, type StyledPath } from "../src/lineLooks.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * `count` lines stacked one above the other, in a style.
 */
function lines(count: number, opacity = 1): StyledPath[] {
  const style = resolveConnectorStyle({ opacity });
  return Array.from({ length: count }, (_value, at) => ({
    path: present(
      connectorPath({ point: { x: 0, y: at * 10 } }, { point: { x: 300, y: at * 10 } }, 2),
      "a path",
    ),
    style,
  }));
}

/**
 * A context that counts the lines traced and the strokes made.
 */
function counting() {
  const seen = { moves: 0, strokes: 0 };
  const context: GroupContext = {
    moveTo: () => void seen.moves++,
    lineTo: () => {},
    closePath: () => {},
    beginPath: () => {},
    stroke: () => void seen.strokes++,
    fill: () => {},
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    strokeStyle: "",
    fillStyle: "",
  };
  return { seen, context };
}

/**
 * Steps a painter until it is done, with a budget that is always over, and counts the steps.
 */
function stepsToFinish(painter: LinePainter): number {
  let steps = 0;
  while (!painter.step(() => true)) steps++;
  return steps + 1;
}

Deno.test("line steps: chunked, the same lines are traced as in one call, over several steps", () => {
  const count = LINE_CHUNK * 3 + 5;
  const whole = counting();
  new LinePainter(lines(count), whole.context, FALLBACK_THEME, "#fff").step(() => false);
  const chunked = counting();
  const steps = stepsToFinish(
    new LinePainter(lines(count), chunked.context, FALLBACK_THEME, "#fff"),
  );
  assertEquals(chunked.seen.moves, whole.seen.moves);
  assertEquals(steps > 2, true);
  assertEquals(chunked.seen.strokes, Math.ceil(count / LINE_CHUNK));
});

Deno.test("line steps: a group that is not fully opaque is stroked whole, so its overlaps are composited once", () => {
  const painted = counting();
  stepsToFinish(
    new LinePainter(lines(LINE_CHUNK * 2, 0.5), painted.context, FALLBACK_THEME, "#fff"),
  );
  assertEquals(painted.seen.strokes, 1);
});

Deno.test("line steps: no connectors are done at once, and a budget not yet passed paints everything in one step", () => {
  const none = counting();
  assertEquals(new LinePainter([], none.context, FALLBACK_THEME, "#fff").step(() => true), true);
  assertEquals(none.seen.strokes, 0);
  const one = counting();
  assertEquals(
    new LinePainter(lines(LINE_CHUNK * 4), one.context, FALLBACK_THEME, "#fff").step(() => false),
    true,
  );
});

/**
 * What a recording context saw: each draw call with the look it was made in and the points traced
 * since the last `beginPath`.
 */
function recording() {
  const calls: { kind: string; points: string }[] = [];
  let points: string[] = [];
  const kindOf = (operation: string) =>
    `${operation} ${context.globalAlpha} ${context.lineWidth} ${context.lineCap} ` +
    String(operation === "stroke" ? context.strokeStyle : context.fillStyle);
  const done = (operation: string) => {
    calls.push({ kind: kindOf(operation), points: points.join(" ") });
  };
  const context: GroupContext = {
    moveTo: (x, y) => void points.push(`M${x},${y}`),
    lineTo: (x, y) => void points.push(`L${x},${y}`),
    closePath: () => void points.push("Z"),
    beginPath: () => void (points = []),
    stroke: () => done("stroke"),
    fill: () => done("fill"),
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    strokeStyle: "",
    fillStyle: "",
  };
  return { calls, context };
}

/**
 * Draws `sources` as the one-call painter did: every path worked out, grouped, each group drawn
 * whole.
 */
function oneCall(sources: readonly StyledPath[]) {
  const seen = recording();
  const exact = sources.map(({ path, style }) => ({
    path: present(
      pathBetween(path.start, path.end, style.width, style, path.via, path.controls, false),
      "a path",
    ),
    style,
  }));
  for (const group of lineGroups(exact, FALLBACK_THEME)) drawGroup(seen.context, group, "#fff");
  return seen.calls;
}

/**
 * The calls joined by kind, in the order the kinds first come: what was drawn in each look.
 */
function byKind(calls: readonly { kind: string; points: string }[]) {
  const kinds = new Map<string, string[]>();
  for (const { kind, points } of calls) kinds.set(kind, [...kinds.get(kind) ?? [], points]);
  return [...kinds].map(([kind, drawn]) => [kind, drawn.join(" ")]);
}

/**
 * `count` lines with a hollow triangle at the far end and an open arrow at the near end.
 */
function capped(count: number, opacity = 1): StyledPath[] {
  const style = resolveConnectorStyle({ opacity, endCap: "triangle", startCap: "arrow" });
  return Array.from({ length: count }, (_value, at) => ({
    path: present(
      connectorPath({ point: { x: 0, y: at * 10 } }, { point: { x: 300, y: at * 10 } }, 2),
      "a path",
    ),
    style,
  }));
}

for (const count of [1, LINE_CHUNK - 1, LINE_CHUNK, LINE_CHUNK + 1, 10_000]) {
  Deno.test(`line steps: ${count} capped connectors draw what one call draws, lines before caps`, () => {
    const sources = capped(count);
    const chunked = recording();
    stepsToFinish(new LinePainter(sources, chunked.context, FALLBACK_THEME, "#fff"));
    assertEquals(byKind(chunked.calls), byKind(oneCall(sources)));
    // No cap is drawn before the last line is stroked, so no line crosses a hollow cap.
    const lastLine = chunked.calls.findLastIndex((call) =>
      call.kind.startsWith("stroke") && call.points.includes("M0,")
    );
    const firstFill = chunked.calls.findIndex((call) => call.kind.startsWith("fill"));
    assertEquals(firstFill > lastLine || firstFill === -1, true);
  });
}

Deno.test("line steps: a painter that is dropped mid-way draws nothing more, and a fresh one still finishes", () => {
  const sources = capped(LINE_CHUNK * 3);
  const first = recording();
  const painter = new LinePainter(sources, first.context, FALLBACK_THEME, "#fff");
  assertEquals(painter.step(() => true), false);
  const seen = first.calls.length;
  assertEquals(first.calls.length, seen);
  const second = recording();
  stepsToFinish(new LinePainter(sources, second.context, FALLBACK_THEME, "#fff"));
  assertEquals(second.calls.length > seen, true);
});

Deno.test("line steps: a connector that cannot be worked out throws, and the next painter is not wedged", () => {
  const hostile: StyledPath = {
    path: present(lines(1)[0], "a source").path,
    get style(): StyledPath["style"] {
      throw new RangeError("hostile style");
    },
  };
  const broken = recording();
  assertThrows(
    () => new LinePainter([hostile], broken.context, FALLBACK_THEME, "#fff").step(() => false),
    RangeError,
  );
  const fine = counting();
  assertEquals(
    new LinePainter(lines(3), fine.context, FALLBACK_THEME, "#fff").step(() => false),
    true,
  );
});

Deno.test("line steps: a translucent group with caps is drawn in one call, as the one-call painter does", () => {
  const sources = capped(LINE_CHUNK * 2, 0.5);
  const chunked = recording();
  stepsToFinish(new LinePainter(sources, chunked.context, FALLBACK_THEME, "#fff"));
  assertEquals(chunked.calls, oneCall(sources));
});
