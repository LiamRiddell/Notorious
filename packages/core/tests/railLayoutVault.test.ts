/**
 * @module
 * The rail's layout between the device and the open vault (ADR-0465): the vault's list wins and is
 * mirrored to the device; a vault with none or a damaged one takes the device's list once; a
 * vault that is read-only, holds a later version or refuses a write is never written and never
 * fails the read; and the page's change goes to the vault only when it differs.
 */
import { assertEquals } from "@std/assert";
import { InvalidOperationError } from "@notorious/validation/errors";
import { type RailLayoutSetting, railLayoutValue } from "@notorious/protocol";
import {
  keepInVault,
  pinnedOfText,
  type RailVault,
  samePinned,
  withVaultLayout,
} from "../src/railLayoutVault.ts";

/**
 * A stand-in for a vault's thread that records what it was told to keep.
 */
class FakeVault implements RailVault {
  railLayout: RailLayoutSetting;
  readonly newer: boolean;
  readonly writes: (readonly string[])[] = [];
  refuse = false;

  constructor(railLayout: RailLayoutSetting, newer = false) {
    this.railLayout = railLayout;
    this.newer = newer;
  }

  assetRequest(message: Record<string, unknown>): Promise<unknown> {
    if (this.refuse) {
      return Promise.reject(
        new InvalidOperationError({ code: "vault.refused", message: "vault moved" }),
      );
    }
    const pinned = message["pinned"];
    if (!Array.isArray(pinned)) {
      return Promise.reject(new InvalidOperationError({ code: "vault.refused", message: "bad" }));
    }
    this.writes.push(pinned.map(String));
    return Promise.resolve({ railLayout: { state: "layout", pinned } });
  }
}

const text = (pinned: readonly string[]): string => JSON.stringify(railLayoutValue(pinned));
const noMirror = (): Promise<void> => Promise.resolve();

Deno.test("railLayoutVault: pinnedOfText reads a layout and nothing else", () => {
  assertEquals(pinnedOfText(text(["select", "text"])), ["select", "text"]);
  for (const bad of [null, undefined, "", "{", "[]", '{"version":2,"pinned":[]}', "42"]) {
    assertEquals(pinnedOfText(bad), null, String(bad));
  }
  assertEquals(pinnedOfText('{"version":1,"pinned":["__proto__"]}'), null);
});

Deno.test("railLayoutVault: samePinned compares order and length", () => {
  assertEquals(samePinned(["a", "b"], ["a", "b"]), true);
  assertEquals(samePinned(["a", "b"], ["b", "a"]), false);
  assertEquals(samePinned(["a"], ["a", "b"]), false);
});

Deno.test("railLayoutVault: the vault's list wins and is mirrored to the device", async () => {
  const vault = new FakeVault({ state: "layout", pinned: ["select", "pen"] });
  const mirrored: string[] = [];
  const read = await withVaultLayout(
    { values: { "rail.layout": text(["select", "text"]), "comments.view": "{}" } },
    vault,
    (value) => {
      mirrored.push(value);
      return Promise.resolve();
    },
  );
  assertEquals(read.values["rail.layout"], text(["select", "pen"]));
  assertEquals(read.values["comments.view"], "{}");
  assertEquals(mirrored, [text(["select", "pen"])]);
  assertEquals(vault.writes, []);
});

Deno.test("railLayoutVault: a device that already holds the vault's list is not written again", async () => {
  const vault = new FakeVault({ state: "layout", pinned: ["select", "pen"] });
  let mirrored = 0;
  await withVaultLayout({ values: { "rail.layout": text(["select", "pen"]) } }, vault, () => {
    mirrored += 1;
    return Promise.resolve();
  });
  assertEquals(mirrored, 0);
});

Deno.test("railLayoutVault: a vault with none takes the device's list once", async () => {
  const vault = new FakeVault({ state: "none" });
  const read = await withVaultLayout(
    { values: { "rail.layout": text(["select", "text"]) } },
    vault,
    noMirror,
  );
  assertEquals(vault.writes, [["select", "text"]]);
  assertEquals(read.values["rail.layout"], text(["select", "text"]));
  await withVaultLayout(read, vault, noMirror);
  assertEquals(vault.writes.length, 1);
});

Deno.test("railLayoutVault: a damaged vault value is replaced by the device's list", async () => {
  const vault = new FakeVault({ state: "damaged" });
  await withVaultLayout({ values: { "rail.layout": text(["select"]) } }, vault, noMirror);
  assertEquals(vault.writes, [["select"]]);
});

Deno.test("railLayoutVault: a fresh device and a vault with none write nothing", async () => {
  const vault = new FakeVault({ state: "none" });
  const read = await withVaultLayout({ values: {} }, vault, noMirror);
  assertEquals(vault.writes, []);
  assertEquals(read.values, {});
});

Deno.test("railLayoutVault: a read-only vault and a later version are never written", async () => {
  const readOnly = new FakeVault({ state: "none" }, true);
  const later = new FakeVault({ state: "newer" });
  const device = { values: { "rail.layout": text(["select", "text"]) } };
  assertEquals(await withVaultLayout(device, readOnly, noMirror), device);
  assertEquals(await withVaultLayout(device, later, noMirror), device);
  assertEquals(await keepInVault(readOnly, text(["select"])), false);
  assertEquals(await keepInVault(later, text(["select"])), false);
  assertEquals([...readOnly.writes, ...later.writes], []);
});

Deno.test("railLayoutVault: a vault that refuses a write never fails the read", async () => {
  const vault = new FakeVault({ state: "none" });
  vault.refuse = true;
  const device = { values: { "rail.layout": text(["select", "text"]) } };
  assertEquals(await withVaultLayout(device, vault, noMirror), device);
  assertEquals(await keepInVault(vault, text(["select", "pen"])), false);
});

Deno.test("railLayoutVault: a change is written to the vault only when it differs", async () => {
  const vault = new FakeVault({ state: "layout", pinned: ["select", "text"] });
  assertEquals(await keepInVault(vault, text(["select", "text"])), true);
  assertEquals(vault.writes, []);
  assertEquals(await keepInVault(vault, text(["select", "pen", "text"])), true);
  assertEquals(vault.writes, [["select", "pen", "text"]]);
});

Deno.test("railLayoutVault: text that is not a layout is never written", async () => {
  const vault = new FakeVault({ state: "none" });
  for (const bad of ["", "{", '{"version":3,"pinned":[]}', '{"version":1,"pinned":["1"]}']) {
    assertEquals(await keepInVault(vault, bad), false, bad);
  }
  assertEquals(vault.writes, []);
});
