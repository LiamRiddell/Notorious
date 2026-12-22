import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CLOSE_CHECK } from "@notorious/protocol";
import { is } from "@notorious/validation";
import { agentList, CloseConfirm, closeWarning } from "../src/closeConfirm.tsx";

Deno.test("close: nothing to lose and no agent working closes without asking", () => {
  assertEquals(closeWarning({ unsaved: false, agents: [] }, "My vault"), null);
});

Deno.test("close: changes that can't be saved are named before they are lost", () => {
  assertEquals(closeWarning({ unsaved: true, agents: [] }, "My vault"), {
    title: "Close Notorious?",
    description: "Changes to My vault can't be saved right now and will be lost.",
  });
});

Deno.test("close: agents in the middle of a change are named", () => {
  assertEquals(
    closeWarning({ unsaved: false, agents: ["Research agent"] }, "My vault")?.description,
    "Research agent is in the middle of a change, which will stop.",
  );
  const both = closeWarning({ unsaved: true, agents: ["Planner", "Research agent"] }, "Work");
  assertEquals(
    both?.description,
    "Changes to Work can't be saved right now and will be lost. Planner and Research agent are in the middle of a change, which will stop.",
  );
  assertEquals(agentList(["A", "B", "C"]), "A, B and C");
  assertEquals(agentList([]), "");
});

Deno.test("close: the core's answer is the shared model, and nothing else is", () => {
  assert(is(CLOSE_CHECK, { unsaved: true, agents: ["Research agent"] }));
  assert(is(CLOSE_CHECK, { unsaved: false, agents: Array(10).fill("B") }), "ten agents");
  // The bridge refuses an answer that does not fit, and closing then asks nothing.
  for (const value of [null, undefined, 3, "yes", [], { unsaved: "true", agents: [] }]) {
    assertEquals(is(CLOSE_CHECK, value), false, String(value));
  }
  assertEquals(is(CLOSE_CHECK, { unsaved: true, agents: [1, "A"] }), false, "a nameless agent");
  assertEquals(is(CLOSE_CHECK, { unsaved: true, agents: Array(11).fill("B") }), false, "eleven");
  for (const word of PROTOTYPE_WORDS) {
    const smuggled = JSON.parse(`{"unsaved": false, "agents": [], "${word}": {"unsaved": true}}`);
    assertEquals(is(CLOSE_CHECK, smuggled), false, word);
  }
});

Deno.test("close: the confirmation offers Close anyway and Cancel, and shows names as text", () => {
  const html = renderToStaticMarkup(
    <CloseConfirm
      warning={{
        title: "Close Notorious?",
        description: "<img src=x onerror=alert(1)> is working",
      }}
      onClose={() => {}}
      onCancel={() => {}}
    />,
  );
  assertStringIncludes(html, "Close anyway");
  assertStringIncludes(html, "Cancel");
  assert(!html.includes("<img"));
});
