import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  DEV_BUNDLE_MARKER,
  fileIsDevBundle,
  isDevBundle,
  refuseDevBundle,
} from "../devBundleMarker.ts";

Deno.test("dev bundle marker: only a bundle that starts with it is a development bundle", async () => {
  assert(isDevBundle(`${DEV_BUNDLE_MARKER}\nvar a = 1;`));
  assert(!isDevBundle(`var a = 1; ${DEV_BUNDLE_MARKER}`));
  assert(!isDevBundle(""));
  const folder = await Deno.makeTempDir({ prefix: "notorious-devmark-" });
  try {
    const dev = join(folder, "dev.js");
    const plain = join(folder, "plain.js");
    await Deno.writeTextFile(dev, `${DEV_BUNDLE_MARKER}\n${"x".repeat(10_000)}`);
    await Deno.writeTextFile(plain, "var a = 1;");
    assert(await fileIsDevBundle(dev));
    assert(!(await fileIsDevBundle(plain)));
    // A file that is not there is not a development bundle; a run names the missing page itself.
    assertEquals(await fileIsDevBundle(join(folder, "none.js")), false);
    await assertRejects(() => refuseDevBundle(dev), InvalidOperationError, "deno task bundle");
    await refuseDevBundle(plain);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
