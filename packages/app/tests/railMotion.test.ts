/**
 * The rail's motion decisions (fiveStars 02): a closed flyout stays to leave only after a close
 * of an open one with motion allowed, for the kit's `duration-swap`; the rail glides only when
 * its top moved by half a pixel or more, from where it was to where it is, and never on a
 * reading that is not a number.
 */
import { assertEquals } from "@std/assert";
import { DURATION } from "@notorious/ui";
import { FLYOUT_EXIT_MS, leavesOnChange } from "../src/railFlyoutExit.ts";
import { glideDistance, glideFrames } from "../src/railGlide.ts";

Deno.test("rail motion: a flyout leaves after a close, and only then", () => {
  assertEquals(FLYOUT_EXIT_MS, DURATION["duration-swap"], "the kit's exit time");
  const frame = { slot: "frame" };
  const sticky = { slot: "sticky" };
  assertEquals(leavesOnChange(frame, null, 160, false), true, "a close leaves");
  assertEquals(leavesOnChange(null, frame, 160, false), false, "an open does not");
  assertEquals(leavesOnChange(frame, sticky, 160, false), false, "a switch replaces at once");
  assertEquals(leavesOnChange(null, null, 160, false), false, "nothing was open");
  assertEquals(leavesOnChange(frame, null, 160, true), false, "reduced motion goes at once");
  for (const time of [0, -1, Number.NaN, Infinity]) {
    assertEquals(leavesOnChange(frame, null, time, false), false, String(time));
  }
});

Deno.test("rail motion: the rail glides from where it was, by half a pixel or more", () => {
  assertEquals(glideDistance(null, 300), null, "the first draw does not glide");
  assertEquals(glideDistance(300, 322), -22, "a shorter rail moves down, so it starts 22 above");
  assertEquals(glideDistance(322, 300), 22);
  assertEquals(glideDistance(300, 300.4), null, "less than half a pixel lands at once");
  assertEquals(glideDistance(300, 300.5), -0.5);
  for (const hostile of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(glideDistance(hostile, 300), null);
    assertEquals(glideDistance(300, hostile), null);
  }
  assertEquals(glideFrames(-22), [{ transform: "translateY(-22px)" }, {
    transform: "translateY(0)",
  }]);
});
