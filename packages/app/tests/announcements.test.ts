/**
 * @module
 * What a plugin asks the board's live region to say (#1907): each ask is numbered, so the same
 * words said twice are heard twice, and the announcer paces them as one kind of its own. Hostile:
 * empty text and markup are carried as text, never run.
 */
import { assertEquals } from "@std/assert";
import { Announcer } from "../src/boardAnnouncer.ts";
import { useAnnouncementStore } from "../src/announcementStore.ts";

Deno.test("announce: each ask is numbered, and the same words twice are two asks", () => {
  const before = useAnnouncementStore.getState().announcement?.count ?? 0;
  useAnnouncementStore.getState().announce("Comment 1 of 3 by Ben");
  useAnnouncementStore.getState().announce("Comment 1 of 3 by Ben");
  const now = useAnnouncementStore.getState().announcement;
  assertEquals(now?.text, "Comment 1 of 3 by Ben");
  assertEquals(now?.count, before + 2);
});

Deno.test("announce: script-shaped words are text and the plugin kind is paced like the rest", () => {
  const said: string[] = [];
  let time = 0;
  const announcer = new Announcer((text) => void said.push(text), {
    now: () => time,
    later: (run) => {
      run();
      return () => {};
    },
  });
  announcer.say("plugin", "<img src=x onerror=alert(1)>");
  announcer.say("plugin", "");
  time = 1000;
  announcer.say("plugin", "Comment 2 of 3 by Ana");
  assertEquals(said, ["<img src=x onerror=alert(1)>", "Comment 2 of 3 by Ana"]);
});
