/**
 * @module
 * Opening a link through the core (#226, ADR-0119): `app.link.open` hands a web page or an email
 * address to the dialog worker and answers whether Windows opened it; a block link, another scheme
 * or anything else is refused by name before a worker is started, and a core with no window
 * refuses every link.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { FolderDialog } from "../dialogThread.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A dialog that records the addresses it was asked to open instead of starting a worker.
 */
class RecordingDialog extends FolderDialog {
  readonly opened: string[] = [];

  constructor() {
    super(true, () => Promise.reject(new Error("no worker in this test")));
  }

  override open(url: string): Promise<boolean> {
    this.opened.push(url);
    return Promise.resolve(true);
  }
}

/**
 * A core with `dialog`, closed after `run`.
 */
async function withCore(
  dialog: FolderDialog | undefined,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-links-" });
  const options = {
    appState: new MemoryAppState(),
    person: "Kai",
    defaultLocation: root,
    ...(dialog === undefined ? {} : { folderDialog: dialog }),
  };
  const core = await AppCore.start(options, () => newId());
  try {
    await run(core);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("links: a web page or an email address opens through the dialog worker", async () => {
  const dialog = new RecordingDialog();
  await withCore(dialog, async (core) => {
    assertEquals(await core.runCommand("app.link.open", { href: "https://Example.com" }), {
      shown: true,
    });
    assertEquals(await core.runCommand("app.link.open", { href: "mailto:sam@example.com" }), {
      shown: true,
    });
    assertEquals(dialog.opened, ["https://example.com/", "mailto:sam@example.com"]);
  });
});

Deno.test("hostile: block links, other schemes and junk are refused before Windows is asked", async () => {
  const dialog = new RecordingDialog();
  await withCore(dialog, async (core) => {
    for (
      const href of [
        "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
        "javascript:alert(1)",
        "file:///C:/Windows/system32/calc.exe",
        "data:text/html,x",
        "C:\Windows\notepad.exe",
        "",
      ]
    ) {
      await assertRejects(() => core.runCommand("app.link.open", { href }), Error, undefined, href);
    }
    assertEquals(dialog.opened, []);
  });
  // A core with no window opens no link.
  await withCore(undefined, async (core) => {
    await assertRejects(() => core.runCommand("app.link.open", { href: "https://example.com" }));
  });
});
