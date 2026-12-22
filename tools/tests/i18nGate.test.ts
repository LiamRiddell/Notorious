/**
 * @module
 * The gate that keeps the interface translatable (ADR-0272, #1057): the app's code writes no
 * person-facing string that is not in `tools/i18nBaseline.json`, and the baseline lists nothing the
 * code no longer writes. `deno task i18n` runs this file alone; `deno task i18n --shrink` takes
 * the stale entries off the baseline, and `deno task i18n --init` writes the first one.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  BASELINE_PATH,
  baselineText,
  compare,
  findAll,
  findAllFormatting,
  readBaseline,
  REPOSITORY_ROOT,
  shrunk,
  writeFirstBaseline,
} from "../i18nGate.ts";

Deno.test("i18n gate: the app writes no person-facing string that is not on the baseline", async () => {
  if (Deno.args.includes("--init")) await writeFirstBaseline(REPOSITORY_ROOT);
  const path = join(REPOSITORY_ROOT, BASELINE_PATH);
  const baseline = readBaseline(await Deno.readTextFile(path));
  const findings = await findAll(REPOSITORY_ROOT);
  const first = compare(findings, baseline);
  if (Deno.args.includes("--shrink") && first.added.length === 0) {
    await Deno.writeTextFile(path, baselineText(shrunk(findings, baseline)));
  }
  const { added, stale } = Deno.args.includes("--shrink") && first.added.length === 0
    ? compare(findings, readBaseline(await Deno.readTextFile(path)))
    : first;
  const refusals = added.map((finding) =>
    `${finding.file}:${finding.line} ${
      JSON.stringify(finding.text)
    } is not from the catalog: add it to packages/app/src/messages/core.ts (or a slice in messages/lazy/) and say it with translate`
  );
  const leftovers = stale.map((entry) =>
    `${entry.file}: ${
      JSON.stringify(entry.text)
    } is no longer written there: run \`deno task i18n --shrink\``
  );
  assertEquals([...refusals, ...leftovers], []);
});

Deno.test("i18n gate: the app formats dates, numbers and lists only through the formatting module", async () => {
  const direct = await findAllFormatting(REPOSITORY_ROOT);
  assertEquals(
    direct.map((finding) =>
      `${finding.file}:${finding.line} calls ${finding.text} directly: use useFormats or formatsFor from language.ts`
    ),
    [],
  );
});
