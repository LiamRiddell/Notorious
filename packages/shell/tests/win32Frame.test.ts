import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  colorRef,
  customFrameStyle,
  firstOwnWindow,
  halfOf,
  loadWin32Api,
  MAX_TITLE_MATCHES,
  maximizedRect,
  MIN_WINDOW_SIZE,
  openWin32Frame,
  type Point,
  pointParam,
  type Rect,
  type Repeat,
  resizedRect,
  restoreUnderCursor,
  snapAt,
  SW_MINIMIZE,
  SW_RESTORE,
  WIN32_FFI_FLAG,
  WIN32_LIBRARIES,
  type Win32Api,
  Win32Frame,
  type WindowHandle,
} from "../module.ts";

/**
 * Any object stands in for a handle: the fake never reads it, and making a real one needs FFI,
 * so the object is handed over untyped, as a value from outside would be.
 */
const STAND_IN: object = { handle: {} };
const HANDLE: WindowHandle = Reflect.get(STAND_IN, "handle");
const COLORS = { light: "#ecebe7", dark: "#0d0d0e" };

/**
 * Measured on Windows 11 at 100%: a 900 by 600 window with its invisible 6 px border.
 */
const WINDOW: Rect = { left: 130, top: 130, right: 1030, bottom: 730 };
const VISIBLE: Rect = { left: 136, top: 130, right: 1024, bottom: 724 };
const WORK: Rect = { left: 0, top: 0, right: 2560, bottom: 1392 };

/**
 * A stand-in for Windows that moves its one window as asked and records every call.
 */
function fakeApi(found = true): Win32Api & {
  calls: string[];
  rect: Rect;
  zoomed: boolean;
  buttonDown: boolean;
  foreground: boolean;
  minimized: boolean;
  pointer: Point;
} {
  const state = {
    calls: new Array<string>(),
    rect: WINDOW,
    zoomed: false,
    buttonDown: true,
    foreground: true,
    minimized: false,
    style: 0x14cf0000,
    pointer: { x: 1000, y: 10 },
  };
  const inset = (rect: Rect): Rect => ({
    left: rect.left + 6,
    top: rect.top,
    right: rect.right - 6,
    bottom: rect.bottom - 6,
  });
  return Object.assign(state, {
    findWindow: (title: string, pid: number) => {
      state.calls.push(`find ${title} ${pid}`);
      return found ? HANDLE : null;
    },
    getStyle: () => state.style,
    setStyle: (_: WindowHandle, style: number) => {
      state.calls.push(`style ${style.toString(16)}`);
      state.style = style;
    },
    show: (_: WindowHandle, command: number) => void state.calls.push(`show ${command}`),
    isZoomed: () => state.zoomed,
    windowRect: () => state.rect,
    visibleRect: () => inset(state.rect),
    workArea: () => WORK,
    setRect: (_: WindowHandle, rect: Rect) => {
      state.calls.push(`rect ${rect.left},${rect.top},${rect.right},${rect.bottom}`);
      state.rect = rect;
    },
    cursor: () => state.pointer,
    clientOrigin: () => ({ x: state.rect.left + 7, y: state.rect.top + 7 }),
    primaryButtonDown: () => state.buttonDown,
    showSystemMenu: (_: WindowHandle, at: Point) => void state.calls.push(`menu ${at.x},${at.y}`),
    isForeground: () => state.foreground,
    setRoundCorners: (_: WindowHandle, round: boolean) =>
      void state.calls.push(round ? "round" : "square"),
    setFrameColor: (_: WindowHandle, color: number, dark: boolean) =>
      void state.calls.push(`color ${color.toString(16)} ${dark}`),
    flash: () => void state.calls.push("flash"),
    isMinimized: () => state.minimized,
    setForeground: () => void state.calls.push("foreground"),
    allowForeground: (pid: number) => void state.calls.push(`allow ${pid}`),
  });
}

Deno.test("customFrameStyle removes the caption and the resizing border, keeping minimize", () => {
  assertEquals(customFrameStyle(0x14cf0000), 0x140b0000);
  assertEquals(customFrameStyle(0x94000000), 0x940b0000, "a popup gains the system menu boxes");
  assertEquals(customFrameStyle(0), 0x000b0000);
  assertEquals(customFrameStyle(0xffffffff), 0xff3bffff);
});

Deno.test("colorRef turns #rrggbb into Windows' blue-green-red order", () => {
  assertEquals(colorRef("#0d0d0e"), 0x0e0d0d);
  assertEquals(colorRef("#FF5A36"), 0x365aff);
  assertEquals(colorRef("#000000"), 0);
  assertEquals(colorRef("#ffffff"), 0xffffff);
});

Deno.test("colorRef refuses anything that is not exactly #rrggbb", () => {
  for (const text of [...TEXT_EDGES, "#fff", "0d0d0e", "#0d0d0e00", "#gggggg", "red", "#0d0d0е"]) {
    const error = assertThrows(() => colorRef(text), ArgumentError, undefined, text.slice(0, 12));
    assertEquals([error.code, error.part, error.context["argument"]], [
      "argument.invalid",
      "shell",
      "color",
    ]);
  }
});

Deno.test("colorRef: hostile: a value that is not text is refused as an argument, never a crash", () => {
  for (const value of VALUE_EDGES) {
    // Read as a value from outside would be, then handed over.
    const holder: object = { value };
    const hex: string = Reflect.get(holder, "value");
    assertThrows(() => colorRef(hex), ArgumentError);
  }
});

Deno.test("maximizedRect fills the work area, growing by the invisible border", () => {
  assertEquals(maximizedRect(WORK, WINDOW, VISIBLE), {
    left: -6,
    top: 0,
    right: 2566,
    bottom: 1398,
  });
  assertEquals(maximizedRect(WORK, WORK, WORK), WORK, "no border, no growth");
});

Deno.test("maximizedRect ignores a border that is negative, huge or not a number", () => {
  for (const border of NUMERIC_EDGES) {
    const visible = { left: border, top: border, right: border, bottom: border };
    const rect = maximizedRect(WORK, { left: 0, top: 0, right: 0, bottom: 0 }, visible);
    for (const edge of [rect.left, rect.top, rect.right, rect.bottom]) {
      assert(Number.isFinite(edge) && Math.abs(edge) <= 2560 + 64, `${border} gave ${edge}`);
    }
  }
});

Deno.test("restoreUnderCursor keeps the cursor's share of the width and the title bar under it", () => {
  const maximized = { left: 0, top: 0, right: 2000, bottom: 1000 };
  const restored = { left: 100, top: 100, right: 1100, bottom: 700 };
  assertEquals(restoreUnderCursor(restored, maximized, { x: 1000, y: 10 }), {
    left: 500,
    top: -2,
    right: 1500,
    bottom: 598,
  });
  const atLeft = restoreUnderCursor(restored, maximized, { x: 0, y: 10 });
  assertEquals(atLeft.left, 0);
  const outside = restoreUnderCursor(restored, maximized, { x: 99_999, y: 10 });
  assertEquals(outside.right, 99_999, "a cursor off the screen keeps the right edge under it");
  const empty = restoreUnderCursor(
    { left: 5, top: 5, right: 5, bottom: 5 },
    { left: 0, top: 0, right: 0, bottom: 0 },
    { x: 0, y: 0 },
  );
  assertEquals(empty.right - empty.left, 1, "a zero-sized window still gets a size");
});

Deno.test("a Win32 frame restyles its window, fills the web view and rounds it when made", () => {
  const api = fakeApi();
  new Win32Frame(api, HANDLE, COLORS);
  assertEquals(api.calls, [
    "style 140b0000",
    "rect 130,130,1031,730",
    "rect 130,130,1030,730",
    "round",
  ]);
});

Deno.test("a Win32 frame refuses colors that are not #rrggbb", () => {
  assertThrows(
    () => new Win32Frame(fakeApi(), HANDLE, { light: "red", dark: "#000000" }),
    ArgumentError,
  );
});

Deno.test("a Win32 frame minimizes, maximizes to the work area and restores", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  frame.minimize();
  assertEquals(frame.toggleMaximize(), true);
  assertEquals(api.rect, { left: -6, top: 0, right: 2566, bottom: 1398 });
  assert(frame.isMaximized());
  assertEquals(frame.toggleMaximize(), false);
  assertEquals(api.rect, WINDOW);
  assert(!frame.isMaximized());
  assertEquals(api.calls.slice(4), [
    `show ${SW_MINIMIZE}`,
    "rect -6,0,2566,1398",
    "square",
    "rect 130,130,1030,730",
    "round",
  ]);
});

Deno.test("a Win32 frame no longer counts as maximized once Windows has moved it", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  frame.toggleMaximize();
  api.rect = { left: 0, top: 0, right: 1280, bottom: 1392 }; // snapped to half the screen
  assert(!frame.isMaximized());
  assertEquals(frame.toggleMaximize(), true, "the next press maximizes again");
});

Deno.test("a Win32 frame restores a window Windows itself maximized", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  api.zoomed = true;
  assert(frame.isMaximized());
  assertEquals(frame.toggleMaximize(), false);
  assertEquals(api.calls.at(-1), `show ${SW_RESTORE}`);
});

Deno.test("a Win32 frame colors its edge to match the bar, or the theme when it cannot tell", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  frame.setAppearance({ dark: true, edge: null });
  frame.setAppearance({ dark: false, edge: null });
  frame.setAppearance({ dark: true, edge: "#ff0000" });
  frame.setAppearance({ dark: true, edge: "not a color" });
  assertEquals(api.calls.slice(4), [
    "color e0d0d true",
    "color e7ebec false",
    "color ff true",
    "color e0d0d true",
  ]);
});

Deno.test("openWin32Frame looks for the window by title in this process only", () => {
  const api = fakeApi();
  assert(openWin32Frame(api, "Notorious", COLORS, 42) !== null);
  assertEquals(api.calls[0], "find Notorious 42");
  assertEquals(openWin32Frame(fakeApi(false), "Notorious", COLORS), null);
});

Deno.test("openWin32Frame keeps the native frame when Windows refuses the new style", () => {
  const api = fakeApi();
  api.setStyle = () => {
    throw new Error("access denied");
  };
  assertEquals(openWin32Frame(api, "Notorious", COLORS), null);
});

Deno.test("loadWin32Api answers null without the --allow-ffi grant or off Windows", () => {
  // The tests run without --allow-ffi, as the core's threads do.
  assertEquals(loadWin32Api(), null);
});

Deno.test("the --allow-ffi flag names exactly the frame's two, the dialog's four and Credential Manager's one", () => {
  assertEquals(
    WIN32_FFI_FLAG,
    "--allow-ffi=C:/Windows/System32/user32.dll,C:/Windows/System32/dwmapi.dll," +
      "C:/Windows/System32/ole32.dll,C:/Windows/System32/oleaut32.dll," +
      "C:/Windows/System32/shell32.dll,C:/Windows/System32/kernel32.dll," +
      "C:/Windows/System32/advapi32.dll",
  );
  assertEquals(Object.keys(WIN32_LIBRARIES), ["user32", "dwmapi"]);
});

Deno.test("a Win32 frame opens the system menu at the pointer and reports activation", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  frame.showSystemMenu();
  assertEquals(api.calls.at(-1), "menu 1000,10");
  assert(frame.isActive());
  api.foreground = false;
  assert(!frame.isActive());
});

Deno.test("pointParam packs a point as Windows does, clamping what does not fit", () => {
  assertEquals(pointParam({ x: 1000, y: 10 }), (10 << 16) | 1000);
  assertEquals(pointParam({ x: -6, y: -2 }) >>> 0, 0xfffefffa, "a second monitor to the left");
  assertEquals(pointParam({ x: 0, y: 0 }), 0);
  for (const coordinate of NUMERIC_EDGES) {
    const packed = pointParam({ x: coordinate, y: coordinate });
    assert(Number.isInteger(packed), String(coordinate));
  }
  assertEquals(pointParam({ x: 99_999, y: 0 }), 32_767);
});

/**
 * A timer the test steps by hand: each tick() runs the drag's next step.
 */
function ticker(): { every: Repeat; tick: () => void; running: () => boolean } {
  let run: (() => void) | null = null;
  return {
    every: (_ms, next) => {
      run = next;
      return () => {
        run = null;
      };
    },
    tick: () => run?.(),
    running: () => run !== null,
  };
}

Deno.test("a drag follows the pointer while the button is held, then stops", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  api.pointer = { x: 500, y: 140 };
  frame.startDrag();
  assert(clock.running());
  api.pointer = { x: 520, y: 150 };
  clock.tick();
  assertEquals(api.rect, { left: 150, top: 140, right: 1050, bottom: 740 });
  const moves = api.calls.length;
  clock.tick();
  assertEquals(api.calls.length, moves, "a pointer that has not moved moves nothing");
  api.buttonDown = false;
  api.pointer = { x: 530, y: 150 };
  clock.tick();
  assert(!clock.running(), "releasing the button ends the drag");
  assertEquals(api.rect, { left: 150, top: 140, right: 1050, bottom: 740 });
});

Deno.test("a drag asked for after the button is up does nothing", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  frame.toggleMaximize();
  api.buttonDown = false;
  frame.startDrag();
  assert(!clock.running());
  assert(frame.isMaximized(), "and does not restore the window either");
});

Deno.test("a second drag while one runs is ignored", () => {
  const api = fakeApi();
  const clock = ticker();
  let started = 0;
  const frame = new Win32Frame(api, HANDLE, COLORS, (ms, run) => {
    started++;
    return clock.every(ms, run);
  });
  frame.startDrag();
  frame.startDrag();
  assertEquals(started, 1);
});

Deno.test("dragging a maximized window restores it under the pointer and follows it", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  frame.toggleMaximize();
  api.pointer = { x: 1000, y: 10 };
  frame.startDrag();
  assertEquals(api.calls.slice(-2), ["rect 648,-2,1548,598", "round"]);
  assert(!frame.isMaximized());
  api.pointer = { x: 1100, y: 60 };
  clock.tick();
  assertEquals(api.rect, { left: 748, top: 48, right: 1648, bottom: 648 });
});

Deno.test("releasing at the work area's top maximizes, and at a side fills that half", () => {
  for (
    const [pointer, expected] of [
      [{ x: 900, y: 0 }, { left: -6, top: 0, right: 2566, bottom: 1398 }],
      [{ x: 0, y: 500 }, { left: -6, top: 0, right: 1286, bottom: 1398 }],
      [{ x: 2559, y: 500 }, { left: 1274, top: 0, right: 2566, bottom: 1398 }],
    ] as const
  ) {
    const api = fakeApi();
    const clock = ticker();
    const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
    api.pointer = { x: 500, y: 140 };
    frame.startDrag();
    api.pointer = pointer;
    api.buttonDown = false;
    clock.tick();
    assertEquals(api.rect, expected, JSON.stringify(pointer));
    assertEquals(frame.isMaximized(), pointer.y === 0);
  }
});

Deno.test("a maximized-by-drag window restores to where it was dropped", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  api.pointer = { x: 500, y: 140 };
  frame.startDrag();
  api.pointer = { x: 600, y: 0 };
  api.buttonDown = false;
  clock.tick();
  assertEquals(frame.toggleMaximize(), false);
  assertEquals(api.rect, { left: 230, top: -10, right: 1130, bottom: 590 });
});

Deno.test("snapAt picks the edge Windows would snap to, and nothing off the work area", () => {
  assertEquals(snapAt({ x: 100, y: 0 }, WORK), "maximize");
  assertEquals(snapAt({ x: 0, y: 0 }, WORK), "maximize", "a top corner maximizes");
  assertEquals(snapAt({ x: 0, y: 700 }, WORK), "left");
  assertEquals(snapAt({ x: 2559, y: 700 }, WORK), "right");
  assertEquals(snapAt({ x: 1000, y: 700 }, WORK), null);
  assertEquals(snapAt({ x: 2560, y: 700 }, WORK), null, "on the next monitor");
  assertEquals(snapAt({ x: -1, y: 0 }, WORK), null, "on a monitor to the left");
  for (const coordinate of NUMERIC_EDGES) snapAt({ x: coordinate, y: coordinate }, WORK);
});

Deno.test("halfOf splits a work area at its middle", () => {
  assertEquals(halfOf(WORK, "left"), { left: 0, top: 0, right: 1280, bottom: 1392 });
  assertEquals(halfOf(WORK, "right"), { left: 1280, top: 0, right: 2560, bottom: 1392 });
  const odd = { left: -1921, top: 0, right: 0, bottom: 1080 };
  assertEquals(halfOf(odd, "left").right, halfOf(odd, "right").left);
});

Deno.test("frameTop is the frame Windows keeps above the page, kept within sense", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  assertEquals(frame.frameTop(), 7);
  for (const [y, expected] of [[NaN, 0], [-50, 0], [10_000, 64], [3.6, 4]] as const) {
    api.clientOrigin = () => ({ x: 0, y: api.rect.top + y });
    assertEquals(frame.frameTop(), expected, String(y));
  }
});

Deno.test("resizedRect moves only the dragged edges", () => {
  const origin = { left: 100, top: 100, right: 1100, bottom: 700 };
  assertEquals(resizedRect(origin, "right", 50, 999), { ...origin, right: 1150 });
  assertEquals(resizedRect(origin, "left", -50, 999), { ...origin, left: 50 });
  assertEquals(resizedRect(origin, "top", 999, -20), { ...origin, top: 80 });
  assertEquals(resizedRect(origin, "bottom", 999, 20), { ...origin, bottom: 720 });
  assertEquals(resizedRect(origin, "topLeft", -10, -10), { ...origin, left: 90, top: 90 });
  assertEquals(resizedRect(origin, "bottomRight", 10, 10), { ...origin, right: 1110, bottom: 710 });
  assertEquals(resizedRect(origin, "topRight", 10, -10), { ...origin, right: 1110, top: 90 });
  assertEquals(resizedRect(origin, "bottomLeft", -10, 10), { ...origin, left: 90, bottom: 710 });
});

Deno.test("resizedRect stops an edge at the minimum size, and ignores what is not a number", () => {
  const origin = { left: 100, top: 100, right: 1100, bottom: 700 };
  assertEquals(resizedRect(origin, "right", -10_000, 0).right, 100 + MIN_WINDOW_SIZE.width);
  assertEquals(resizedRect(origin, "left", 10_000, 0).left, 1100 - MIN_WINDOW_SIZE.width);
  assertEquals(resizedRect(origin, "top", 0, 10_000).top, 700 - MIN_WINDOW_SIZE.height);
  assertEquals(resizedRect(origin, "bottom", 0, -10_000).bottom, 100 + MIN_WINDOW_SIZE.height);
  for (const distance of NUMERIC_EDGES) {
    const rect = resizedRect(origin, "bottomRight", distance, distance);
    assert(Number.isFinite(rect.right) && Number.isFinite(rect.bottom), String(distance));
    assert(rect.right - rect.left >= MIN_WINDOW_SIZE.width, String(distance));
  }
});

Deno.test("a resize follows the pointer from its edge while the button is held", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  api.pointer = { x: 1030, y: 400 };
  frame.startResize("right");
  api.pointer = { x: 1130, y: 450 };
  clock.tick();
  assertEquals(api.rect, { left: 130, top: 130, right: 1130, bottom: 730 });
  api.buttonDown = false;
  clock.tick();
  assert(!clock.running());
});

Deno.test("a maximized window, a late press or a resize during a drag does not resize", () => {
  const api = fakeApi();
  const clock = ticker();
  const frame = new Win32Frame(api, HANDLE, COLORS, clock.every);
  frame.toggleMaximize();
  frame.startResize("left");
  assert(!clock.running(), "maximized");
  frame.toggleMaximize();
  api.buttonDown = false;
  frame.startResize("left");
  assert(!clock.running(), "button already up");
  api.buttonDown = true;
  frame.startDrag();
  const before = api.calls.length;
  frame.startResize("left");
  clock.tick();
  assertEquals(api.calls.length, before, "the drag keeps the pointer");
});

Deno.test("refit nudges a restored window a pixel and back, and leaves a maximized one", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  const before = api.calls.length;
  frame.refit();
  assertEquals(api.calls.slice(before), ["rect 130,130,1031,730", "rect 130,130,1030,730"]);
  frame.toggleMaximize();
  const maximized = api.calls.length;
  frame.refit();
  assertEquals(api.calls.length, maximized);
});

Deno.test("bringForward restores a minimized window, then asks to be in front", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  api.calls.length = 0;
  frame.bringForward();
  assertEquals(api.calls, ["foreground"], "a window on screen is only brought to the front");
  api.minimized = true;
  api.calls.length = 0;
  frame.bringForward();
  assertEquals(api.calls, [`show ${SW_RESTORE}`, "foreground"]);
});

Deno.test("flash lights the taskbar button only while the window is not in use", () => {
  const api = fakeApi();
  const frame = new Win32Frame(api, HANDLE, COLORS);
  api.calls.length = 0;
  frame.flash();
  assertEquals(api.calls, [], "in use, it needs no flash");
  api.foreground = false;
  frame.flash();
  assertEquals(api.calls, ["flash"]);
});

/**
 * Windows sharing a title, in the order the search meets them: each has an owner process and a
 * style, and `next` walks them as FindWindowExW does.
 */
function sameTitle(windows: ReadonlyArray<{ owner: number; style: number }>) {
  const asked: Array<number | null> = [];
  return {
    asked,
    next: (after: number | null) => {
      asked.push(after);
      const at = after === null ? 0 : after + 1;
      return at < windows.length ? at : null;
    },
    ownerOf: (window: number) => windows[window]?.owner ?? -1,
    styleOf: (window: number) => windows[window]?.style ?? 0,
  };
}

const NATIVE = 0x14cf0000;
const FRAMED = 0x140b0000;

Deno.test("firstOwnWindow: passes other processes' windows and answers this process's", () => {
  const walk = sameTitle([{ owner: 7, style: NATIVE }, { owner: 42, style: NATIVE }]);
  assertEquals(firstOwnWindow(walk, 42, false), 1);
  assertEquals(walk.asked, [null, 0]);
  assertEquals(firstOwnWindow(sameTitle([{ owner: 7, style: NATIVE }]), 42, false), null);
  assertEquals(firstOwnWindow(sameTitle([]), 42, false), null);
});

Deno.test("firstOwnWindow: the first window is found as ever, framed or not, unless asked to skip the framed", () => {
  const two = [{ owner: 42, style: FRAMED }, { owner: 42, style: NATIVE }];
  assertEquals(firstOwnWindow(sameTitle(two), 42, false), 0, "the old search, unchanged");
  // A second window of the app with the same title is not mistaken for the first, which
  // already has the custom frame.
  assertEquals(firstOwnWindow(sameTitle(two), 42, true), 1);
  assertEquals(firstOwnWindow(sameTitle([{ owner: 42, style: FRAMED }]), 42, true), null);
  assertEquals(firstOwnWindow(sameTitle([{ owner: 42, style: NATIVE }]), 42, true), 0);
});

Deno.test("firstOwnWindow: hostile: a search never walks past the limit", () => {
  let calls = 0;
  const found = firstOwnWindow(
    {
      next: () => (calls++, 1),
      ownerOf: () => 7,
      styleOf: () => NATIVE,
    },
    42,
    true,
  );
  assertEquals(found, null);
  assertEquals(calls, MAX_TITLE_MATCHES);
});

Deno.test("openWin32Frame: a second window skips the framed ones when asked", () => {
  const calls: Array<boolean | undefined> = [];
  const api = fakeApi();
  const find = api.findWindow;
  api.findWindow = (title: string, pid: number, skipFramed?: boolean) => {
    calls.push(skipFramed);
    return find(title, pid);
  };
  assert(openWin32Frame(api, "Notorious", COLORS, 42) !== null);
  assert(openWin32Frame(api, "Notorious", COLORS, 42, true) !== null);
  assertEquals(calls, [false, true]);
});

Deno.test("openWin32Frame hands the window it framed to found, for its icon (#1224)", () => {
  const api = fakeApi();
  const seen: WindowHandle[] = [];
  assert(
    openWin32Frame(api, "Notorious", COLORS, 42, false, (window) => seen.push(window)) !== null,
  );
  assertEquals(seen, [HANDLE]);
  // No window, no frame: found is never called.
  assertEquals(
    openWin32Frame(fakeApi(false), "Notorious", COLORS, 42, false, () => seen.push(HANDLE)),
    null,
  );
  assertEquals(seen.length, 1);
});

Deno.test("openWin32Frame: hostile: a found that throws leaves the frame in place, and is logged", () => {
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  // Lines logged before the route was set arrive first; only this test's own are counted.
  logged.length = 0;
  try {
    const frame = openWin32Frame(fakeApi(), "Notorious", COLORS, 42, false, () => {
      throw new Error("icon refused");
    });
    assert(frame !== null, "the title bar is kept without the icon");
  } finally {
    unroute();
  }
  assertEquals(logged.length, 1);
  const entry: unknown = Reflect.get(JSON.parse(logged[0] ?? "{}"), "error");
  assertEquals(Reflect.get(Object(entry), "code"), "unexpected");
  assertEquals(Reflect.get(Object(entry), "part"), "shell");
});

Deno.test("openWin32Frame: a frame Windows refuses keeps the native one, and says why in the log", () => {
  const api = fakeApi();
  api.setStyle = () => {
    throw new Error("access denied");
  };
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  // Lines logged before the route was set arrive first; only this test's own are counted.
  logged.length = 0;
  try {
    assertEquals(openWin32Frame(api, "Notorious", COLORS), null);
  } finally {
    unroute();
  }
  assertEquals(logged.length, 1);
});

Deno.test("openWin32Frame: found is not called when Windows refuses the frame", () => {
  const api = fakeApi();
  api.setStyle = () => {
    throw new Error("access denied");
  };
  let called = false;
  assertEquals(openWin32Frame(api, "Notorious", COLORS, 42, false, () => (called = true)), null);
  assertEquals(called, false);
});
