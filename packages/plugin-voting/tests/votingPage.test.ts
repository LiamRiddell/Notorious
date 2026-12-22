/**
 * @module
 * What the voting plugin hands the page (ADR-0364): its commands, a handler for each, the part of
 * each open board, the bar and the badges, and the main menu's Dot vote, each row running its
 * `board.vote.*` command. Composing the page with it leaves nothing out, and composing again
 * changes nothing. Hostile: a menu run that throws stays the runner's to say.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { composePage } from "@notorious/app/page";
import type { MenuEntry } from "@notorious/app/plugin";
import { VOTING_COMMANDS, VOTING_PAGE } from "../module.ts";
import { VoteBadges, VoteBar } from "../src/voteLayer.tsx";
import { VOTE_MENU } from "../src/voteMenu.ts";
import { VotingBoardPart } from "../src/votingBoardPart.ts";

Deno.test("the voting plugin hands the page its commands, handlers, board part, views and menu", () => {
  assertEquals(VOTING_PAGE.plugin, "voting");
  assert(VOTING_PAGE.commands === VOTING_COMMANDS, "the same commands the core takes");
  assertEquals(
    Object.keys(VOTING_PAGE.handlers ?? {}),
    VOTING_COMMANDS.commands.map((command) => command.name),
  );
  assertEquals(VOTING_PAGE.boardViews, [VoteBadges, VoteBar]);
  assertEquals(VOTING_PAGE.editMenu, [VOTE_MENU]);
  assertEquals(VOTING_PAGE.viewMenu, undefined, "nothing in the board menu's View");
  const part = VOTING_PAGE.boardPart?.({
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [],
    selection: () => [],
    say: () => {},
    call: () => new Promise<never>(() => {}),
    // The camera and the pointer a follower reads (ADR-0373), which this part never does.
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  });
  assert(part instanceof VotingBoardPart);
  part.close();
});

/**
 * The labels of a submenu's rows.
 */
function labels(entry: MenuEntry): string[] {
  return (entry.items ?? []).map((row) => row.label);
}

Deno.test("Dot vote starts a vote on the board or in the selected frame, ends it or cancels it", () => {
  const ran: string[] = [];
  const entry = VOTE_MENU.entry((command, input) => {
    ran.push(input === undefined ? command : `${command} ${JSON.stringify(input)}`);
  });
  assertEquals(entry.label, "Dot vote");
  assertEquals(labels(entry), [
    "Start a vote on the board",
    "Start a vote in the selected frame",
    "End the vote",
    "Cancel the vote",
  ]);
  for (const row of entry.items ?? []) row.run?.();
  assertEquals(ran, [
    "board.vote.start",
    'board.vote.start {"scope":"selection"}',
    "board.vote.end",
    "board.vote.cancel",
  ]);
  // A runner that refuses throws to the menu, which says why; the row itself changes nothing.
  const refusing = VOTE_MENU.entry(() => {
    throw new RangeError("no vote is open");
  });
  let thrown = 0;
  for (const row of refusing.items ?? []) {
    try {
      row.run?.();
    } catch (error) {
      assert(error instanceof RangeError);
      thrown++;
    }
  }
  assertEquals(thrown, 4);
});

Deno.test("composing the page with the voting plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([VOTING_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([VOTING_PAGE]), { handlers: [], repeated: ["voting"], kinds: [] });
});
