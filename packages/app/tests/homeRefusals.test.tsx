/**
 * A rename or a tree change the core refuses is said, never dropped (#1193): the name dialog
 * keeps the typed name and shows the refusal under Name, closing only once the name is kept, and
 * Home's Star and Move leave the refusal notice. The fake core here refuses names with the
 * vault's own rule (the model's `cleanName`, restated), so the hostile names the issue found are refused as the real
 * core refuses them.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_ENTRY_NAME } from "@notorious/protocol";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  keepName,
  keepNaming,
  NameDialog,
  nameDialogLook,
  refusalText,
} from "../src/vaultHome/nameDialog.tsx";
import { type Naming } from "../src/vaultHome/homeHelpers.ts";
import { boardActions } from "../src/homeEntryActions.ts";
import { Dialog } from "../src/overlays.tsx";
import { useNavStore } from "../src/navStore.ts";
import type { TreeEntry } from "../src/types.ts";

const BOARD: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Trip budget",
  parent: null,
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};

const LOOK = { icon: null, tone: null };

/**
 * The vault's name rule as the core applies it (`cleanName` in the model, which the app may not
 * import): an invisible or control character, or a name over the longest, is refused with the
 * core's reason.
 */
function cleanName(name: string): string {
  if (/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]|[^\P{Cc}\t\n\r]/u.test(name)) {
    throw new Error("a name cannot hold control or invisible characters");
  }
  const cleaned = name.normalize("NFC").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > MAX_ENTRY_NAME) {
    throw new Error(`a name is 1 to ${MAX_ENTRY_NAME} characters`);
  }
  return cleaned;
}

/**
 * The names the issue found refused: one past the longest, one holding a zero-width space and
 * one holding an emoji ZWJ sequence.
 */
const HOSTILE_NAMES = [
  "x".repeat(MAX_ENTRY_NAME + 1),
  "x".repeat(500),
  "Weekly​plan",
  "\u{1F469}‍\u{1F4BB} Dev",
];

/**
 * A core that keeps a name its rule allows, refuses every other, and refuses an entry it no
 * longer has (an agent deleted it while the dialog was open). Records what it kept.
 */
function fakeCore(entries: readonly string[] = [BOARD.id]) {
  const kept: string[] = [];
  const keep = (name: string) => {
    kept.push(cleanName(name));
  };
  return {
    kept,
    rename: (entry: string, name: string) => {
      if (!entries.includes(entry)) return Promise.reject(new Error("No such entry."));
      try {
        keep(name);
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    createProject: (name: string) => {
      try {
        keep(name);
        return Promise.resolve("9@1");
      } catch (error) {
        return Promise.reject(error);
      }
    },
  };
}

const RENAME: Naming = { kind: "rename", entry: BOARD, name: BOARD.name };
const PROJECT: Naming = { kind: "project", name: "" };

Deno.test("name dialog: a kept name closes it, and a new project answers its id", async () => {
  const core = fakeCore();
  assertEquals(await keepName(() => keepNaming(RENAME, "Budget", LOOK, core).then(() => {})), null);
  assertEquals(await keepNaming(PROJECT, "Japan", LOOK, core), "9@1");
  assertEquals(core.kept, ["Budget", "Japan"]);
});

Deno.test("name dialog: each hostile name is refused and the refusal is what Name shows", async () => {
  for (const naming of [RENAME, PROJECT]) {
    for (const name of HOSTILE_NAMES) {
      const core = fakeCore();
      const refusal = await keepName(() => keepNaming(naming, name, LOOK, core).then(() => {}));
      assert(refusal !== null && refusal !== "", `${naming.kind}: ${name.slice(0, 20)} is said`);
      assertEquals(core.kept, [], "nothing is kept");
    }
  }
});

Deno.test("name dialog: an entry an agent deleted while the dialog was open is refused, not dropped", async () => {
  const core = fakeCore([]);
  assertEquals(
    await keepName(() => keepNaming(RENAME, "Budget", LOOK, core).then(() => {})),
    "No such entry.",
  );
});

Deno.test("refusalText: the core's reason, or a plain sentence when there is none", () => {
  assertEquals(refusalText(new Error("  That name is too long.  ")), "That name is too long.");
  const plain = "That name could not be kept.";
  assertEquals(refusalText(new Error("")), plain);
  assertEquals(refusalText(new Error(" \n\t ")), plain);
  // A thrown value that is not an Error, including an object with no prototype that String()
  // cannot convert, never throws here.
  for (const value of [...VALUE_EDGES, Object.create(null), ...PROTOTYPE_WORDS]) {
    assertEquals(refusalText(value), plain);
  }
  const long = "x".repeat(100_000);
  assertEquals(refusalText(new Error(long)), long, "a long reason is text, kept whole");
});

Deno.test("name dialog: a refusal is text under Name, never markup", () => {
  const html = renderToStaticMarkup(
    <Dialog title="Rename" submit="Rename" onClose={() => {}} onSubmit={() => {}} busy>
      <p>{refusalText(new Error("<img src=x onerror=alert(1)>"))}</p>
    </Dialog>,
  );
  assert(!html.includes("<img"), "the reason is escaped");
  assertStringIncludes(html, "&lt;img");
});

Deno.test("Dialog: while busy the confirm button turns its loader and cannot be pressed", () => {
  let pressed = 0;
  const html = renderToStaticMarkup(
    <Dialog title="Rename" submit="Rename" onClose={() => {}} onSubmit={() => pressed++} busy>
      <p>Name</p>
    </Dialog>,
  );
  assertStringIncludes(html, 'aria-busy="true"');
  assertEquals(pressed, 0);
  const idle = renderToStaticMarkup(
    <Dialog title="Rename" submit="Rename" onClose={() => {}} onSubmit={() => {}}>
      <p>Name</p>
    </Dialog>,
  );
  assert(!idle.includes('aria-busy="true"'), "an idle dialog is not busy");
});

Deno.test("NameDialog: a board's rename field stops at the core's longest name", () => {
  const html = renderToStaticMarkup(
    <NameDialog {...nameDialogLook(RENAME, [])} onClose={() => {}} onDone={async () => {}} />,
  );
  assertStringIncludes(html, `maxLength="${MAX_ENTRY_NAME}"`);
});

Deno.test("Home: a refused Star or Move leaves the notice, and nothing rejects unheard", async () => {
  const refuse = () => Promise.reject(new Error("This board was deleted."));
  const handlers = boardActions({ setStar: refuse, move: refuse }, []);
  for (const run of [() => handlers.star?.(BOARD), () => handlers.move?.(BOARD, null)]) {
    useNavStore.getState().setNotice(null);
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(useNavStore.getState().notice, "This board was deleted.");
  }
  useNavStore.getState().setNotice(null);
});

Deno.test("Home: Star and Move are left out where the app cannot do them", () => {
  const handlers = boardActions({}, []);
  assertEquals(handlers.star, undefined);
  assertEquals(handlers.move, undefined);
});
