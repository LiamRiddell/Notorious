/**
 * The re-check of H3 and H4 (security review addendum). A run that ends uncleanly is charged the
 * time it held its slot, so a key cannot burn CPU and end the run itself to go uncharged. A script
 * cannot pass for a failure of the isolate (L1), and a binding name past 200 characters is refused
 * to the script rather than ending the host (L2). A chain nested past what the stripper can recurse
 * is refused alone, and the checker goes on serving other keys (H3b). The proofs of concept are
 * kept as regression tests.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import {
  agentCommands,
  ApiCatalog,
  type BindingAnswer,
  CheckerStripper,
  DEFAULT_LIMITS,
  IsolateLoader,
} from "../module.ts";
import { MAX_DEPTH, typeLevelRefusal } from "../src/checker/typeLevel.ts";

const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
const bindings = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: {} });

/**
 * A loop that spends some hundreds of milliseconds of QuickJS time.
 */
const BURN = "let n = 0; for (let i = 0; i < 1e7; i++) n += i;";

/**
 * The codes of three runs in a row by one key, each burning first and then ending with `tail`.
 */
async function threeRuns(tail: string): Promise<string[]> {
  const loader = new IsolateLoader({ slots: { cpuMs: 300 }, spare: false });
  try {
    const codes: string[] = [];
    for (let run = 0; run < 3; run += 1) {
      const result = await loader.run(`${BURN}\n${tail}`, bindings, {
        key: "agent",
        declarations,
        limits: { ...DEFAULT_LIMITS, cpuMs: 5_000, wallMs: 2_000 },
      });
      codes.push(result.error?.code ?? "ok");
    }
    return codes;
  } finally {
    await loader.close();
  }
}

for (
  const [label, tail] of [
    ["an honest end", "return n;"],
    ["a name past 200 characters", 'await notorious["x".repeat(300)]();'],
    ["a forged isolate fault", 'throw { name: "IsolateError", message: "x" };'],
    ["a promise left to the wall time", "await new Promise(() => {});"],
  ]
) {
  Deno.test(`poc 12: a key that ends its runs with ${label} is charged and refused`, async () => {
    const codes = await threeRuns(tail ?? "");
    assert(codes.slice(1).includes("codemode.rate-limited"), codes.join(","));
  });
}

Deno.test("L1: a script's error named IsolateError is the script's own, not a fault", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run('throw { name: "IsolateError", message: "forged" };', bindings);
    assertEquals(result.error?.code, "codemode.script", JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});

Deno.test("L2: a binding name past 200 characters is refused to the script as missing", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(
      'try { await notorious["x".repeat(300)](); } catch (error) { return error.code; }',
      bindings,
    );
    assertEquals(result.returned, "missing", JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});

Deno.test("H3b: a chain nested past the limit is refused, and another key's script is stripped", async () => {
  const chain = `const o = {};\nreturn o${"?.a".repeat(4_000)};`;
  assertStringIncludes(typeLevelRefusal(chain)?.message ?? "", "nests too deeply");
  const within = `const o = {};\nreturn o${"?.a".repeat(MAX_DEPTH - 20)};`;
  assertEquals(typeLevelRefusal(within), null);
  const stripper = new CheckerStripper();
  try {
    const refused = stripper.strip(chain, declarations, "attacker");
    const other = stripper.strip("return 2;", declarations, "bystander");
    const answer = await refused;
    assert(!answer.ok && "message" in answer && answer.message.includes("nests too deeply"));
    assert((await other).ok);
  } finally {
    stripper.close();
  }
});
