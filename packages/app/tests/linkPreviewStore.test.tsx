/**
 * @module
 * The window's web page previews (ADR-0433 §10, security review M3): a card the person on this
 * device added reads in `auto`; any other, someone else's, an agent's or one with no stamp, reads
 * only what is kept until the person presses Load preview; a read is asked once a window, a
 * refresh whenever asked; a read that fails or answers nothing never blanks what is shown; and
 * the card offers Load and Refresh as presses of its own, never registered commands.
 */
import "./imagesStandIns.ts";
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { LinkPreviewMode, LinkPreviewView } from "@notorious/protocol/linkPreview";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { LinkPreviewDirectory, previewModeFor } from "../src/linkPreviewStore.ts";
import { LinkCardView, type PreviewAsk } from "../src/blocks/linkCard/card.tsx";

const HREF = "https://example.com/ferries";

/**
 * A directory over a stand-in core: its reads, their modes and answers kept.
 */
function directory(answer: (mode: LinkPreviewMode) => LinkPreviewView | null | Error) {
  const reads: LinkPreviewMode[] = [];
  const revoked: string[] = [];
  let made = 0;
  const previews = new LinkPreviewDirectory({
    read: (_href, mode) => {
      reads.push(mode);
      const given = answer(mode);
      return given instanceof Error ? Promise.reject(given) : Promise.resolve(given);
    },
    address: () => `blob:test/${++made}`,
    revoke: (url) => revoked.push(url),
    changed: () => {},
  });
  return { previews, reads, revoked };
}

/**
 * A kept preview with `title`.
 */
function view(title: string): LinkPreviewView {
  return {
    title,
    description: "Every sailing",
    site: "example.com",
    picture: { type: "image/png", width: 1, height: 1, data: "iVBORw0KGgo=" },
    fetched: 0,
  };
}

/**
 * Lets the stand-in reads settle.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

Deno.test("link preview mode: only the person's own cards fetch on their own (review M3)", () => {
  assertEquals(previewModeFor({ kind: "person", name: "Sam" }, "Sam"), "auto");
  for (
    const [created, person] of [
      [{ kind: "person", name: "Ada" }, "Sam"],
      [{ kind: "agent", name: "Sam" }, "Sam"],
      [undefined, "Sam"],
      [{ kind: "person", name: "Sam" }, undefined],
      [{ kind: "person", name: "" }, ""],
      [{ kind: "person", name: "Sam " }, "Sam"],
      [{ kind: "__proto__", name: "Sam" }, "Sam"],
    ] as const
  ) {
    assertEquals(previewModeFor(created, person), "cached", JSON.stringify([created, person]));
  }
});

Deno.test("link previews store: asked once a window, a refresh whenever asked, never blank", async () => {
  let title = "Ferry times";
  let fail = false;
  const { previews, reads, revoked } = directory(() => fail ? new Error("down") : view(title));
  previews.request(HREF, "auto");
  previews.request(HREF, "auto");
  await settle();
  assertEquals(reads, ["auto"], "one read for two asks");
  assertEquals(previews.get(HREF)?.title, "Ferry times");
  assertEquals(previews.get(HREF)?.picture, "blob:test/1");
  // A refresh reads again and replaces the picture, letting the old address go.
  title = "New times";
  previews.request(HREF, "refresh");
  await settle();
  assertEquals(previews.get(HREF)?.title, "New times");
  assertEquals(revoked, ["blob:test/1"]);
  // A refresh that fails keeps what is shown.
  fail = true;
  previews.request(HREF, "refresh");
  await settle();
  assertEquals(previews.get(HREF)?.title, "New times");
  assertEquals(reads, ["auto", "refresh", "refresh"]);
});

Deno.test("link previews store: a cached read that finds nothing shows nothing, and never fetches", async () => {
  const { previews, reads } = directory((mode) => mode === "cached" ? null : view("Fetched"));
  previews.request(HREF, "cached");
  await settle();
  assertEquals(previews.get(HREF), null);
  assertEquals(reads, ["cached"]);
  // Only the person's press reads in refresh, and then it shows.
  previews.request(HREF, "refresh");
  await settle();
  assertEquals(previews.get(HREF)?.title, "Fetched");
  previews.clear();
  assertEquals(previews.get(HREF), undefined);
});

/**
 * A link card at `href`.
 */
function card(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "c1",
    kind: "linkCard",
    x: 0,
    y: 0,
    w: 322,
    h: 484,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    href: HREF,
    ...fields,
  };
}

Deno.test("link card: a page's own site and description, and Load or Refresh as the card's own presses", () => {
  let pressed = 0;
  const load: PreviewAsk = { kind: "load", run: () => pressed++ };
  const html = renderToStaticMarkup(
    <LinkCardView
      block={card()}
      preview={{ title: "Ferry times", picture: null }}
      page={{ site: "Example Ferries", description: "Every sailing, every day" }}
      ask={load}
    />,
  );
  assertStringIncludes(html, "Example Ferries");
  assertStringIncludes(html, "Every sailing, every day");
  assertStringIncludes(html, 'data-link-ask="load"');
  assertStringIncludes(html, 'aria-label="Load preview"');
  assertEquals(pressed, 0);
  const refresh = renderToStaticMarkup(
    <LinkCardView block={card()} preview={null} ask={{ kind: "refresh", run: () => {} }} />,
  );
  assertStringIncludes(refresh, 'aria-label="Refresh preview"');
  // With nothing to ask, no button; the address stands in for a description.
  const plain = renderToStaticMarkup(<LinkCardView block={card()} preview={null} />);
  assertFalse(plain.includes("data-link-ask"));
  assertStringIncludes(plain, "example.com/ferries");
  // The card's own title wins over the page's; hostile page text is text.
  const own = renderToStaticMarkup(
    <LinkCardView
      block={card({ title: "Our ferries" })}
      preview={{ title: "<img src=x onerror=alert(1)>", picture: null }}
      page={{ site: "<b>x</b>", description: "<script>alert(1)</script>" }}
    />,
  );
  assertStringIncludes(own, "Our ferries");
  assertFalse(own.includes("<script>") || own.includes("<img src=x"));
});

Deno.test("link previews store: hostile: picture data that is not base64 shows no picture, never a crash", async () => {
  const bad: LinkPreviewView = {
    ...view("Ferry times"),
    picture: { type: "image/png", width: 1, height: 1, data: "not base64 <script>" },
  };
  const { previews } = directory(() => bad);
  previews.request(HREF, "auto");
  await settle();
  // The words still show; the picture is none, as for a page that has no picture.
  assertEquals(previews.get(HREF)?.title, "Ferry times");
  assertEquals(previews.get(HREF)?.picture, null);
});
