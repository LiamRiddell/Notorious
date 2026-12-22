import { assertEquals, assertStringIncludes } from "@std/assert";
import { CORE_REFERENCE_PATH, renderCoreReference } from "../coreReference.ts";

const root = new URL("../../", import.meta.url);

Deno.test("core reference: the checked-in JSON Schema is what the protocol writes", async () => {
  const written = await renderCoreReference();
  const checkedIn = await Deno.readTextFile(new URL(CORE_REFERENCE_PATH, root));
  assertEquals(checkedIn, written, "run `deno task core:reference` and commit the result");
  assertStringIncludes(written, '"board.snapshot"');
  assertStringIncludes(written, "https://json-schema.org/draft/2020-12/schema");
});
