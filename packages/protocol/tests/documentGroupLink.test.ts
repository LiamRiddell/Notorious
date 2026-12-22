import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_GROUP_MESSAGE, readGroupLink } from "../src/documentGroup.ts";

/**
 * A commit message's group link is read from a file another device wrote, so it reads or it is
 * no link at all (ADR-0404 section 5, ADR-0444).
 */

const GROUP = "0123456789abcdef0123456789abcdef";
const DOCUMENT = "01JB8Q00000000000000000AAA";

Deno.test("readGroupLink: reads the group and the versions a half was made against", () => {
  const message = JSON.stringify({
    author: { kind: "person", name: "A" },
    step: 1,
    group: GROUP,
    deps: [{ document: DOCUMENT, version: ["12@345"] }],
  });
  assertEquals(readGroupLink(message), {
    group: GROUP,
    deps: [{ document: DOCUMENT, version: ["12@345"] }],
  });
  assertEquals(readGroupLink(JSON.stringify({ group: GROUP, deps: [] }))?.deps, []);
});

Deno.test("readGroupLink: no message, no link and hostile messages read as no link", () => {
  const hostile = [
    null,
    "",
    "plain text",
    "[]",
    "{",
    "{}",
    JSON.stringify({ group: GROUP }),
    JSON.stringify({ deps: [] }),
    JSON.stringify({ group: GROUP.toUpperCase(), deps: [] }),
    JSON.stringify({ group: GROUP, deps: "x" }),
    JSON.stringify({ group: GROUP, deps: [{ document: "__proto__", version: [] }] }),
    JSON.stringify({
      group: GROUP,
      deps: [{ document: DOCUMENT, version: ["1@99999999999999999999999"] }],
    }),
    JSON.stringify({ group: GROUP, deps: Array(5).fill({ document: DOCUMENT, version: [] }) }),
    `{"group":"${GROUP}","deps":[],"x":"${"y".repeat(MAX_GROUP_MESSAGE)}"}`,
    ...PROTOTYPE_WORDS.map((word) => `{"${word}":{"group":"${GROUP}"},"deps":[]}`),
  ];
  for (const message of hostile) assertEquals(readGroupLink(message), null, String(message));
  // The prototype keys are never read through the object's chain.
  assertEquals(readGroupLink('{"__proto__":{"group":"' + GROUP + '","deps":[]}}'), null);
});
