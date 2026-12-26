/**
 * @module
 * Writes how far each planned version is into `site/progress.json`, from what GitHub answers about
 * the milestones, so the roadmap on the website moves with every release and nobody counts:
 *
 *     gh api "repos/<repository>/milestones?state=all&per_page=100" | deno task site:progress
 *
 * Only versions the roadmap names are written, with two numbers each. No title and no other word of
 * a milestone reaches the website.
 */
import { fromFileUrl, join } from "@std/path";
import { fieldsOf, list, number, read, text } from "@notorious/validation";
import { printLine } from "../terminal.ts";
import { roadmapSchema } from "./roadmapSteps.ts";

const count = () => number({ min: 0, max: 10_000, whole: true });
const MILESTONES = list(
  fieldsOf({ title: text({ max: 400 }), open_issues: count(), closed_issues: count() }),
  { max: 1_000 },
);

/**
 * The text of `progress.json` for the versions in `roadmap`, in its order. A version with no
 * milestone yet is left out, and its step shows as planned.
 */
export function progressText(milestones: unknown, roadmap: unknown): string {
  const answered = read(MILESTONES, milestones, "GitHub's milestones");
  const { steps } = read(roadmapSchema, roadmap, "roadmap.json");
  const parts = steps.flatMap(({ version }) => {
    const found = answered.find(({ title }) =>
      title === version || title.startsWith(`${version} `)
    );
    if (found === undefined) return [];
    return [{ version, done: found.closed_issues, total: found.closed_issues + found.open_issues }];
  });
  return `${JSON.stringify({ parts }, null, 2)}\n`;
}

if (import.meta.main) {
  const site = fromFileUrl(new URL("../../site", import.meta.url));
  const answer = await new Response(Deno.stdin.readable).text();
  const roadmap: unknown = JSON.parse(await Deno.readTextFile(join(site, "roadmap.json")));
  await Deno.writeTextFile(
    join(site, "progress.json"),
    progressText(JSON.parse(answer), roadmap),
  );
  printLine("wrote site/progress.json");
}
