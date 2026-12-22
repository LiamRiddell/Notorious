/**
 * @module
 * The link card's view (#181, ADR-0120): a double click and Enter follow its link through
 * `app.link.follow`; Open link acts on one card; its toolbar is Open link, its fill, its alignment,
 * Link to and Lock; and its card is the kit's LinkCard drawn inert, showing its name and address as
 * text in both themes. Hostile: script-shaped titles and addresses never become markup or a live
 * link the page could follow.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  LinkCardBody,
  linkCardDescription,
  LinkCardView,
  siteLetter,
} from "../src/blocks/linkCard/card.tsx";
import { previewState } from "../src/blocks/shared/embedPreview.ts";
import { ComposedToolbar, headerHoldsToolbar } from "../src/composedToolbar.ts";
import { cardPlacement } from "../src/cardPlacement.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import {
  activateCall,
  followCall,
  LINK_CARD_VIEW,
  OPEN_LINK_SECTION,
  PLAY_SECTION,
  VIEW_CHOICES,
  viewState,
} from "../src/blocks/linkCard/view.ts";

/**
 * A link card to example.com, with `fields` over it.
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
    href: "https://example.com/plan",
    ...fields,
  };
}

Deno.test("link card view: a double click and Enter zoom to the card, as the reference whiteboard's do", () => {
  assertEquals(LINK_CARD_VIEW.kind, "linkCard");
  assertEquals(LINK_CARD_VIEW.tool, null);
  // Its name edits in place on the header, and nothing but the title.
  assertEquals(LINK_CARD_VIEW.editing?.fields, ["title"]);
  assertEquals(LINK_CARD_VIEW.opens?.(card()), { command: "app.view.fit_selection", input: {} });
  // Never the page: opening stays on the open button, Open link and the menu.
  for (const href of ["https://example.com/plan", "mailto:a@example.com", "javascript:alert(1)"]) {
    assertEquals(LINK_CARD_VIEW.opens?.(card({ href }))?.command, "app.view.fit_selection", href);
  }
  assertEquals(activateCall({ ...card(), href: undefined }).command, "app.view.fit_selection");
  assertEquals(followCall(card({ id: "x" })).input, { block: "x" });
});

Deno.test("link card view: Open link acts on one card, and the toolbar in its order", () => {
  const control = OPEN_LINK_SECTION.controls[0];
  assert(control !== undefined && "command" in control.action);
  const action = control.action;
  assertEquals(action.command, "app.link.follow");
  assertEquals(action.inputs({ blocks: [card()] }), [{ block: "c1" }]);
  assertEquals(action.inputs({ blocks: [card(), card({ id: "c2" })] }), []);
  assertEquals(control.enabled({ blocks: [card()] }), true);
  assertEquals(control.enabled({ blocks: [] }), { reason: "Select one link card" });
  const ids = LINK_CARD_VIEW.toolbar.map((section) => section.id);
  assertEquals(ids[0], "open-link");
  assert(ids.includes("link-to"));
  assertEquals(ids.slice(-2), ["lock", "unlock"]);
});

Deno.test("link card view: an embed plays on Enter and a double click, Open link still opens the page (#182)", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ", style: { linkView: "embed" } });
  assertEquals(LINK_CARD_VIEW.opens?.(video), {
    command: "app.embed.activate",
    input: { block: "c1" },
  });
  // A video shown as a plain card zooms, as any card does; Play and Open link play and open it.
  assertEquals(
    LINK_CARD_VIEW.opens?.(card({ href: "https://youtu.be/dQw4w9WgXcQ" }))?.command,
    "app.view.fit_selection",
  );
  // Look-alike hosts and other providers' pages are followed as pages, never played.
  for (
    const href of [
      "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
      "https://example.com/watch?v=dQw4w9WgXcQ",
      "http://youtu.be/dQw4w9WgXcQ",
      "mailto:a@example.com",
    ]
  ) {
    assertEquals(followCall(card({ href })).command, "app.link.follow", href);
  }
  const unaddressed: SceneBlock = { ...card(), href: undefined };
  assertEquals(followCall(unaddressed).command, "app.link.follow");
});

Deno.test("link card view: Play acts on one video card and says why it cannot otherwise (#182)", () => {
  const control = PLAY_SECTION.controls[0];
  assert(control !== undefined && "command" in control.action);
  const video = card({ href: "https://vimeo.com/76979871" });
  assertEquals(control.action.command, "app.embed.activate");
  assertEquals(control.action.inputs({ blocks: [video] }), [{ block: "c1" }]);
  assertEquals(control.enabled({ blocks: [video] }), true);
  const reason = { reason: "Select one YouTube, Vimeo or Loom link card" };
  assertEquals(control.enabled({ blocks: [card()] }), reason);
  assertEquals(control.enabled({ blocks: [] }), reason);
  assertEquals(control.enabled({ blocks: [video, card({ id: "c2", href: video.href })] }), reason);
  // Open link is still the first control, and Play sits beside it.
  const ids = LINK_CARD_VIEW.toolbar.map((section) => section.id);
  assertEquals(ids.slice(0, 2), ["open-link", "play-video"]);
});

Deno.test("link card card: the reference whiteboard's card, its site row, title, description and open button", () => {
  for (const theme of ["light", "dark"]) {
    const titled = renderToStaticMarkup(
      <div data-theme={theme}>
        <LinkCardBody block={card({ title: "Ferry times", h: 258 })} results={[]} />
      </div>,
    );
    assertFalse(titled.includes("inert"), "the open button takes the pointer");
    assertStringIncludes(titled, "Ferry times");
    assertStringIncludes(titled, "example.com/plan");
    for (const part of ["data-link-site", "data-link-title", "data-link-description"]) {
      assertStringIncludes(titled, part);
    }
    assertStringIncludes(titled, 'data-link-open=""');
    assertStringIncludes(titled, 'aria-label="Open link"');
    // Its own width and 258 tall with no picture, at the kit's radius and edge, no shadow, no picture slot.
    assertStringIncludes(titled, "width:322px");
    assertStringIncludes(titled, "height:258px");
    assertStringIncludes(titled, "border-radius:var(--radius-md)");
    assertStringIncludes(titled, "border:var(--stroke-hairline) solid var(--border)");
    assertStringIncludes(titled, "box-shadow:none");
    assertFalse(titled.includes("data-link-picture"), "no placeholder without a picture");
    const untitled = renderToStaticMarkup(<LinkCardBody block={card()} results={[]} />);
    assertStringIncludes(untitled, 'aria-label="example.com"');
  }
});

Deno.test("hostile: a script-shaped title or address never becomes markup", () => {
  const html = renderToStaticMarkup(
    <LinkCardBody
      block={card({ title: "<script>alert(1)</script>", href: "javascript:alert(1)" })}
      results={[]}
    />,
  );
  assertFalse(html.includes("<script>"));
  assertFalse(html.includes('href="javascript:'));
  // Odd sizes draw at no size rather than throwing.
  for (const side of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    renderToStaticMarkup(<LinkCardBody block={card({ w: side, h: side })} results={[]} />);
  }
});

Deno.test("link card card: a video's title and thumbnail show in both themes, from a blob address and as text (#182)", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ" });
  const preview = { title: "Never gonna give you up", picture: "blob:test/1" };
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <LinkCardView block={video} preview={preview} />
      </div>,
    );
    assertStringIncludes(html, "Never gonna give you up");
    assertStringIncludes(html, 'src="blob:test/1"');
    assertStringIncludes(html, "data-link-preview");
    assertStringIncludes(html, 'aria-label="Never gonna give you up"');
  }
});

Deno.test("link card card: the card's own title wins over the provider's, and no preview is the plain card", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ", title: "Our kickoff" });
  const own = renderToStaticMarkup(
    <LinkCardView block={video} preview={{ title: "Provider title", picture: null }} />,
  );
  assertStringIncludes(own, "Our kickoff");
  assertFalse(own.includes("Provider title"));
  const plain = renderToStaticMarkup(<LinkCardView block={card()} preview={null} />);
  assertStringIncludes(plain, 'aria-label="example.com"');
  assertFalse(plain.includes("data-link-preview"));
  assertFalse(plain.includes("<img"));
  // A preview with a title and no picture names the card without an image.
  const titled = renderToStaticMarkup(
    <LinkCardView block={card()} preview={{ title: "A talk", picture: null }} />,
  );
  assertStringIncludes(titled, 'aria-label="A talk"');
  assertFalse(titled.includes("data-link-preview"));
  // A preview with no title and a picture keeps the card's name.
  const pictured = renderToStaticMarkup(
    <LinkCardView block={card()} preview={{ title: "", picture: "blob:test/2" }} />,
  );
  assertStringIncludes(pictured, 'aria-label="example.com"');
  assertStringIncludes(pictured, 'src="blob:test/2"');
});

Deno.test("hostile: a provider's script-shaped title is text, and a picture is never a remote or script address", () => {
  const html = renderToStaticMarkup(
    <LinkCardView
      block={card({ href: "https://youtu.be/dQw4w9WgXcQ" })}
      preview={{ title: "<img src=x onerror=alert(1)><script>alert(1)</script>", picture: null }}
    />,
  );
  assertFalse(html.includes("<script>"));
  assertFalse(html.includes("<img src=x"));
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt;");
  // The kit draws a script or a non-image address as the plain card (its own rule).
  for (const picture of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>"]) {
    const drawn = renderToStaticMarkup(
      <LinkCardView block={card()} preview={{ title: "", picture }} />,
    );
    assertFalse(drawn.includes("javascript:"));
    assertFalse(drawn.includes("<script>"));
  }
});

Deno.test("link card card: with no preview held and Link previews off, a video link is the plain card", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ" });
  const html = renderToStaticMarkup(<LinkCardBody block={video} results={[]} />);
  assertStringIncludes(html, 'aria-label="youtu.be"');
  assertFalse(html.includes("data-link-preview"));
});

Deno.test("link card view: View as shows a video as a card or an embed through board.link.convert (#182)", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ" });
  const embed = card({ id: "c2", href: video.href, style: { linkView: "embed" } });
  // The state names the view every selected card has, mixed when they differ.
  assertEquals(viewState({ blocks: [video] }), "card");
  assertEquals(viewState({ blocks: [embed] }), "embed");
  assertEquals(viewState({ blocks: [video, embed] }), "mixed");
  assertEquals(viewState({ blocks: [] }), undefined);
  // A stored embed on a page is only a card.
  assertEquals(viewState({ blocks: [card({ style: { linkView: "embed" } })] }), "card");
  const [cardChoice, embedChoice] = VIEW_CHOICES;
  assert(cardChoice !== undefined && embedChoice !== undefined);
  assertEquals([cardChoice.id, embedChoice.id], ["card", "embed"]);
  assertEquals(embedChoice.command, "board.link.convert");
  assertEquals(embedChoice.inputs({ blocks: [video, embed] }), [{
    ids: ["c1", "c2"],
    view: "embed",
  }]);
  assertEquals(cardChoice.inputs({ blocks: [video] }), [{ ids: ["c1"], view: "card" }]);
  assertEquals(embedChoice.inputs({ blocks: [] }), []);
  // Embed is offered for videos only; Card for any.
  assertEquals(embedChoice.enabled?.({ blocks: [video, embed] }), true);
  const why = { reason: "Only a YouTube, Vimeo or Loom link can be an embed" };
  assertEquals(embedChoice.enabled?.({ blocks: [video, card()] }), why);
  assertEquals(cardChoice.enabled, undefined);
  const ids = LINK_CARD_VIEW.toolbar.map((section) => section.id);
  assertEquals(ids.slice(0, 3), ["open-link", "play-video", "link-view"]);
});

Deno.test("link card card: an embed is 16:9 at its width with a glyph, a name and the provider, as text (#182)", () => {
  const embed = card({
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    style: { linkView: "embed" },
    w: 480,
    h: 80,
    title: "A talk",
  });
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <LinkCardView block={embed} preview={null} />
      </div>,
    );
    assertStringIncludes(html, 'data-link-view="embed"');
    assertStringIncludes(html, "height:270px");
    assertStringIncludes(html, "width:480px");
    assertStringIncludes(html, "data-play-glyph");
    // The triangle is the icon table's `play`, drawn by the kit's icon, not a hand-made path (#2343).
    assertFalse(html.includes("<circle"));
    assertStringIncludes(html, "<svg");
    assertStringIncludes(html, 'aria-hidden="true"');
    assertStringIncludes(html, "A talk");
    assertStringIncludes(html, "YouTube");
    assertStringIncludes(html, "inert");
    assertFalse(html.includes("<img"));
  }
  // The thumbnail fills the card from a blob address; a title from the provider is text.
  const pictured = renderToStaticMarkup(
    <LinkCardView
      block={{ ...embed, title: "" }}
      preview={{ title: "<b>Talk</b>", picture: "blob:test/3" }}
    />,
  );
  assertStringIncludes(pictured, 'src="blob:test/3"');
  assertStringIncludes(pictured, "&lt;b&gt;Talk&lt;/b&gt;");
  assertFalse(pictured.includes("<b>"));
  // A stored embed on a page, or a video stored as a card, is the plain card with no glyph.
  for (
    const plain of [
      { ...embed, href: "https://example.com/plan" },
      { ...embed, style: NO_STYLE },
    ]
  ) {
    const html = renderToStaticMarkup(<LinkCardView block={plain} preview={null} />);
    assertFalse(html.includes("data-play-glyph"));
    assertStringIncludes(html, 'data-link-view="card"');
  }
  // Odd sizes draw a card, never throw or draw an empty height.
  for (const side of [Number.NaN, -1, 0, Number.POSITIVE_INFINITY]) {
    renderToStaticMarkup(<LinkCardView block={{ ...embed, w: side }} preview={null} />);
  }
});

Deno.test("hostile: an embed's picture is only ever a blob or an image data address", () => {
  const embed = card({
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    style: { linkView: "embed" },
  });
  for (
    const picture of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://example.com/pixel.png",
      "//example.com/pixel.png",
      "file:///C:/secret.png",
      'blob:x" onerror="alert(1)',
    ]
  ) {
    const html = renderToStaticMarkup(
      <LinkCardView block={embed} preview={{ title: "", picture }} />,
    );
    assertFalse(html.includes("<img"), picture);
    assertFalse(html.includes("javascript:"), picture);
    assertFalse(html.includes("<script>"), picture);
  }
  const data = renderToStaticMarkup(
    <LinkCardView block={embed} preview={{ title: "", picture: "data:image/png;base64,AAAA" }} />,
  );
  assertStringIncludes(data, "<img");
});

Deno.test("link card card: a picture's place is a skeleton in its final size, then the picture", () => {
  const video = card({ href: "https://youtu.be/dQw4w9WgXcQ" });
  const loading = renderToStaticMarkup(<LinkCardView block={video} preview="loading" />);
  // While the core reads the picture the card is already its final 484, the place a skeleton.
  assertStringIncludes(loading, 'data-link-picture="loading"');
  assertStringIncludes(loading, "height:484px");
  assertStringIncludes(loading, "background:var(--skeleton)");
  assertFalse(loading.includes("<img"));
  const ready = renderToStaticMarkup(
    <LinkCardView block={video} preview={{ title: "A talk", picture: "blob:test/9" }} />,
  );
  assertStringIncludes(ready, 'data-link-picture="ready"');
  assertStringIncludes(ready, "height:484px");
  assertStringIncludes(ready, 'src="blob:test/9"');
  assertStringIncludes(ready, "aspect-ratio:300 / 225");
  // A picture that is no blob or data image is never fetched: the card has no picture at all.
  for (const picture of ["https://evil.example/x.png", "javascript:alert(1)", "file:///c:/x"]) {
    const html = renderToStaticMarkup(
      <LinkCardView block={video} preview={{ title: "", picture }} />,
    );
    assertFalse(html.includes("<img"), picture);
    assertFalse(html.includes("data-link-picture"), picture);
    assertStringIncludes(html, "height:484px", picture);
  }
  // A card resized taller keeps its own height.
  const tall = renderToStaticMarkup(<LinkCardView block={card({ h: 600 })} preview={null} />);
  assertStringIncludes(tall, "height:600px");
});

Deno.test("link card card: the description and the site letter are plain text from the address", () => {
  assertEquals(linkCardDescription("https://example.com/plan/"), "example.com/plan");
  assertEquals(linkCardDescription("mailto:a@example.com"), "a@example.com");
  assertEquals(linkCardDescription(undefined), "");
  assertEquals(siteLetter("www.github.com"), "G");
  assertEquals(siteLetter(""), "");
  assertEquals(siteLetter("ёлка.рф"), "Ё");
  assertEquals(siteLetter("😀.example"), "😀");
  const html = renderToStaticMarkup(
    <LinkCardView
      block={card({ title: "", href: "https://example.com/<img src=x onerror=alert(1)>" })}
      preview={null}
    />,
  );
  assertFalse(html.includes("<img src=x"));
});

Deno.test("link card preview: loading only while previews are on for a listed video not yet read", () => {
  const video = "https://youtu.be/dQw4w9WgXcQ";
  const shown = { title: "A talk", picture: null };
  assertEquals(previewState(true, video, undefined), "loading");
  assertEquals(previewState(true, video, null), null);
  assertEquals(previewState(true, video, shown), shown);
  assertEquals(previewState(false, video, undefined), null, "previews off: never a skeleton");
  for (const href of ["https://example.com/", "javascript:alert(1)", 7, undefined, "__proto__"]) {
    assertEquals(previewState(true, href, undefined), null, String(href));
  }
});

Deno.test("link card card: a card saved before keeps its stored size, its text inside it", () => {
  // A board saved before the reference whiteboard's card: 320 by 80, never grown, so it overlaps
  // nothing below it.
  const old = card({ w: 320, h: 80, href: "https://youtu.be/dQw4w9WgXcQ", title: "Kickoff" });
  for (const preview of [null, "loading" as const, { title: "", picture: "blob:test/2" }]) {
    const html = renderToStaticMarkup(<LinkCardView block={old} preview={preview} />);
    assertStringIncludes(html, "width:320px;height:80px");
    // No room for a picture: the text alone, clipped by the card; the board draws its header.
    assertFalse(html.includes("data-link-picture"));
    assertStringIncludes(html, "overflow:hidden");
    assertFalse(html.includes("data-link-header"), "the shared header is the board's");
    assertStringIncludes(html, "Kickoff");
  }
});

Deno.test("link card header: the shared header holds the toolbar, so no floating bar for one card", () => {
  const video = card({ id: "v", href: "https://youtu.be/dQw4w9WgXcQ" });
  // A link card selected alone shows no floating toolbar; two, another kind or a mix keep it.
  assertEquals(headerHoldsToolbar([{ kind: "linkCard", blocks: [video] }]), true);
  assertEquals(headerHoldsToolbar([{ kind: "linkCard", blocks: [video, card()] }]), false);
  assertEquals(headerHoldsToolbar([{ kind: "note", blocks: [video] }]), false);
  assertEquals(
    headerHoldsToolbar([{ kind: "linkCard", blocks: [video] }, { kind: "note", blocks: [video] }]),
    false,
  );
  assertEquals(headerHoldsToolbar([]), false);
  assertEquals(headerHoldsToolbar([{ kind: "__proto__", blocks: [video] }]), false);
  // A script-shaped name in the header is text.
  const html = renderToStaticMarkup(
    <LinkCardView block={card({ title: "<script>alert(1)</script>" })} preview={null} />,
  );
  assertFalse(html.includes("<script>"));
});

Deno.test("link card header: the floating bar draws nothing at all for one link card, not even More", () => {
  let offers: readonly ToolbarOffer[] = [{ kind: "linkCard", sections: [], blocks: [card()] }];
  let version = 0;
  const source = {
    subscribe: () => () => {},
    snapshot: () => version,
    toolbarOffers: () => offers,
    covers: () => true,
  };
  const toolbar = new ComposedToolbar(source, null, () => undefined);
  assertEquals(toolbar.sections(), []);
  assertEquals(toolbar.headerHolds(), true, "the bar's element is not drawn, so no More");
  // Two cards bring the bar back, with its own sections and More.
  offers = [{ kind: "linkCard", sections: [], blocks: [card(), card({ id: "c2" })] }];
  version++;
  assertEquals(toolbar.headerHolds(), false);
});

Deno.test("link card box: the card's element is the block's own box; the header is the board's", () => {
  // The shared block header is drawn by the board above the block, so the card element starts at
  // the block and is its own size: the selection box and the drawn card agree (parity_17).
  for (const rect of [{ x: 100, y: 200, w: 322, h: 258 }, { x: -50, y: -9, w: 320, h: 80 }]) {
    const drawn = { block: card({ w: rect.w, h: rect.h }), rect };
    const offset = LINK_CARD_VIEW.card.offsetTop;
    assertEquals(offset, 0);
    assertEquals(
      cardPlacement({ ...drawn, results: [], selected: false }, offset),
      `translate(${rect.x}px, ${rect.y}px)`,
    );
    const html = renderToStaticMarkup(<LinkCardView block={drawn.block} preview={null} />);
    assertStringIncludes(html, `width:${rect.w}px;height:${rect.h}px`);
  }
});
