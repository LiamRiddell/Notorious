import { assertEquals } from "@std/assert";
import { type StepKeyPress, takesStepForward } from "../src/onboarding.tsx";
import { selectNameOnFirstFocus } from "../src/vaultHome/nameDialog.tsx";

const PLAIN_ENTER: StepKeyPress = {
  key: "Enter",
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  keyCode: 13,
};

Deno.test("onboarding: a plain Enter in a name field takes the step forward", () => {
  assertEquals(takesStepForward(PLAIN_ENTER), true);
});

Deno.test("onboarding: other keys and look-alikes never take the step forward", () => {
  for (const key of ["a", "Tab", "Escape", " ", "enter", "Enter ", "NumpadEnter", "", "Еnter"]) {
    assertEquals(takesStepForward({ ...PLAIN_ENTER, key }), false, JSON.stringify(key));
  }
});

Deno.test("onboarding: an Enter with a modifier is left to the field and the shortcuts", () => {
  for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey"] as const) {
    assertEquals(takesStepForward({ ...PLAIN_ENTER, [modifier]: true }), false, modifier);
  }
});

Deno.test("onboarding: the Enter that confirms an input method's composition never takes the step", () => {
  assertEquals(takesStepForward({ ...PLAIN_ENTER, isComposing: true }), false);
  // Some browsers send the closing Enter after compositionend, as keyCode 229.
  assertEquals(takesStepForward({ ...PLAIN_ENTER, keyCode: 229 }), false);
});

Deno.test("rename dialog: the whole name is selected the first time the field takes focus", () => {
  let selected = 0;
  const field = { select: () => selected++ };
  const state = { done: false };
  assertEquals(selectNameOnFirstFocus(state, field, true), true);
  assertEquals(selected, 1);
  // A click that places the caret focuses the field again and must not select it again.
  assertEquals(selectNameOnFirstFocus(state, field, true), false);
  assertEquals(selected, 1);
});

Deno.test("rename dialog: a dialog that starts empty has nothing to select", () => {
  let selected = 0;
  const field = { select: () => selected++ };
  const state = { done: false };
  assertEquals(selectNameOnFirstFocus(state, field, false), false);
  assertEquals(selected, 0);
  // The first focus is spent, so a name typed later is not selected on the next focus either.
  assertEquals(selectNameOnFirstFocus(state, field, true), false);
  assertEquals(selected, 0);
});
