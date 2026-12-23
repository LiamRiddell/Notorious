/**
 * The core's `app.embed.preview` command and the Link previews setting (#182, ADR-0268): off by
 * default and then no request is ever made, on only by the person's own `app.preference.set`,
 * and a hostile address or setting is refused or answered with nothing.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { EMBED_PREVIEW_READ, type EmbedPreviewView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { AppCore } from "../src/appCore.ts";
import { fakeSource, workerReply } from "./embedKit.ts";

const HREF = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * The preview an answer holds, read through the command's own answer schema.
 */
function previewIn(answer: unknown): EmbedPreviewView | null {
  const read = check(EMBED_PREVIEW_READ, answer);
  assert(read.ok, "an answer in the shape the schema says");
  return read.value.preview;
}

async function withCore(
  source: ReturnType<typeof fakeSource>,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-embed-core-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      embedPreviews: { source, folder: null },
    },
    () => newId(),
  );
  try {
    await run(core);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("embed preview command: off until the person turns it on, and then no request is ever made", async () => {
  const source = fakeSource(() => workerReply("Never gonna"));
  await withCore(source, async (core) => {
    assertEquals((await core.snapshot()).preferences?.linkPreviews, "off");
    for (let i = 0; i < 5; i++) {
      assertEquals(await core.runCommand("app.embed.preview", { href: HREF }), { preview: null });
    }
    assertEquals(source.asked.length, 0);
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    assertEquals((await core.snapshot()).preferences?.linkPreviews, "on");
    const answer = await core.runCommand("app.embed.preview", { href: HREF });
    assertEquals(previewIn(answer)?.title, "Never gonna");
    assertEquals(source.asked.length, 1);
    // Turned off again: nothing is answered, kept or not, and nothing is asked.
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "off" });
    assertEquals(await core.runCommand("app.embed.preview", { href: HREF }), { preview: null });
    assertEquals(
      await core.runCommand("app.embed.preview", { href: "https://vimeo.com/76979871" }),
      { preview: null },
    );
    assertEquals(source.asked.length, 1);
  });
});

Deno.test("embed preview command: the setting takes only its two choices", async () => {
  await withCore(fakeSource(() => workerReply("x")), async (core) => {
    for (
      const value of ["", "ON", "yes", "true", "constructor", "__proto__", "on ", 1, null, true]
    ) {
      await assertRejects(() =>
        core.runCommand("app.preference.set", { name: "linkPreviews", value })
      );
    }
    assertEquals((await core.snapshot()).preferences?.linkPreviews, "off");
  });
});

Deno.test("embed preview command: an address that is not a listed video, or is hostile, is answered with nothing and asks nothing", async () => {
  const source = fakeSource(() => workerReply("x"));
  await withCore(source, async (core) => {
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    const hostile = [
      "https://example.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
      "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://169.254.169.254/latest/meta-data/",
      "https://127.0.0.1/",
      "https://localhost/",
      "javascript:alert(1)",
      "file:///C:/Windows/win.ini",
      "<script>alert(1)</script>",
      "",
      ...PROTOTYPE_WORDS,
    ];
    for (const href of hostile) {
      assertEquals(await core.runCommand("app.embed.preview", { href }), { preview: null }, href);
    }
    assertEquals(source.asked.length, 0);
    // The schema refuses what is not an address, or is longer than one may be.
    for (const href of [5, null, undefined, {}, [], "x".repeat(2_049)]) {
      await assertRejects(() => core.runCommand("app.embed.preview", { href }));
    }
    await assertRejects(() => core.runCommand("app.embed.preview", {}));
    await assertRejects(() => core.runCommand("app.embed.preview", { href: HREF, extra: 1 }));
    await expectPrototypeUntouched(() =>
      assertRejects(() =>
        core.runCommand("app.embed.preview", JSON.parse(`{"__proto__":{"href":"${HREF}"}}`))
      )
    );
    assertEquals(source.asked.length, 0);
  });
});

Deno.test("embed preview command: a provider that cannot be reached, or lies, is no preview and no crash", async () => {
  let reply: () => unknown = () => {
    throw new Error("offline");
  };
  const source = fakeSource(() => reply());
  await withCore(source, async (core) => {
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    assertEquals(await core.runCommand("app.embed.preview", { href: HREF }), { preview: null });
    // Left alone for a while after a failure, so a board of 200 links does not retry at once.
    assertEquals(await core.runCommand("app.embed.preview", { href: HREF }), { preview: null });
    assertEquals(source.asked.length, 1);
    reply = () => ({ title: 5, picture: "https://evil.example/x.png" });
    assertEquals(await core.runCommand("app.embed.preview", { href: "https://vimeo.com/1" }), {
      preview: null,
    });
    reply = () => ({ title: `<img src=x onerror=alert(1)>`, picture: null });
    const shaped = await core.runCommand("app.embed.preview", { href: "https://vimeo.com/2" });
    assertEquals(previewIn(shaped)?.title, `<img src=x onerror=alert(1)>`);
  });
});

Deno.test("embed preview command: a core given no way to fetch answers nothing even when it is on", async () => {
  await withCore(fakeSource(() => workerReply("x"), false), async (core) => {
    await core.runCommand("app.preference.set", { name: "linkPreviews", value: "on" });
    const answer = await core.runCommand("app.embed.preview", { href: HREF });
    assertEquals(previewIn(answer), null, "no source means no preview");
  });
});
