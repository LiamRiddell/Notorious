/**
 * @module
 * Links to blocks (#225, ADR-0118): Copy link writes the address and an anchor titled by the first
 * block's name, then says so; Go to block shows the blocks still on this board, opens another
 * board of the vault, and refuses one that is not in it; the commands are registered with no
 * key. Copy link given ids, as a Frames panel row gives its frame's (#1309), links those blocks
 * alone and refuses the copy when one has gone. Hostile: script-shaped names, a clipboard that
 * refuses, links to boards elsewhere, blocks gone, and inputs that are no link.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { formatBlockLink } from "@notorious/protocol";
import {
  copyBlockLink,
  type CopyLinkHost,
  goneToCopyWords,
  goneWords,
  goToBlocks,
  type GoToHost,
  LINK_COPIED,
  LINK_UNWRITTEN,
  linkClipboard,
  NOT_IN_VAULT,
  SELECT_TO_COPY_LINK,
} from "../src/blockLinks.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * This board, and another in the vault.
 */
const HERE = "01JABCDEFGHJKMNPQRSTVWXYZ0";
const THERE = "01JZZZZZZZZZZZZZZZZZZZZZZZ";

/**
 * The blocks on this board: a note named Budget and a sticky whose first line is markup.
 */
const BLOCKS = new Map([
  ["n1", { kind: "note", title: "Budget", text: "" }],
  ["s1", { kind: "sticky", title: "", text: "<b>Pack</b>\nnow" }],
]);

/**
 * A host for Copy link over BLOCKS with `selection`, keeping what it wrote and said.
 */
function copier(selection: readonly string[], written = true) {
  const log: string[] = [];
  const host: CopyLinkHost = {
    board: HERE,
    selection,
    block: (id) => BLOCKS.get(id),
    write: (text, html) => {
      log.push(`write ${text} ${html}`);
      return Promise.resolve(written);
    },
    say: (message) => void log.push(`say ${message}`),
    notify: (message) => void log.push(`notify ${message}`),
  };
  return { host, log };
}

Deno.test("copy link: the address as text and an anchor titled by the first block", async () => {
  const { host, log } = copier(["n1", "s1"]);
  assert(copyBlockLink(host));
  await Promise.resolve();
  await Promise.resolve();
  const link = formatBlockLink(HERE, ["n1", "s1"]);
  assertEquals(log, [`write ${link} <a href="${link}">Budget</a>`, `notify ${LINK_COPIED}`]);
  // A sticky's name is its first line, written as text in the anchor.
  assertEquals(
    linkClipboard("notorious://x", "<b>Pack</b>").html,
    '<a href="notorious://x">&lt;b&gt;Pack&lt;/b&gt;</a>',
  );
  assertEquals(linkClipboard('a"b', "x").html, '<a href="a&quot;b">x</a>');
});

Deno.test("hostile: nothing selected, unknown blocks, or a clipboard that refuses", async () => {
  for (const selection of [[], ["gone"], [...PROTOTYPE_WORDS]]) {
    const { host, log } = copier(selection);
    assertEquals(copyBlockLink(host), false, selection.join());
    assertEquals(log, [`say ${SELECT_TO_COPY_LINK}`]);
  }
  const { host, log } = copier(["n1"], false);
  copyBlockLink(host);
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(log.at(-1), `say ${LINK_UNWRITTEN}`);
});

Deno.test("copy link with ids: those blocks alone, titled by the first, the selection unread", async () => {
  const { host, log } = copier(["n1"]);
  assert(copyBlockLink(host, ["s1"]));
  await Promise.resolve();
  await Promise.resolve();
  const link = formatBlockLink(HERE, ["s1"]);
  assertEquals(log, [
    `write ${link} <a href="${link}">&lt;b&gt;Pack&lt;/b&gt;</a>`,
    `notify ${LINK_COPIED}`,
  ]);
  // Nothing selected is no matter when the blocks are named; a repeated id is linked once.
  const { host: unselected, log: written } = copier([]);
  assert(copyBlockLink(unselected, ["n1", "n1", "s1"]));
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(
    written[0],
    `write ${formatBlockLink(HERE, ["n1", "s1"])} ${
      linkClipboard(formatBlockLink(HERE, ["n1", "s1"]) ?? "", "Budget").html
    }`,
  );
});

Deno.test("hostile: copy link with ids no longer on the board refuses the whole copy", () => {
  for (
    const [ids, words] of [
      [["gone"], "That block is no longer on the board"],
      [["gone", "lost"], "Those blocks are no longer on the board"],
      [["n1", "gone"], "1 of those blocks is no longer on the board"],
      [["n1", "gone", "lost"], "2 of those blocks are no longer on the board"],
      [[...PROTOTYPE_WORDS], "Those blocks are no longer on the board"],
    ] as const
  ) {
    const { host, log } = copier(["n1"]);
    assertEquals(copyBlockLink(host, ids), false, ids.join());
    assertEquals(log, [`say ${words}`], ids.join());
  }
  // An empty list names nothing, so nothing is copied, as with nothing selected.
  const { host, log } = copier(["n1"]);
  assertEquals(copyBlockLink(host, []), false);
  assertEquals(log, [`say ${SELECT_TO_COPY_LINK}`]);
  assertEquals(goneToCopyWords(5, 2), "Those blocks are no longer on the board");
});

Deno.test("copy link command: ids need no selection; bad ids are refused before it runs", () => {
  const recording = recordingPort({ selection: [] });
  const commands = new PageCommands(recording.port);
  assertEquals(commands.available("app.selection.copy_link", {}), false);
  assertEquals(commands.available("app.selection.copy_link", { ids: ["f1"] }), true);
  commands.run("app.selection.copy_link", { ids: ["f1"] });
  assertEquals(recording.log.at(-1), "copy link f1");
  for (
    const input of [
      { ids: [] },
      { ids: Array.from({ length: 101 }, (_, index) => `f${index}`) },
      { ids: ["../escape"] },
      { ids: ["<script>"] },
      // A dotless i, which looks like an id's i.
      { ids: ["fı"] },
      { ids: ["x".repeat(65)] },
      { ids: "f1" },
      { ids: [7] },
    ]
  ) {
    assertThrows(() => commands.run("app.selection.copy_link", input), JSON.stringify(input));
    assertEquals(commands.available("app.selection.copy_link", input), false);
  }
  // 100 ids, the most a link holds, are taken.
  const hundred = Array.from({ length: 100 }, (_, index) => `f${index}`);
  commands.run("app.selection.copy_link", { ids: hundred });
  assertEquals(recording.log.at(-1), `copy link ${hundred.join(",")}`);
});

/**
 * A host for Go to block on this board holding `here`, keeping what it did.
 */
function goer(here: readonly string[], vault: readonly string[] = [THERE]) {
  const log: string[] = [];
  const host: GoToHost = {
    board: HERE,
    has: (id) => here.includes(id),
    show: (ids) => void log.push(`show ${ids.join(",")}`),
    say: (message) => void log.push(`say ${message}`),
    openAt: (board, blocks) => {
      if (!vault.includes(board)) return false;
      log.push(`open ${board} ${blocks.join(",")}`);
      return true;
    },
  };
  return { host, log };
}

Deno.test("go to: the blocks still here, another board of the vault, or a refusal", () => {
  const here = goer(["n1", "n2"]);
  assert(goToBlocks(here.host, HERE, ["n1", "n2"]));
  assertEquals(here.log, ["show n1,n2"]);
  // Some gone: the rest shown, and how many went said.
  const some = goer(["n1"]);
  assert(goToBlocks(some.host, HERE, ["n1", "n2", "n3"]));
  assertEquals(some.log, [`say ${goneWords(2, 3)}`, "show n1"]);
  assertEquals(goneWords(2, 3), "2 linked blocks are no longer on the board");
  // All gone: nothing shown, said.
  const none = goer([]);
  assertEquals(goToBlocks(none.host, HERE, ["n1"]), false);
  assertEquals(none.log, ["say The linked block is no longer on the board"]);
  // Another board of the vault opens at the blocks; one elsewhere is refused.
  const there = goer([]);
  assert(goToBlocks(there.host, THERE, ["n9"]));
  assertEquals(there.log, [`open ${THERE} n9`]);
  const elsewhere = goer([], []);
  assertEquals(goToBlocks(elsewhere.host, THERE, ["n9"]), false);
  assertEquals(elsewhere.log, [`say ${NOT_IN_VAULT}`]);
});

Deno.test("hostile: inputs that are no link go nowhere", () => {
  for (
    const [board, blocks] of [["../x", ["n1"]], [HERE, []], [HERE, ["a/b"]], [HERE.toLowerCase(), [
      "n1",
    ]]] as const
  ) {
    const { host, log } = goer(["n1"]);
    assertEquals(goToBlocks(host, board, blocks), false, `${board} ${blocks.join()}`);
    assertEquals(log, []);
  }
  // The command refuses such input before it runs, and has no key.
  const registry = createRegistry();
  assertEquals(registry.get("app.view.go_to")?.keys, undefined);
  assertEquals(registry.get("app.selection.copy_link")?.keys, undefined);
  const recording = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands(recording.port);
  commands.run("app.view.go_to", { board: HERE, blocks: ["n1"] });
  commands.run("app.selection.copy_link", {});
  assertEquals(recording.log.slice(-2), [`go to ${HERE} n1`, "copy link"]);
  for (
    const input of [{ board: HERE, blocks: [] }, { board: "x", blocks: ["n1"] }, {
      board: HERE,
      blocks: Array(101).fill("n"),
    }]
  ) {
    assertThrows(() => commands.run("app.view.go_to", input));
  }
});
