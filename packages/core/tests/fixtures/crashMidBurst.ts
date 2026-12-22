/**
 * A run of the core that ends mid-burst, as a crash does: it makes a vault and a board, writes
 * a burst of notes, and exits before the half-second save, without closing anything. The test
 * that starts it opens the same app data afterwards and checks every note is there.
 */
import { runBoardCommand } from "../projectKit.ts";
import { join } from "@std/path";
import { KvAppState, newId } from "@notorious/vault";
import { AppCore } from "../../src/appCore.ts";

const [data, location] = Deno.args;
if (data === undefined || location === undefined) throw new Error("give the app data and vault");
const core = await AppCore.start(
  {
    appState: await KvAppState.open(data),
    person: "Sam",
    defaultLocation: location,
    journalFolder: join(data, "journal"),
  },
  () => newId(),
);
await core.runCommand("app.vault.create", { name: "My vault", location });
const created = await runBoardCommand(core, { name: "Budget" });
const board = (created as { board: string }).board;
for (let index = 0; index < 20; index++) {
  const block = { id: `n${index}`, kind: "note", x: index * 10, y: 0, w: 320, h: 120 };
  await core.run(board, [{ command: "board.block.add", input: { block } }], null);
}
// Long enough for the batches to reach the vault worker, far short of the save.
await new Promise((resolve) => setTimeout(resolve, 150));
// deno-lint-ignore no-console
console.log(board);
Deno.exit(3);
