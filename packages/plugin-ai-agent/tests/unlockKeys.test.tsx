/**
 * @module
 * The dialog that unlocks the file the model keys are kept in (#1538, ADR-0352): Settings, Agents
 * offers Unlock keys while the keys are locked, a first run asks for a new passphrase twice and a
 * later one for the passphrase the file was made with, the fields are password fields that hold
 * nothing when they are drawn, and a passphrase too short, too long, broken or not repeated is
 * refused on the page before the core hears it. The section sends the passphrase once, as the
 * person's own app command.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { KEY_PASSPHRASE_LENGTH } from "@notorious/protocol/keyPassphrase";
import { type AppCommandPort, type AppSnapshot, PageCommandError } from "@notorious/app/plugin";
import { AgentModels } from "../src/agentModels.tsx";
import { passphraseProblem, passphraseReady, UnlockKeysDialog } from "../src/unlockKeysDialog.tsx";
import { modelActions, ModelsSection } from "../src/modelsSection.tsx";

const GOOD = "correct horse battery";
const ACTIONS = {
  addModel: () => Promise.resolve(),
  removeModel: () => Promise.resolve(),
};
const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.3.0",
};

/**
 * The opening tag of the button whose label is `label` in `html`: the last button tag before it.
 */
function buttonBefore(html: string, label: string): string {
  const before = html.slice(0, html.indexOf(label));
  return before.slice(before.lastIndexOf("<button"));
}

/**
 * The count of `needle` in `text`.
 */
function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

Deno.test("passphraseProblem: the length the core takes, counted as the core counts it", () => {
  const { min, max } = KEY_PASSPHRASE_LENGTH;
  assertEquals(min, 8);
  assertEquals(max, 256);
  assertEquals(passphraseProblem("x".repeat(min), "", true), null);
  assertEquals(passphraseProblem("x".repeat(max), "", true), null);
  const short = passphraseProblem("x".repeat(min - 1), "", true);
  assertEquals(short, "A passphrase is 8 to 256 characters.");
  assertEquals(passphraseProblem("x".repeat(max + 1), "", true), short);
  assertEquals(passphraseProblem("", "", true), short);
});

Deno.test("passphraseProblem: a new passphrase must be said twice the same", () => {
  assertEquals(passphraseProblem(GOOD, GOOD, false), null);
  assertEquals(passphraseProblem(GOOD, `${GOOD} `, false), "The two passphrases are not the same.");
  assertEquals(passphraseProblem(GOOD, "", false), "The two passphrases are not the same.");
  // An existing file asks once, so a repeat is not read.
  assertEquals(passphraseProblem(GOOD, "something else", true), null);
  // Look-alike letters are different passphrases.
  assertEquals(passphraseProblem("passphrase", "passph\u0430se", false) !== null, true);
});

Deno.test("passphraseProblem: hostile text is a passphrase or an honest refusal, never a crash", () => {
  for (const word of PROTOTYPE_WORDS) {
    const padded = word.padEnd(KEY_PASSPHRASE_LENGTH.min, "x");
    assertEquals(passphraseProblem(padded, padded, false), null, word);
  }
  // A broken surrogate cannot be sent: the core refuses it, so the page does first.
  const broken = `${"x".repeat(10)}\ud800`;
  assertEquals(passphraseProblem(broken, broken, false), "A passphrase is 8 to 256 characters.");
  assertEquals(
    passphraseProblem("<script>alert(1)</script>", "<script>alert(1)</script>", false),
    null,
  );
  const huge = "x".repeat(1_000_000);
  assertEquals(passphraseProblem(huge, huge, false) !== null, true);
  for (const edge of TEXT_EDGES) {
    const problem = passphraseProblem(String(edge), String(edge), false);
    assert(problem === null || problem.length > 0);
  }
});

Deno.test("passphraseReady: the button waits for a field to hold something, and the repeat when it counts", () => {
  assertFalse(passphraseReady("", "", true));
  assertFalse(passphraseReady("", "", false));
  assertEquals(passphraseReady("a", "", true), true);
  assertFalse(passphraseReady("a", "", false));
  assertEquals(passphraseReady("a", "a", false), true);
});

Deno.test("unlock dialog: a file already made asks once, and a new file asks twice", () => {
  const once = renderToStaticMarkup(
    <UnlockKeysDialog made onUnlock={() => Promise.resolve()} onClose={() => {}} />,
  );
  assertStringIncludes(once, "Unlock your keys");
  assertStringIncludes(once, "the passphrase you made for the key file");
  assertEquals(count(once, 'type="password"'), 1);
  assertFalse(once.includes("Repeat the passphrase"));
  const twice = renderToStaticMarkup(
    <UnlockKeysDialog made={false} onUnlock={() => Promise.resolve()} onClose={() => {}} />,
  );
  assertStringIncludes(twice, "Choose a passphrase for your keys");
  assertStringIncludes(twice, "cannot be recovered");
  assertStringIncludes(twice, "Repeat the passphrase");
  assertStringIncludes(twice, "Make the key file");
  assertEquals(count(twice, 'type="password"'), 2);
  // Nothing is drawn into a field, and the browser is told not to remember it.
  const fields = twice.match(/<input[^>]*>/g) ?? [];
  assertEquals(fields.length, 2);
  assert(fields.every((field) => field.includes('value=""')), "no field holds any text when drawn");
  assertEquals(count(twice, 'autoComplete="off"'), 2);
  assertStringIncludes(twice, "8 to 256 characters.");
});

Deno.test("unlock dialog: its confirm button waits until a passphrase is typed", () => {
  const html = renderToStaticMarkup(
    <UnlockKeysDialog made onUnlock={() => Promise.resolve()} onClose={() => {}} />,
  );
  const submit = html.slice(html.indexOf("Unlock</"), html.indexOf("Unlock</") + 10);
  assertStringIncludes(submit, "Unlock");
  assertStringIncludes(html, "disabled");
});

Deno.test("models: a locked key file offers Unlock keys and holds Add model until it is open", () => {
  const locked = renderToStaticMarkup(
    <AgentModels
      models={[]}
      keyStore="encryptedFile"
      keysLocked
      unlockKeys={() => Promise.resolve()}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertStringIncludes(locked, "Unlock keys");
  assertStringIncludes(buttonBefore(locked, "Add model").split(">")[0] ?? "", "disabled");
  // Open, the button is gone and Add model is free.
  const open = renderToStaticMarkup(
    <AgentModels
      models={[]}
      keyStore="encryptedFile"
      keysLocked={false}
      unlockKeys={() => Promise.resolve()}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertFalse(open.includes("Unlock keys"));
  assertFalse((buttonBefore(open, "Add model").split(">")[0] ?? "").includes("disabled"));
  // A host that has not wired the unlock only says the file is locked, as before.
  const unwired = renderToStaticMarkup(
    <AgentModels
      models={[]}
      keyStore="encryptedFile"
      keysLocked
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertFalse(unwired.includes("Unlock keys"));
  assertStringIncludes(unwired, "Unlock it with your passphrase");
});

Deno.test("models section: Agents hears the snapshot's word that the keys are locked, and sends the passphrase once", async () => {
  const ran: { command: string; input: unknown }[] = [];
  const commands: AppCommandPort = {
    run: (command, input) => {
      ran.push({ command, input });
      return Promise.resolve();
    },
    ask: () => Promise.reject(new PageCommandError("not asked here")),
  };
  const locked: AppSnapshot = {
    ...APP,
    models: [],
    keyStore: "encryptedFile",
    keysLocked: true,
    keysFileMade: true,
  };
  assertStringIncludes(
    renderToStaticMarkup(<ModelsSection app={locked} commands={commands} />),
    "Unlock keys",
  );
  const open = renderToStaticMarkup(
    <ModelsSection app={{ ...locked, keysLocked: false }} commands={commands} />,
  );
  assertFalse(open.includes("Unlock keys"));
  // The section's unlock is the person's app command, the passphrase in its input alone.
  await modelActions(commands).unlockKeys?.(GOOD);
  assertEquals(ran, [{ command: "app.keys.unlock", input: { passphrase: GOOD } }]);
});
