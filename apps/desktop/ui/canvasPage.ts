/**
 * The static canvas page: the board full bleed under the title bar (ADR-0419, V3) from the design direction
 * (docs/product/design-direction.md), in light and dark mode, under the app's own title bar
 * (docs/product/ui/titlebar.md). Its only script is the title bar's, allowed by its hash; its
 * Content Security Policy allows nothing else to run and nothing to load except its own inline
 * styles. Its colors, shadows, fonts and sizes all come from the kit's tokens in
 * `@notorious/ui` (docs/product/ui/tokens.md), and it follows the system's light or dark setting.
 */
import {
  color,
  densityCss,
  markSvg,
  TITLE_BAR_CSS,
  TITLE_BAR_SCRIPT,
  TITLE_BAR_SCRIPT_SHA256,
  titleBarHtml,
  tokensCss,
} from "@notorious/ui";

/**
 * The app ground in each theme, which the title bar sits on and the frame's edge matches.
 */
export const GROUND_COLORS = Object.freeze({
  light: color("background", "light"),
  dark: color("background", "dark"),
});

/**
 * The Content Security Policy for the page: nothing loads, and the only script that runs is
 * the title bar's, named by its hash.
 */
export const CANVAS_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; " +
  `script-src 'sha256-${TITLE_BAR_SCRIPT_SHA256}'`;

/**
 * Builds the page.
 */
export function canvasPage(): string {
  // The only script is the title bar's, whose hash the CSP names, so nothing else on the page
  // can run. The styles are inline because the CSP allows no style sheet from anywhere.
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CANVAS_PAGE_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Notorious</title>
<style>
  ${tokensCss({ followSystem: true })}
  ${densityCss()}
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--background); color: var(--foreground);
    font: var(--text-body) var(--font-sans);
    display: grid; grid-template-rows: auto 1fr;
    overflow: hidden;
  }
${TITLE_BAR_CSS}
  main {
    position: relative; overflow: hidden;
    background-color: var(--canvas);
    background-image: radial-gradient(var(--canvas-dot) 1px, transparent 1px);
    background-size: var(--dot-gap) var(--dot-gap);
  }
  .card {
    position: absolute; left: 100px; top: 80px; width: var(--note-width);
    padding: var(--space-3) var(--space-4);
    background: var(--card); color: var(--card-foreground); border: 1px solid var(--border); border-radius: var(--radius-xl); box-shadow: var(--shadow-card);
  }
  .card h1 { margin: 0 0 var(--space-2); font: var(--text-heading) var(--font-sans); }
  .row { display: flex; justify-content: space-between; font: var(--text-mono) var(--font-mono); }
  .row b { font-weight: 500; color: var(--result); }
</style>
</head>
<body>
${titleBarHtml({ mark: markSvg({ size: 18 }), title: "Notorious", crumb: "First board" })}
<main aria-label="Board">
  <section class="card" aria-label="Note">
    <h1># Welcome</h1>
    <div class="row"><span>12 * 4</span><b>48</b></div>
  </section>
</main>
<script>${TITLE_BAR_SCRIPT}</script>
</body>
</html>
`;
}
