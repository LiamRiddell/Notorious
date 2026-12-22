/**
 * @module
 * Tests for Board details (../src/boardDetails.tsx, #148): the time a board was made, read from
 * its document id; its folder in the vault; and the lines the dialog shows, each one honest when
 * a part is not known. Also the board preferences the board menu sets
 * (../src/boardPreferences.ts), read with defaults for anything missing or unknown.
 */
import { assertEquals } from "@std/assert";
import { createFormats } from "@notorious/i18n";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  boardDetailLines,
  type BoardDetailsSource,
  boardDetailsSource,
  boardFolderPath,
  madeAt,
} from "../src/boardDetails.tsx";
import { BOARD_PREFERENCE_DEFAULTS, boardPreferences } from "../src/boardPreferences.ts";

/**
 * A document id made at 2026-10-09T10:52:01.000Z, in the ULID layout.
 */
const MADE = Date.UTC(2026, 9, 9, 10, 52, 1);

/**
 * The ULID time characters for a time.
 */
function ulidTime(time: number): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let text = "";
  let left = time;
  for (let i = 0; i < 10; i++) {
    text = alphabet[left % 32] + text;
    left = Math.floor(left / 32);
  }
  return text;
}

/**
 * A board's document id made at MADE.
 */
const DOCUMENT = `${ulidTime(MADE)}${"7".repeat(16)}`;

/**
 * A board in a project, with a summary, in a vault at a Windows path.
 */
const SOURCE: BoardDetailsSource = {
  name: "Trip budget",
  project: "Japan trip 2027",
  documentId: DOCUMENT,
  summary: { blocks: 12, notes: 1, editedAt: "2026-10-09T11:30:00.000Z" },
  vaultPath: "C:\\Users\\Ayo\\Vaults\\Travel\\",
};

Deno.test("board details: the time a board was made is read from its document id", () => {
  assertEquals(madeAt(DOCUMENT), MADE);
  assertEquals(madeAt(`${"0".repeat(10)}${"A".repeat(16)}`), 0);
  // Anything that is not a 26-character Crockford id is no time.
  for (const [index, value] of [...VALUE_EDGES, ...TEXT_EDGES, ...PROTOTYPE_WORDS].entries()) {
    assertEquals(madeAt(value), null, `edge ${index}`);
  }
  assertEquals(madeAt(DOCUMENT.toLowerCase()), null, "lower case is not the layout");
  assertEquals(madeAt(`${DOCUMENT.slice(0, 25)}I`), null, "I is not in the alphabet");
  assertEquals(madeAt(`${DOCUMENT}0`), null, "too long");
  // A look-alike digit (a full-width 0) is not a zero.
  assertEquals(madeAt(`０${DOCUMENT.slice(1)}`), null);
});

Deno.test("board details: the board's folder is docs and its id inside the vault, as Windows writes it", () => {
  assertEquals(boardFolderPath(SOURCE), `C:\\Users\\Ayo\\Vaults\\Travel\\docs\\${DOCUMENT}`);
  assertEquals(boardFolderPath({ ...SOURCE, vaultPath: null }), null);
  assertEquals(boardFolderPath({ ...SOURCE, documentId: null }), null);
  // An id shaped to climb out of the vault is no id, so no folder is named.
  assertEquals(boardFolderPath({ ...SOURCE, documentId: "..\\..\\Windows" }), null);
});

Deno.test("board details: the lines say the project, when, what the board holds and where", () => {
  assertEquals(boardDetailLines(SOURCE, createFormats("en-GB")), [
    { label: "Project", value: "Japan trip 2027" },
    { label: "Created", value: new Intl.DateTimeFormat("en-GB", FORMAT).format(MADE) },
    {
      label: "Last edited",
      value: new Intl.DateTimeFormat("en-GB", FORMAT).format(Date.parse("2026-10-09T11:30:00Z")),
    },
    { label: "Holds", value: "12 blocks, 1 note" },
    { label: "Location", value: `C:\\Users\\Ayo\\Vaults\\Travel\\docs\\${DOCUMENT}` },
  ]);
});

/**
 * How the details write a time.
 */
const FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

Deno.test("board details: a part that is not known says so rather than being guessed", () => {
  const lines = boardDetailLines({
    name: "",
    project: null,
    documentId: "not an id",
    summary: undefined,
    vaultPath: null,
  });
  assertEquals(lines.map((line) => line.value), [
    "No project",
    "Not known",
    "Not edited yet",
    "Not counted yet",
    "Not known",
  ]);
  const unread = boardDetailLines({
    ...SOURCE,
    summary: { blocks: 1, notes: 0, editedAt: "yesterday-ish" },
  });
  assertEquals(unread[2]?.value, "Not edited yet", "a time that cannot be read");
  assertEquals(unread[3]?.value, "1 block, 0 notes");
});

Deno.test("board details: the source of the board shown, or none on Home", async () => {
  const entry = {
    id: "board-trip",
    kind: "board" as const,
    name: "Trip budget",
    parent: null,
    index: 0,
    documentId: DOCUMENT,
  };
  const app = {
    vault: { id: "V", name: "Travel", path: "C:\\Vaults\\Travel" },
    summaries: { [DOCUMENT]: { blocks: 2, notes: 2, editedAt: null } },
  };
  assertEquals(boardDetailsSource(app, entry, "Japan"), {
    name: "Trip budget",
    project: "Japan",
    documentId: DOCUMENT,
    summary: { blocks: 2, notes: 2, editedAt: null },
    vaultPath: "C:\\Vaults\\Travel",
  });
  assertEquals(boardDetailsSource(app, undefined, null), null);
  assertEquals(boardDetailsSource(null, entry, null)?.vaultPath, null);
  // A summary under a prototype name is never read as the board's.
  await expectPrototypeUntouched(() => {
    const hostile = { ...entry, documentId: "__proto__" };
    assertEquals(boardDetailsSource(app, hostile, null)?.summary, undefined);
  });
});

Deno.test("board preferences: missing and unknown values read as the defaults", () => {
  // Nothing kept, then each value as kept, then values that are no choice.
  assertEquals(boardPreferences(undefined), BOARD_PREFERENCE_DEFAULTS);
  assertEquals(boardPreferences(null), BOARD_PREFERENCE_DEFAULTS);
  assertEquals(boardPreferences({}), BOARD_PREFERENCE_DEFAULTS);
  assertEquals(
    boardPreferences({ navigation: "trackpad", cursors: "hidden", alignment: "off" }),
    {
      navigation: "trackpad",
      wheel: "pans",
      cursors: false,
      alignment: false,
      bringing: true,
      toolbarKeyboardOnly: false,
      proximityConnect: false,
      smartDrawing: false,
      preciseSelection: false,
    },
  );
  assertEquals(boardPreferences({ navigation: "mouse" }).navigation, "mouse");
  assertEquals(boardPreferences({ toolbar: "keyboard" }).toolbarKeyboardOnly, true);
  assertEquals(boardPreferences({ toolbar: "always" }).toolbarKeyboardOnly, false);
  assertEquals(boardPreferences({ proximity: "on" }).proximityConnect, true);
  assertEquals(boardPreferences({ proximity: "off" }).proximityConnect, false);
  assertEquals(boardPreferences({ smartDrawing: "on" }).smartDrawing, true);
  assertEquals(boardPreferences({ smartDrawing: "off" }).smartDrawing, false);
  for (const value of [...PROTOTYPE_WORDS, "Mouse", "touchpad", ""]) {
    const read = Reflect.apply(boardPreferences, undefined, [{
      navigation: value,
      cursors: value,
      alignment: value,
      bringing: value,
      toolbar: value,
      smartDrawing: value,
    }]);
    assertEquals(read, BOARD_PREFERENCE_DEFAULTS, JSON.stringify(value));
  }
});
