import { assertEquals } from "@std/assert";

/**
 * What the page holds under a name now, as an unknown value.
 */
const held = (name: string): unknown => Reflect.get(globalThis, name);

Deno.test("page globals: a kit that throws while it loads still leaves the page's globals as they were", async () => {
  // The page holds its own React and kit, as the app does, but no icon set.
  const pageReact = { owner: "page react" };
  const pageKit = { owner: "page kit" };
  Reflect.set(globalThis, "React", pageReact);
  Reflect.set(globalThis, "Nui", pageKit);
  Reflect.deleteProperty(globalThis, "NuiIconSet");
  try {
    // The save module runs as the kit's loader would start it; the restore module never runs, as when
    // the kit throws between them.
    await import("../overlay/kit/pageGlobalsSave.ts");
    assertEquals(Reflect.has(globalThis, "Nui"), false, "the kit loads into an empty name");
    // The kit sets the names it uses, and then throws.
    Reflect.set(globalThis, "React", { owner: "overlay react" });
    Reflect.set(globalThis, "Nui", { owner: "overlay kit" });
    Reflect.set(globalThis, "NuiIconSet", { owner: "overlay icons" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertEquals(held("React"), pageReact, "the page's React is back");
    assertEquals(held("Nui"), pageKit, "the page's kit is back");
    assertEquals(Reflect.has(globalThis, "NuiIconSet"), false, "a name the page lacked is gone");
  } finally {
    Reflect.deleteProperty(globalThis, "React");
    Reflect.deleteProperty(globalThis, "Nui");
    Reflect.deleteProperty(globalThis, "NuiIconSet");
  }
});

Deno.test("page globals: restoring twice changes nothing the second time", async () => {
  const { restorePageGlobals } = await import("../overlay/kit/pageGlobalsSave.ts");
  Reflect.set(globalThis, "React", { owner: "later" });
  restorePageGlobals();
  assertEquals(held("React"), { owner: "later" });
  Reflect.deleteProperty(globalThis, "React");
});
