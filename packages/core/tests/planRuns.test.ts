/**
 * @module
 * How a plan is cut into runs and what the core vouches for in each (#4286): every picture the
 * registry holds, in the trash or not, gets a grant with the registry's type; an unknown file and a
 * legacy blob name get none; a run never passes the most commands or files a run may have; and a
 * registry that fails stops the plan.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { type CommandCall, MAX_OPERATIONS } from "@notorious/protocol";
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";
import { type PlanRun, planRuns } from "../src/planRuns.ts";

const HELD = assetAt(1);
const TRASHED = assetAt(2);
const UNKNOWN = assetAt(3);
const BROKEN = assetAt(4);

/**
 * The registry id numbered `at`.
 */
function assetAt(at: number): string {
  return `01JB8Q6Z3V4K5M6N7P8Q9R${String(at).padStart(4, "0")}`;
}

/**
 * A registry that holds every asset but `UNKNOWN`, has `TRASHED` in its trash and fails for
 * `BROKEN`, counting what it is asked.
 */
function registry() {
  const asked: string[] = [];
  const view = (id: string) => ({
    id,
    kind: "file",
    type: id === HELD ? "image/webp" : "image/png",
    group: "image",
    bytes: 10,
    name: "Picture.png",
    addedBy: "person",
    added: 1,
    project: null,
    trashed: id === TRASHED,
  });
  return {
    asked,
    assetRequest: (message: Readonly<Record<string, unknown>>) => {
      const id = String(message["asset"]);
      asked.push(id);
      if (id === BROKEN) return Promise.reject(new Error("the worker stopped"));
      return Promise.resolve(id === UNKNOWN ? null : view(id));
    },
  };
}

/**
 * A call that adds a block `id` showing the picture stored as `name`.
 */
function shows(id: string, name: string): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "image", image: { asset: name, width: 4, height: 3 } } },
  };
}

/**
 * `count` calls that move a block and name no file.
 */
function moves(count: number): CommandCall[] {
  return Array.from({ length: count }, (_, at) => ({
    command: "board.block.move",
    input: { id: `m${at}`, x: at, y: 0 },
  }));
}

/**
 * `count` calls that each show a different picture.
 */
function pictures(count: number): CommandCall[] {
  return Array.from({ length: count }, (_, at) => shows(`p${at}`, `${assetAt(at + 10)}.png`));
}

/**
 * How many commands each of `runs` has.
 */
function sizes(runs: readonly PlanRun[]): number[] {
  return runs.map((run) => run.calls.length);
}

Deno.test("plan runs: a held picture is vouched for with the registry's type, and so is one in the trash", async () => {
  const runs = await planRuns(registry(), [
    shows("a", `${HELD}.webp`),
    shows("b", `${TRASHED}.png`),
  ]);
  assertEquals(runs.map((run) => run.grants), [[
    { asset: HELD, type: "image/webp" },
    { asset: TRASHED, type: "image/png" },
  ]]);
});

Deno.test("plan runs: an unknown file and a legacy blob name get no grant, and their commands still run", async () => {
  const thread = registry();
  const calls = [shows("a", `${UNKNOWN}.png`), shows("b", `${"ab".repeat(32)}.png`)];
  assertEquals(await planRuns(thread, calls), [{ calls, grants: [] }]);
  assertEquals(thread.asked, [UNKNOWN]);
});

Deno.test("plan runs: no commands make no run, and commands that name no file ask the registry nothing", async () => {
  const thread = registry();
  assertEquals(await planRuns(thread, []), []);
  assertEquals(await planRuns(thread, moves(2)), [{ calls: moves(2), grants: [] }]);
  assertEquals(thread.asked, []);
});

Deno.test("plan runs: a board in no open vault gets no grants and is cut the same", async () => {
  const runs = await planRuns(null, pictures(MAX_POINTER_GRANTS + 1));
  assertEquals(sizes(runs), [MAX_POINTER_GRANTS, 1]);
  assertEquals(runs.flatMap((run) => run.grants), []);
});

Deno.test("plan runs: a run ends at the most commands and at the most files, not one before or after", async () => {
  const most = MAX_OPERATIONS;
  assertEquals(sizes(await planRuns(registry(), moves(most))), [most]);
  assertEquals(sizes(await planRuns(registry(), moves(most + 1))), [most, 1]);
  const files = MAX_POINTER_GRANTS;
  assertEquals(sizes(await planRuns(registry(), pictures(files))), [files]);
  const runs = await planRuns(registry(), pictures(files + 1));
  assertEquals(sizes(runs), [files, 1]);
  assertEquals(runs.map((run) => run.grants.length), [files, 1]);
});

Deno.test("plan runs: every picture of a full run of large commands is vouched for", async () => {
  // Far more values in all than one walk of `namedAssets` reads.
  const wide = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`field${at}`, at]));
  const calls = Array.from({ length: MAX_OPERATIONS }, (_, at) => {
    const image = { asset: `${assetAt(at % 60)}.png` };
    return { command: "board.block.add", input: { block: { id: `b${at}`, ...wide, image } } };
  });
  const thread = {
    assetRequest: (message: Readonly<Record<string, unknown>>) =>
      registry().assetRequest({ asset: assetAt(Number(String(message["asset"]).slice(-4)) + 100) }),
  };
  const [run, ...others] = await planRuns(thread, calls);
  assertEquals(others, []);
  assertEquals(run?.grants.length, 60);
});

Deno.test("plan runs: a file many blocks and runs name is read once and cuts no run", async () => {
  const thread = registry();
  const calls = Array.from({ length: 200 }, (_, at) => shows(`b${at}`, `${HELD}.png`));
  const runs = await planRuns(thread, [...calls, ...moves(MAX_OPERATIONS - 200), ...calls]);
  assertEquals(sizes(runs), [MAX_OPERATIONS, 200]);
  assertEquals(runs.map((run) => run.grants.length), [1, 1]);
  assertEquals(thread.asked, [HELD]);
});

Deno.test("plan runs: the runs together are the plan's commands, in order", async () => {
  const calls = [...moves(300), ...pictures(150), ...moves(400), ...pictures(70)];
  const runs = await planRuns(registry(), calls);
  assertEquals(runs.flatMap((run) => run.calls), calls);
});

Deno.test("plan runs: a registry that cannot answer for one file rejects the whole plan", async () => {
  const calls = [...pictures(MAX_POINTER_GRANTS), shows("last", `${BROKEN}.png`)];
  await assertRejects(() => planRuns(registry(), calls), Error, "the worker stopped");
});
