import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { ArgumentError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { attachLine, imageLines } from "../imageCommands.ts";
import { FEEDBACK_IMAGE_LIMITS } from "../images.ts";
import { showLines } from "../watching.ts";
import { capture, temporaryStore } from "./fixtures.ts";
import { pngBytes, textBytes } from "./imageFixtures.ts";

async function withFiles(
  run: (folder: string) => Promise<void>,
): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-feedback-files-" });
  try {
    await run(folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("attach: a picture file is kept with its role and words, and show lists it with its path", async () => {
  // A real file is attached, then `show` prints its role, size, path and words.
  const { store, done } = await temporaryStore();
  await withFiles(async (folder) => {
    try {
      const item = await store.add(capture("hello"));
      const file = join(folder, "after.png");
      await Deno.writeFile(file, pngBytes(200, 100, 500));
      const said = await attachLine(store, item.id, file, { role: "after", alt: "The new button" });
      assertStringIncludes(said, "after, 200x100");
      const lines = showLines(await store.get(item.id)).join("\n");
      assertStringIncludes(lines, "picture after img-");
      assertStringIncludes(lines, `file .feedback/images/${item.id}/img-`);
      assertStringIncludes(lines, 'alt "The new button"');
      assertEquals(imageLines(await store.get(item.id)).length, 2);
    } finally {
      await done();
    }
  });
});

Deno.test("attach: the words default by role, and a missing file is a plain refusal", async () => {
  const { store, done } = await temporaryStore();
  await withFiles(async (folder) => {
    try {
      const item = await store.add(capture("hello"));
      // With no words given the picture is described by its role.
      const file = join(folder, "any.png");
      await Deno.writeFile(file, pngBytes());
      await attachLine(store, item.id, file, { role: "before", alt: undefined });
      assertEquals((await store.get(item.id)).images?.[0]?.alt, "The page before the change");
      await assertRejects(
        () =>
          attachLine(store, item.id, join(folder, "nothing.png"), {
            role: undefined,
            alt: undefined,
          }),
        NotFoundError,
        "missing",
      );
      await assertRejects(
        () => attachLine(store, item.id, undefined, { role: undefined, alt: undefined }),
        ArgumentError,
      );
    } finally {
      await done();
    }
  });
});

Deno.test("attach: a folder, a non-image named .png, an oversized file and a wrong role store nothing", async () => {
  // Each hostile input is tried in turn, and the item must still hold no picture at the end.
  const { store, done } = await temporaryStore();
  await withFiles(async (folder) => {
    try {
      const item = await store.add(capture("hello"));
      // A text file named like a picture, a file past the limit and a real one to fail on its role.
      const fake = join(folder, "really.png");
      await Deno.writeFile(fake, textBytes());
      const big = join(folder, "big.png");
      await Deno.writeFile(big, pngBytes(40, 30, FEEDBACK_IMAGE_LIMITS.bytes + 1));
      const real = join(folder, "real.png");
      await Deno.writeFile(real, pngBytes());
      const none = { role: undefined, alt: undefined };
      await assertRejects(
        () => attachLine(store, item.id, folder, none),
        ArgumentError,
        "not a file",
      );
      await assertRejects(() => attachLine(store, item.id, fake, none), ArgumentError, "not a PNG");
      await assertRejects(() => attachLine(store, item.id, big, none), LimitExceededError);
      await assertRejects(
        () => attachLine(store, item.id, real, { role: "root", alt: undefined }),
        ArgumentError,
        "--role",
      );
      assertEquals((await store.get(item.id)).images, undefined);
    } finally {
      await done();
    }
  });
});

Deno.test("attach: the words are cut to the limit and an item id that escapes is refused", async () => {
  // Alt text of 5,000 characters is cut, and an id with dots is refused before any disk access.
  const { store, done } = await temporaryStore();
  await withFiles(async (folder) => {
    try {
      const item = await store.add(capture("hello"));
      const file = join(folder, "any.png");
      await Deno.writeFile(file, pngBytes());
      await attachLine(store, item.id, file, { role: undefined, alt: "w".repeat(5_000) });
      assertEquals((await store.get(item.id)).images?.[0]?.alt.length, FEEDBACK_IMAGE_LIMITS.alt);
      await assertRejects(
        () => attachLine(store, "../../etc", file, { role: undefined, alt: undefined }),
        ArgumentError,
      );
      assert(imageLines(await store.get(item.id))[0]?.includes("picture attached"));
    } finally {
      await done();
    }
  });
});
