import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  EMBED_ALLOW,
  EMBED_FRAME_ORIGINS,
  EMBED_RATIO,
  EMBED_REFERRER_POLICY,
  EMBED_SANDBOX,
  readEmbed,
} from "../src/embeds.ts";

const YOUTUBE_ID = "dQw4w9WgXcQ";
const LOOM_ID = "0123456789abcdef0123456789abcdef";

Deno.test("embeds: YouTube addresses play through youtube-nocookie.com", () => {
  const addresses = [
    `https://www.youtube.com/watch?v=${YOUTUBE_ID}`,
    `https://youtube.com/watch?v=${YOUTUBE_ID}&list=PL123`,
    `https://m.youtube.com/watch?v=${YOUTUBE_ID}`,
    `https://youtu.be/${YOUTUBE_ID}`,
    `https://youtu.be/${YOUTUBE_ID}/`,
    `https://www.youtube.com/embed/${YOUTUBE_ID}`,
    `https://www.youtube.com/shorts/${YOUTUBE_ID}`,
    `https://www.youtube.com/live/${YOUTUBE_ID}`,
    `https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}`,
    `  https://WWW.YOUTUBE.COM/watch?v=${YOUTUBE_ID}  `,
  ];
  for (const address of addresses) {
    const embed = readEmbed(address);
    assertEquals(embed?.provider, "youtube", address);
    assertEquals(embed?.id, YOUTUBE_ID, address);
    assertEquals(embed?.origin, "https://www.youtube-nocookie.com", address);
    assert(
      embed?.playerUrl.startsWith(`https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}?`),
      address,
    );
  }
});

Deno.test("embeds: a start time is whole seconds and nothing else", () => {
  assert(readEmbed(`https://youtu.be/${YOUTUBE_ID}?t=90`)?.playerUrl.endsWith("&start=90"));
  assert(readEmbed(`https://youtu.be/${YOUTUBE_ID}?t=90s`)?.playerUrl.endsWith("&start=90"));
  for (const bad of ["1m30s", "-5", "9999999", "90&x=1", "<script>", "", "0x10"]) {
    const player = readEmbed(`https://youtu.be/${YOUTUBE_ID}?t=${encodeURIComponent(bad)}`)
      ?.playerUrl;
    assert(player !== undefined && !player.includes("start="), bad);
  }
});

Deno.test("embeds: Vimeo addresses play from player.vimeo.com with tracking off", () => {
  const plain = readEmbed("https://vimeo.com/76979871");
  assertEquals(plain?.provider, "vimeo");
  assertEquals(plain?.playerUrl, "https://player.vimeo.com/video/76979871?autoplay=1&dnt=1");
  const unlisted = readEmbed("https://vimeo.com/76979871/ABCDEF0123");
  assertEquals(
    unlisted?.playerUrl,
    "https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=abcdef0123",
  );
  const player = readEmbed("https://player.vimeo.com/video/76979871?h=abcdef0123");
  assertEquals(player?.playerUrl, unlisted?.playerUrl);
  assertEquals(readEmbed("https://www.vimeo.com/76979871")?.id, "76979871");
});

Deno.test("embeds: Loom shares and embeds play from loom.com/embed", () => {
  for (const kind of ["share", "embed"]) {
    const embed = readEmbed(`https://www.loom.com/${kind}/${LOOM_ID}?sid=abc`);
    assertEquals(embed?.provider, "loom");
    assertEquals(embed?.playerUrl, `https://www.loom.com/embed/${LOOM_ID}?autoplay=1`);
  }
  assertEquals(
    readEmbed(`https://loom.com/share/${LOOM_ID.toUpperCase()}`)?.id,
    LOOM_ID.toUpperCase(),
  );
});

Deno.test("embeds: look-alike hosts, userinfo tricks and ports are no embed", () => {
  // Each address names a listed host somewhere a browser would not go to it, or adds a part
  // `readEmbed` refuses.
  const hostile = [
    `https://youtube.com.evil.example/watch?v=${YOUTUBE_ID}`,
    `https://evil.example/youtube.com/watch?v=${YOUTUBE_ID}`,
    `https://notyoutube.com/watch?v=${YOUTUBE_ID}`,
    `https://youtube.com@evil.example/watch?v=${YOUTUBE_ID}`,
    `https://www.youtube.com@evil.example/embed/${YOUTUBE_ID}`,
    `https://evil.example\\@www.youtube.com/embed/${YOUTUBE_ID}`,
    `https://www.youtube.com:8443/embed/${YOUTUBE_ID}`,
    `https://www.youtube.com.:443/embed/${YOUTUBE_ID}`,
    `https://www.youtube.com./embed/${YOUTUBE_ID}`,
    `https://user:pass@www.youtube.com/embed/${YOUTUBE_ID}`,
    `https://www.yоutube.com/embed/${YOUTUBE_ID}`,
    `https://www.youtube.com​/embed/${YOUTUBE_ID}`,
    `https://youtu.be.evil.example/${YOUTUBE_ID}`,
    `https://vimeo.com.evil.example/76979871`,
    `https://player.vimeo.com.evil.example/video/76979871`,
    `https://evilvimeo.com/76979871`,
    `https://loom.com.evil.example/share/${LOOM_ID}`,
    `https://www.loom.com@evil.example/share/${LOOM_ID}`,
    `https://sub.www.loom.com/share/${LOOM_ID}`,
    `https://www.vimeo.com:444/76979871`,
    `https://1.2.3.4/embed/${YOUTUBE_ID}`,
    `https://localhost/embed/${YOUTUBE_ID}`,
  ];
  for (const address of hostile) assertEquals(readEmbed(address), undefined, address);
});

Deno.test("embeds: other schemes are no embed, and plain http is not upgraded", () => {
  const schemes = [
    `javascript:alert(1)//www.youtube.com/embed/${YOUTUBE_ID}`,
    `javascript://www.youtube.com/%0aalert(1)`,
    `data:text/html,<script>alert(1)</script>`,
    `file:///www.youtube.com/embed/${YOUTUBE_ID}`,
    `blob:https://www.youtube.com/${YOUTUBE_ID}`,
    `mailto:a@youtube.com`,
    `ftp://www.youtube.com/embed/${YOUTUBE_ID}`,
    `//www.youtube.com/embed/${YOUTUBE_ID}`,
    `http://www.youtube.com/embed/${YOUTUBE_ID}`,
    `http://youtu.be/${YOUTUBE_ID}`,
    `notorious://boards/b1/blocks/a`,
  ];
  for (const address of schemes) assertEquals(readEmbed(address), undefined, address);
});

Deno.test("embeds: only known paths with an exact id play", () => {
  // Listed hosts with a path or id of the wrong shape: a channel, a search, a short id, a long one.
  const paths = [
    "https://www.youtube.com/",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/watch?v=short",
    `https://www.youtube.com/watch?v=${YOUTUBE_ID}x`,
    `https://www.youtube.com/watch?v=${YOUTUBE_ID}%00`,
    `https://www.youtube.com/watch?v=%3Cscript%3E123`,
    `https://www.youtube.com/watch/${YOUTUBE_ID}`,
    `https://www.youtube.com/embed/${YOUTUBE_ID}/extra`,
    `https://www.youtube.com/embed//${YOUTUBE_ID}`,
    `https://www.youtube.com/playlist?list=PL12345678901`,
    `https://www.youtube.com/@channel`,
    `https://www.youtube.com/results?search_query=${YOUTUBE_ID}`,
    `https://youtu.be/`,
    `https://youtu.be/${YOUTUBE_ID}/more`,
    "https://vimeo.com/",
    "https://vimeo.com/channels/staffpicks/76979871",
    "https://vimeo.com/abc",
    "https://vimeo.com/1234567890123",
    "https://vimeo.com/76979871/not-a-hash",
    "https://player.vimeo.com/video/76979871?h=zzzzzz",
    "https://player.vimeo.com/76979871",
    `https://www.loom.com/share/${LOOM_ID.slice(1)}`,
    `https://www.loom.com/share/${LOOM_ID}0`,
    `https://www.loom.com/share/${LOOM_ID.replace("0", "g")}`,
    `https://www.loom.com/v/${LOOM_ID}`,
    "https://www.loom.com/",
  ];
  for (const address of paths) assertEquals(readEmbed(address), undefined, address);
});

Deno.test("embeds: the frame's address is built from checked parts and names an allowed origin", () => {
  const embeds = [
    readEmbed(`https://youtu.be/${YOUTUBE_ID}?t=5`),
    readEmbed("https://vimeo.com/76979871/abcdef0123"),
    readEmbed(`https://www.loom.com/share/${LOOM_ID}`),
  ];
  for (const embed of embeds) {
    assert(embed !== undefined);
    assert(EMBED_FRAME_ORIGINS.includes(embed.origin));
    assert(embed.playerUrl.startsWith(`${embed.origin}/`));
    assertEquals(new URL(embed.playerUrl).origin, embed.origin);
    assertEquals(Object.isFrozen(embed), true);
  }
});

Deno.test("embeds: anything that is not text, and hostile text, is no embed", () => {
  const values: unknown[] = [
    undefined,
    null,
    0,
    {},
    [],
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "https://www.youtube.com/watch?v=" + "a".repeat(5_000),
    "x".repeat(10_000),
  ];
  for (const value of values) assertEquals(readEmbed(value), undefined);
});

Deno.test("embeds: the frame is sandboxed without forms, pop-ups, navigation or downloads", () => {
  assertEquals(EMBED_SANDBOX, "allow-scripts allow-same-origin allow-presentation");
  for (const grant of ["forms", "popups", "top-navigation", "downloads", "modals"]) {
    assert(!EMBED_SANDBOX.includes(grant), grant);
  }
  assertEquals(EMBED_ALLOW, "autoplay; fullscreen");
  assertEquals(EMBED_REFERRER_POLICY, "strict-origin-when-cross-origin");
  assertEquals(EMBED_RATIO, 16 / 9);
  assertEquals(EMBED_FRAME_ORIGINS.length, 3);
});
