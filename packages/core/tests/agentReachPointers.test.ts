/**
 * Where a block keeps the pointer an agent's reach looks for (#2712, ADR-0435, ADR-0486): a heavy
 * kind's content, a picture's image, a row's file in a table's rows. The reach confirms a place the
 * derived table names against the board's index, and a picture or a file was never found there
 * when only `content` was read, so an agent could not attach what another board of its scope
 * shows. Through a real server and the real kinds.
 */
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { type IndexHost, indexPointsAt } from "../src/agentReach.ts";

const OTHER_BOARD = "01JB8Q00000000000000000BRE";
const PICTURE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1F";
const ATTACHED = "01JB8Q6Z3V4K5M6N7P8Q9R0S1G";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";

/**
 * A server whose one board shows a picture in block `p9` and a file in a table row of block `r9`,
 * made by a person with the pictures vouched for, and the host that reads its index.
 */
async function boardWithPointers() {
  // One server with one board, and a person connected to it who is let place the pictures.
  const server = new CollaborationServer();
  server.openBoard(OTHER_BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const person = new CollaborationClient(clientEnd);
  await person.hello({ kind: "person", name: "Sam" });
  await person.subscribe(OTHER_BOARD);
  const picture = { asset: `${PICTURE}.png`, width: 4, height: 3 };
  const file = { asset: `${ATTACHED}.pdf`, name: "a.pdf", bytes: 3 };
  const table = { columns: [], rows: [{ id: "r1", order: "a", cells: {}, files: [file] }] };
  const placed = await person.run(
    OTHER_BOARD,
    [
      {
        command: "board.block.add",
        input: {
          block: { id: "p9", kind: "image", x: 0, y: 0, w: 400, h: 300, image: picture },
        },
      },
      {
        command: "board.block.add",
        input: { block: { id: "r9", kind: "table", x: 500, y: 0, w: 400, h: 300, table } },
      },
    ],
    null,
    null,
    null,
    [{ asset: PICTURE, type: "image/png" }, { asset: ATTACHED, type: "application/pdf" }],
  );
  assertEquals(placed.type, "done", JSON.stringify(placed));
  // The core reads the board's index through a fresh connection to the same server.
  const host: IndexHost = {
    use: () => () => {},
    open: () => Promise.resolve(),
    connect: () => {
      const [again, other] = inProcessPair();
      server.connect(again);
      return other;
    },
    person: () => "Sam",
    own: () => {},
  };
  return { server, host };
}

Deno.test("agent reach: a picture's image and a row's file are found where they are kept, and only for their own block", async () => {
  const { server, host } = await boardWithPointers();
  try {
    const place = (block: string) => ({ board: OTHER_BOARD, block });
    assertEquals(await indexPointsAt(host, place("p9"), PICTURE), true);
    assertEquals(await indexPointsAt(host, place("r9"), ATTACHED), true);
    // Another block, another asset, a block that is not there, an asset nowhere: no.
    assertEquals(await indexPointsAt(host, place("r9"), PICTURE), false);
    assertEquals(await indexPointsAt(host, place("p9"), ATTACHED), false);
    assertEquals(await indexPointsAt(host, place("gone"), PICTURE), false);
    assertEquals(await indexPointsAt(host, place("p9"), NOWHERE), false);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(await indexPointsAt(host, place(word), PICTURE), false, word);
    }
  } finally {
    server.close();
  }
});
