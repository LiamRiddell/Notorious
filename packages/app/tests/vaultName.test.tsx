import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { failureField, MAX_VAULT_NAME, vaultNameProblem } from "../src/vaultName.ts";
import { BridgeError } from "../src/bridge.ts";
import { Onboarding } from "../src/onboarding.tsx";
import type { AppSnapshot } from "../src/types.ts";

const FORBIDDEN_MESSAGE = "Names can't contain \\ / : * ? \" < > |";

Deno.test("vaultNameProblem: ordinary names pass, trimmed as the core trims them", () => {
  for (const name of ["My vault", "  Work  ", "Archive 2025", "日本の旅", "a.b", "x".repeat(100)]) {
    assertEquals(vaultNameProblem(name), null, name);
  }
});

Deno.test("vaultNameProblem: each character Windows refuses is named", () => {
  for (const character of ["<", ">", ":", '"', "/", "\\", "|", "?", "*"]) {
    assertEquals(vaultNameProblem(`My${character}vault`), FORBIDDEN_MESSAGE, character);
  }
});

Deno.test("vaultNameProblem: empty, too long, only dots and control characters", () => {
  assertEquals(vaultNameProblem(""), "Give the vault a name");
  assertEquals(vaultNameProblem("   "), "Give the vault a name");
  assertEquals(
    vaultNameProblem("x".repeat(MAX_VAULT_NAME + 1)),
    "Names are at most 100 characters",
  );
  // The core counts UTF-16 code units, so 51 emoji (102 units) are too long.
  assertEquals(vaultNameProblem("🙂".repeat(51)), "Names are at most 100 characters");
  assertEquals(vaultNameProblem(".."), "A name can't be only dots");
  assertEquals(vaultNameProblem("My\u0000vault"), FORBIDDEN_MESSAGE);
  assertEquals(vaultNameProblem("My\tvault"), FORBIDDEN_MESSAGE);
});

Deno.test("vaultNameProblem: look-alike and script-shaped names are judged by their characters", () => {
  // A fullwidth solidus is not a slash, so Windows takes it, and so does the rule.
  assertEquals(vaultNameProblem("My\uFF0Fvault"), null);
  assertEquals(vaultNameProblem("<script>alert(1)</script>"), FORBIDDEN_MESSAGE);
  assertEquals(vaultNameProblem("__proto__"), null);
  assertEquals(vaultNameProblem("constructor"), null);
});

Deno.test("failureField: folder refusals go under Location, the core's name refusal under Name", () => {
  assertEquals(
    failureField(new BridgeError("This folder is inside the vault Work", "inside_vault")),
    "location",
  );
  assertEquals(
    failureField(new BridgeError("Windows won't let Notorious write to this folder", "cant_write")),
    "location",
  );
  assertEquals(
    failureField(
      new BridgeError('a vault name is 1 to 100 characters, without < > : " / \\ | ? or *'),
    ),
    "name",
  );
  assertEquals(failureField(new Error("The device is not ready. (os error 21)")), "location");
  assertEquals(failureField("a vault name, as a bare string"), "location");
  assertEquals(failureField(undefined), "location");
});

const FIRST_RUN: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  person: "Sam",
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
};

const ACTIONS = {
  move: () => {},
  createVault: () => Promise.resolve(),
  openVault: () => Promise.resolve(),
  createProject: () => Promise.resolve(null),
  finish: () => {},
  setUpAgents: () => {},
};

Deno.test("onboarding: Back on step 2 only; steps 3 and 4 have nothing to go back to", () => {
  const step = (number: 2 | 3 | 4) =>
    renderToStaticMarkup(
      <Onboarding app={FIRST_RUN} state={{ step: number, board: null }} actions={ACTIONS} />,
    );
  assertStringIncludes(step(2), ">Back<");
  assert(!step(3).includes(">Back<"), "no Back on step 3");
  assert(!step(4).includes(">Back<"), "no Back on step 4");
});

Deno.test("vaultNameProblem: a name Windows keeps for a device, or one ending in a dot (#799)", () => {
  assertEquals(vaultNameProblem("CON"), "Windows keeps CON for itself");
  assertEquals(vaultNameProblem("  com¹  "), "Windows keeps com¹ for itself");
  assertEquals(vaultNameProblem("CONOUT$"), "Windows keeps CONOUT$ for itself");
  assertEquals(vaultNameProblem("nul.backup"), "Windows keeps nul for itself");
  assertEquals(vaultNameProblem("Trip."), "A name can't end with a dot");
  assertEquals(vaultNameProblem("Console"), null);
  assertEquals(vaultNameProblem("Trip.2026"), null);
});
