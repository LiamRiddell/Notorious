/**
 * Whether the board on screen can be written, and the words for why not (#237, ADR-0109).
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  READ_ONLY_REASONS,
  READ_ONLY_ROWS,
  readOnlyMenu,
  readOnlyReason,
  readOnlyWords,
  readsOnly,
} from "../src/boardAccess.ts";
import type { MenuSections } from "../src/blocks/selectionMenu.ts";
import type { MenuRow } from "../src/blocks/shared/contract.ts";
import type { VaultHealth } from "../src/types.ts";

/**
 * A vault's health with `reach`, saving fine otherwise.
 */
function health(reach: VaultHealth["reach"]): VaultHealth {
  return { saveProblem: null, diskFull: false, skipped: [], reach };
}

Deno.test("board access: each reason, and the core stopping before every other", () => {
  const ok = health("ok");
  assertEquals(readOnlyReason({ health: ok, coreConnected: true, newerFormat: false }), null);
  assertEquals(
    readOnlyReason({ health: undefined, coreConnected: true, newerFormat: false }),
    null,
  );
  assertEquals(
    readOnlyReason({ health: health("denied"), coreConnected: true, newerFormat: false }),
    "folder_read_only",
  );
  assertEquals(
    readOnlyReason({ health: health("moved"), coreConnected: true, newerFormat: false }),
    "vault_moved",
  );
  assertEquals(
    readOnlyReason({ health: ok, coreConnected: true, newerFormat: true }),
    "newer_format",
  );
  assertEquals(
    readOnlyReason({ health: ok, coreConnected: false, newerFormat: false }),
    "core_disconnected",
  );
  // Several at once: the core first, then a newer board, then the vault.
  assertEquals(
    readOnlyReason({ health: health("moved"), coreConnected: false, newerFormat: true }),
    "core_disconnected",
  );
  assertEquals(
    readOnlyReason({ health: health("denied"), coreConnected: true, newerFormat: true }),
    "newer_format",
  );
});

Deno.test("board access: the vault's health names a board another device updated while it was open", () => {
  const board = "01JB8Q00000000000000000BRD";
  const other = "01JB8Q00000000000000000OTH";
  const named = { ...health("ok"), newerBoards: [board] };
  const open = { coreConnected: true, newerFormat: false };
  assertEquals(readOnlyReason({ ...open, health: named, board }), "newer_format");
  // Only that board: another one in the same vault stays writable.
  assertEquals(readOnlyReason({ ...open, health: named, board: other }), null);
  // Without a board on screen, or a health that names none, nothing is shut.
  assertEquals(readOnlyReason({ ...open, health: named }), null);
  assertEquals(readOnlyReason({ ...open, health: health("ok"), board }), null);
  assertEquals(readOnlyReason({ ...open, health: { ...named, newerBoards: [] }, board }), null);
  // A name shaped like an attack is only text.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readOnlyReason({ ...open, health: named, board: word }), null, word);
  }
  // It sorts like the newer board that was refused at open: before the vault's own reasons, and
  // after the core stopping.
  assertEquals(
    readOnlyReason({ ...open, health: { ...health("moved"), newerBoards: [board] }, board }),
    "newer_format",
  );
  assertEquals(
    readOnlyReason({ health: named, coreConnected: false, newerFormat: false, board }),
    "core_disconnected",
  );
});

Deno.test("board access: every reason names itself and its fix, and a drag's line is short", () => {
  for (const reason of READ_ONLY_REASONS) {
    const words = readOnlyWords(reason, "My vault");
    // A board another device updated says it in a sentence of its own (ADR-0304); the others
    // begin "Read-only".
    if (reason !== "newer_format" && reason !== "newer_vault") {
      assert(words.title.startsWith("Read-only: "), reason);
      assert(words.refusal.startsWith("Read-only"), reason);
    }
    assert(words.description.length > 0, reason);
    assert(words.refusal.length <= 90, `${reason}: ${words.refusal.length}`);
  }
  // The newer board's words are the fixed sentence, in the banner and when an edit is refused.
  const newer = readOnlyWords("newer_format", "My vault");
  assertEquals(newer.refusal, `${newer.title}. ${newer.description}`);
  assertEquals(
    newer.refusal,
    "This board was updated by a newer version of Notorious. Update the app to edit it.",
  );
  assert(readOnlyWords("vault_moved", "My vault").title.includes("My vault"));
  assert(readOnlyWords("folder_read_only", "My vault").refusal.includes("My vault"));
  // A vault a newer build wrote, or whose tree it updated, asks for the update in the same shape
  // (ADR-0308, ADR-0408).
  const vault = readOnlyWords("newer_vault", "My vault");
  assertEquals(vault.refusal, `${vault.title}. ${vault.description}`);
  assertEquals(
    vault.refusal,
    "Update Notorious to open this vault. A newer version updated it; this one only reads it.",
  );
});

Deno.test("board access: the vault's health names a tree another device updated while it was open", () => {
  const board = "01JB8Q00000000000000000BRD";
  const open = { coreConnected: true, newerFormat: false };
  const tree = { ...health("ok"), newerTree: true };
  // Every board of the vault, with or without one on screen.
  assertEquals(readOnlyReason({ ...open, health: tree, board }), "newer_vault");
  assertEquals(readOnlyReason({ ...open, health: tree }), "newer_vault");
  // Only exactly true shuts it; the thread flags shut no board.
  assertEquals(readOnlyReason({ ...open, health: { ...tree, newerTree: false }, board }), null);
  const threads = { ...health("ok"), newerThreadIndex: true, newerThreads: [board] };
  assertEquals(readOnlyReason({ ...open, health: threads, board }), null);
  // Order: the core first, then the board's own newer schema, then the tree, then the vault.
  assertEquals(
    readOnlyReason({ health: tree, coreConnected: false, newerFormat: false, board }),
    "core_disconnected",
  );
  assertEquals(
    readOnlyReason({ health: tree, coreConnected: true, newerFormat: true, board }),
    "newer_format",
  );
  assertEquals(
    readOnlyReason({ ...open, health: { ...health("moved"), newerTree: true }, board }),
    "newer_vault",
  );
});

Deno.test("board access: a vault a newer Notorious wrote shuts every board before any one board's reason (ADR-0408)", () => {
  const board = "01JB8Q00000000000000000BRD";
  const open = { coreConnected: true, newerFormat: false };
  const newer = { ...health("denied"), newerVault: true, newerBoards: [board] };
  assertEquals(readOnlyReason({ ...open, health: newer, board }), "newer_vault");
  assertEquals(readOnlyReason({ ...open, health: newer }), "newer_vault");
  assertEquals(readOnlyReason({ ...open, newerFormat: true, health: newer, board }), "newer_vault");
  // The core stopping still comes first, and only exactly true shuts the vault.
  assertEquals(
    readOnlyReason({ ...open, coreConnected: false, health: newer }),
    "core_disconnected",
  );
  assertEquals(readOnlyReason({ ...open, health: { ...health("ok"), newerVault: false } }), null);
});

Deno.test("board access: a hostile vault name is only text in the words", () => {
  for (const name of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const words = readOnlyWords("vault_moved", name);
    assert(words.title.includes(name), JSON.stringify(name));
  }
});

Deno.test("board access: a read-only menu keeps the rows that only read, and drops empty groups", () => {
  const row = (id: string): MenuRow => ({
    id,
    label: id,
    does: { command: "board.selection.all", input: {} },
  });
  const sections: MenuSections = [
    [row("copy"), row("copy-image"), row("cut"), row("paste-in-place"), row("duplicate")],
    [row("delete")],
    [row("select-all"), row("add")],
    [row("fit"), row("zoom-100"), row("start-view-set")],
    [row("import"), row("export")],
    [row("lock"), row("frame")],
    [row("__proto__"), row("constructor")],
  ];
  assertEquals(readOnlyMenu(sections).map((rows) => rows.map((kept) => kept.id)), [
    ["copy", "copy-image"],
    ["select-all"],
    ["fit", "zoom-100"],
    ["export"],
  ]);
  assertEquals(readOnlyMenu([]), []);
  assert(!READ_ONLY_ROWS.has("delete") && !READ_ONLY_ROWS.has("paste"));
});

Deno.test("board access: only the selection's, reading and copying board commands run read-only", () => {
  for (
    const reads of [
      "board.selection.set",
      "board.selection.area",
      "board.selection.lasso",
      "board.block.read",
      "board.flow.read",
      "board.connector.check",
      "board.block.overlaps",
      "board.blocks.copy",
    ]
  ) {
    assert(readsOnly(reads), reads);
  }
  for (
    const writes of [
      "board.block.add",
      "board.block.move",
      "board.blocks.paste",
      "board.block.lock",
      "board.history.undo",
      "board.selectionx",
      "board.",
      "board.block.read.x",
      "board.flow.read.x",
      "board.connector.check.x",
      "board.block.separate",
      "board.connector.add",
    ]
  ) {
    assert(!readsOnly(writes), writes);
  }
  // A name shaped like an attack, and any command the registry does not know, is refused.
  for (const word of PROTOTYPE_WORDS) assert(!readsOnly(word), word);
});

Deno.test("board access: a read-only board refuses every write the registry knows, whatever its prefix", () => {
  const effects = new Map<string, "read" | "write">([
    ["app.view.fit", "read"],
    ["app.board.export", "read"],
    ["vault.file.store", "write"],
    ["x.plugin.write", "write"],
    ["board.block.move", "write"],
    ["board.block.read", "read"],
  ]);
  const effectOf = (name: string) => effects.get(name);
  assert(readsOnly("app.view.fit", effectOf));
  assert(readsOnly("app.board.export", effectOf));
  assert(readsOnly("board.block.read", effectOf));
  // A plugin's write named outside `board.` was let through by its prefix before (ADR-0406 §6).
  assert(!readsOnly("vault.file.store", effectOf));
  assert(!readsOnly("x.plugin.write", effectOf));
  assert(!readsOnly("board.block.move", effectOf));
  // A command the registry does not know falls back to the board's reading commands only.
  assert(!readsOnly("app.unknown.write", effectOf));
  assert(readsOnly("board.selection.set", effectOf));
});

Deno.test("board access: a past moment on screen is read-only, after every real reason (#453)", () => {
  // Each real reason wins over the past; with none, the past alone makes the board read only.
  const ok = health("ok");
  assertEquals(
    readOnlyReason({ health: ok, coreConnected: true, newerFormat: false, viewingPast: true }),
    "viewing_past",
  );
  assertEquals(
    readOnlyReason({ health: ok, coreConnected: true, newerFormat: false, viewingPast: false }),
    null,
  );
  assertEquals(
    readOnlyReason({
      health: health("moved"),
      coreConnected: false,
      newerFormat: true,
      viewingPast: true,
    }),
    "core_disconnected",
  );
  assertEquals(
    readOnlyReason({
      health: health("denied"),
      coreConnected: true,
      newerFormat: false,
      viewingPast: true,
    }),
    "folder_read_only",
  );
  const words = readOnlyWords("viewing_past", "My vault");
  assert(words.title.includes("earlier version"));
  assert(words.refusal.includes("Go back to now"));
  assertEquals(words.title.includes("My vault"), false);
});
