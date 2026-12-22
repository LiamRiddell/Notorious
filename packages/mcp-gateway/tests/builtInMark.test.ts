/**
 * @module
 * The built-in agent's mark (#1441, ADR-0337): the core's own gateway keeps "(built-in agent)" in
 * its sessions' names, and every other gateway takes it off an outside agent's name, written
 * plainly or with look-alike characters, so an MCP client can never read as the built-in agent.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { BUILT_IN_MARK, claimsBuiltIn, MCP_VERSIONS, McpGateway, outsideName } from "../module.ts";

/**
 * The name a gateway gives a session that reports `name`.
 */
function sessionName(builtIn: boolean, name: string): string {
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect: () => Promise.reject(new Error("no boards here")),
    builtIn,
  });
  const { session } = gateway.initialize({ scope: { readOnly: true, boards: [] } }, {
    id: 1,
    method: "initialize",
    params: { protocolVersion: MCP_VERSIONS[0], clientInfo: { name } },
  });
  assert(session !== undefined);
  return session.name;
}

Deno.test("built-in mark: the built-in gateway keeps the mark, and any other takes it off", () => {
  const marked = `gpt-5 ${BUILT_IN_MARK}`;
  assertEquals(sessionName(true, marked), marked);
  assertEquals(sessionName(false, marked), "gpt-5");
  assertEquals(sessionName(false, "Claude"), "Claude");
  // A name that is nothing but the mark is left with the plain word.
  assertEquals(sessionName(false, BUILT_IN_MARK), "Agent");
});

Deno.test("built-in mark: hostile: look-alike characters, case and spacing still claim it", () => {
  const claims = [
    "gpt (Built-in Agent)",
    "gpt  (built-in   agent)  ",
    "gpt （built-in agent）",
    "gpt (ｂｕｉｌｔ-in agent)",
    "gpt\t(built-in agent)",
  ];
  for (const name of claims) {
    assert(claimsBuiltIn(name), name);
    assertFalse(claimsBuiltIn(outsideName(name)), outsideName(name));
    assertEquals(outsideName(name), "gpt", name);
  }
  for (const name of ["gpt", "built-in agent", "(built-in agent) gpt", "gpt (built-in)"]) {
    assertFalse(claimsBuiltIn(name), name);
    assertEquals(outsideName(name), name);
  }
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertFalse(claimsBuiltIn(outsideName(word)), word);
  }
});
