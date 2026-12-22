/**
 * @module
 * Tests for the everyday run's page driver (#1379): reads go through the page's bound function
 * with ids no page load uses and refuse what the core or the page refuses, names are passed to
 * the page as data and never as script, gestures are sent as a device sends them, and a wait
 * that never ends is a `TimeoutError` naming what was waited for.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import {
  fieldsOf,
  number,
  optional,
  read,
  text,
  unknownValue,
  ValidationError,
} from "@notorious/validation";
import { ArgumentError, IOError, NotFoundError, TimeoutError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DevToolsSession } from "../../smoke/devTools.ts";
import {
  coveredByRectangle,
  DRAG_STEPS,
  MODIFIERS,
  PageDriver,
  shadowReach,
  waitFor,
} from "../../smoke/pageDriver.ts";
import { fakeTransport, type SentRequest } from "./fakeDevTools.ts";

/**
 * The fields of an input event the tests look at.
 */
const INPUT_EVENT = fieldsOf({
  type: text({ max: 100 }),
  button: optional(unknownValue()),
  buttons: optional(unknownValue()),
  clickCount: optional(unknownValue()),
  modifiers: optional(unknownValue()),
  key: optional(unknownValue()),
  windowsVirtualKeyCode: optional(unknownValue()),
  x: optional(number({ min: -1e6, max: 1e6 })),
  y: optional(number({ min: -1e6, max: 1e6 })),
});

/**
 * A request as the session sent it: its parameters.
 */
const SENT = fieldsOf({ params: unknownValue() });

/**
 * An evaluation's expression.
 */
const EVALUATION = fieldsOf({ expression: text({ max: 1_000_000 }) });

/**
 * A driver whose page answers each evaluation with `evaluate(expression)`, as DevTools carries a
 * value back, and every other request with an empty result; and what it was sent.
 */
function driver(evaluate: (expression: string) => unknown = () => null) {
  const fake = fakeTransport((request: SentRequest) => {
    if (request.method !== "Runtime.evaluate") {
      return [JSON.stringify({ id: request.id, result: {} })];
    }
    const { expression } = read(EVALUATION, request.params);
    const answer = evaluate(expression);
    const result = answer instanceof Error
      ? { result: {}, exceptionDetails: { text: answer.message } }
      : { result: { value: answer } };
    return [JSON.stringify({ id: request.id, result })];
  });
  const page = new PageDriver(new DevToolsSession(fake.transport, 1_000));
  const sent = () =>
    fake.sent.map((message) => read(INPUT_EVENT, read(SENT, JSON.parse(message)).params));
  return { page, sent };
}

Deno.test("page driver: a wait answers what it waited for", async () => {
  let asked = 0;
  const value = await waitFor("the third look", () => {
    asked += 1;
    return Promise.resolve(asked >= 3 ? "seen" : null);
  }, 5_000);
  assertEquals(value, "seen");
  assertEquals(asked, 3);
});

Deno.test("page driver: a wait that never ends names what never happened", async () => {
  const error = await assertRejects(
    () => waitFor("the board showing", () => Promise.resolve(null), 50),
    TimeoutError,
  );
  assertStringIncludes(error.message, "the board showing did not happen within 50 ms");
});

Deno.test("page driver: a read goes through the bound function with a fresh high id", async () => {
  const expressions: string[] = [];
  const { page } = driver((expression) => {
    expressions.push(expression);
    return { ok: true, type: "reply", id: 1, value: { vault: null } };
  });
  assertEquals(await page.request("app.state", {}), { vault: null });
  await page.request("board.open", { board: "B" });
  const ids = expressions.map((expression) => {
    const json = expression.slice(expression.indexOf("(") + 1, expression.lastIndexOf(")"));
    return read(fieldsOf({ id: number({ min: 0, max: 1e10, whole: true }) }), JSON.parse(json)).id;
  });
  assert(ids.every((id) => id > 4_000_000_000), "far above the page's own ids");
  assertEquals(ids[1], (ids[0] ?? 0) + 1);
  assertStringIncludes(expressions[0] ?? "", "window.bindings.notoriousRequest(");
});

Deno.test("page driver: a refusal from the core or the page is an IOError", async () => {
  const refused = driver(() => ({ ok: false, error: { message: "A dialog is already open" } }));
  const error = await assertRejects(() => refused.page.request("app.state", {}), IOError);
  assertStringIncludes(error.message, "A dialog is already open");
  const threw = driver(() => new Error("bindings is not defined"));
  await assertRejects(() => threw.page.request("app.state", {}), IOError, "bindings");
  const garbage = driver(() => "not a reply");
  await assertRejects(() => garbage.page.request("app.state", {}), ValidationError);
});

Deno.test("page driver: a name reaches the page as data, never as script", async () => {
  const expressions: string[] = [];
  const { page } = driver((expression) => {
    expressions.push(expression);
    return null;
  });
  for (const name of [...TEXT_EDGES.slice(0, 13), ...PROTOTYPE_WORDS, '");alert(1);("']) {
    assertEquals(await page.elementCenter("button", name), null);
    assertStringIncludes(expressions.at(-1) ?? "", `const wanted = ${JSON.stringify(name)};`);
  }
  assertStringIncludes(expressions.at(-1) ?? "", 'querySelectorAll("button")');
});

Deno.test("page driver: an element's center is read, and an odd answer refused", async () => {
  assertEquals(await driver(() => ({ x: 26, y: 26 })).page.elementCenter("button", "Main menu"), {
    x: 26,
    y: 26,
  });
  await assertRejects(
    () => driver(() => ({ x: "26", y: 26 })).page.elementCenter("button", "Main menu"),
    ValidationError,
  );
});

Deno.test("page driver: a double click is two presses counted one and two", async () => {
  const { page, sent } = driver();
  await page.click({ x: 10, y: 20 }, 2, MODIFIERS.shift);
  const events = sent();
  assertEquals(events.map((event) => event.type), [
    "mouseMoved",
    "mousePressed",
    "mouseReleased",
    "mousePressed",
    "mouseReleased",
  ]);
  assertEquals(events[0]?.button, "none", "a move with no button held names none");
  assertEquals(events.map((event) => event.clickCount).slice(1), [1, 1, 2, 2]);
  assert(events.every((event) => event.modifiers === MODIFIERS.shift));
});

Deno.test("page driver: a drag holds the button through every move", async () => {
  const { page, sent } = driver();
  await page.drag({ x: 0, y: 0 }, { x: 120, y: 60 });
  const events = sent();
  const moves = events.filter((event) => event.type === "mouseMoved").slice(1);
  assertEquals(moves.length, DRAG_STEPS);
  assert(moves.every((event) => event.buttons === 1 && event.button === "left"));
  assertEquals(moves.at(-1)?.x, 120);
  assertEquals(events.at(-1)?.type, "mouseReleased");
  assertEquals([events.at(-1)?.x, events.at(-1)?.y], [120, 60]);
});

Deno.test("page driver: a key is pressed and let go with its code and modifiers", async () => {
  const { page, sent } = driver();
  await page.key("End", MODIFIERS.control);
  const events = sent();
  assertEquals(events.map((event) => event.type), ["rawKeyDown", "keyUp"]);
  assert(events.every((event) => event.key === "End" && event.windowsVirtualKeyCode === 35));
  assert(events.every((event) => event.modifiers === MODIFIERS.control));
});

Deno.test("page driver: a field is chosen by a whole index, and a missing one says so", async () => {
  const expressions: string[] = [];
  const { page } = driver((expression) => {
    expressions.push(expression);
    return expression.includes("fields[1]");
  });
  assertEquals(await page.selectField(1.9), true);
  assertEquals(await page.selectField(4), false);
  assertEquals(await page.selectField(Number.NaN), false);
  assertStringIncludes(expressions[0] ?? "", "fields[1]");
});

Deno.test("page driver: a picture of the page is decoded from DevTools' base64", async () => {
  const fake = fakeTransport((request) => [
    JSON.stringify({ id: request.id, result: { data: btoa("\u0089PNG") } }),
  ]);
  const page = new PageDriver(new DevToolsSession(fake.transport, 1_000));
  assertEquals([...(await page.screenshot())], [0x89, 0x50, 0x4e, 0x47]);
});

Deno.test("page driver: a control scrolled out of a dialog is brought into view by name", async () => {
  const expressions: string[] = [];
  const { page } = driver((expression) => {
    expressions.push(expression);
    return expression.includes('"Browse"');
  });
  assertEquals(await page.reveal('[role="dialog"] button', "Browse"), true);
  assertEquals(await page.reveal('[role="dialog"] button', "Export"), false);
  for (const name of [...PROTOTYPE_WORDS, '");document.body.remove();("']) {
    await page.reveal("button", name);
    assertStringIncludes(expressions.at(-1) ?? "", `const wanted = ${JSON.stringify(name)};`);
  }
  assertStringIncludes(expressions[0] ?? "", "scrollIntoView");
});

Deno.test("page driver: points the board shows uncovered are read, and odd answers refused", async () => {
  // Each answer the page gives is read by its schema: two points, two answers.
  assertEquals(
    await driver(() => ({ shows: [true, false], covers: [] })).page.boardShowsAt([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ]),
    [true, false],
  );
  await assertRejects(
    () => driver(() => ({ shows: [true, "yes"], covers: [] })).page.boardShowsAt([{ x: 1, y: 2 }]),
    ValidationError,
  );
  await assertRejects(
    () => driver(() => [true]).page.boardShowsAt([{ x: 1, y: 2 }]),
    ValidationError,
  );
  await assertRejects(
    () =>
      driver(() => ({ shows: [true], covers: [] })).page.boardShowsAt([{ x: 1, y: 2 }, {
        x: 3,
        y: 4,
      }]),
    ArgumentError,
  );
  // The script the page runs asks the pointer which element is at each point.
  const expressions: string[] = [];
  await driver((expression) => {
    expressions.push(expression);
    return { shows: [], covers: [] };
  }).page.boardShowsAt([]);
  assertStringIncludes(
    expressions[0] ?? "",
    "document.elementFromPoint(point.x, point.y) === board",
  );
});

Deno.test("page driver: a translucent banner over a point covers it, one beside it does not", async () => {
  const banner = { x: 100, y: 100, width: 400, height: 50 };
  const answer = await driver(() => ({ shows: [true, true, true, true], covers: [banner] }))
    .page.boardShowsAt([
      { x: 200, y: 120 },
      { x: 200, y: 160 },
      { x: 50, y: 120 },
      { x: 500, y: 120 },
    ]);
  // Inside the band is covered even though the pointer reaches the board there; the edges follow
  // the half open box: the left and top edges are in, the right and bottom edges are out.
  assertEquals(answer, [false, true, true, true]);
  assertEquals(coveredByRectangle({ x: 100, y: 100 }, [banner]), true);
  assertEquals(coveredByRectangle({ x: 500, y: 150 }, [banner]), false);
  assertEquals(coveredByRectangle({ x: 499.9, y: 149.9 }, [banner]), true);
  assertEquals(coveredByRectangle({ x: 200, y: 120 }, []), false);
  assertEquals(coveredByRectangle({ x: Number.NaN, y: 120 }, [banner]), false);
  // A point the pointer does not reach the board at stays uncovered by the board whatever covers.
  assertEquals(
    await driver(() => ({ shows: [false], covers: [] })).page.boardShowsAt([{ x: 1, y: 1 }]),
    [false],
  );
});

Deno.test("page driver: the pixel ratio is read, and one no screen has refused", async () => {
  assertEquals(await driver(() => 1.5).page.pixelRatio(), 1.5);
  for (const odd of [0, -1, Number.NaN, "2", null, 100]) {
    await assertRejects(() => driver(() => odd).page.pixelRatio(), ValidationError, undefined);
  }
});

/**
 * A driver whose page answers a reference to an element with `objectId` (none when null), and
 * whose DOM refuses a file when `refuse` is set; and the methods it was sent, in order.
 */
function fileDriver(objectId: string | null, refuse = false) {
  const methods: { method: string; params: unknown }[] = [];
  const fake = fakeTransport((request: SentRequest) => {
    methods.push({ method: request.method, params: request.params });
    if (request.method === "Runtime.evaluate") {
      const result = objectId === null ? { type: "object", subtype: "null" } : { objectId };
      return [JSON.stringify({ id: request.id, result: { result } })];
    }
    if (request.method === "DOM.setFileInputFiles" && refuse) {
      return [JSON.stringify({ id: request.id, error: { code: -32000, message: "Not a file" } })];
    }
    return [JSON.stringify({ id: request.id, result: {} })];
  });
  return { page: new PageDriver(new DevToolsSession(fake.transport, 1_000)), methods };
}

Deno.test("page driver: files are handed to the field the page names, and the field let go", async () => {
  const { page, methods } = fileDriver("7.3.1");
  await page.chooseFiles("#board-import", ["C:\\run\\Ten thousand.canvas"]);
  assertEquals(methods.map((sent) => sent.method), [
    "Runtime.evaluate",
    "DOM.setFileInputFiles",
    "Runtime.releaseObject",
  ]);
  assertEquals(methods[1]?.params, { objectId: "7.3.1", files: ["C:\\run\\Ten thousand.canvas"] });
  const asked = read(EVALUATION, methods[0]?.params);
  assertEquals(asked.expression, 'document.querySelector("#board-import")');
});

Deno.test("page driver: a missing or refusing file field is an error, and still let go", async () => {
  await assertRejects(
    () => fileDriver(null).page.chooseFiles("#board-import", ["C:\\x.canvas"]),
    NotFoundError,
    "no file field matches #board-import",
  );
  const refusing = fileDriver("7.3.1", true);
  await assertRejects(() => refusing.page.chooseFiles("#board-import", ["C:\\x.canvas"]), IOError);
  assertEquals(refusing.methods.at(-1)?.method, "Runtime.releaseObject");
});

/**
 * The floating chrome's own shadow, as the browser computes it for the wheel banner and the
 * minimap: two rings and a soft drop shadow 8 down with a blur of 24 and a spread of 0.
 */
const CHROME_SHADOW =
  "rgba(255, 255, 255, 0.06) 0px 0px 0px 1px inset, rgba(255, 255, 255, 0.09) 0px 0px 0px 1px, " +
  "rgba(0, 0, 0, 0.4) 0px 8px 24px 0px";

Deno.test("shadow reach: a soft shadow reaches its blur beyond each side, moved by its offset", () => {
  assertEquals(shadowReach(CHROME_SHADOW), { left: 24, right: 24, top: 16, bottom: 32 });
  assertEquals(shadowReach("rgba(0, 0, 0, 0.4) 4px -6px 10px 2px"), {
    left: 8,
    right: 16,
    top: 18,
    bottom: 6,
  });
});

Deno.test("shadow reach: an inset shadow, a hard ring, none and an empty value reach little or nothing", () => {
  const nothing = { left: 0, right: 0, top: 0, bottom: 0 };
  assertEquals(shadowReach("none"), nothing);
  assertEquals(shadowReach(""), nothing);
  assertEquals(shadowReach("rgba(255, 255, 255, 0.06) 0px 0px 0px 1px inset"), nothing);
  // A ring of 1 px with no blur reaches the 1 px of its spread on every side, and no more.
  assertEquals(shadowReach("rgba(0, 0, 0, 0.5) 0px 0px 0px 1px"), {
    left: 1,
    right: 1,
    top: 1,
    bottom: 1,
  });
  assertEquals(shadowReach("not a shadow at all"), nothing);
});

Deno.test("shadow reach: the commas inside a color do not split a shadow, and the widest one counts", () => {
  const wide = shadowReach("rgb(0, 0, 0) 0px 0px 4px 0px, rgba(0, 0, 0, 0.1) 0px 20px 40px 0px");
  assertEquals(wide, { left: 40, right: 40, top: 20, bottom: 60 });
  // A negative blur is no blur, never a reach.
  assertEquals(shadowReach("rgb(0, 0, 0) 0px 0px -9px 0px"), {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  });
});

Deno.test("shadow reach: a point inside a shadow's reach is covered and one just outside it is not", () => {
  const banner = { x: 516, y: 104, width: 575, height: 48 };
  const reach = shadowReach(CHROME_SHADOW);
  const grown = {
    x: banner.x - reach.left,
    y: banner.y - reach.top,
    width: banner.width + reach.left + reach.right,
    height: banner.height + reach.top + reach.bottom,
  };
  // Below the pill: the bottom of the box is 152 and the shadow reaches 32 more, to 184.
  assertEquals(coveredByRectangle({ x: 613, y: 183 }, [grown]), true);
  assertEquals(coveredByRectangle({ x: 613, y: 184 }, [grown]), false);
  // Left of the pill: 516 less 24 is 492.
  assertEquals(coveredByRectangle({ x: 492, y: 120 }, [grown]), true);
  assertEquals(coveredByRectangle({ x: 491, y: 120 }, [grown]), false);
  // Above the pill the reach is 16: 104 less 16 is 88.
  assertEquals(coveredByRectangle({ x: 613, y: 88 }, [grown]), true);
  assertEquals(coveredByRectangle({ x: 613, y: 87 }, [grown]), false);
});

Deno.test("page driver: the page runs the very function the tests hold, and a pointer-less card is left out", async () => {
  const expressions: string[] = [];
  await driver((expression) => {
    expressions.push(expression);
    return { shows: [], covers: [] };
  }).page.boardShowsAt([]);
  const script = expressions[0] ?? "";
  assertStringIncludes(script, shadowReach.toString());
  // A block's card takes no pointer and is not frosted, so it paints the block and covers nothing.
  assertStringIncludes(script, 'style.pointerEvents === "none" && !frosted');
});
