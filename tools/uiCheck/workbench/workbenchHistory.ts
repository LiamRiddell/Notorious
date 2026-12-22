/**
 * @module
 * Each workbench run of a surface keeps a copy of the surface's source files and the report in
 * `.workbench/history/`, numbered from 1, so the first attempt and every repair round can be read
 * again: the experiment scores the first run's source apart from the last, and an agent can go
 * back to the last run that was better.
 */
import type { CheckReport } from "../core/engine.ts";

/**
 * The number the next run in a history folder takes: one more than the highest kept.
 */
export function nextRunNumber(names: readonly string[]): number {
  let highest = 0;
  for (const name of names) {
    const match = /^(\d{1,4})\./.exec(name);
    if (match !== null) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

/**
 * Keeps the surface folder's `.tsx` files and the report as the next run, and answers its number.
 */
export async function keepHistory(folder: string, report: CheckReport): Promise<number> {
  const history = `${folder}/.workbench/history`;
  await Deno.mkdir(history, { recursive: true });
  const names: string[] = [];
  for await (const entry of Deno.readDir(history)) names.push(entry.name);
  const run = nextRunNumber(names);
  const prefix = String(run).padStart(2, "0");
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isFile && entry.name.endsWith(".tsx")) {
      await Deno.copyFile(`${folder}/${entry.name}`, `${history}/${prefix}.${entry.name}`);
    }
  }
  await Deno.writeTextFile(`${history}/${prefix}.report.json`, JSON.stringify(report, null, 1));
  return run;
}
