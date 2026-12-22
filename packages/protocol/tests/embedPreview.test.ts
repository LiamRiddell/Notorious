import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  EMBED_PREVIEW,
  EMBED_PREVIEW_SOURCES,
  embedPreviewHosts,
  embedPreviewRequest,
  isEmbedId,
  MAX_EMBED_TITLE,
  plainPreviewText,
  readOembed,
  readPictureAddress,
} from "../src/embedPreview.ts";
import { check } from "@notorious/validation";

const YOUTUBE_ID = "dQw4w9WgXcQ";
const LOOM_ID = "0123456789ABCDEF0123456789abcdef";

Deno.test("embed previews: the oEmbed address is built from the provider and an exact id", () => {
  assertEquals(
    embedPreviewRequest("youtube", YOUTUBE_ID),
    "https://www.youtube.com/oembed?format=json&url=" +
      "https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ",
  );
  assertEquals(
    embedPreviewRequest("vimeo", "76979871"),
    "https://vimeo.com/api/oembed.json?width=640&url=https%3A%2F%2Fvimeo.com%2F76979871",
  );
  assertEquals(
    embedPreviewRequest("loom", LOOM_ID),
    "https://www.loom.com/v1/oembed?url=" +
      "https%3A%2F%2Fwww.loom.com%2Fshare%2F0123456789abcdef0123456789abcdef",
  );
});

Deno.test("embed previews: every address built is on the provider's one oEmbed host", () => {
  const ids = { youtube: YOUTUBE_ID, vimeo: "1", loom: LOOM_ID } as const;
  for (const provider of ["youtube", "vimeo", "loom"] as const) {
    const request = embedPreviewRequest(provider, ids[provider]);
    assert(request !== undefined);
    const url = new URL(request);
    assertEquals(url.protocol, "https:");
    assertEquals(url.hostname, EMBED_PREVIEW_SOURCES[provider].api);
    assertEquals(url.port, "");
    assertEquals(url.username, "");
    assertEquals(embedPreviewHosts(provider)[0], url.hostname);
  }
});

Deno.test("embed previews: an id or a provider of the wrong shape asks for nothing", () => {
  const hostile = [
    "",
    "short",
    "dQw4w9WgXc/",
    "dQw4w9WgXcQ&url=https://evil.example",
    "dQw4w9WgXcQ#x",
    "../../etc/passwd",
    "dQw4w9WgXcQ\n",
    "dQw4w9WgXcQ ",
    "𝒹Qw4w9WgXcQ",
    // A prototype name that happens to have the shape of an id is only ever text in an address.
    ...PROTOTYPE_WORDS.filter((word) => word.length !== 11),
    ...TEXT_EDGES,
  ];
  for (const id of hostile) {
    assertEquals(embedPreviewRequest("youtube", id), undefined, JSON.stringify(id));
  }
  assertEquals(embedPreviewRequest("vimeo", "12/../../x"), undefined);
  assertEquals(embedPreviewRequest("vimeo", "1234567890123"), undefined);
  assertEquals(embedPreviewRequest("loom", "0123"), undefined);
  assertEquals(embedPreviewRequest("loom", `${LOOM_ID}0`), undefined);
  for (const provider of [...PROTOTYPE_WORDS, "vimeo.com", "https://evil.example", 7, null]) {
    assertEquals(embedPreviewRequest(provider, YOUTUBE_ID), undefined);
    assertEquals(isEmbedId(provider, YOUTUBE_ID), false);
  }
  assertEquals(embedPreviewRequest("youtube", 12345678901), undefined);
  assertEquals(embedPreviewRequest("youtube", undefined), undefined);
});

Deno.test("embed previews: titles are plain text, tidied and cut", () => {
  assertEquals(plainPreviewText("  Never   gonna\tgive\nyou up  "), "Never gonna give you up");
  assertEquals(plainPreviewText("a\u202eb\u200bc\u2066d\ufeffe"), "abcde");
  assertEquals(plainPreviewText("a\u0000b\u0007c\u007fd\u0085e"), "a b c d e");
  assertEquals(plainPreviewText("a\u2028b\u2029c"), "abc");
  assertEquals(plainPreviewText("x".repeat(500)).length, MAX_EMBED_TITLE);
  // A cut never splits a character made of two code units.
  const cut = plainPreviewText("\u{1F600}".repeat(300));
  assertEquals(Array.from(cut).length, MAX_EMBED_TITLE);
  assert(cut.isWellFormed());
  assertEquals(plainPreviewText("a\ud800b"), "a\ufffdb");
});

Deno.test("embed previews: script-shaped titles stay text and are never altered into markup", () => {
  const shaped = [
    `<script>alert(1)</script>`,
    `<img src=x onerror=alert(1)>`,
    `"><svg onload=alert(1)>`,
    `javascript:alert(1)`,
    `{{constructor.constructor('alert(1)')()}}`,
    "${alert(1)}",
  ];
  for (const title of shaped) assertEquals(plainPreviewText(title), title);
  const read = readOembed("youtube", { title: shaped[0] });
  assertEquals(read?.title, shaped[0]);
});

Deno.test("embed previews: anything that is not text reads as no title", () => {
  for (const value of [undefined, null, 5, true, {}, [], ["a"], () => "a", Symbol("a")]) {
    assertEquals(plainPreviewText(value), "");
  }
  assertEquals(plainPreviewText("x".repeat(10_000)), "");
  assertEquals(plainPreviewText(""), "");
  assertEquals(plainPreviewText("\u200b\u200c"), "");
});

Deno.test("embed previews: a thumbnail must be on the provider's own picture host", () => {
  const good: Array<[Parameters<typeof readPictureAddress>[0], string]> = [
    ["youtube", "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"],
    ["vimeo", "https://i.vimeocdn.com/video/1234_640.jpg?mw=640&q=70"],
    ["loom", "https://cdn.loom.com/sessions/thumbnails/abc-00001.gif"],
    ["youtube", "  https://I.YTIMG.COM/vi/x/hq.jpg  "],
  ];
  for (const [provider, address] of good) {
    const read = readPictureAddress(provider, address);
    assert(read !== undefined, address);
    assert(read.startsWith("https://"));
  }
});

Deno.test("embed previews: a thumbnail on another host, port or scheme is refused", () => {
  const bad = [
    "http://i.ytimg.com/vi/x/hq.jpg",
    "https://i.ytimg.com.evil.example/vi/x/hq.jpg",
    "https://evil.example/i.ytimg.com/vi/x/hq.jpg",
    "https://i.ytimg.com@evil.example/x.jpg",
    "https://evil.example@i.ytimg.com/x.jpg",
    "https://user:pass@i.ytimg.com/x.jpg",
    "https://i.ytimg.com:8443/x.jpg",
    "https://i.ytimg.com:443.evil.example/x.jpg",
    "https://i.ytimg.com./x.jpg",
    "https://ii.ytimg.com/x.jpg",
    "https://xi.ytimg.com/x.jpg",
    "https://i.ytimg.co/x.jpg",
    "https://i.ytimg.com%2eevil.example/x.jpg",
    "https://\u0456.ytimg.com/x.jpg",
    "https://127.0.0.1/x.jpg",
    "https://localhost/x.jpg",
    "https://[::1]/x.jpg",
    "https://[::ffff:127.0.0.1]/x.jpg",
    "https://169.254.169.254/latest/meta-data",
    "https://2130706433/x.jpg",
    "https://0x7f.1/x.jpg",
    "https://10.0.0.1/x.jpg",
    "https://192.168.1.1/x.jpg",
    "https://metadata.google.internal/x.jpg",
    "//i.ytimg.com/x.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "file:///C:/Windows/win.ini",
    "blob:https://i.ytimg.com/x",
    "https://i.ytimg.com/ x.jpg",
    "https://i.ytimg.com/x\n.jpg",
    "https://i.ytimg.com/\u202ex.jpg",
    "",
    `https://i.ytimg.com/${"a".repeat(600)}`,
  ];
  for (const address of bad) {
    assertEquals(readPictureAddress("youtube", address), undefined, address.slice(0, 80));
  }
  // Another provider's picture host is no picture host for this provider.
  assertEquals(readPictureAddress("youtube", "https://i.vimeocdn.com/video/1.jpg"), undefined);
  assertEquals(readPictureAddress("vimeo", "https://cdn.loom.com/x.gif"), undefined);
  assertEquals(readPictureAddress("loom", "https://i.ytimg.com/vi/x/hq.jpg"), undefined);
});

Deno.test("embed previews: a thumbnail that is not text is refused", () => {
  for (const value of [undefined, null, 5, {}, [], ["https://i.ytimg.com/x.jpg"], true]) {
    assertEquals(readPictureAddress("youtube", value), undefined);
  }
});

Deno.test("embed previews: an answer reads as a title and a picture, each on its own", () => {
  const picture = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
  assertEquals(readOembed("youtube", { title: "A video", thumbnail_url: picture }), {
    title: "A video",
    picture,
  });
  // A thumbnail on a foreign host is dropped; the title stays.
  assertEquals(
    readOembed("youtube", { title: "A video", thumbnail_url: "https://evil.example/x.jpg" }),
    { title: "A video", picture: undefined },
  );
  // A picture alone is enough.
  assertEquals(readOembed("youtube", { thumbnail_url: picture }), { title: "", picture });
  // Nothing usable is no preview.
  assertEquals(
    readOembed("youtube", { title: "  ", thumbnail_url: "http://i.ytimg.com/x" }),
    undefined,
  );
  assertEquals(readOembed("youtube", {}), undefined);
});

Deno.test("embed previews: an answer that is not an object, or only inherits its fields, is no preview", () => {
  for (const body of [undefined, null, "text", 5, true, [], [{ title: "x" }], () => 1]) {
    assertEquals(readOembed("youtube", body), undefined);
  }
  // Fields reached through the prototype are not the answer's own.
  const inherited = Object.create({
    title: "inherited",
    thumbnail_url: "https://i.ytimg.com/x.jpg",
  });
  assertEquals(readOembed("youtube", inherited), undefined);
  assertEquals(readOembed("youtube", JSON.parse(`{"__proto__":{"title":"x"}}`)), undefined);
  assertEquals(readOembed("youtube", { title: { toString: () => "x" } }), undefined);
  assertEquals(
    readOembed("youtube", { title: ["a"], thumbnail_url: ["https://i.ytimg.com/x"] }),
    undefined,
  );
});

Deno.test("embed previews: the view the core answers is checked again by the page", () => {
  // The page checks the core answer with the same schema; each case below breaks one rule.
  const view = { provider: "youtube", title: "A video", picture: null };
  assert(check(EMBED_PREVIEW, view).ok);
  assert(
    check(EMBED_PREVIEW, {
      ...view,
      picture: {
        type: "image/jpeg",
        width: 480,
        height: 360,
        data: "AAAA",
      },
    }).ok,
  );
  const refused = [
    { ...view, provider: "evil" },
    { ...view, title: "x".repeat(MAX_EMBED_TITLE + 1) },
    { ...view, picture: { type: "image/svg+xml", width: 1, height: 1, data: "AAAA" } },
    { ...view, picture: { type: "image/png", width: 0, height: 1, data: "AAAA" } },
    { ...view, picture: { type: "image/png", width: 1, height: 1, data: "not base64!" } },
    { ...view, picture: { type: "image/png", width: 1, height: 1, data: "AAA" } },
    { ...view, picture: { type: "image/png", width: 5000, height: 1, data: "AAAA" } },
    { ...view, picture: { type: "image/png", width: 1, height: 1, data: "A".repeat(800_000) } },
    { ...view, picture: "https://evil.example/x.png" },
    { ...view, title: 5 },
    { provider: "youtube", picture: null },
  ];
  for (const bad of refused) {
    assertEquals(check(EMBED_PREVIEW, bad).ok, false, JSON.stringify(bad).slice(0, 60));
  }
});
