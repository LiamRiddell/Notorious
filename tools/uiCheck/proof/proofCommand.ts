/**
 * @module
 * The proof's command: picks the stories, opens the browser and the build's server, proves each
 * story and writes every baseline finding and mutant result as JSON, so the false positive and
 * catch rates are computed from saved data (`docs/research/ui-quality/data/`).
 */
import { ArgumentError, NotFoundError } from "../core/validation.ts";
import { openNotoriousBrowser } from "../adapters/notorious/browser.ts";
import { NOTORIOUS_CONFIGURATION } from "../adapters/notorious/configuration.ts";
import { STORY_READINESS, STORY_VARIANTS, storyTarget } from "../adapters/notorious/storybook.ts";
import { printError } from "../../printing.ts";
import { storyIds } from "../../../storybook/scripts/storyPages.ts";
import { serveFolder } from "../../../storybook/scripts/staticServer.ts";
import { type MutantResult, OPERATOR_RULES, proveStory } from "./mutationRun.ts";
import type { Finding } from "../core/findings.ts";
import { drawFailureReason } from "../core/engine.ts";

/**
 * Reads `--name value` pairs.
 */
function switches(args: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i] ?? "", value = args[i + 1];
    if (!name.startsWith("--") || value === undefined) {
      throw new ArgumentError({ message: `unknown switch or missing value: ${name}` });
    }
    values.set(name, value);
  }
  return values;
}

/**
 * Runs the proof and answers 0.
 */
export async function proofMain(args: readonly string[]): Promise<number> {
  const values = switches(args);
  const prefixes = (values.get("--stories") ?? "").split(",").filter((part) => part !== "");
  const operators = (values.get("--operators") ?? Object.keys(OPERATOR_RULES).join(","))
    .split(",").filter((part) => part !== "");
  const output = values.get("--json");
  if (output === undefined) throw new ArgumentError({ message: "--json <file> is needed" });
  const build = new URL("../../../dist/storybook/static/", import.meta.url);
  const index: unknown = JSON.parse(await Deno.readTextFile(new URL("index.json", build)));
  const ids = storyIds(index)
    .filter((id) => prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix)))
    .slice(0, Number(values.get("--most") ?? "1000"));
  if (ids.length === 0) throw new NotFoundError({ message: "no story matches the prefixes given" });
  const light = STORY_VARIANTS.find((variant) => variant.name === "light");
  const mirrored = STORY_VARIANTS.find((variant) => variant.name === "mirrored");
  if (light === undefined || mirrored === undefined) {
    throw new NotFoundError({ message: "variants" });
  }
  const server = serveFolder(build);
  const browser = await openNotoriousBrowser(STORY_READINESS);
  const baselines: Finding[] = [], mutants: MutantResult[] = [], failed: string[] = [];
  try {
    for (const [i, id] of ids.entries()) {
      printError(`${i + 1}/${ids.length} ${id}`);
      try {
        const story = storyTarget(server.url, id);
        const seed = i * 7919 + 13;
        const result = await proveStory({
          browser,
          configuration: NOTORIOUS_CONFIGURATION,
          light,
          mirrored,
          story,
          operators,
          seed,
        });
        baselines.push(...result.baseline);
        mutants.push(...result.mutants);
      } catch (error) {
        // A story that cannot be drawn is noted and the proof goes on; any other failure is a
        // bug in the proof and is thrown on (drawFailureReason).
        failed.push(`${id}: ${drawFailureReason(error).slice(0, 200)}`);
      }
      await Deno.writeTextFile(
        output,
        JSON.stringify({ stories: ids, baselines, mutants, failed }, null, 1),
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return 0;
}
