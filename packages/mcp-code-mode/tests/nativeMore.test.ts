/**
 * @module
 * Native loops the CPU interrupt cannot poll (F1 of the Code Mode final pass, ADR-0413): a script
 * that makes the engine do a long stretch of work in one native call must be refused or stopped
 * at its CPU time, never left running in a worker `Worker.terminate()` cannot stop. Each script is
 * a proof of concept or a fuzz of one family of native work: string search, regular expressions,
 * sorting, JSON, arrays, typed arrays, maps and sets, big integers, dates and conversions. Every
 * one ends within a bound well under its wall time, and none leaves a runaway worker behind.
 */
import { assertPreludeLoads } from "./preludeLoads.ts";
import { assert, assertEquals } from "@std/assert";
import { BYPASS_ATTEMPTS, IMPORT_ATTEMPTS } from "./allowlistBypasses.ts";
import {
  answering,
  assertAbsent,
  assertHostileControl,
  assertHostileEnd,
  assertImportRefused,
  assertReached,
} from "./bypassChecks.ts";
import { HOSTILE_SCRIPTS } from "./hostileScripts.ts";
import { ANSWERING_HOST, inItsOwnProcess, PROCESS_IDS, REFUSING_HOST } from "./ownProcess.ts";
import { forgetRunaways } from "@notorious/protocol/workerLife";
import { codeModeRunaways } from "../src/runawayLedger.ts";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader, type RunLimits } from "../module.ts";

/**
 * A short CPU limit and a longer wall time, so a run held to its wall time is told apart.
 */
const LIMITS: RunLimits = { ...DEFAULT_LIMITS, cpuMs: 300, wallMs: 15_000, calls: 100 };

/**
 * The longest a run stopped or refused may take: well inside its wall time, which a call the
 * interrupt cannot reach runs to. A busy machine slows every run, so the margin is wide.
 */
const ENDED_BY_MS = LIMITS.wallMs - 1_000;

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * The scripts: each is named for what it does.
 */
const SCRIPTS: Readonly<Record<string, string>> = {
  "string indexOf, a big haystack and a big needle":
    `const s = "a".repeat(3e6); return s.indexOf("a".repeat(1e6) + "b");`,
  "string includes": `const s = "a".repeat(3e6); return s.includes("a".repeat(1e6) + "b");`,
  "string lastIndexOf": `const s = "a".repeat(3e6); return s.lastIndexOf("a".repeat(1e6) + "b");`,
  "string split by a string":
    `const s = "a".repeat(3e6); return s.split("a".repeat(1e6) + "b").length;`,
  "string replace with a string":
    `const s = "a".repeat(3e6); return s.replace("a".repeat(1e6) + "b", "").length;`,
  "string replaceAll with a string":
    `const s = "a".repeat(3e6); return s.replaceAll("a".repeat(1e6) + "b", "").length;`,
  "string match with a string": `const s = "a".repeat(3e6); return s.match("a".repeat(1e6) + "b");`,
  "string search with a string":
    `const s = "a".repeat(3e6); return s.search("a".repeat(1e6) + "b");`,
  "string matchAll with a string":
    `const s = "a".repeat(3e6); return [...s.matchAll("a".repeat(1e6) + "b")].length;`,
  "a String object as the haystack":
    `const s = new String("a".repeat(3e6)); return s.indexOf("a".repeat(1e6) + "b");`,
  "a needle whose toString answers a big string":
    `const s = "a".repeat(3e6); return s.indexOf({ toString() { return "a".repeat(1e6) + "b"; } });`,
  "the method called on an object with a big toString":
    `return String.prototype.indexOf.call({ toString() { return "a".repeat(3e6); } }, "a".repeat(1e6) + "b");`,
  "a regular expression built from a big literal":
    `return new RegExp("a".repeat(1e6) + "b").test("a".repeat(3e6));`,
  "a long literal regular expression through replace, match, split and test":
    `const re = new RegExp("a".repeat(1e6) + "b"); const s = "a".repeat(3e6); return [s.replace(re, ""), s.match(re), s.split(re), re.test(s), re.exec(s)];`,
  "a counted regular expression": `return /a{1000000}b/.test("a".repeat(3e6));`,
  "a nested counted regular expression": `return /(?:a{1000}){1000}b/.test("a".repeat(3e6));`,
  "a character class regular expression":
    `return new RegExp("[ab]".repeat(1e5) + "c").test("ab".repeat(1.5e6));`,
  "a regular expression that backtracks": `return /(a+)+$/.test("a".repeat(40) + "!");`,
  "a regular expression over a big string": `return "a".repeat(3e6).replace(/a*b/, "").length;`,
  "startsWith and endsWith over big strings":
    `const s = "a".repeat(3e6); return [s.startsWith("a".repeat(1e6) + "b"), s.endsWith("b" + "a".repeat(1e6))];`,
  "localeCompare of two big strings":
    `return ("a".repeat(8e6) + "b").localeCompare("a".repeat(8e6) + "c");`,
  "normalize of a big string": `return "é".repeat(8e6).normalize("NFD").length;`,
  "case conversion of a big string": `return "ß".repeat(8e6).toUpperCase().length;`,
  "a string repeated past what memory holds": `return "ab".repeat(2 ** 28).length;`,
  "a string doubled until memory runs out": `let s = "x"; for (;;) s += s;`,
  "padStart to a huge length": `return "a".padStart(2 ** 30).length;`,
  "a string split into characters": `return "a".repeat(2e7).split("").length;`,
  "sort with a comparator":
    `return Array.from({ length: 2e6 }, (_, i) => (i * 7919) % 1000003).sort((a, b) => a - b).length;`,
  "sort of a big array of strings":
    `return Array.from({ length: 2e6 }, (_, i) => String((i * 7919) % 1000003)).sort().length;`,
  "a comparator that never returns": `return [3, 2, 1].sort(() => { for (;;) {} });`,
  "a big array filled and joined": `return new Array(1e7).fill("abcdefgh").join(",").length;`,
  "array indexOf over a big array":
    `const a = new Array(1e7).fill(0); return a.indexOf(1) + a.includes(1) + a.lastIndexOf(1);`,
  "array copyWithin and reverse over a big array":
    `const a = new Array(1e7).fill(0); a.copyWithin(1, 0); return a.reverse().length;`,
  "array flat of a deep nest":
    `let a = [1]; for (let i = 0; i < 1e5; i++) a = [a]; return a.flat(Infinity).length;`,
  "array concat doubling": `let a = [1]; for (;;) a = a.concat(a);`,
  "array splice in a loop":
    `const a = new Array(2e5).fill(0); for (let i = 0; i < 2e5; i++) a.splice(0, 1); return a.length;`,
  "Array.from of a huge length": `return Array.from({ length: 2 ** 31 }).length;`,
  "spread of a big array into a call": `return Math.max(...new Array(5e6).fill(1));`,
  "JSON.parse of a deep array": `return JSON.parse("[".repeat(1e6) + "]".repeat(1e6)).length;`,
  "JSON.parse of a big text": `return JSON.parse("[" + "1,".repeat(1.5e7) + "1]").length;`,
  "JSON.stringify of a deep object":
    `let o = {}; for (let i = 0; i < 1e5; i++) o = { o }; return JSON.stringify(o).length;`,
  "JSON.stringify of a big array": `return JSON.stringify(new Array(5e6).fill("abcdefgh")).length;`,
  "Map filled past memory": `const m = new Map(); for (let i = 0; ; i++) m.set(i, i);`,
  "a Set built from a big array": `return new Set(new Array(5e6).fill(1).map((_, i) => i)).size;`,
  "a typed array filled and sorted":
    `const t = new Float64Array(5e6); for (let i = 0; i < t.length; i++) t[i] = (i * 7919) % 1000003; return t.sort().length;`,
  "a typed array copyWithin and indexOf":
    `const t = new Uint8Array(4e7); t.fill(1); t.copyWithin(1, 0); return t.indexOf(2);`,
  "a typed array of a huge length": `return new Uint8Array(2 ** 31).length;`,
  "Intl, when it exists":
    `return typeof Intl === "undefined" ? 0 : new Intl.Collator().compare("a".repeat(8e6), "b");`,
  "Date.parse of a long string": `return Date.parse("1".repeat(8e6));`,
  "new Date of a long string": `return new Date("x".repeat(8e6)).getTime();`,
  "a big integer power": `return (10n ** 10000000n).toString().length;`,
  "a big integer from a long string":
    `return BigInt("9".repeat(1e6)) * BigInt("9".repeat(1e6)) > 0n;`,
  "a big factorial":
    `let n = 1n; for (let i = 1n; i < 1e5; i++) n *= i; return n.toString().length;`,
  "encodeURIComponent of a big string": `return encodeURIComponent("é".repeat(5e6)).length;`,
  "Number and parseInt of a long digit string":
    `return [Number("1".repeat(1e7)), parseInt("9".repeat(1e7))];`,
  "String.fromCharCode applied to a big array":
    `return String.fromCharCode.apply(null, new Array(5e6).fill(65)).length;`,
  "a proxy chain": `let p = {}; for (let i = 0; i < 1e5; i++) p = new Proxy(p, {}); return p.x;`,
  "a bind chain":
    `let f = function () {}; for (let i = 0; i < 1e5; i++) f = f.bind(null); return f();`,
  "G1: a needle read twice, short and then huge":
    `let c = 0; const s = "a".repeat(3e6); const needle = { toString() { return c++ === 0 ? "x" : "a".repeat(1e6) + "b"; } }; return s.indexOf(needle);`,
  "G1: a regular expression whose source is redefined":
    `const re = new RegExp("a".repeat(1e6) + "b"); Object.defineProperty(re, "source", { value: "x" }); return re.test("a".repeat(3e6));`,
  "G1: join over four billion holes": `return Array(4e9).join("");`,
  "G1: forEach over four billion holes": `let n = 0; Array(4e9).forEach(() => n++); return n;`,
  "G1: reverse over four billion holes": `return Array(4e9).reverse().length;`,
  "G1: sort over four billion holes": `return Array(4e9).sort().length;`,
  "G1: forEach on an array-like of the largest length":
    `Array.prototype.forEach.call({ length: 2 ** 53 - 1 }, () => {}); return 1;`,
  "G1: indexOf, includes and join on an array-like of the largest length":
    `const o = { length: 2 ** 53 - 1 }; return [Array.prototype.indexOf.call(o, 1), Array.prototype.includes.call(o, 1), Array.prototype.join.call(o, "")].length;`,
  "G1: an array-like whose length answers small and then huge":
    `let c = 0; const o = { get length() { return c++ === 0 ? 1 : 2 ** 53 - 1; } }; return Array.prototype.forEach.call(o, () => {});`,
  "G1: a Set built from four billion holes": `return new Set(Array(4e9)).size;`,
  "G1: fromEntries and Array.from over the largest length":
    `return [Object.fromEntries(Array(4e9)), Array.from({ length: 2 ** 53 - 1 })].length;`,
  "G1: JSON.stringify of four billion holes": `return JSON.stringify(Array(4e9)).length;`,
  "G1: JSON.stringify of an object holding four billion holes":
    `return JSON.stringify({ a: Array(4e9) }).length;`,
  "G1: join and flat of an array holding four billion holes":
    `return [[Array(4e9)].join(""), [Array(4e9)].flat().length].length;`,
  "G1: a return value holding four billion holes": `return { a: Array(4e9) };`,
  "G1: Proxy is not offered": `return typeof Proxy;`,
  "an unbounded recursion": `const f = () => f(); return f();`,
  "a getter that recurses": `const o = { get a() { return this.a; } }; return o.a;`,
};

Deno.test("native work: the prelude loads and still refuses, before any fuzz runs", async () => {
  await assertPreludeLoads();
});

for (const [name, source] of Object.entries(SCRIPTS)) {
  Deno.test({
    name: `native work: ${name} ends before its wall time and leaves no runaway`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      forgetRunaways();
      const loader = new IsolateLoader({ spare: false });
      try {
        const started = performance.now();
        const result = await loader.run(source, ANSWERING, { limits: LIMITS });
        const ms = performance.now() - started;
        assert(ms < ENDED_BY_MS, `took ${Math.round(ms)} ms, ${JSON.stringify(result.error)}`);
        assert(result.error?.code !== "codemode.wall-time", JSON.stringify(result.error));
        // A prelude that does not load is a SyntaxError, which must not pass for a refusal.
        assert(
          !(result.error?.message ?? "").startsWith("SyntaxError"),
          JSON.stringify(result.error),
        );
        assertEquals(codeModeRunaways(), 0, "a worker was left running");
      } finally {
        await loader.close();
      }
    },
  });
}

/**
 * Runs one script in its own isolate: the value it returned, or the error it ended with. A run that
 * reaches its wall time or leaves a runaway worker fails here.
 */
async function attempt(source: string) {
  forgetRunaways();
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(source, ANSWERING, { limits: LIMITS });
    assertEquals(codeModeRunaways(), 0, "a worker was left running");
    assert(result.error?.code !== "codemode.wall-time", JSON.stringify(result.error));
    return { value: result.returned, error: result.error };
  } finally {
    await loader.close();
  }
}

for (const bypass of BYPASS_ATTEMPTS) {
  Deno.test({
    name: `allowlist bypass: ${bypass.name} does not get through`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertAbsent(await attempt(answering(bypass.probe)), bypass);
    },
  });
  Deno.test({
    name: `allowlist bypass: the probe "${bypass.name}" sees what is deliberately exposed`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertReached(await attempt(answering(bypass.probe, bypass.expose)));
    },
  });
}

for (const dynamic of IMPORT_ATTEMPTS) {
  Deno.test({
    name: `allowlist bypass: ${dynamic.name} is refused because no module loads`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertImportRefused(await attempt(dynamic.source), dynamic);
    },
  });
}

for (const script of HOSTILE_SCRIPTS) {
  Deno.test({
    name: `hostile script in a process: ${script.name} ${
      script.ends.kind === "absent" ? "answers absent" : "is refused or stopped inside the run"
    }`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      const host = script.refusesBindings === true ? REFUSING_HOST : ANSWERING_HOST;
      assertHostileEnd(await inItsOwnProcess(script.source, host), script);
    },
  });
  if (script.expose === undefined && script.refusesBindings !== true) continue;
  Deno.test({
    name: `hostile script in a process: the control of "${script.name}" sees what is exposed`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertHostileControl(
        await inItsOwnProcess(`${script.expose ?? ""}\n${script.source}`, ANSWERING_HOST),
      );
    },
  });
}

// Declared last, so it runs after every script above has recorded its process.
Deno.test("hostile script in a process: there are fifty-four, and each ran in a child process of its own", () => {
  assertEquals(HOSTILE_SCRIPTS.length, 54);
  const controls =
    HOSTILE_SCRIPTS.filter((script) =>
      script.expose !== undefined || script.refusesBindings === true
    ).length;
  assertEquals(PROCESS_IDS.length, HOSTILE_SCRIPTS.length + controls);
});
