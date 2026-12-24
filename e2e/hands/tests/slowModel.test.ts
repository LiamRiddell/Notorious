/**
 * The slow provider (#4247, #4372): out of reach until a scenario puts it there, and silent until it
 * is let answer.
 */
import { assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { World } from "../../runner/world.ts";
import { SlowModel } from "../slowModel.ts";

Deno.test("slow model: out of reach at first, then asked with the key, and heard once it answers", async () => {
  const world = await World.start();
  try {
    const model = world.hands(SlowModel);
    const test = () => world.person.testsModel("https://slow.example.com/v1", "key");
    assertEquals(await test(), 0);
    assertEquals(model.keys, []);

    await model.isWithinReach();
    let found: number | null = null;
    const tested = test().then((count) => found = count);
    await eventually(() => Promise.resolve(model.keys.includes("key")), "the provider being asked");
    assertEquals(found, null);
    model.answers();
    assertEquals(await tested, 1);
  } finally {
    await world.close();
  }
});
