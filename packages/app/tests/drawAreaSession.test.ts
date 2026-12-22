/**
 * @module
 * The session of Draw an area (drawAreaSession.ts, exportDraw.ts, #1735): one at a time, every end
 * answers its promise once and puts the chrome back as it was, Escape keeps what was drawn and
 * nothing more, Enter needs an area, a dialog that unmounts mid draw never leaves the board dimmed,
 * and the command `app.export.draw_area` does what the dialog's button does.
 */
import "#every-plugin-model";
import "#sticky-page";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { InputError, VIEW_COMMANDS } from "@notorious/commands";
import {
  abandonDrawArea,
  beginDrawArea,
  canStartDrawArea,
  confirmDrawArea,
  drawingArea,
  leaveDrawArea,
  registerDrawStarter,
  setDrawnArea,
  startDrawArea,
  useDrawAreaStore,
} from "../src/drawAreaSession.ts";
import { canDrawArea, keptArea } from "../src/exportDraw.ts";
import { type AreaRect, EXPORT_KINDS, validArea } from "../src/exportOptions.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { recordingPort } from "./recordingPort.ts";
import { reported } from "./reportsHeard.ts";

const AREA = { x: 100, y: 100, w: 300, h: 200 };

/**
 * A value as it arrives from outside the page's types, carrying no claim about its shape.
 */
function outside(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Runs `body` from a clean board: no session and the chrome shown, and leaves it so.
 */
async function fresh(body: () => Promise<void> | void): Promise<void> {
  abandonDrawArea();
  useBoardStore.getState().setChromeHidden(false);
  try {
    await body();
  } finally {
    abandonDrawArea();
    useBoardStore.getState().setChromeHidden(false);
  }
}

Deno.test("a session hides the chrome, and Enter answers the area drawn and brings the chrome back", async () => {
  await fresh(async () => {
    const answer = beginDrawArea(null);
    assert(drawingArea());
    assertEquals(useBoardStore.getState().chromeHidden, true);
    assertEquals(useDrawAreaStore.getState().active, { area: null, changed: false });
    setDrawnArea(AREA);
    assertEquals(useDrawAreaStore.getState().active, { area: AREA, changed: true });
    assert(confirmDrawArea());
    assertEquals(await answer, AREA);
    assertFalse(drawingArea());
    assertEquals(useBoardStore.getState().chromeHidden, false);
  });
});

Deno.test("the chrome comes back as it was: hidden before stays hidden after", async () => {
  await fresh(async () => {
    useBoardStore.getState().setChromeHidden(true);
    const answer = beginDrawArea(AREA);
    leaveDrawArea();
    assertEquals(await answer, null);
    assertEquals(useBoardStore.getState().chromeHidden, true);
  });
});

Deno.test("Enter with no area drawn answers nothing and stays open", async () => {
  await fresh(async () => {
    const answer = beginDrawArea(null);
    assertFalse(confirmDrawArea());
    assert(drawingArea());
    // Back still works afterwards, with no area.
    leaveDrawArea();
    assertEquals(await answer, null);
  });
});

Deno.test("Escape keeps the area drawn so far, the previous one when none was drawn, and none with nothing", async () => {
  await fresh(async () => {
    // Drawn in this session: kept.
    const drawn = beginDrawArea(null);
    setDrawnArea(AREA);
    leaveDrawArea();
    assertEquals(await drawn, AREA);
    // Only the previous area shown, nothing changed: the dialog keeps its own, so none is answered.
    const untouched = beginDrawArea(AREA);
    assertEquals(useDrawAreaStore.getState().active?.area, AREA);
    leaveDrawArea();
    assertEquals(await untouched, null);
    // The previous area moved: the area as moved is what is kept.
    const moved = beginDrawArea(AREA);
    setDrawnArea({ ...AREA, x: 500 });
    leaveDrawArea();
    assertEquals(await moved, { ...AREA, x: 500 });
    // Nothing at all.
    const nothing = beginDrawArea(null);
    leaveDrawArea();
    assertEquals(await nothing, null);
  });
});

Deno.test("a second draw while one is open is refused and leaves the first alone", async () => {
  await fresh(async () => {
    const first = beginDrawArea(null);
    setDrawnArea(AREA);
    assertEquals(await beginDrawArea({ x: 0, y: 0, w: 5, h: 5 }), null);
    assert(drawingArea());
    assertEquals(useDrawAreaStore.getState().active?.area, AREA);
    assert(confirmDrawArea());
    assertEquals(await first, AREA);
  });
});

Deno.test("rapid Escape and Enter answer once: the second press finds nothing open", async () => {
  await fresh(async () => {
    let answered = 0;
    const answer = beginDrawArea(null).then((area) => {
      answered++;
      return area;
    });
    setDrawnArea(AREA);
    leaveDrawArea();
    leaveDrawArea();
    assertFalse(confirmDrawArea());
    leaveDrawArea();
    assertEquals(await answer, AREA);
    assertEquals(answered, 1);
    // The other way round: Enter, then Escape.
    const again = beginDrawArea(null);
    setDrawnArea({ ...AREA, w: 50 });
    assert(confirmDrawArea());
    leaveDrawArea();
    assertEquals(await again, { ...AREA, w: 50 });
    assertEquals(useBoardStore.getState().chromeHidden, false);
  });
});

Deno.test("a dialog that unmounts mid draw ends the session with no area and the chrome back", async () => {
  await fresh(async () => {
    const answer = beginDrawArea(null);
    setDrawnArea(AREA);
    abandonDrawArea();
    assertEquals(await answer, null);
    assertFalse(drawingArea());
    assertEquals(useBoardStore.getState().chromeHidden, false);
    // Unmounting with nothing open changes nothing, not even a chrome the person hid.
    useBoardStore.getState().setChromeHidden(true);
    abandonDrawArea();
    assertEquals(useBoardStore.getState().chromeHidden, true);
  });
});

Deno.test("an area a drag or a key makes is settled: turned round, held to the limits, refused when it is not a number", async () => {
  await fresh(async () => {
    const answer = beginDrawArea(null);
    setDrawnArea({ x: 100, y: 100, w: -40, h: -10 });
    assertEquals(useDrawAreaStore.getState().active?.area, { x: 60, y: 90, w: 40, h: 10 });
    setDrawnArea({ x: 0, y: 0, w: 5e9, h: 0 });
    assertEquals(useDrawAreaStore.getState().active?.area, { x: 0, y: 0, w: 1e6, h: 1 });
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      setDrawnArea({ x: bad, y: 0, w: 10, h: 10 });
      setDrawnArea({ x: 0, y: 0, w: bad, h: 10 });
    }
    assertEquals(useDrawAreaStore.getState().active?.area, { x: 0, y: 0, w: 1e6, h: 1 });
    const kept = useDrawAreaStore.getState().active?.area;
    assert(kept !== undefined && kept !== null && validArea(kept));
    assert(confirmDrawArea());
    assertEquals(await answer, kept);
  });
});

Deno.test("an area handed in at the start that is not one is shown as none", async () => {
  await fresh(async () => {
    const answer = beginDrawArea({ x: Number.NaN, y: 0, w: 10, h: 10 });
    assertEquals(useDrawAreaStore.getState().active, { area: null, changed: false });
    leaveDrawArea();
    assertEquals(await answer, null);
  });
});

Deno.test("setting an area with no session open does nothing, and cannot start one", async () => {
  await fresh(() => {
    setDrawnArea(AREA);
    assertEquals(useDrawAreaStore.getState().active, null);
    assertFalse(confirmDrawArea());
    leaveDrawArea();
    assertFalse(drawingArea());
    assertEquals(useBoardStore.getState().chromeHidden, false);
  });
});

Deno.test("the starter is what the Draw an area button does, once, and only for the dialog that is open", async () => {
  await fresh(async () => {
    assertFalse(canStartDrawArea());
    assertFalse(startDrawArea());
    let started = 0;
    const unregister = registerDrawStarter(() => started++);
    assert(canStartDrawArea());
    assert(startDrawArea());
    assertEquals(started, 1);
    // While one is being drawn there is no second.
    const answer = beginDrawArea(null);
    assertFalse(canStartDrawArea());
    assertFalse(startDrawArea());
    assertEquals(started, 1);
    leaveDrawArea();
    await answer;
    // A stale unregister never removes a newer dialog's starter.
    let newer = 0;
    const unregisterNewer = registerDrawStarter(() => newer++);
    unregister();
    assert(startDrawArea());
    assertEquals([started, newer], [1, 1]);
    unregisterNewer();
    assertFalse(canStartDrawArea());
  });
});

Deno.test("the command is a view command with no input, never an agent's, and runs the starter", async () => {
  await fresh(() => {
    const command = VIEW_COMMANDS.find((known) => known.name === "app.export.draw_area");
    assert(command !== undefined);
    assertEquals(command.kind, "view");
    // It takes nothing: an input handed to it is refused by name.
    assertEquals(command.input.read({}, "input"), {});
    assertThrows(
      () => command.input.read({ area: { x: 0, y: 0, w: 10, h: 10 } }, "input"),
      InputError,
    );
    const { port } = recordingPort();
    const commands = new PageCommands(port);
    assertFalse(commands.available("app.export.draw_area", {}));
    let started = 0;
    const unregister = registerDrawStarter(() => started++);
    assert(commands.available("app.export.draw_area", {}));
    commands.run("app.export.draw_area", {});
    assertEquals(started, 1);
    unregister();
    assertFalse(commands.available("app.export.draw_area", {}));
    // Run with no dialog open it does nothing, and a hostile input is refused before it reaches it.
    commands.run("app.export.draw_area", {});
    assertEquals(started, 1);
    assertThrows(() => commands.run("app.export.draw_area", { area: "x" }), InputError);
  });
});

Deno.test("the dialog's step: a valid area is kept, anything else leaves the dialog as it was", async () => {
  assertEquals(await keptArea(() => Promise.resolve(AREA), null), AREA);
  assertEquals(await keptArea(() => Promise.resolve(null), AREA), null);
  // The area handed to the board is the one drawn before.
  let seen: unknown = "unset";
  await keptArea((current) => {
    seen = current;
    return Promise.resolve(null);
  }, AREA);
  assertEquals(seen, AREA);
  // Numbers that are no area, as the page types them.
  const numbers: AreaRect[] = [
    { x: 0, y: 0, w: 0, h: 10 },
    { x: 0, y: 0, w: 10, h: 0.5 },
    { x: 0, y: 0, w: 1e6 + 1, h: 10 },
    { x: 0, y: 0, w: -5, h: 10 },
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: Infinity, h: 10 },
  ];
  for (const bad of numbers) {
    assertEquals(await keptArea(() => Promise.resolve(bad), null), null);
  }
  // Answers that are not areas at all: wrong types, words, a number, nothing.
  const shapes: unknown[] = [{ x: "0", y: 0, w: 10, h: 10 }, {}, "area", 7, true, []];
  for (const odd of shapes) {
    assertEquals(await keptArea(() => Promise.resolve(outside(odd)), null), null);
  }
  const nothing = outside({}).missing;
  assertEquals(await keptArea(() => Promise.resolve(nothing), null), null);
});

Deno.test("a board that throws, refuses or never settles its shape goes to the watchdog and changes nothing", async () => {
  const failure = new RangeError("the board failed");
  const heard = await reported(async () => {
    assertEquals(await keptArea(() => Promise.reject(failure), null), null);
    assertEquals(
      await keptArea(() => {
        throw failure;
      }, null),
      null,
    );
  });
  assertEquals(heard, [failure, failure]);
});

Deno.test("Draw an area is offered where the board can draw it, for a picture or a PDF only", () => {
  const draw = () => Promise.resolve(null);
  for (const entry of EXPORT_KINDS) {
    const offered = canDrawArea(entry.kind, draw);
    const expected = entry.kind === "picture" || entry.kind === "pdf";
    assertEquals(offered, expected, entry.kind);
    // With a board that cannot draw (the vault's list) it is never offered.
    assertFalse(canDrawArea(entry.kind, undefined), entry.kind);
  }
});
