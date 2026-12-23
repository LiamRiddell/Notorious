/**
 * @module
 * `app.link.preview` and `app.link.preview.clear` through the core (ADR-0433): off until the
 * person turns Link previews on, and then no request ever; `cached` never fetches; `auto` fetches
 * once and every later read is the kept one; Clear lets every kept preview go; and a hostile mode
 * or address fetches nothing.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import type { LinkPreviewSource } from "../src/linkPreviews.ts";
import { removeWithRetry } from "#test-kit";

const HREF = "https://example.com/ferries";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

/**
 * A core whose page previews come from a stand-in that counts its fetches.
 */
async function withCore(run: (core: AppCore, fetches: string[]) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-link-core-" }));
  // The stand-in source answers one page and keeps each address it was asked for.
  const fetches: string[] = [];
  const source: LinkPreviewSource = {
    available: true,
    fetch: (href) => {
      fetches.push(href);
      return Promise.resolve({
        title: "Ferry times",
        description: "Every sailing",
        picture: { type: "image/png", width: 1, height: 1, data: encodeBase64(PNG) },
      });
    },
  };
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      linkPreviews: { source, folder: null },
    },
    () => newId(),
  );
  try {
    await run(core, fetches);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("link preview command: off asks nothing, cached never fetches, auto fetches once, Clear lets go", async () => {
  await withCore(async (core, fetches) => {
    assertEquals(await core.runCommand("app.link.preview", { href: HREF, mode: "auto" }), {
      preview: null,
    });
    assertEquals(fetches, [], "off: no request");
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    assertEquals(await core.runCommand("app.link.preview", { href: HREF, mode: "cached" }), {
      preview: null,
    });
    assertEquals(fetches, [], "cached: no request");
    const first = await core.runCommand("app.link.preview", { href: HREF, mode: "auto" });
    const again = await core.runCommand("app.link.preview", { href: HREF, mode: "cached" });
    assertEquals(first, again, "the kept one, read again with no request");
    assertEquals(fetches, [HREF]);
    assertEquals(await core.runCommand("app.link.preview.clear", {}), { cleared: 1 });
    assertEquals(await core.runCommand("app.link.preview", { href: HREF, mode: "cached" }), {
      preview: null,
    });
  });
});

Deno.test("link preview command: a hostile mode or address is refused or fetches nothing", async () => {
  await withCore(async (core, fetches) => {
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    for (const mode of ["fetch", "__proto__", "", 7]) {
      await assertRejects(() => core.runCommand("app.link.preview", { href: HREF, mode }));
    }
    for (const href of ["http://example.com/", "https://127.0.0.1/", "javascript:alert(1)"]) {
      assertEquals(await core.runCommand("app.link.preview", { href, mode: "refresh" }), {
        preview: null,
      });
    }
    assertEquals(fetches, []);
  });
});
