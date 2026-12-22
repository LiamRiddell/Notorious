/**
 * What Home does with the intent the navigation panel leaves for it (ADR-0565): a project's page
 * with its menu, New project, Recently deleted and Export vault. The intent comes from another
 * part of the window, so a project that is gone, a board's id, a point off the screen and a
 * prototype name each leave Home as it was, never a crash.
 */
import { assertEquals } from "@std/assert";
import { planHomeIntent } from "../src/homeIntent.ts";
import type { HomeIntent } from "../src/navStore.ts";
import type { TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip",
  parent: null,
  index: 0,
  documentId: null,
};
const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Budget",
  parent: "1@1",
  index: 0,
  documentId: "doc",
};
const TREE = [PROJECT, BOARD];

Deno.test("home intent: a project's page opens its menu at the point asked", () => {
  const plan = planHomeIntent({ project: "1@1", menuAt: { x: 20, y: 40 } }, TREE, 0, true);
  assertEquals(plan.project, "1@1");
  assertEquals(plan.menu, { entry: PROJECT, at: { x: 20, y: 40 } });
  assertEquals([plan.newProject, plan.deleted, plan.exportVault], [false, false, false]);
});

Deno.test("home intent: New project, Recently deleted and Export vault each do their one thing", () => {
  assertEquals(planHomeIntent({ newProject: true }, TREE, 0, true).newProject, true);
  assertEquals(planHomeIntent({ deleted: true }, TREE, 2, true).deleted, true);
  assertEquals(planHomeIntent({ exportVault: true }, TREE, 0, true).exportVault, true);
});

Deno.test("home intent: Recently deleted shows only with a removal kept, Export vault only where it can run", () => {
  assertEquals(planHomeIntent({ deleted: true }, TREE, 0, true).deleted, false);
  assertEquals(planHomeIntent({ exportVault: true }, TREE, 0, false).exportVault, false);
});

Deno.test("home intent: a menu is never opened for a board, a missing project or a point off the screen", () => {
  const at = { x: 1, y: 2 };
  assertEquals(planHomeIntent({ project: "2@1", menuAt: at }, TREE, 0, true).menu, undefined);
  assertEquals(planHomeIntent({ project: "gone", menuAt: at }, TREE, 0, true).menu, undefined);
  for (const bad of [Number.NaN, Infinity, -Infinity, 1e9, -1e9]) {
    assertEquals(
      planHomeIntent({ project: "1@1", menuAt: { x: bad, y: 0 } }, TREE, 0, true).menu,
      undefined,
      String(bad),
    );
  }
  // A point of the wrong type, as a script or an agent might leave it, is no point.
  const hostile: HomeIntent = JSON.parse('{"project":"1@1","menuAt":{"x":"5","y":0}}');
  assertEquals(planHomeIntent(hostile, TREE, 0, true).menu, undefined);
});

Deno.test("home intent: prototype names and an empty tree change nothing and throw nothing", () => {
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty", ""]) {
    const plan = planHomeIntent({ project: name, menuAt: { x: 0, y: 0 } }, TREE, 0, true);
    assertEquals(plan.menu, undefined);
  }
  const empty = planHomeIntent({ project: "1@1", menuAt: { x: 0, y: 0 } }, [], 0, true);
  assertEquals(empty.menu, undefined);
  assertEquals(Object.getPrototypeOf(planHomeIntent({}, [], 0, false)), Object.prototype);
});
