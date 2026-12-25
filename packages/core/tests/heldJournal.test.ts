/**
 * A crash journal the app can't read as its board opens (#4342): another program holds the file, or
 * the system won't open it. The person is told so in the vault's health and never that saving fails,
 * closing asks nothing, edits go on and are kept, and once the file can be read the board shows what
 * was in it by itself, with nothing pressed and nothing started again. Nobody is let go of for it: a
 * person typing at that moment, an agent at work and what can be undone go on as if a colleague had
 * made the change, also when the vault worker is replaced meanwhile.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, present, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  boardFolder,
  BoardJournal,
  DocumentStore,
  JOURNAL_SUFFIX,
  MemoryAppState,
  newId,
  openVault,
} from "@notorious/vault";
import { coreDevice } from "#vault-devices";
import { AppCore } from "../src/appCore.ts";
import type { AppEvent } from "../src/appCoreTypes.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * The run that adds a note `id` to a board.
 */
function noteCall(id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  return { command: "board.block.add", input: { block } };
}

/**
 * The run that types `text` into the note `id` at `at`.
 */
function typeCall(id: string, at: number, text: string) {
  return { command: "board.text.insert", input: { id, at, text } };
}

/**
 * Leaves the note `last` on `board`, and the word `told` typed in its note `saved`, as a crash right
 * after their writer was told done does: in the crash journal under `journals` and in no chunk.
 * Answers the journal's path.
 */
async function toldBeforeTheCrash(
  kit: { folder: string; journals: string; board: string; appState: MemoryAppState },
): Promise<string> {
  const device = await coreDevice(kit.appState, kit.folder);
  const { storage, manifest } = await openVault(kit.folder, null, device);
  const store = await DocumentStore.open(storage, boardFolder(kit.board), device.replica);
  const before = store.document.version();
  const board = Board.open(store.document);
  board.addBlock({ id: "last", kind: "note", x: 0, y: 200, w: 320, h: 120 });
  board.insertText("saved", 0, "told ");
  board.commit();
  const folder = join(kit.journals, manifest.id);
  assert(await new BoardJournal(folder).append(kit.board, store.document.exportSince(before)));
  return join(folder, `${kit.board}${JOURNAL_SUFFIX}`);
}

/**
 * Keeps the file at `path` from being read or written until the answered function lets it go: with an
 * exclusive lock on Windows, as another program's, and by its permissions elsewhere, where a lock
 * stops nobody.
 */
async function hold(path: string): Promise<() => Promise<void>> {
  if (Deno.build.os !== "windows") {
    await Deno.chmod(path, 0o000);
    return () => Deno.chmod(path, 0o600);
  }
  const file = await Deno.open(path, { read: true, write: true });
  await file.lock(true);
  return async () => {
    await file.unlock();
    file.close();
  };
}

/**
 * How the vault is keeping, as the page is told it.
 */
async function told(core: AppCore) {
  const { health } = await core.snapshot();
  return { unread: health.journalUnread ?? false, saveProblem: health.saveProblem };
}

/**
 * What a test works with: a board holding the note `saved`, whose note `last` is in a crash journal
 * that is held, open in a core started again.
 */
interface HeldBoard {
  readonly core: AppCore;
  readonly board: string;
  readonly letGo: () => Promise<void>;
  /**
   * The notes the person's view of the board shows, sorted.
   */
  readonly shown: () => Promise<string[]>;
}

/**
 * Waits until the person's view shows exactly `notes`: it hears of an edit as the board's next
 * message, and of what was in the journal at the health check after it can be read.
 */
async function showsAll(shown: HeldBoard["shown"], notes: readonly string[]): Promise<void> {
  const now = await eventually(async () => {
    const seen = await shown();
    return seen.length >= notes.length ? seen : null;
  }, `the board to show ${notes.join(", ")}`);
  assertEquals(now, [...notes]);
}

/**
 * Runs `body` over a board opened while another program holds its crash journal.
 */
async function withHeldBoard(body: (held: HeldBoard) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-held-journal-" }));
  const appState = new MemoryAppState();
  const journals = join(root, "journal");
  const start = () =>
    AppCore.start(
      { appState, person: "Sam", defaultLocation: root, journalFolder: journals },
      () => newId(),
    );
  let core = await start();
  let free = () => Promise.resolve();
  const letGo = async () => {
    const once = free;
    free = () => Promise.resolve();
    await once();
  };
  try {
    // Step 1: a board with one note saved, and the app closed.
    const folder = present((await core.createVault("Notes", root)).vault).path;
    const board = present((await boardInProject(core, "Budget")).board);
    assert((await core.run(board, [noteCall("saved")], null)).ok);
    await core.close();
    // Step 2: a crash left another note in the journal, and a program holds it as the app starts.
    free = await hold(await toldBeforeTheCrash({ folder, journals, board, appState }));
    core = await start();
    assertEquals(await core.reopenLast(), true);
    const shown = async () => (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    await body({ core, board, letGo, shown });
  } finally {
    await letGo();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The text of the note `id` as the person's view shows it.
 */
async function textOf({ core, board }: HeldBoard, id: string): Promise<string | undefined> {
  return (await core.openBoard(board)).blocks.find((block) => block.id === id)?.text;
}

Deno.test("held journal: the board opens without its last note, says so calmly, and gets it back by itself", async () => {
  await withHeldBoard(async (held) => {
    const { core, board, letGo, shown } = held;
    assertEquals(await shown(), ["saved"], "it opens without it");
    assertEquals(await textOf(held, "saved"), "");
    await eventually(async () => (await told(core)).unread || null, "the person to be told");
    assertEquals(await told(core), { unread: true, saveProblem: null });
    assertEquals(await core.closeCheck(), { unsaved: false, agents: [] }, "nothing would be lost");
    // Edits go on, and a write to the held file is no failed save either.
    assert((await core.run(board, [noteCall("typed")], null)).ok);
    assertEquals(await core.closeCheck(), { unsaved: false, agents: [] });
    await core.runCommand("app.vault.save", {});
    assertEquals(await told(core), { unread: true, saveProblem: null });
    const events: AppEvent["type"][] = [];
    const stop = core.listen((event) => events.push(event.type));
    await letGo();
    await showsAll(shown, ["last", "saved", "typed"]);
    assertEquals(await textOf(held, "saved"), "told ");
    // The board has them, which the next health check tells the page.
    await eventually(async () => !(await told(core)).unread || null, "the news to end");
    assertEquals(await told(core), { unread: false, saveProblem: null });
    assertEquals(await core.closeCheck(), { unsaved: false, agents: [] });
    // It came as a change does: the page loads nothing again, and what was typed can be undone.
    stop();
    assert(!events.includes("board.reloaded"), events.join(", "));
    assert((await core.history(board, "undo")).ok);
    const left = await eventually(async () => {
      const seen = await shown();
      return seen.includes("typed") ? null : seen;
    }, "the undo to show");
    assertEquals(left, ["last", "saved"]);
  });
});

/**
 * What a person types, over and over.
 */
const LETTERS = "the quick brown fox jumps over the lazy dog ";

Deno.test("held journal: a person typing and an agent at work go on while the last note comes back", async () => {
  await withHeldBoard(async (held) => {
    const { core, board, letGo, shown } = held;
    await shown();
    assert((await core.run(board, [noteCall("mine")], null)).ok);
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Planner" });
    await agent.subscribe(board);
    assert((await core.edit(board, "mine", "begin")).ok);
    let typed = "";
    const end = performance.now() + 60_000;
    // Letter by letter as an editor sends them: each goes where it is in the text the editor shows,
    // and the next only once the last was answered. Thirty more follow once the note is back.
    for (let left = 30; left > 0;) {
      const letter = LETTERS.charAt(typed.length % LETTERS.length);
      const answer = await core.run(board, [typeCall("mine", typed.length, letter)], null, "s1");
      assert(answer.ok, `letter ${typed.length} was answered ${JSON.stringify(answer)}`);
      const added = await agent.run(board, [noteCall(`agent${typed.length}`)]);
      assertEquals(added.type, "done", JSON.stringify(added));
      typed += letter;
      if (typed.length === 10) await letGo();
      if ((await shown()).includes("last")) left--;
      else assert(performance.now() < end, "the last note never came back");
      // A person's pace: a health check, every 3 seconds, comes in the middle of it.
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    agent.close();
    // Nothing doubled, nothing out of its place, and everything told done is there.
    const text = await eventually(async () => {
      const seen = await textOf(held, "mine") ?? "";
      return seen.length >= typed.length ? seen : null;
    }, "the last letter to show");
    assertEquals(text, typed);
    // The agent's last note was made after the last letter, so the view hears of it after that one.
    const agents = await eventually(async () => {
      const seen = (await shown()).filter((id) => id.startsWith("agent"));
      return seen.length >= typed.length ? seen : null;
    }, "the agent's last note to show");
    assertEquals(agents.length, typed.length);
  });
});

Deno.test("held journal: what comes back waits for the person typing in a note it changes, and is said to wait", async () => {
  await withHeldBoard(async (held) => {
    const { core, board, letGo, shown } = held;
    assertEquals(await shown(), ["saved"]);
    assert((await core.edit(board, "saved", "begin")).ok);
    await letGo();
    // Each letter goes where it is in the text the editor shows. The file is read at a health check,
    // every 3 seconds, and more than one of them comes while the person types.
    let typed = "";
    const end = performance.now() + 8_000;
    while (performance.now() < end) {
      const letter = LETTERS.charAt(typed.length % LETTERS.length);
      const answer = await core.run(board, [typeCall("saved", typed.length, letter)], null, "s1");
      assert(answer.ok, `letter ${typed.length} was answered ${JSON.stringify(answer)}`);
      typed += letter;
      assert((await core.edit(board, "saved", "begin")).ok);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assertEquals(await shown(), ["saved"], "the other note waits with it");
    assertEquals(await told(core), { unread: true, saveProblem: null }, "and that is still said");
    // They are done with the note: everything comes in, and nothing they typed is out of its place.
    assert((await core.edit(board, "saved", "end")).ok);
    await showsAll(shown, ["last", "saved"]);
    // Both were typed at the start of an empty note, so either can stand first, each of them whole.
    const text = await textOf(held, "saved") ?? "";
    assert([`told ${typed}`, `${typed}told `].includes(text), text);
    await eventually(async () => !(await told(core)).unread || null, "the news to end");
  });
});

Deno.test("held journal: a vault worker replaced while the journal is held brings the note back", async () => {
  await withHeldBoard(async ({ core, board, letGo, shown }) => {
    assertEquals(await shown(), ["saved"]);
    assert((await core.run(board, [noteCall("typed")], null)).ok);
    await letGo();
    // The new worker reads the journal as it loads the board, so it lacks nothing and says so.
    await core.restartVaultWorker();
    await showsAll(shown, ["last", "saved", "typed"]);
    await eventually(async () => !(await told(core)).unread || null, "the news to end");
    assert((await core.run(board, [noteCall("after")], null)).ok);
    await showsAll(shown, ["after", "last", "saved", "typed"]);
  });
});
