/**
 * @module
 * The cold walk's check on a real vault folder (#2079, `vault.walk.5k-docs`): 5,000 content
 * documents, each with a chunk, are named by their saved versions as the vault worker names them
 * (their chunk names listed and hashed, no chunk read), and search's saved versions file answers
 * which need reading again, one in ten changed since. Both together are held to 2,000 ms. The
 * documents' chunk folders are written once in a temporary vault before the clock starts.
 *
 * Run with `deno task benchmark:content-walk [documents]`.
 */
import { join } from "@std/path";
import { chunkName, ContentFiles, createVault, newId } from "@notorious/vault";
import { type ContentFiles as SearchFiles, ContentSearch } from "@notorious/search";
import { InvalidOperationError } from "@notorious/validation/errors";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { roundToTenth } from "./sampling.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * What a run measured.
 */
export interface ContentWalkResult {
  readonly documents: number;
  readonly namesMs: number;
  readonly staleMs: number;
  readonly walkMs: number;
  readonly stale: number;
}

/**
 * Search's saved files kept in memory, as a session before this one left them.
 */
function memoryFiles(): SearchFiles {
  const files = new Map<string, Uint8Array>();
  return {
    read: (file, vault, name) => Promise.resolve(files.get(`${file}/${vault}/${name}`) ?? null),
    write: (file, vault, name, bytes) => {
      files.set(`${file}/${vault}/${name}`, bytes);
      return Promise.resolve(true);
    },
    remove: (file, vault, name) => Promise.resolve(files.delete(`${file}/${vault}/${name}`)),
  };
}

/**
 * A new vault under `root` holding `count` content documents' chunk folders, each with one chunk
 * file, written straight to the folder: the walk's check lists chunk names and reads no chunk, so
 * the files' bytes do not count, and saving 5,000 documents through their stores would take longer
 * than the check by thousands of times.
 */
async function vaultOf(
  root: string,
  count: number,
): Promise<{ files: ContentFiles; ids: string[] }> {
  const folder = join(root, "Vault");
  const { storage } = await createVault(folder);
  const bytes = new Uint8Array(64);
  const ids: string[] = [];
  for (let at = 0; at < count; at++) {
    const id = newId();
    const changes = join(folder, "docs", id, "changes", REPLICA);
    await Deno.mkdir(changes, { recursive: true });
    await Deno.writeFile(join(changes, chunkName(1)), bytes);
    ids.push(id);
  }
  return { files: new ContentFiles(storage, REPLICA, null), ids };
}

/**
 * Names `count` documents' versions and asks which are stale, against versions saved by an
 * earlier session with one in ten different.
 */
export async function run(count: number): Promise<ContentWalkResult> {
  const root = await Deno.makeTempDir({ prefix: "notorious-content-walk-" });
  try {
    const { files, ids } = await vaultOf(root, count);
    // An earlier session read every document, one in ten at a version since changed.
    const searchFiles = memoryFiles();
    const writer = new ContentSearch(searchFiles, 60_000);
    const first = await files.versionNames(ids);
    for (const [at, id] of ids.entries()) {
      const version = at % 10 === 0 ? "c.changed" : first.get(id) ?? "";
      await writer.apply({
        type: "search.content",
        id: 1,
        vault: VAULT,
        asset: id,
        version,
        replace: true,
        set: [],
        removed: [],
      });
    }
    await Promise.all(writer.saveAll());
    writer.close();
    // The clock: naming every version from the folders, then the cold stale check.
    let start = performance.now();
    const names = await files.versionNames(ids);
    const namesMs = performance.now() - start;
    const reader = new ContentSearch(searchFiles, 60_000);
    start = performance.now();
    const stale = await reader.stale(
      VAULT,
      [...names].map(([asset, version]) => ({ asset, version })),
    );
    const staleMs = performance.now() - start;
    reader.close();
    if (stale.length !== Math.ceil(count / 10)) {
      throw new InvalidOperationError({ message: "the walk called the wrong documents stale" });
    }
    return {
      documents: count,
      namesMs: roundToTenth(namesMs),
      staleMs: roundToTenth(staleMs),
      walkMs: roundToTenth(namesMs + staleMs),
      stale: stale.length,
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

if (import.meta.main) {
  const asked = Number(Deno.args[0] ?? "5000");
  const count = Number.isInteger(asked) && asked > 0 ? asked : 5_000;
  const result = await run(count);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(
    missedBudgets(await readBudgetsFile(), [
      { id: "vault.walk.5k-docs", value: result.walkMs, unmeasured: "no walk was timed" },
    ]),
  );
}
