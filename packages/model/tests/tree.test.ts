import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { cleanName, CrdtDocument, MAX_NAME, readName, TreeError, VaultTree } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { TREE_ENTRY } from "@notorious/protocol";
import { check } from "@notorious/validation";

const FIRST_DOCUMENT = "01JB8Q0000000000000000000A";
const SECOND_DOCUMENT = "01JB8Q0000000000000000000B";

function replicaOf(tree: VaultTree): VaultTree {
  tree.commit();
  const document = CrdtDocument.create();
  document.import(tree.document.exportSince(null));
  return new VaultTree(document);
}

function exchange(first: VaultTree, second: VaultTree): void {
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

Deno.test("tree: projects hold boards, in order", () => {
  const tree = new VaultTree();
  const trip = tree.createProject("Japan trip");
  const plan = tree.createBoard("Planning", FIRST_DOCUMENT, trip);
  tree.createBoard("Budget", SECOND_DOCUMENT, trip);
  const entries = tree.entries();
  assertEquals(entries.map((entry) => [entry.kind, entry.name, entry.index]), [
    ["project", "Japan trip", 0],
    ["board", "Planning", 0],
    ["board", "Budget", 1],
  ]);
  assertEquals(entries.find((entry) => entry.id === plan)?.documentId, FIRST_DOCUMENT);
  assertEquals(entries.find((entry) => entry.id === plan)?.parent, trip);
});

Deno.test("tree: renames, moves and removes", () => {
  const tree = new VaultTree();
  const outer = tree.createProject("A");
  const other = tree.createProject("B");
  const board = tree.createBoard("Board", FIRST_DOCUMENT, outer);
  tree.rename(board, "  Renamed\tboard ");
  tree.move(board, other, 0);
  assertEquals(tree.entries().find((entry) => entry.id === board)?.name, "Renamed board");
  assertEquals(tree.entries().find((entry) => entry.id === board)?.parent, other);
  tree.move(board, null);
  assertEquals(tree.entries().find((entry) => entry.id === board)?.parent, null);
  tree.remove(other);
  assertEquals(tree.entries().map((entry) => entry.name).sort(), ["A", "Renamed board"]);
  assertThrows(() => tree.rename(other, "x"), TreeError, "no tree entry");
});

Deno.test("tree: refuses a move inside itself and a board as a parent", () => {
  const tree = new VaultTree();
  const outer = tree.createProject("A");
  const inner = tree.createProject("B", outer);
  const board = tree.createBoard("Board", FIRST_DOCUMENT, outer);
  assertThrows(() => tree.move(outer, inner), TreeError, "inside itself");
  assertThrows(() => tree.move(outer, outer), TreeError, "inside itself");
  assertThrows(() => tree.createProject("C", board), TreeError, "only a project");
  assertThrows(() => tree.move(board, outer, 9), TreeError, "position");
  assertThrows(() => tree.createBoard("X", "../../etc", outer), TreeError, "document id");
});

Deno.test("tree: two replicas renaming the same board at once end with one name", () => {
  const first = new VaultTree();
  const board = first.createBoard("Planning", FIRST_DOCUMENT);
  const second = replicaOf(first);
  first.rename(board, "Plan A");
  second.rename(board, "Plan B");
  exchange(first, second);
  assertEquals(first.entries(), second.entries());
  assertEquals(first.entries().length, 1);
});

Deno.test("tree: two replicas moving entries into each other end without a loop", () => {
  const first = new VaultTree();
  const x = first.createProject("X");
  const y = first.createProject("Y");
  const second = replicaOf(first);
  first.move(x, y);
  second.move(y, x);
  exchange(first, second);
  assertEquals(first.entries(), second.entries());
  assertEquals(first.entries().length, 2, "both entries are still reachable");
});

Deno.test("tree: cleanName trims and refuses invisible and control characters", () => {
  assertEquals(cleanName(" Budget  2027 "), "Budget 2027");
  assertEquals(cleanName("Cafe\u0301"), "Café");
  assertEquals(cleanName("x".repeat(MAX_NAME)), "x".repeat(MAX_NAME));
  for (
    const bad of [
      "",
      "   ",
      "x".repeat(MAX_NAME + 1),
      "a\u200Bb",
      "\u202Eevil",
      "a\u0000b",
      "a\uFEFFb",
      "\uD800",
    ]
  ) {
    assertThrows(() => cleanName(bad), TreeError, undefined, JSON.stringify(bad));
  }
  for (const bad of [null, 1, {}, []]) assertThrows(() => cleanName(bad), TreeError, "text");
});

Deno.test("tree: hostile: prototype words and markup are plain names", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    for (const word of PROTOTYPE_WORDS) tree.createProject(word);
    for (const text of TEXT_EDGES) {
      try {
        tree.createProject(text);
      } catch (error) {
        if (!(error instanceof TreeError)) throw error;
      }
    }
    const names = replicaOf(tree).entries().map((entry) => entry.name);
    for (const word of PROTOTYPE_WORDS) assertEquals(names.includes(word), true, word);
    assertEquals(names.includes("<script>alert(1)</script>"), true);
    for (const id of [...PROTOTYPE_WORDS, "1@1", "", "x".repeat(1000)]) {
      assertThrows(() => tree.rename(id, "x"), TreeError);
    }
  });
});

Deno.test("tree: a project's icon and color are kept, read back and cleared", () => {
  const tree = new VaultTree();
  const project = tree.createProject("Japan trip 2027");
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], [null, null]);
  tree.setLook(project, "plane", "blue");
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], ["plane", "blue"]);
  tree.setLook(project, "ms:flight_takeoff", null);
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], ["ms:flight_takeoff", null]);
  tree.setLook(project, null, null);
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], [null, null]);
});

Deno.test("tree: an icon or a color that is not a name is refused, and the look is unchanged", async () => {
  const tree = new VaultTree();
  const project = tree.createProject("Japan");
  tree.setLook(project, "plane", "blue");
  // Markup, paths, capitals, spaces, an empty Material name, too long, a direction override.
  const hostile = [
    "<script>",
    "../../etc",
    "Plane",
    "plane icon",
    "ms:",
    "x".repeat(65),
    "",
    "‮plane",
    ...PROTOTYPE_WORDS.filter((word) => !/^[a-z]+$/.test(word)),
  ];
  await expectPrototypeUntouched(() => {
    for (const icon of hostile) {
      assertThrows(() => tree.setLook(project, icon, null), TreeError, "icon", icon);
    }
  });
  for (const tone of ["Blue", "light blue", "x".repeat(17), "", "#ff0000"]) {
    assertThrows(() => tree.setLook(project, null, tone), TreeError, "color", tone);
  }
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], ["plane", "blue"]);
  assertThrows(() => tree.setLook("99@99", "plane", null), TreeError);
});

Deno.test("tree: a look written by hand or by a later build that is not a name reads as the default", () => {
  const tree = new VaultTree();
  tree.createProject("Japan");
  const node = loroOf(tree.document).getTree("tree").roots()[0];
  node?.data.set("icon", "<img src=x>");
  node?.data.set("tone", 7);
  assertEquals([tree.entries()[0]?.icon, tree.entries()[0]?.tone], [null, null]);
});

Deno.test("tree: two replicas changing one project's icon at once end with the same look", () => {
  const first = new VaultTree();
  const project = first.createProject("Japan");
  const second = replicaOf(first);
  first.setLook(project, "plane", "blue");
  second.setLook(project, "train", "green");
  exchange(first, second);
  assertEquals(first.entries(), second.entries());
});

Deno.test("tree: a board is starred, read back, and unstarred with no key left", () => {
  const tree = new VaultTree();
  const board = tree.createBoard("Plan", FIRST_DOCUMENT);
  assertEquals(tree.entries()[0]?.starred, undefined);
  tree.setStar(board, true);
  assertEquals(tree.entries()[0]?.starred, true);
  // Starring twice is the same star.
  tree.setStar(board, true);
  assertEquals(tree.entries()[0]?.starred, true);
  tree.setStar(board, false);
  assertEquals(tree.entries()[0]?.starred, undefined);
  const node = loroOf(tree.document).getTree("tree").roots()[0];
  assertEquals(node?.data.get("star"), undefined);
});

Deno.test("tree: hostile: a star that is not true or false, or on no entry, is refused", () => {
  const tree = new VaultTree();
  const board = tree.createBoard("Plan", FIRST_DOCUMENT);
  for (const value of ["true", 1, null, {}, "__proto__"]) {
    assertThrows(() => Reflect.apply(tree.setStar, tree, [board, value]), TreeError, "star");
  }
  assertThrows(() => tree.setStar("99@99", true), TreeError);
  assertThrows(() => tree.setStar("constructor", true), TreeError);
  assertEquals(tree.entries()[0]?.starred, undefined);
});

Deno.test("tree: a star written by hand or by a later build that is not true reads as none", () => {
  const tree = new VaultTree();
  tree.createBoard("Plan", FIRST_DOCUMENT);
  const node = loroOf(tree.document).getTree("tree").roots()[0];
  for (const value of ["true", 1, "<b>yes</b>"]) {
    node?.data.set("star", value);
    assertEquals(tree.entries()[0]?.starred, undefined);
  }
});

Deno.test("tree: two replicas starring and unstarring one board at once agree", () => {
  const first = new VaultTree();
  const board = first.createBoard("Plan", FIRST_DOCUMENT);
  const second = replicaOf(first);
  first.setStar(board, true);
  second.setStar(board, false);
  exchange(first, second);
  assertEquals(first.entries(), second.entries());
});

Deno.test("tree: an id not in Loro's counter@peer form names no entry", async () => {
  const tree = new VaultTree();
  const project = tree.createProject("A");
  await expectPrototypeUntouched(() => {
    for (
      const id of [
        "",
        "1",
        "1@",
        "@2",
        "a@b",
        "1@2@3",
        "١@٢",
        `${"9".repeat(11)}@1`,
        ...PROTOTYPE_WORDS,
      ]
    ) {
      assertThrows(() => tree.rename(id, "x"), TreeError, "not a tree entry id", id);
    }
    // An id in the right form that names nothing is missing, not malformed.
    assertThrows(() => tree.rename("999@999", "x"), TreeError, "no tree entry 999@999");
  });
  tree.rename(project, "Renamed");
  assertEquals(tree.entries()[0]?.name, "Renamed");
});

Deno.test("tree: a name written longer by hand is cut, so every entry reads as the shared model", () => {
  const tree = new VaultTree();
  tree.createProject("Japan");
  tree.createBoard("Plan", FIRST_DOCUMENT);
  const node = loroOf(tree.document).getTree("tree").roots()[0];
  node?.data.set("name", "x".repeat(MAX_NAME * 10));
  assertEquals(tree.entries()[0]?.name.length, MAX_NAME);
  node?.data.set("name", 7);
  assertEquals(tree.entries()[0]?.name, "");
  for (const entry of tree.entries()) assert(check(TREE_ENTRY, entry).ok, JSON.stringify(entry));
});

Deno.test("readName: a name the tree wrote passes unchanged; anything else is made whole", () => {
  for (const name of ["Plan", "Budget 2026", "日本", "x".repeat(MAX_NAME)]) {
    assertEquals(readName(name), name);
  }
  assertEquals(readName("x".repeat(MAX_NAME + 1)).length, MAX_NAME);
  // A pair that would straddle the limit is left out whole, never cut in half.
  const astral = `${"x".repeat(MAX_NAME - 1)}\u{1F600}`;
  assertEquals(readName(astral), "x".repeat(MAX_NAME - 1));
  assertEquals(readName("a\uD800b"), "ab");
  assertEquals(readName("a\u202Eb\u200Bc"), "abc");
  for (const value of [7, null, undefined, {}, ["Plan"]]) assertEquals(readName(value), "");
  assertEquals(readName("x".repeat(10_000_000)).length, MAX_NAME);
});

Deno.test("readName: hostile: invisible formatting and tag characters go, as cleanName refuses them", () => {
  // A name written by hand with characters the tree never writes reads as one it would.
  const hidden = "Pl\u00ADan\u2060\u061C\u180E\uFFF9\u0085\u{E0041}\u{E0001}";
  assertEquals(readName(hidden), "Plan");
  assertEquals(cleanName(readName(hidden)), "Plan");
  assertEquals(readName("\u{E0050}\u{E006C}\u{E0061}\u{E006E}"), "");
});

Deno.test("tree: retention is 30 days until set, and saved with the tree", () => {
  const tree = new VaultTree();
  assertEquals(tree.retention(), "30d");
  tree.setRetention("90d");
  assertEquals(tree.retention(), "90d");
  // A replica made from the tree's changes reads the same setting.
  assertEquals(replicaOf(tree).retention(), "90d");
  tree.setRetention("forever");
  assertEquals(tree.retention(), "forever");
});

Deno.test("tree: two devices setting retention at once settle on the same choice", () => {
  const first = new VaultTree();
  const second = replicaOf(first);
  first.setRetention("7d");
  second.setRetention("90d");
  exchange(first, second);
  assertEquals(first.retention(), second.retention());
  assert(["7d", "90d"].includes(first.retention()));
});

Deno.test("tree: hostile: an unknown stored retention reads as the default, and bad ones are refused", async () => {
  const tree = new VaultTree();
  const settings = loroOf(tree.document).getMap("settings");
  // A value from a newer build, or written by hand, is not taken for a choice.
  for (const stored of ["365d", "30D", 30, null, true, "__proto__"]) {
    settings.set("retention", stored);
    assertEquals(tree.retention(), "30d", String(stored));
  }
  await expectPrototypeUntouched(() => {
    for (const value of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "1d", "30"]) {
      // The type allows only choices; a caller reading from outside may still pass anything.
      const choice: unknown = value;
      assertThrows(
        () => Reflect.apply(tree.setRetention, tree, [choice]),
        TreeError,
        "retention",
      );
    }
    return Promise.resolve();
  });
  assertEquals(tree.retention(), "30d");
});

Deno.test("unfiled: the Unfiled project is the first top-level project of that exact name", () => {
  const tree = new VaultTree();
  assertEquals(tree.unfiledProject(), null);
  const outer = tree.createProject("Outer");
  tree.createProject("Unfiled", outer);
  for (const name of ["unfiled", "UNFILED", "Unfiled 2", "Уnfiled", ...PROTOTYPE_WORDS]) {
    tree.createProject(name);
  }
  assertEquals(tree.unfiledProject(), null, "a nested or look-alike project is not it");
  const first = tree.createProject("Unfiled");
  tree.createProject("Unfiled");
  assertEquals(tree.unfiledProject(), first);
  // A board named Unfiled is not a project.
  const other = new VaultTree();
  other.createBoard("Unfiled", FIRST_DOCUMENT);
  assertEquals(other.unfiledProject(), null);
});

Deno.test("unfiled: ensureUnfiled makes the project once and answers the same id after", () => {
  const tree = new VaultTree();
  const made = tree.ensureUnfiled();
  assertEquals(tree.ensureUnfiled(), made);
  assertEquals(tree.entries().filter((entry) => entry.name === "Unfiled").length, 1);
});

Deno.test("unfiled: moving top-level boards keeps order, star, look and nested boards", () => {
  const tree = new VaultTree();
  const japan = tree.createProject("Japan");
  const nested = tree.createBoard("Nested", FIRST_DOCUMENT, japan);
  const loose = tree.createBoard("Loose", SECOND_DOCUMENT);
  tree.setStar(loose, true);
  tree.setLook(loose, "star", "blue");
  tree.createBoard("Later", FIRST_DOCUMENT);
  assertEquals(tree.moveTopLevelBoardsToUnfiled(), 2);
  const entries = tree.entries();
  const unfiled = entries.find((entry) => entry.name === "Unfiled");
  assert(unfiled !== undefined);
  assertEquals(
    entries.filter((entry) => entry.parent === unfiled.id).map((entry) => entry.name),
    ["Loose", "Later"],
  );
  const kept = entries.find((entry) => entry.id === loose);
  assertEquals([kept?.starred, kept?.icon, kept?.tone], [true, "star", "blue"]);
  assertEquals(entries.find((entry) => entry.id === nested)?.parent, japan);
  // Nothing is loose now: a second pass moves and makes nothing.
  const before = JSON.stringify(entries);
  assertEquals(tree.moveTopLevelBoardsToUnfiled(), 0);
  assertEquals(JSON.stringify(tree.entries()), before);
});

Deno.test("unfiled: a tree with no loose board is left without an Unfiled project", () => {
  const tree = new VaultTree();
  assertEquals(tree.moveTopLevelBoardsToUnfiled(), 0);
  tree.createProject("Only a project");
  assertEquals(tree.moveTopLevelBoardsToUnfiled(), 0);
  assertEquals(tree.entries().map((entry) => entry.name), ["Only a project"]);
});

Deno.test("unfiled: two replicas that each file the same loose boards lose none", () => {
  const first = new VaultTree();
  for (const name of ["A", "B", "C"]) first.createBoard(name, FIRST_DOCUMENT);
  const second = replicaOf(first);
  first.moveTopLevelBoardsToUnfiled();
  second.moveTopLevelBoardsToUnfiled();
  exchange(first, second);
  for (const tree of [first, second]) {
    const entries = tree.entries();
    const projects = entries.filter((entry) => entry.name === "Unfiled");
    assert(projects.length >= 1 && projects.length <= 2);
    const boards = entries.filter((entry) => entry.kind === "board");
    assertEquals(boards.map((entry) => entry.name).sort(), ["A", "B", "C"]);
    assert(boards.every((entry) => projects.some((project) => project.id === entry.parent)));
  }
  assertEquals(JSON.stringify(first.entries()), JSON.stringify(second.entries()));
  // Passes after the merge change nothing further in what each board sits under.
  assertEquals(first.moveTopLevelBoardsToUnfiled(), 0);
});

Deno.test("unfiled: a removed Unfiled project is not found, and a loose board makes a new one", () => {
  const tree = new VaultTree();
  const first = tree.ensureUnfiled();
  tree.remove(first);
  assertEquals(tree.unfiledProject(), null);
  tree.createBoard("Loose", FIRST_DOCUMENT);
  tree.moveTopLevelBoardsToUnfiled();
  const again = tree.unfiledProject();
  assert(again !== null && again !== first);
});

Deno.test("unfiled: boards named like prototype properties move without touching Object.prototype", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    for (const word of PROTOTYPE_WORDS) tree.createBoard(word, FIRST_DOCUMENT);
    assertEquals(tree.moveTopLevelBoardsToUnfiled(), PROTOTYPE_WORDS.length);
    const unfiled = tree.unfiledProject();
    assertEquals(
      tree.entries().filter((entry) => entry.parent === unfiled).map((entry) => entry.name),
      [...PROTOTYPE_WORDS],
    );
  });
});
