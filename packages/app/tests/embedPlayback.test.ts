import { messageText } from "../src/boardMessage.ts";
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  CANNOT_PLAY,
  OFFLINE,
  type PlaybackWorld,
  playEmbed,
  stopEmbed,
} from "../src/embedPlayback.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

const VIDEO = "https://youtu.be/dQw4w9WgXcQ";
const OTHER = "https://vimeo.com/76979871";

function world(hrefs: Record<string, string>, online = true) {
  const said: string[] = [];
  const plays: (string | null)[] = [];
  let playing: string | null = null;
  const given: PlaybackWorld = {
    hrefOf: (block) => Object.hasOwn(hrefs, block) ? hrefs[block] : undefined,
    online: () => online,
    playing: () => playing,
    play: (block) => {
      playing = block;
      plays.push(block);
    },
    say: (message) => said.push(messageText(message)),
  };
  return { given, said, plays, playing: () => playing };
}

Deno.test("embed playback: a card of a listed provider plays, and a second card replaces the first", () => {
  const { given, plays, playing } = world({ a: VIDEO, b: OTHER });
  assertEquals(playEmbed(given, "a"), true);
  assertEquals(playing(), "a");
  assertEquals(playEmbed(given, "b"), true);
  assertEquals(playing(), "b");
  // Exactly one card plays at a time.
  assertEquals(plays, ["a", "b"]);
});

Deno.test("embed playback: playing the card that plays changes nothing", () => {
  const { given, plays } = world({ a: VIDEO });
  playEmbed(given, "a");
  playEmbed(given, "a");
  assertEquals(plays, ["a"]);
});

Deno.test("embed playback: a card that is not an embed, or not there, says so and plays nothing", () => {
  const { given, said, plays } = world({
    page: "https://example.com/watch?v=dQw4w9WgXcQ",
    look: "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
    mail: "mailto:a@example.com",
  });
  for (const block of ["page", "look", "mail", "missing", "", ...PROTOTYPE_WORDS]) {
    assertEquals(playEmbed(given, block), false, block);
  }
  assertEquals(plays, []);
  assertEquals(said.every((message) => message === CANNOT_PLAY), true);
  assertEquals(said.length, 5 + PROTOTYPE_WORDS.length);
});

Deno.test("embed playback: offline, the card does not play and the person is told", () => {
  const { given, said, plays } = world({ a: VIDEO }, false);
  assertEquals(playEmbed(given, "a"), false);
  assertEquals(said, [OFFLINE]);
  assertEquals(plays, []);
});

Deno.test("embed playback: the page commands route to the board with their input read", () => {
  const recording = recordingPort({});
  const commands = new PageCommands(recording.port);
  commands.run("app.embed.activate", { block: "v1" });
  commands.run("app.embed.deactivate", {});
  assertEquals(recording.log.slice(-2), ["play v1", "stop playing"]);
  // Input that is not one block id is refused by the schema, never played.
  const before = recording.log.length;
  for (const bad of [{}, { block: "" }, { block: "a b" }, { block: "x".repeat(65) }, null]) {
    assertThrows(() => commands.run("app.embed.activate", bad));
  }
  assertEquals(recording.log.length, before);
});

Deno.test("embed playback: stopping puts the player away once", () => {
  const { given, playing } = world({ a: VIDEO });
  assertEquals(stopEmbed(given), false);
  playEmbed(given, "a");
  assertEquals(stopEmbed(given), true);
  assertEquals(playing(), null);
  assertEquals(stopEmbed(given), false);
});
