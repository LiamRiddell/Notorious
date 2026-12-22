import { assert, assertEquals } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { FRAGMENT_VERSION } from "@notorious/model/fragment";
import { BOARD_SCHEMA } from "@notorious/model";
import { COLLABORATION_PROTOCOL_VERSION } from "@notorious/protocol";
import { VAULT_FORMAT_VERSION } from "@notorious/vault";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { readOptionalText } from "../optionalPage.ts";

/**
 * Tests that no tool description or plan page names a fragment, board schema, collaboration
 * protocol or vault format version that is not the one the code holds (#618). A number written
 * by hand goes stale at the next bump; these hold each one to its constant.
 */

const root = new URL("../../", import.meta.url);

/**
 * The version numbers the code holds now, by the word that introduces them in prose.
 */
const CURRENT: ReadonlyMap<string, number> = new Map([
  ["fragment", FRAGMENT_VERSION],
  ["schema", BOARD_SCHEMA],
  ["protocol", COLLABORATION_PROTOCOL_VERSION],
]);

/**
 * One literal version found in text: what it names and the number written.
 */
interface VersionMention {
  readonly subject: string;
  readonly number: number;
}

/**
 * Finds `version: 2` next to a fragment's `format: "notorious.fragment"` in `text`, so a
 * description that spells the fragment out names a number that can be checked.
 */
export function fragmentVersionMentions(text: string): VersionMention[] {
  const found: VersionMention[] = [];
  for (const match of text.matchAll(/notorious\.fragment"[^}]{0,40}?version"?: (\d{1,9})/g)) {
    found.push({ subject: "fragment", number: Number(match[1]) });
  }
  return found;
}

/**
 * Lists the mentions in `text` that name a number other than the current one.
 */
export function staleMentions(text: string): VersionMention[] {
  return fragmentVersionMentions(text).filter(({ subject, number }) =>
    number !== CURRENT.get(subject)
  );
}

Deno.test("staleMentions: finds a fragment version that is not current", () => {
  const spelled = (version: number) =>
    `({ format: "notorious.fragment", version: ${version}, origin })`;
  assertEquals(staleMentions(spelled(FRAGMENT_VERSION)), []);
  assertEquals(staleMentions(spelled(FRAGMENT_VERSION - 1)), [{
    subject: "fragment",
    number: FRAGMENT_VERSION - 1,
  }]);
  assertEquals(staleMentions(spelled(FRAGMENT_VERSION + 1)).length, 1, "a future number is stale");
});

Deno.test("staleMentions: boundary and hostile text reads as no mention, never a throw", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(staleMentions(""), []);
    assertEquals(staleMentions("   \r\n"), []);
    assertEquals(staleMentions("version: 2 with no fragment beside it"), []);
    for (const word of PROTOTYPE_WORDS) assertEquals(staleMentions(`${word} version: 2`), []);
    // Arabic-Indic digits and a full-width colon are not the ASCII form, so they are no mention.
    assertEquals(staleMentions('notorious.fragment", version: \u0662'), []);
    assertEquals(staleMentions('notorious.fragment", version\uFF1A 2'), []);
    assertEquals(staleMentions("<script>notorious.fragment</script>"), []);
    // Oversized input finishes at once: the scan is bounded by the gap it allows.
    const started = performance.now();
    assertEquals(staleMentions('notorious.fragment"'.repeat(20_000)), []);
    assertFasterThan(
      performance.now() - started,
      1_000,
      "an oversized text must not stall the scan",
    );
  });
});

Deno.test("board.blocks.copy: its description names FRAGMENT_VERSION, not an older number", () => {
  const command = createRegistry().get("board.blocks.copy");
  assert(command !== undefined, "board.blocks.copy is registered");
  assertEquals(fragmentVersionMentions(command.description), [{
    subject: "fragment",
    number: FRAGMENT_VERSION,
  }]);
});

Deno.test("every tool description that spells a fragment version spells the current one", () => {
  for (const command of createRegistry().list()) {
    assertEquals(staleMentions(command.description), [], `${command.name} names a stale version`);
  }
});

Deno.test("the generated MCP reference names the current fragment version", async () => {
  const reference = await Deno.readTextFile(new URL("docs/reference/mcp-tools.md", root));
  const flat = reference.replace(/\s+/g, " ");
  assertEquals(staleMentions(flat), []);
  assert(flat.includes(`version: ${FRAGMENT_VERSION}`), "the copy tool's version is listed");
});

Deno.test("fragment.ts leaves its current version to FRAGMENT_VERSION in the header", async () => {
  const source = await Deno.readTextFile(new URL("packages/model/src/fragment.ts", root));
  const header = source.slice(0, source.indexOf("*/"));
  assertEquals(/version \d+ now/.test(header), false, "the header must not carry a number");
});

const VAULT_FORMAT_PAGE = await readOptionalText(
  new URL("docs/architecture/vault-format.md", root),
);

Deno.test({
  name: "vault-format.md names the current fragment, schema and vault format versions",
  ignore: VAULT_FORMAT_PAGE === null,
  fn: () => {
    const page = VAULT_FORMAT_PAGE ?? "";
    assertEquals(staleMentions(page.replace(/\s+/g, " ")), []);
    assert(page.includes(`"version": ${FRAGMENT_VERSION},`), "the fragment example is current");
    assert(
      page.includes(`to ${FRAGMENT_VERSION} for `) ||
        page.includes(`from ${FRAGMENT_VERSION} for vault format 3`),
      "the fragment's latest step is current",
    );
    assert(page.includes(`records its schema (now ${BOARD_SCHEMA})`), "the schema is current");
    assert(
      page.includes(`this version reads up to ${BOARD_SCHEMA}`) &&
        page.includes(`uses schema ${BOARD_SCHEMA + 1}`),
      "the newer-board refusal example is current",
    );
    assert(
      page.includes(`The vault format is version ${VAULT_FORMAT_VERSION}.`),
      "the vault format version is current",
    );
  },
});
