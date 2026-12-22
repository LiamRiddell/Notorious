/**
 * @module
 * The test kit's edit link is whole and inert: every method is there and does nothing, a test
 * replaces only the ones it listens to, and the session it carries is a real one.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { fakeEditLink, fakeEditSession } from "./fakeEditing.ts";

Deno.test("fake edit link: every method is there, does nothing and answers false", () => {
  const link = fakeEditLink();
  assertEquals(link.initial("text"), "");
  assertEquals([link.undo(), link.redo(), link.move("text", "next")], [false, false, false]);
  link.leave("escape");
  link.refuse("too long");
  assertEquals(link.session, fakeEditSession());
});

Deno.test("fake edit link: a method given replaces only that one", () => {
  const refused: string[] = [];
  const link = fakeEditLink({ refuse: (message) => void refused.push(message) });
  link.refuse("half a character");
  assertEquals(refused, ["half a character"]);
  assertEquals(link.undo(), false);
  const session = fakeEditSession({ kind: "frame", field: "title" });
  assertEquals(fakeEditLink({}, session).session.kind, "frame");
});

Deno.test("fake edit link: hostile: prototype words as an edit's id or kind change nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const session = fakeEditSession({ id: word, kind: word });
      assertEquals([session.id, session.kind], [word, word]);
      assert(Object.hasOwn(fakeEditLink({}, session), "session"));
    }
  });
});
