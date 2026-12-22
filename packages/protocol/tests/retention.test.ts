/**
 * The retention choices (retention.ts, #352): exactly four, read only from their exact text,
 * each with its days.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DEFAULT_RETENTION, isRetention, RETENTION_CHOICES, retentionDays } from "../module.ts";

Deno.test("retention: four choices, 30 days by default, each with its days", () => {
  assertEquals([...RETENTION_CHOICES], ["7d", "30d", "90d", "forever"]);
  assertEquals(DEFAULT_RETENTION, "30d");
  assert(isRetention(DEFAULT_RETENTION));
  assertEquals(RETENTION_CHOICES.map(retentionDays), [7, 30, 90, null]);
});

Deno.test("retention: anything but a choice's exact text is not a retention", async () => {
  const near = ["30D", " 30d", "30d ", "30", "1d", "365d", "Forever", "forever​", "0d"];
  const other: unknown[] = [30, 0, -1, Number.NaN, null, undefined, true, {}, ["30d"]];
  await expectPrototypeUntouched(() => {
    for (const value of [...near, ...other, ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assert(!isRetention(value), `${String(value)} read as a retention`);
    }
    return Promise.resolve();
  });
});
