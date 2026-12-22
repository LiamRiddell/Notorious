/**
 * Which window holds which vault (#246, ADR-0256). Ordinary: a window holds a vault, a second
 * window asking for it is told which window holds it, a window that takes another vault lets go
 * of the first. Boundary: the sixteenth window and the seventeenth. The paths real people take: a
 * window closed while its vault saves keeps it until the save is done, a save that fails or never
 * ends gives it up. Hostile: ids that are not ids, names that look like inherited properties.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_WINDOWS, WindowVaults } from "../windowVaults.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";

const ONE = "01JB8Q0000000000000000VMT1";
const TWO = "01JB8Q0000000000000000VMT2";

Deno.test("window vaults: a window holds a vault and another window is told which", () => {
  const vaults = new WindowVaults();
  assertEquals(vaults.claim(ONE, "main"), { kind: "held" });
  assertEquals(vaults.claim(ONE, "main"), { kind: "held" }, "the same window again");
  assertEquals(vaults.claim(ONE, "second"), { kind: "elsewhere", window: "main" });
  assertEquals(vaults.openElsewhere(ONE, "second"), true);
  assertEquals(vaults.openElsewhere(ONE, "main"), false, "not elsewhere to its own window");
  assertEquals(vaults.openElsewhere(TWO, "second"), false, "a vault no one holds");
  assertEquals([vaults.windowOf(ONE), vaults.vaultOf("main"), vaults.size], ["main", ONE, 1]);
});

Deno.test("window vaults: a window that takes another vault lets go of the first", () => {
  const vaults = new WindowVaults();
  vaults.claim(ONE, "main");
  assertEquals(vaults.claim(TWO, "main"), { kind: "held" });
  assertEquals(vaults.windowOf(ONE), null);
  assertEquals(vaults.claim(ONE, "second"), { kind: "held" });
});

Deno.test("window vaults: a refused claim leaves the window's vault as it was", () => {
  const vaults = new WindowVaults();
  vaults.claim(ONE, "main");
  vaults.claim(TWO, "second");
  assertEquals(vaults.claim(TWO, "main"), { kind: "elsewhere", window: "second" });
  assertEquals(vaults.vaultOf("main"), ONE, "main keeps the vault it had");
});

Deno.test("window vaults: release frees the vault, and a window that holds nothing is no error", () => {
  const vaults = new WindowVaults();
  vaults.claim(ONE, "main");
  vaults.release("main");
  vaults.release("main");
  vaults.release("never-opened");
  assertEquals(vaults.windowOf(ONE), null);
  assertEquals(vaults.claim(ONE, "second"), { kind: "held" });
});

Deno.test("window vaults: boundary: sixteen windows hold vaults, the seventeenth is refused", () => {
  const vaults = new WindowVaults();
  for (let at = 0; at < MAX_WINDOWS; at++) {
    const id = `01JB8Q00000000000000000${String(at).padStart(3, "0")}`;
    assertEquals(vaults.claim(id, `w${at}`), { kind: "held" });
  }
  assertEquals(vaults.claim(ONE, "one-too-many"), { kind: "refused", reason: "too_many_windows" });
  // A window already counted may still change its vault at the limit.
  assertEquals(vaults.claim(ONE, "w0"), { kind: "held" });
  assertEquals(vaults.size, MAX_WINDOWS);
});

Deno.test("window vaults: a window closed while its vault saves keeps it until the save is done", async () => {
  const vaults = new WindowVaults();
  vaults.claim(ONE, "main");
  let finish: () => void = () => {};
  const saving = new Promise<void>((done) => (finish = done));
  const ended = vaults.closing("main", saving);
  // Mid-save: another window cannot open the vault, and the closing window cannot take another.
  assertEquals(vaults.claim(ONE, "second"), { kind: "elsewhere", window: "main" });
  assertEquals(vaults.claim(TWO, "main"), { kind: "refused", reason: "window_closing" });
  finish();
  assertEquals(await ended, "saved");
  assertEquals(vaults.windowOf(ONE), null);
  assertEquals(vaults.claim(ONE, "second"), { kind: "held" });
});

Deno.test("window vaults: a save that fails still gives the vault up", async () => {
  const vaults = new WindowVaults();
  vaults.claim(ONE, "main");
  const failing = Promise.reject(new Error("the disk is full"));
  assertEquals(await vaults.closing("main", failing), "failed");
  assertEquals(vaults.windowOf(ONE), null);
});

Deno.test("window vaults: a save that never ends gives the vault up after the wait", async () => {
  const vaults = new WindowVaults({ saveWaitMs: 20 });
  vaults.claim(ONE, "main");
  const started = performance.now();
  assertEquals(await vaults.closing("main", new Promise(() => {})), "timed-out");
  assert(performance.now() - started >= 15);
  assertEquals(vaults.windowOf(ONE), null);
});

Deno.test("window vaults: closing a window that holds nothing is saved at once", async () => {
  const vaults = new WindowVaults({ saveWaitMs: 20 });
  assertEquals(await vaults.closing("nothing", new Promise(() => {})), "saved");
});

Deno.test("window vaults: two windows asking in the same turn, the first holds it", () => {
  const vaults = new WindowVaults();
  const answers = [vaults.claim(ONE, "a"), vaults.claim(ONE, "b")];
  assertEquals(answers, [{ kind: "held" }, { kind: "elsewhere", window: "a" }]);
});

Deno.test("window vaults: hostile: ids that are not ids are refused", async () => {
  const vaults = new WindowVaults();
  await expectPrototypeUntouched(() => {
    for (
      const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "01jb8q0000000000000000vlt1", ONE + "0"]
    ) {
      assertEquals(vaults.claim(word, "main"), { kind: "refused", reason: "bad_vault" }, word);
    }
    for (const word of [...TEXT_EDGES, "a b", "w".repeat(65), "wа", "w/../x"]) {
      assertEquals(vaults.claim(ONE, word), { kind: "refused", reason: "bad_window" }, word);
    }
    // Words that name inherited properties are windows like any other, held and released.
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(vaults.vaultOf(word), null);
      assertEquals(vaults.windowOf(word), null);
    }
  });
  assertEquals(vaults.size, 0);
});

Deno.test("window vaults: hostile: a window named like an inherited property holds a vault", () => {
  const vaults = new WindowVaults();
  assertEquals(vaults.claim(ONE, "constructor"), { kind: "held" });
  assertEquals(vaults.claim(ONE, "toString"), { kind: "elsewhere", window: "constructor" });
  assertEquals(vaults.vaultOf("constructor"), ONE);
});

Deno.test("window vaults: a save that fails is logged, unless it was refused, and gives the vault up", async () => {
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const vaults = new WindowVaults();
    vaults.claim(ONE, "main");
    const refused = Promise.reject(new ArgumentError({ message: "a refusal" }));
    assertEquals(await vaults.closing("main", refused), "failed");
    assertEquals(lines, []);
    vaults.claim(TWO, "second");
    const broken = Promise.reject(new RangeError("__proto__ <script>"));
    assertEquals(await vaults.closing("second", broken), "failed");
    assertEquals(lines.length, 1);
    assert(lines[0]?.includes('"shell"'), lines[0]);
    assertEquals([vaults.windowOf(ONE), vaults.windowOf(TWO)], [null, null]);
  } finally {
    restore();
  }
});
