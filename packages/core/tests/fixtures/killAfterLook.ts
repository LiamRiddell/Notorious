/**
 * A run of the core that is killed while a person is at a board (#4330): it makes a vault and a
 * board, says the person opened it, lets an agent add a note, and waits to be killed before the
 * half-second save, without a word from the page. It prints the board once the note is made.
 */
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { KvAppState, newId } from "@notorious/vault";
import { AppCore } from "../../src/appCore.ts";
import { HISTORY_STAND_INS } from "../historyStandIns.ts";
import { runBoardCommand } from "../projectKit.ts";

const [data, location] = Deno.args;
if (data === undefined || location === undefined) throw new Error("give the app data and vault");
const core = await AppCore.start(
  {
    appState: await KvAppState.open(data),
    person: "Sam",
    defaultLocation: location,
    journalFolder: join(data, "journal"),
    pluginCommands: [HISTORY_STAND_INS],
  },
  () => newId(),
);
await core.runCommand("app.vault.create", { name: "My vault", location });
const created = await runBoardCommand(core, { name: "Plan" });
const board = (created as { board: string }).board;
await core.openBoard(board);
await core.runCommand("app.history.look", { board, sign: "open" });
const agent = new CollaborationClient(await core.connectAgent(board));
await agent.hello({ kind: "agent", name: "Research" });
await agent.subscribe(board);
const block = { id: "found", kind: "note", x: 0, y: 0, w: 320, h: 120 };
await agent.run(board, [{ command: "board.block.add", input: { block } }]);
// The person's hand on the board, on its way as the app is killed.
void core.runCommand("app.history.look", { board, sign: "input" });
// Long enough for the change to reach the vault worker's journal, far short of the save.
await new Promise((resolve) => setTimeout(resolve, 150));
// deno-lint-ignore no-console
console.log(board);
await new Promise((resolve) => setTimeout(resolve, 60_000));
