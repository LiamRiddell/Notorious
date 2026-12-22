import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import {
  BURST_GAP_MS,
  gestureZoomFactor,
  LINE_HEIGHT_PIXELS,
  looksLikeMouseWheel,
  MAX_PAN_PER_EVENT,
  MAX_PINCH_ZOOM_PER_EVENT,
  MOUSE_ZOOM_STEP,
  type NavigationMode,
  PAGE_HEIGHT_PIXELS,
  WheelClassifier,
  wheelDeltaInPixels,
  type WheelInput,
  type WheelIntent,
} from "../src/wheel.ts";

/**
 * A wheel event with no modifiers and no movement at time 0, changed by `overrides`.
 */
function wheel(overrides: Partial<WheelInput>): WheelInput {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    time: 0,
    ...overrides,
  };
}

/**
 * Whether an intent is made of finite numbers only.
 */
function isFiniteIntent(intent: WheelIntent): boolean {
  return intent.kind === "pan"
    ? Number.isFinite(intent.dx) && Number.isFinite(intent.dy)
    : Number.isFinite(intent.factor) && intent.factor > 0;
}

/**
 * The zoom factor of an intent, failing the test when it is a pan.
 */
function zoomFactor(intent: WheelIntent): number {
  if (intent.kind !== "zoom") throw new Error(`expected a zoom, got ${JSON.stringify(intent)}`);
  return intent.factor;
}

Deno.test("wheel: deltas convert from lines and pages to pixels", () => {
  assertEquals(wheelDeltaInPixels(3, 1), 3 * LINE_HEIGHT_PIXELS);
  assertEquals(wheelDeltaInPixels(-1, 2), -PAGE_HEIGHT_PIXELS);
  assertEquals(wheelDeltaInPixels(4.5, 0), 4.5);
  // An unknown mode counts as pixels.
  assertEquals(wheelDeltaInPixels(7, 9), 7);
  assertEquals(wheelDeltaInPixels(7, Number.NaN), 7);
  assert(Object.is(wheelDeltaInPixels(-0, 1), 0));
});

Deno.test("wheel: deltas that are not finite, or overflow, convert to NaN", () => {
  for (const value of [Number.NaN, Infinity, -Infinity]) {
    assert(Number.isNaN(wheelDeltaInPixels(value, 0)), String(value));
  }
  assert(Number.isNaN(wheelDeltaInPixels(Number.MAX_VALUE, 2)));
  assert(Number.isNaN(Reflect.apply(wheelDeltaInPixels, undefined, ["5", 0])));
  for (const value of NUMERIC_EDGES) {
    const pixels = wheelDeltaInPixels(value, 1);
    assert(Number.isNaN(pixels) || Number.isFinite(pixels), String(value));
  }
});

Deno.test("wheel: a mouse notch is recognized in every form browsers send", () => {
  // Chromium on Windows at 100%, 125% and 150% display scale.
  assert(looksLikeMouseWheel(wheel({ deltaY: 100 })));
  assert(looksLikeMouseWheel(wheel({ deltaY: -125 })));
  assert(looksLikeMouseWheel(wheel({ deltaY: 150 })));
  // A fractional delta at an odd scale, recognized by the legacy delta.
  assert(looksLikeMouseWheel(wheel({ deltaY: 166.66, wheelDeltaY: -120 })));
  assert(looksLikeMouseWheel(wheel({ deltaY: 33.3, wheelDeltaY: 240 })));
  // Firefox reports lines.
  assert(looksLikeMouseWheel(wheel({ deltaY: 3, deltaMode: 1 })));
  assert(looksLikeMouseWheel(wheel({ deltaY: 1, deltaMode: 2 })));
  // Chromium moves the delta to deltaX when Shift is held.
  assert(looksLikeMouseWheel(wheel({ deltaX: 100, shiftKey: true })));
  // Exactly the threshold counts.
  assert(looksLikeMouseWheel(wheel({ deltaY: 50 })));
});

Deno.test("wheel: touchpad scrolls are not read as a mouse", () => {
  assert(!looksLikeMouseWheel(wheel({ deltaY: 4.5 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 49 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 60.5 })));
  assert(!looksLikeMouseWheel(wheel({ deltaX: 2, deltaY: 100 })));
  assert(!looksLikeMouseWheel(wheel({ deltaX: 100 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 3, wheelDeltaY: -4 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 0, wheelDeltaY: 0 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 3, wheelDeltaY: Number.NaN })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: Number.NaN })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: Infinity })));
});

Deno.test("wheel: a mouse wheel scrolls; with Ctrl it zooms at the pointer by a fixed eased step", () => {
  const classifier = new WheelClassifier();
  // A plain notch scrolls the board up and down, as in the reference whiteboard.
  assertEquals(classifier.classify(wheel({ deltaY: -100 })), { kind: "pan", dx: 0, dy: -100 });
  assertEquals(classifier.classify(wheel({ deltaY: -100, ctrlKey: true, time: 500 })), {
    kind: "zoom",
    factor: MOUSE_ZOOM_STEP,
    smooth: true,
  });
  assertEquals(classifier.classify(wheel({ deltaY: 100, ctrlKey: true, time: 1000 })), {
    kind: "zoom",
    factor: 1 / MOUSE_ZOOM_STEP,
    smooth: true,
  });
  // A larger notch at a higher display scale is still one step.
  const big = classifier.classify(wheel({ deltaY: -300, ctrlKey: true, time: 1500 }));
  assertEquals(zoomFactor(big), 1.2);
});

Deno.test("wheel: a touchpad two-finger scroll pans in both axes", () => {
  const classifier = new WheelClassifier();
  assertEquals(classifier.classify(wheel({ deltaX: 3.5, deltaY: -7.25 })), {
    kind: "pan",
    dx: 3.5,
    dy: -7.25,
  });
  assertEquals(classifier.classify(wheel({ deltaX: -12, deltaY: 0, time: 10 })), {
    kind: "pan",
    dx: -12,
    dy: 0,
  });
});

Deno.test("wheel: Ctrl or Meta with a touchpad pinch zooms at once by the delta", () => {
  const classifier = new WheelClassifier();
  const pinch = classifier.classify(wheel({ deltaY: -4.2, ctrlKey: true }));
  assertEquals(pinch.kind, "zoom");
  assertAlmostEquals(zoomFactor(pinch), Math.exp(0.042), 1e-12);
  assertEquals(pinch.kind === "zoom" && pinch.smooth, false);
  const outward = classifier.classify(wheel({ deltaY: 3, metaKey: true, time: 8 }));
  assertAlmostEquals(zoomFactor(outward), Math.exp(-0.03), 1e-12);
  // Ctrl zooms even in trackpad mode, where an unmodified wheel would pan.
  const trackpad = new WheelClassifier("trackpad");
  assert(zoomFactor(trackpad.classify(wheel({ deltaY: -2, ctrlKey: true }))) > 1);
});

Deno.test("wheel: one pinch event never zooms by more than its limit", () => {
  const classifier = new WheelClassifier();
  const inward = classifier.classify(wheel({ deltaY: -49.5, ctrlKey: true }));
  assertAlmostEquals(zoomFactor(inward), MAX_PINCH_ZOOM_PER_EVENT, 1e-12);
  const outward = classifier.classify(wheel({ deltaY: 49.5, ctrlKey: true, time: 10 }));
  assertAlmostEquals(zoomFactor(outward), 1 / MAX_PINCH_ZOOM_PER_EVENT, 1e-12);
  const still = classifier.classify(wheel({ deltaY: 0, ctrlKey: true, time: 20 }));
  assertEquals(zoomFactor(still), 1);
});

Deno.test("wheel: Ctrl with a mouse notch zooms by the eased step", () => {
  const classifier = new WheelClassifier("trackpad");
  assertEquals(classifier.classify(wheel({ deltaY: -100, ctrlKey: true })), {
    kind: "zoom",
    factor: MOUSE_ZOOM_STEP,
    smooth: true,
  });
  // Ctrl and Shift together: Chromium moved the delta to deltaX, and it still zooms.
  const both = classifier.classify(
    wheel({ deltaX: 100, ctrlKey: true, shiftKey: true, time: 500 }),
  );
  assertEquals(both, { kind: "zoom", factor: 1 / MOUSE_ZOOM_STEP, smooth: true });
});

Deno.test("wheel: Shift with a mouse wheel pans horizontally, swapped or not", () => {
  const classifier = new WheelClassifier();
  // Chromium on Windows: the delta is already on deltaX.
  assertEquals(classifier.classify(wheel({ deltaX: 100, shiftKey: true })), {
    kind: "pan",
    dx: 100,
    dy: 0,
  });
  // Other browsers leave it on deltaY.
  assertEquals(classifier.classify(wheel({ deltaY: -100, shiftKey: true, time: 500 })), {
    kind: "pan",
    dx: -100,
    dy: 0,
  });
  // Lines are converted first.
  assertEquals(
    classifier.classify(wheel({ deltaY: 3, deltaMode: 1, shiftKey: true, time: 1000 })),
    { kind: "pan", dx: 48, dy: 0 },
  );
});

Deno.test("wheel: a mouse tilt wheel pans horizontally instead of zooming by nothing", () => {
  const classifier = new WheelClassifier("mouse");
  assertEquals(classifier.classify(wheel({ deltaX: 40 })), { kind: "pan", dx: 40, dy: 0 });
});

Deno.test("wheel: a plain mouse notch in Mouse mode pans vertically in every form, never zooms (ADR-0074)", () => {
  // Each notch as a browser sends it, and the vertical pan it must give in pixels.
  const notches: readonly { readonly input: Partial<WheelInput>; readonly dy: number }[] = [
    { input: { deltaY: 100 }, dy: 100 },
    { input: { deltaY: -125 }, dy: -125 },
    { input: { deltaY: 150 }, dy: 150 },
    { input: { deltaY: 166.66, wheelDeltaY: -120 }, dy: 166.66 },
    { input: { deltaY: 3, deltaMode: 1 }, dy: 3 * LINE_HEIGHT_PIXELS },
    { input: { deltaY: -1, deltaMode: 2 }, dy: -PAGE_HEIGHT_PIXELS },
    // A notch past the pan limit is cut to it, still a pan.
    { input: { deltaY: 1e9 }, dy: MAX_PAN_PER_EVENT },
  ];
  const modes: NavigationMode[] = ["mouse", "auto"];
  for (const mode of modes) {
    const classifier = new WheelClassifier(mode);
    notches.forEach(({ input, dy }, index) => {
      // Each notch a burst of its own, so Auto reads it afresh as a mouse.
      const time = index * (BURST_GAP_MS + 1);
      assert(looksLikeMouseWheel(wheel({ ...input, time })), JSON.stringify(input));
      assertEquals(
        classifier.classify(wheel({ ...input, time })),
        { kind: "pan", dx: 0, dy },
        `${mode} ${JSON.stringify(input)}`,
      );
    });
  }
  // The same notch in one quick spin stays a vertical pan at every event of the burst.
  const spun = new WheelClassifier("mouse");
  for (let event = 0; event < 20; event += 1) {
    assertEquals(spun.classify(wheel({ deltaY: -100, time: event * 8 })), {
      kind: "pan",
      dx: 0,
      dy: -100,
    });
  }
});

Deno.test("wheel: mouse mode scrolls on every unmodified wheel and steps with Ctrl, trackpad mode pans", () => {
  const mouse = new WheelClassifier("mouse");
  assertEquals(mouse.classify(wheel({ deltaY: -4.5 })), { kind: "pan", dx: 0, dy: -4.5 });
  assertEquals(
    zoomFactor(mouse.classify(wheel({ deltaY: -100, ctrlKey: true, time: 500 }))),
    MOUSE_ZOOM_STEP,
  );
  const trackpad = new WheelClassifier("trackpad");
  assertEquals(trackpad.classify(wheel({ deltaY: 100 })), { kind: "pan", dx: 0, dy: 100 });
  assertEquals(trackpad.classify(wheel({ deltaY: 3, deltaMode: 1, time: 500 })), {
    kind: "pan",
    dx: 0,
    dy: 48,
  });
  assertEquals(trackpad.mode, "trackpad");
  assertEquals(new WheelClassifier().mode, "auto");
});

Deno.test("wheel: a pinch's large momentum events stay a pinch within one burst", () => {
  const classifier = new WheelClassifier();
  // A pinch arrives with Ctrl: small deltas, then large ones that alone would look like notches.
  const deltas = [2.5, 8.75, 30.5, 120, 100, 80, 60, 24.5, 6];
  deltas.forEach((deltaY, i) => {
    const intent = classifier.classify(wheel({ deltaY, ctrlKey: true, time: i * 16 }));
    assertEquals(intent.kind === "zoom" && !intent.smooth, true, `event ${i}`);
  });
  // After a pause, a real mouse notch with Ctrl is read afresh as one eased step.
  const later = classifier.classify(wheel({ deltaY: -100, ctrlKey: true, time: 8 * 16 + 120 }));
  assertEquals(later, { kind: "zoom", factor: MOUSE_ZOOM_STEP, smooth: true });
});

Deno.test("wheel: a fast-spun mouse with Ctrl keeps zooming in steps within one burst", () => {
  const classifier = new WheelClassifier();
  const step = (deltaY: number, time: number) =>
    zoomFactor(classifier.classify(wheel({ deltaY, ctrlKey: true, time })));
  assertEquals(step(-100, 0), 1.2);
  // Chromium can deliver a fractional coalesced delta mid-spin; the burst keeps it a mouse.
  assertEquals(step(-33.5, 30), 1.2);
  assertEquals(step(-100, 149), 1.2);
});

Deno.test("wheel: a time that is not finite or runs backwards starts a new burst", () => {
  const classifier = new WheelClassifier();
  const smooth = (deltaY: number, time: number) => {
    const intent = classifier.classify(wheel({ deltaY, ctrlKey: true, time }));
    return intent.kind === "zoom" && intent.smooth;
  };
  smooth(-100, 1000);
  // Backwards: read afresh, here as a pinch.
  assertEquals(smooth(5, 900), false);
  for (const time of [Number.NaN, Infinity, -Infinity]) {
    smooth(-100, 0);
    assertEquals(smooth(5, time), false, String(time));
    // The broken time does not join the next event to the burst either.
    assertEquals(smooth(-100, 10), true);
  }
});

Deno.test("wheel: deltas that are not finite are refused as a zero pan", () => {
  const classifier = new WheelClassifier();
  const broken = [
    wheel({ deltaY: Number.NaN }),
    wheel({ deltaX: Infinity }),
    wheel({ deltaY: -Infinity, ctrlKey: true }),
    wheel({ deltaY: Number.MAX_VALUE, deltaMode: 2 }),
  ];
  for (const input of broken) {
    assertEquals(classifier.classify(input), { kind: "pan", dx: 0, dy: 0 });
  }
  // A delta sent as text goes around the types, as an older webview's could.
  const asText = Reflect.apply(classifier.classify, classifier, [{ ...wheel({}), deltaY: "100" }]);
  assertEquals(asText, { kind: "pan", dx: 0, dy: 0 });
});

Deno.test("wheel: a huge pan is kept within the per-event limit", () => {
  const classifier = new WheelClassifier("trackpad");
  assertEquals(classifier.classify(wheel({ deltaX: 1e300, deltaY: -1e300 })), {
    kind: "pan",
    dx: MAX_PAN_PER_EVENT,
    dy: -MAX_PAN_PER_EVENT,
  });
});

/**
 * Fails the test when any event built from `value` gives an intent that is not finite.
 */
function assertFiniteForEdge(classifier: WheelClassifier, value: number): void {
  for (const deltaMode of [0, 1, 2, value]) {
    const inputs = [
      wheel({ deltaY: value, deltaMode, time: value }),
      wheel({ deltaX: value, deltaMode, shiftKey: true, wheelDeltaY: value }),
      wheel({ deltaY: value, deltaMode, ctrlKey: true, time: value }),
    ];
    for (const input of inputs) {
      assert(
        isFiniteIntent(classifier.classify(input)),
        `${classifier.mode} ${value} ${deltaMode}`,
      );
    }
  }
}

Deno.test("wheel: every edge number gives a finite intent in every mode", () => {
  const modes: NavigationMode[] = ["auto", "mouse", "trackpad"];
  for (const mode of modes) {
    const classifier = new WheelClassifier(mode);
    for (const value of NUMERIC_EDGES) assertFiniteForEdge(classifier, value);
  }
});

Deno.test("wheel: hostile modes and inputs neither crash nor pollute", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const classifier: WheelClassifier = Reflect.construct(WheelClassifier, [word]);
      assertEquals(classifier.mode, "auto");
      assert(isFiniteIntent(classifier.classify(wheel({ deltaY: -100 }))));
    }
    const classifier = new WheelClassifier();
    for (const value of VALUE_EDGES) {
      const intent = Reflect.apply(classifier.classify, classifier, [value]);
      assert(isFiniteIntent(intent), String(typeof value));
    }
    const shaped = JSON.parse('{"__proto__": {"ctrlKey": true}, "deltaY": 5, "time": 0}');
    assertEquals(classifier.classify(shaped).kind, "pan");
  });
});

Deno.test("wheel: anything that is not an event does not look like a mouse", () => {
  for (const value of VALUE_EDGES) {
    const looks = Reflect.apply(looksLikeMouseWheel, undefined, [value]);
    assertEquals(looks, false, String(typeof value));
  }
});

Deno.test("wheel: a macOS trackpad's derived legacy delta is not read as a notch", () => {
  // Chromium and Safari on macOS give every pixel event a wheelDeltaY of -3 times deltaY.
  assert(!looksLikeMouseWheel(wheel({ deltaY: 40, wheelDeltaY: -120 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: -40, wheelDeltaY: 120 })));
  assert(!looksLikeMouseWheel(wheel({ deltaY: 4, wheelDeltaY: -12 })));
  const classifier = new WheelClassifier();
  assertEquals(classifier.classify(wheel({ deltaY: 40, wheelDeltaY: -120 })), {
    kind: "pan",
    dx: 0,
    dy: 40,
  });
  // A Windows notch, legacy 120 against a deltaY of 100, still reads as a mouse.
  assert(looksLikeMouseWheel(wheel({ deltaY: 100, wheelDeltaY: -120 })));
  assert(looksLikeMouseWheel(wheel({ deltaY: 33.5, wheelDeltaY: -120 })));
});

Deno.test("wheel: a pinch ignores sideways movement, even with Ctrl held", () => {
  const classifier = new WheelClassifier();
  assertEquals(classifier.classify(wheel({ deltaX: -8.5, ctrlKey: true })), {
    kind: "zoom",
    factor: 1,
    smooth: false,
  });
  const pinch = classifier.classify(wheel({ deltaX: 30.5, deltaY: -2, ctrlKey: true, time: 8 }));
  assertAlmostEquals(zoomFactor(pinch), Math.exp(0.02), 1e-12);
});

Deno.test("wheel: Ctrl with a Firefox mouse notch in lines zooms by the eased step", () => {
  const classifier = new WheelClassifier();
  assertEquals(classifier.classify(wheel({ deltaY: -3, deltaMode: 1, ctrlKey: true })), {
    kind: "zoom",
    factor: MOUSE_ZOOM_STEP,
    smooth: true,
  });
});

Deno.test("wheel: events closer than the burst gap share one device", () => {
  const classifier = new WheelClassifier();
  const smooth = (deltaY: number, time: number) => {
    const intent = classifier.classify(wheel({ deltaY, ctrlKey: true, time }));
    return intent.kind === "zoom" && intent.smooth;
  };
  assertEquals(smooth(3, 50), false);
  // The same time, and one millisecond short of the gap, both join the pinch burst.
  assertEquals(smooth(100, 50), false);
  assertEquals(smooth(100, 50 + BURST_GAP_MS - 1), false);
  // A gap of exactly BURST_GAP_MS starts a new burst, read afresh as a mouse.
  assertEquals(smooth(100, 50 + 2 * BURST_GAP_MS - 1), true);
});

Deno.test("wheel: a delta mode that is not 0, 1 or 2 counts as pixels", () => {
  const classifier = new WheelClassifier("trackpad");
  for (const deltaMode of [-1, 3, 1.5, Number.NaN, "1"]) {
    const odd = { ...wheel({ deltaY: 7 }), deltaMode };
    const intent = Reflect.apply(classifier.classify, classifier, [odd]);
    assertEquals(intent, { kind: "pan", dx: 0, dy: 7 }, String(deltaMode));
  }
});

Deno.test("wheel: a long stream of events stays fast and finite", () => {
  const classifier = new WheelClassifier();
  const started = performance.now();
  for (let i = 0; i < 100_000; i++) {
    const intent = classifier.classify(wheel({ deltaY: (i % 7) - 3.5, time: i * 8 }));
    if (!isFiniteIntent(intent)) throw new Error(`event ${i}`);
  }
  // Well under one frame per thousand events.
  assertFasterThan(performance.now() - started, 1000, "the time limit");
});

Deno.test("gestureZoomFactor: the step is the ratio of the new scale to the last", () => {
  assertAlmostEquals(gestureZoomFactor(1, 1.1), 1.1, 1e-12);
  assertAlmostEquals(gestureZoomFactor(1.1, 1.21), 1.1, 1e-12);
  assertAlmostEquals(gestureZoomFactor(2, 1.8), 0.9, 1e-12);
  assertEquals(gestureZoomFactor(1, 1), 1);
});

Deno.test("gestureZoomFactor: scale 0, NaN, Infinity and negatives give no zoom", () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(gestureZoomFactor(1, bad), 1, String(bad));
    assertEquals(gestureZoomFactor(bad, 1), 1, String(bad));
  }
  for (const odd of ["2", null, undefined, {}, [], 1n]) {
    assertEquals(Reflect.apply(gestureZoomFactor, null, [1, odd]), 1);
    assertEquals(Reflect.apply(gestureZoomFactor, null, [odd, 2]), 1);
  }
});

Deno.test("gestureZoomFactor: a very large or tiny scale is one clamped step", () => {
  assertEquals(gestureZoomFactor(1, 1e300), MAX_PINCH_ZOOM_PER_EVENT);
  assertEquals(gestureZoomFactor(Number.MIN_VALUE, Number.MAX_VALUE), 1);
  assertAlmostEquals(gestureZoomFactor(1, 1e-300), 1 / MAX_PINCH_ZOOM_PER_EVENT, 1e-12);
});

Deno.test("wheel: with the choice Zooms a mouse wheel zooms at the pointer by the fixed step, and Shift pans sideways (#2664)", () => {
  const zooms = new WheelClassifier("auto", "zooms");
  assertEquals(zooms.choice, "zooms");
  // A notch up zooms in, a notch down out, eased.
  assertEquals(zooms.classify(wheel({ deltaY: -100, wheelDeltaY: 120, time: 0 })), {
    kind: "zoom",
    factor: MOUSE_ZOOM_STEP,
    smooth: true,
  });
  assertAlmostEquals(
    zoomFactor(zooms.classify(wheel({ deltaY: 100, wheelDeltaY: -120, time: 1000 }))),
    1 / MOUSE_ZOOM_STEP,
  );
  // Shift and the wheel pans sideways, as in Pans.
  const sideways = zooms.classify(wheel({ deltaX: 100, shiftKey: true, time: 2000 }));
  assertEquals(sideways, { kind: "pan", dx: 100, dy: 0 });
  // A tilt wheel (only deltaX) still pans sideways.
  assertEquals(zooms.classify(wheel({ deltaX: 100, time: 3000 })), { kind: "pan", dx: 100, dy: 0 });
  // Ctrl still zooms by the same step.
  assertEquals(
    zoomFactor(zooms.classify(wheel({ deltaY: -100, ctrlKey: true, time: 4000 }))),
    MOUSE_ZOOM_STEP,
  );
});

Deno.test("wheel: with the choice Zooms a touchpad's two-finger scroll still pans in both axes", () => {
  const zooms = new WheelClassifier("auto", "zooms");
  assertEquals(zooms.classify(wheel({ deltaX: 3.5, deltaY: 11.25, time: 0 })), {
    kind: "pan",
    dx: 3.5,
    dy: 11.25,
  });
  // With the mode forced to Trackpad, even a notch shaped delta pans.
  const trackpad = new WheelClassifier("trackpad", "zooms");
  assertEquals(trackpad.classify(wheel({ deltaY: 100, wheelDeltaY: -120, time: 0 })).kind, "pan");
});

Deno.test("wheel: with the choice Pans, the default, a mouse wheel never zooms", () => {
  for (const choice of [undefined, "pans"] as const) {
    const pans = choice === undefined ? new WheelClassifier() : new WheelClassifier("auto", choice);
    assertEquals(pans.choice, "pans");
    assertEquals(pans.classify(wheel({ deltaY: -100, wheelDeltaY: 120, time: 0 })), {
      kind: "pan",
      dx: 0,
      dy: -100,
    });
  }
});

Deno.test("wheel: hostile: a choice that is not one of the two reads as Pans, and zoom deltas stay finite", () => {
  for (const word of [...PROTOTYPE_WORDS, "", "ZOOMS", "zoom", "ｚｏｏｍｓ", "zooms​"]) {
    // A choice outside the two arrives from outside the type, so it is passed untyped.
    const read: WheelClassifier = Reflect.construct(WheelClassifier, ["auto", word]);
    assertEquals(read.choice, "pans", word);
  }
  const zooms = new WheelClassifier("mouse", "zooms");
  for (const delta of NUMERIC_EDGES) {
    assert(isFiniteIntent(zooms.classify(wheel({ deltaY: delta, time: 0 }))), `${delta}`);
  }
  // A notch of nothing neither zooms nor moves.
  assertEquals(zooms.classify(wheel({ deltaY: 0 })), { kind: "pan", dx: 0, dy: 0 });
});
