import { assert, assertEquals } from "@std/assert";
import { HeadlessShell } from "@notorious/shell";
import {
  CLOVER,
  color,
  densityCss,
  TITLE_BAR_CSS,
  TITLE_BAR_SCRIPT,
  TITLE_BAR_SCRIPT_SHA256,
  tokensCss,
} from "@notorious/ui";
import { CANVAS_PAGE_CSP, canvasPage, GROUND_COLORS } from "../ui/canvasPage.ts";

/**
 * The page's own rules: its style less the kit's token blocks and the title bar's own CSS.
 */
function ownRules(style: string): string {
  return style.replace(tokensCss({ followSystem: true }), "").replace(densityCss(), "")
    .replace(TITLE_BAR_CSS, "");
}

Deno.test("the canvas page carries a policy that loads nothing and runs only the title bar", () => {
  const html = canvasPage();
  assert(html.includes(`content="${CANVAS_PAGE_CSP}"`));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assertEquals(scripts, [TITLE_BAR_SCRIPT], "one script, the title bar's");
  assert(CANVAS_PAGE_CSP.includes(`script-src 'sha256-${TITLE_BAR_SCRIPT_SHA256}'`));
  assert(!CANVAS_PAGE_CSP.includes("unsafe-eval"));
  assert(!/script-src[^;]*unsafe-inline/.test(CANVAS_PAGE_CSP), "inline script only by its hash");
  assert(!/\son[a-z]+=/i.test(html), "no inline event handlers");
  // The SVG namespace is a name, not something fetched.
  const fetched = html.replaceAll(`xmlns="http://www.w3.org/2000/svg"`, "");
  assert(!/https?:\/\//.test(fetched), "no remote resources");
  assertEquals(CANVAS_PAGE_CSP.split(";")[0], "default-src 'none'");
});

Deno.test("the canvas page has light and dark styles and opens in a shell", async () => {
  const html = canvasPage();
  assert(html.includes("prefers-color-scheme: dark"));
  const window = new HeadlessShell().openWindow({
    title: "Notorious",
    width: 1200,
    height: 800,
    html,
  });
  await window.loaded;
  window.close();
});

Deno.test("the canvas page shows the Clover beside the name, in its small cut", () => {
  const header = canvasPage().match(/<header class="titlebar"[\s\S]*?<\/header>/)?.[0] ?? "";
  assert(header !== "", "the title bar is drawn");
  assert(header.includes(CLOVER.outline), "the mark is drawn");
  assert(header.includes(`r="${CLOVER.smallCutRingRadius}"`), "18 px uses the small cut");
  assert(header.includes(`aria-hidden="true"`), "decorative beside the word");
});

Deno.test("the canvas page takes its sizes from the density tokens", () => {
  const html = canvasPage();
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  assert(style.includes(densityCss()), "the tokens are on :root");
  assert(
    style.includes("font: var(--text-body) var(--font-sans)"),
    "body text is the 15 px body style",
  );
  assert(style.includes("width: var(--note-width)"), "the note is the note width");
  // Outside the token blocks, no length but 0 and 1px is written by hand.
  const rules = ownRules(style);
  const literals = [...rules.matchAll(/(?<![\w-])(\d+(?:\.\d+)?)px/g)]
    .map((match) => match[1]).filter((length) => length !== "0" && length !== "1");
  assertEquals(literals, ["100", "80"], "only the sample note's place on the board is literal");
});

Deno.test("the canvas page takes every color, shadow and font from the kit's tokens", () => {
  const style = canvasPage().match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  assert(style.includes(tokensCss({ followSystem: true })), "the kit's colors, both themes");
  const rules = ownRules(style);
  assertEquals(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi), null, "no color by hand");
  assert(!/Bricolage|DM Mono/.test(rules), "fonts come from --font-sans and --font-mono");
  for (const name of ["background", "canvas", "canvas-dot", "card", "border", "result"]) {
    assert(rules.includes(`var(--${name})`), `uses --${name}`);
  }
});

Deno.test("the canvas page draws the kit's title bar and gives the shell its ground colors", () => {
  const style = canvasPage().match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  assert(style.includes(TITLE_BAR_CSS));
  assertEquals(GROUND_COLORS, {
    light: color("background", "light"),
    dark: color("background", "dark"),
  });
});

Deno.test("the canvas page's grid holds only the title bar and the board", () => {
  const body = canvasPage().match(/<body>([\s\S]*?)<script>/)?.[1] ?? "";
  // Every top-level element but these two must be taken out of the grid by position: fixed.
  const top = [
    ...body.matchAll(/^<(header|main|div)\b[^>]*class="([^"]*)"|^<(header|main|div)\b/gm),
  ]
    .map((match) => match[2] ?? match[1] ?? match[3]);
  assert(top.includes("titlebar") && body.includes('<main aria-label="Board">'));
  assert(top.includes("tb-resize"));
  assert(TITLE_BAR_CSS.includes(".tb-resize { position: fixed;"), "the handles leave the grid");
});
