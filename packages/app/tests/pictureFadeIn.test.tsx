/**
 * @module
 * The fade-in of pictures and players (#160, ADR-0265) in the app: the fade's time, and the embed
 * player's frame clear over a neutral fill until it reports its load, then shown, with its sandbox
 * the same either way. Hostile: a player's label is text. An image's card is the images plugin's
 * (its `tests/imageCard.test.tsx`, ADR-0388).
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PICTURE_FADE_MS } from "@notorious/canvas";
import { EMBED_REFERRER_POLICY, EMBED_SANDBOX } from "@notorious/protocol";
import { EMBED_LOAD_LIMIT_MS, PlayerFrame } from "../src/embedLayer.tsx";

const HOSTILE_LABEL = '"><img src=x onerror=alert(1)>';

Deno.test("picture fade-in: the fade is 160 ms, the canvas's own time from the duration-swap token", () => {
  assertEquals(PICTURE_FADE_MS, 160, "duration-swap");
});

Deno.test("picture fade-in: the player's frame is clear over a neutral fill until it loads", () => {
  const waiting = renderToStaticMarkup(
    <PlayerFrame src="about:blank" label="YouTube: talk" loaded={false} onLoad={() => {}} />,
  );
  assertStringIncludes(waiting, 'data-embed-frame="loading"');
  assertStringIncludes(waiting, "opacity:0");
  assertStringIncludes(waiting, "bg-muted");
  const ready = renderToStaticMarkup(
    <PlayerFrame src="about:blank" label="YouTube: talk" loaded onLoad={() => {}} />,
  );
  assertStringIncludes(ready, 'data-embed-frame="ready"');
  assertStringIncludes(ready, "opacity:1");
  assertStringIncludes(ready, `transition-duration:${PICTURE_FADE_MS}ms`);
});

Deno.test("picture fade-in: the frame is sandboxed the same while it waits and when it shows", () => {
  for (const loaded of [false, true]) {
    const html = renderToStaticMarkup(
      <PlayerFrame src="about:blank" label="x" loaded={loaded} onLoad={() => {}} />,
    );
    assertStringIncludes(html, `sandbox="${EMBED_SANDBOX}"`);
    assertStringIncludes(html, `referrerPolicy="${EMBED_REFERRER_POLICY}"`);
  }
});

Deno.test("picture fade-in: hostile: a label shaped like markup stays text", () => {
  const html = renderToStaticMarkup(
    <PlayerFrame
      src="about:blank"
      label={HOSTILE_LABEL}
      loaded={false}
      onLoad={() => {}}
    />,
  );
  assertFalse(html.includes("<img"), "the label was escaped");
  assert(EMBED_LOAD_LIMIT_MS > 0 && EMBED_LOAD_LIMIT_MS <= 30_000, "a frame is shown in time");
});
