import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { isThreadRole, PROTOCOL_VERSION, THREAD_ROLES } from "../module.ts";

Deno.test("isThreadRole knows every role and nothing else", () => {
  for (const role of THREAD_ROLES) assert(isThreadRole(role));
  for (const word of [...PROTOTYPE_WORDS, "", "BOARD", " board", 1, null, undefined]) {
    assert(!isThreadRole(word), String(word));
  }
});

Deno.test("the protocol version is a positive whole number", () => {
  assert(Number.isSafeInteger(PROTOCOL_VERSION) && PROTOCOL_VERSION >= 1);
  assertEquals(new Set(THREAD_ROLES).size, THREAD_ROLES.length);
});

Deno.test("threads: hostile: a role is only ever one of the listed names", () => {
  for (
    const value of [...PROTOTYPE_WORDS, "Board", "board ", "", null, 1, ["board"], {
      role: "board",
    }]
  ) {
    assertEquals(isThreadRole(value), false, String(value));
  }
  for (const role of THREAD_ROLES) assert(isThreadRole(role));
});
