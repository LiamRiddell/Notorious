/**
 * What makes a script's own top-level variables survive in a script session (#1776): the checker
 * rewrites the script's top-level declarations so each name lives on the context's global. These
 * tests read the rewrite as text (every line kept, names refused, nothing inside a block touched)
 * and run it through a real session (the variables are there in the next run, as one live name, not
 * a copy).
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type Bindings, DEFAULT_LIMITS, IsolateLoader, type RunResult } from "../module.ts";
import { hoistTopLevel } from "../src/checker/sessionHoist.ts";
import { FakeBoard, WRITER } from "./fakeBindings.ts";

/**
 * The rewrite of `code`, which must succeed.
 */
function rewritten(code: string): string {
  const answer = hoistTopLevel(code);
  assert(answer.ok, JSON.stringify(answer));
  return answer.code;
}

Deno.test("a top-level const, let and var are assigned to the global, line for line", () => {
  const code = "const a = 1, b = [2];\nlet c;\nvar d = 4\nconsole.log(a);";
  const out = rewritten(code);
  assertEquals(
    out,
    "globalThis.a = 1, globalThis.b = [2];\nglobalThis.c = undefined;\nglobalThis.d = 4\nconsole.log(a);",
  );
  assertEquals(out.split("\n").length, code.split("\n").length);
});

Deno.test("a destructuring pattern keeps its shape, with a guard against the line before it", () => {
  const out = rewritten(
    "log()\nconst { a, b: c, d = 1, ...rest } = o, [first, , ...others] = list;",
  );
  assertEquals(
    out,
    "log()\n;({ a: globalThis.a, b: globalThis.c, d: globalThis.d = 1, ...globalThis.rest } = o), ([globalThis.first, , ...globalThis.others] = list);",
  );
  const nested = rewritten("const { x: { y }, z: [w] } = o;");
  assertEquals(nested, ";({ x: { y: globalThis.y }, z: [globalThis.w] } = o);");
});

Deno.test("a function is put on the global at the start and stays hoisted, a class once it is declared", () => {
  const out = rewritten(
    "main();\nfunction main() { return helper(); }\nasync function helper() {}\nclass Box {}\nreturn 1;",
  );
  assertEquals(
    out,
    "globalThis.main = main; globalThis.helper = helper; main();\nfunction main() { return helper(); }\nasync function helper() {}\nclass Box {};globalThis.Box = Box;\nreturn 1;",
  );
});

Deno.test("only the top level persists: a block, a loop and a function keep their own names", () => {
  const code =
    "if (true) { const inner = 1; }\nfor (let i = 0; i < 2; i++) { var seen = i; }\nconst f = () => { const local = 1; return local; };";
  assertEquals(rewritten(code), code.replace("const f", "globalThis.f"));
});

Deno.test("the names a script already has are refused with their line, and the rest of the script is not read", () => {
  for (
    const name of [
      "console",
      "notorious",
      "Math",
      "JSON",
      "NotoriousError",
      "globalThis",
      "undefined",
      "__proto__",
    ]
  ) {
    const answer = hoistTopLevel(`const fine = 1;\nconst ${name} = 2;`);
    assertFalse(answer.ok, name);
    if (!answer.ok) {
      assertEquals(answer.line, 2, name);
      assertStringIncludes(answer.message, name);
    }
  }
  assertFalse(hoistTopLevel("function Object() {}").ok);
  assertFalse(hoistTopLevel("const { a, console } = o;").ok);
  assertFalse(hoistTopLevel("class Date {}").ok);
});

Deno.test("hostile: prototype words, look-alikes and an odd script are only text or an honest refusal", () => {
  for (const word of PROTOTYPE_WORDS) {
    if (word === "__proto__") continue;
    assert(hoistTopLevel(`const ${word.replace(/\W/g, "_")} = 1;`).ok, word);
  }
  const lookAlike = `const m${String.fromCodePoint(0x430)}th = 1;`;
  assertStringIncludes(rewritten(lookAlike), "globalThis.");
  // Text that is not valid JavaScript is the isolate's to refuse; the rewrite never throws on it.
  assertEquals(typeof JSON.stringify(hoistTopLevel("const = ;")), "string");
  assertEquals(typeof JSON.stringify(hoistTopLevel("const { = 1; let [")), "string");
  assertEquals(rewritten(""), "");
  assertEquals(rewritten("   \n  "), "   \n  ");
  // A deep chain is refused or rewritten, never a crash.
  const deep = `const x = ${"(".repeat(3_000)}1${")".repeat(3_000)};`;
  const answer = hoistTopLevel(deep);
  assert(answer.ok || answer.line === 1);
});

/**
 * Runs `scripts` in order in one session and answers each result.
 */
async function inOneSession(
  scripts: readonly string[],
  bindings: Bindings = new FakeBoard().bindings(() => WRITER),
): Promise<RunResult[]> {
  const loader = new IsolateLoader({ spare: false });
  try {
    const results: RunResult[] = [];
    for (const script of scripts) {
      results.push(
        await loader.run(script, bindings, {
          key: "k",
          session: "talk",
          limits: { ...DEFAULT_LIMITS, cpuMs: 1_000 },
        }),
      );
    }
    return results;
  } finally {
    await loader.close();
  }
}

Deno.test("a session script's own top-level variables are there in the next run, as one live name", async () => {
  const [first, second, third] = await inOneSession([
    `const items: number[] = [1, 2];
     let count = 0;
     const inc = () => ++count;
     function add(n: number) { count += n; return count; }
     class Box { get n() { return count; } }
     const { a: letterA, b: [letterC = 'C'] } = { a: 'A', b: [] as string[] };
     var empty;
     if (true) { const inner = 1; }
     inc();`,
    `inc(); add(5); items.push(3);
     return { count, items, letterA, letterC, box: new Box().n, empty: typeof empty, inner: typeof inner };`,
    "return count",
  ]);
  assert(first?.ok, JSON.stringify(first?.error));
  assertEquals(first.session?.kept, true);
  assertEquals(second?.returned, {
    count: 7,
    items: [1, 2, 3],
    letterA: "A",
    letterC: "C",
    box: 7,
    empty: "undefined",
    inner: "undefined",
  });
  // The closure and the global are one binding: a call in one run shows in the next.
  assertEquals(third?.returned, 7);
});

Deno.test("a session script may use await and an early return, and its errors name its own lines", async () => {
  const [one, two, three] = await inOneSession([
    "const boards = await notorious.boards();\nconst total = boards.length;\nif (total > 0) return total;\nconst unreachable = 1;",
    "return typeof total + ' ' + typeof unreachable",
    "const ok = 1;\nconst broken = ok.nope.deeper;",
  ]);
  assertEquals(one?.returned, 1);
  assertEquals(two?.returned, "number undefined");
  assertEquals(three?.error?.code, "codemode.script");
  assertEquals(three?.error?.line, 2);
});

Deno.test("a session script that declares a name it already has is refused before it runs, and a plain script may", async () => {
  const [refused] = await inOneSession(["const x = 1;\nconst console = 2;"]);
  assertEquals(refused?.error?.code, "codemode.parse");
  assertStringIncludes(refused?.error?.message ?? "", "console");
  assertEquals(refused?.error?.line, 2);
  const loader = new IsolateLoader({ spare: false });
  try {
    const plain = await loader.run(
      "const console = { log: () => 1 }; return console.log()",
      new FakeBoard().bindings(() => WRITER),
      { key: "k", limits: { ...DEFAULT_LIMITS, cpuMs: 1_000 } },
    );
    assertEquals(plain.returned, 1);
  } finally {
    await loader.close();
  }
});
