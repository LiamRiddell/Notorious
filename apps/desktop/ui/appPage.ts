/**
 * @module
 * The app's page: the root the React app draws into (the title bar included, the kit's
 * TitleBar), the bundled app script (apps/desktop/ui/generated/page.js, made by
 * `deno task bundle`) and every style the page uses, the kit's typefaces among them, all
 * inline. Its Content Security Policy lets two scripts run and names both by hash: the app's,
 * inline in the page, and the second (page.second.js, CodeMirror's view and commands), which
 * the core hands the page through a bound function the first time an edit needs it and the page
 * runs as an inline script (ADR-0167). The policy allows no script source and lets nothing load
 * from anywhere: the page reaches the core and the window only through its bound functions.
 */
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import {
  areaDimCss,
  boardPaletteCss,
  canvasTypeCss,
  densityCss,
  KIT_AMENDMENTS_CSS,
  MENU_CSS,
  selectionCss,
  tokensCss,
} from "@notorious/ui";
import {
  CANVAS_FONT_STACK,
  CANVAS_MONO_FONT_STACK,
  EMBED_FRAME_ORIGINS,
  fontStack,
  PAGE_BUILD_META,
  PAGE_DEVELOPMENT_META,
  PAGE_FACES_META,
  PAGE_FONTS_META,
  PAGE_SECOND_SCRIPT_META,
} from "@notorious/protocol";
import { readFacesManifestText, readFontManifestText } from "./fontFiles.ts";
import { NotFoundError, UnexpectedError } from "@notorious/validation/errors";

/**
 * Where `deno task bundle` writes the app's script.
 */
export const PAGE_BUNDLE_URL: URL = new URL("./generated/page.js", import.meta.url);

/**
 * Where `deno task bundle` writes the page's second script.
 */
export const PAGE_SECOND_URL: URL = new URL("./generated/page.second.js", import.meta.url);

/**
 * Where `deno task bundle` writes the page's style sheet: the kit's components and typefaces,
 * then Tailwind's sheet for the app's own layout.
 */
export const PAGE_STYLES_URL: URL = new URL("./generated/page.css", import.meta.url);

/**
 * Where `deno task bundle` writes the time it finished, after the script and the style sheet,
 * so a watcher reads the two only once both are whole.
 */
export const PAGE_READY_URL: URL = new URL("./generated/page.ready", import.meta.url);

/**
 * The page's bundled script and style sheet.
 */
export interface PageAssets {
  readonly script: string;
  /**
   * The second script's text, as the page runs it: handed over by the core, never in the page.
   */
  readonly second: string;
  readonly styles: string;
  /**
   * The text of the CJK fonts' manifest (ADR-0261), which the page's head names by hash and the
   * core hands the page on request; left out where the build carries no CJK fonts.
   */
  readonly fonts?: string;
  /**
   * The text of the block faces' manifest (ADR-0263), which the page's head names by hash and the
   * core hands the page on request; left out where the build carries none.
   */
  readonly faces?: string;
}

/**
 * The names `deno task bundle` gives its script, style sheet and ready marker in its folder.
 */
export const PAGE_FILE_NAMES = {
  script: "page.js",
  second: "page.second.js",
  styles: "page.css",
  ready: "page.ready",
} as const;

/**
 * Reads the bundled script and style sheet the app carries, or explains how to make them.
 */
export function readPageAssets(): Promise<PageAssets> {
  return readAssets(PAGE_BUNDLE_URL, PAGE_SECOND_URL, PAGE_STYLES_URL);
}

/**
 * Reads the script and style sheet `deno task bundle` wrote in `folder`, a folder on disk. In
 * development the app reads them there, since the files a build carries never change while it
 * runs.
 */
export function readPageAssetsIn(folder: string): Promise<PageAssets> {
  return readAssets(
    join(folder, PAGE_FILE_NAMES.script),
    join(folder, PAGE_FILE_NAMES.second),
    join(folder, PAGE_FILE_NAMES.styles),
  );
}

/**
 * Reads the two scripts and a style sheet, or explains how to make them.
 */
async function readAssets(
  script: URL | string,
  second: URL | string,
  styles: URL | string,
): Promise<PageAssets> {
  try {
    const fonts = await readFontManifestText();
    const faces = await readFacesManifestText();
    return {
      script: await Deno.readTextFile(script),
      second: await Deno.readTextFile(second),
      styles: await Deno.readTextFile(styles),
      ...(fonts === undefined ? {} : { fonts }),
      ...(faces === undefined ? {} : { faces }),
    };
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new NotFoundError({
        message: "the page has not been bundled; run `deno task bundle` first",
        context: { what: "bundle" },
        cause: error,
      });
    }
    throw UnexpectedError.from(error, "shell");
  }
}

/**
 * A script made safe to put inside a `<script>` element: `</script` inside it would end the
 * element early, so it is written `<\/script`, which means the same in JavaScript.
 */
export function inlineScript(script: string): string {
  return script.replace(/<\/(script)/gi, "<\\/$1");
}

/**
 * The SHA-256 hash of a script, as a Content Security Policy names it.
 */
export async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return encodeBase64(new Uint8Array(digest));
}

/**
 * The build id of a page bundle: the hash of its first script as the page carries it joined with
 * the hash of its second, so two pages share a build exactly when they run the same two scripts.
 * A page whose second script changed must reload, since the one the core hands over would no
 * longer match the hash the old page names.
 */
export async function pageBuild(assets: PageAssets): Promise<string> {
  const first = await scriptHash(inlineScript(assets.script));
  const joined = `${first}\n${await scriptHash(assets.second)}`;
  // The fonts' manifests are part of the build too: a page that names another manifest would
  // refuse every file the core hands it.
  const manifests = [assets.fonts, assets.faces].filter((text) => text !== undefined);
  if (manifests.length === 0) return scriptHash(joined);
  const hashes = await Promise.all(manifests.map((text) => scriptHash(text)));
  return scriptHash([joined, ...hashes].join("\n"));
}

/**
 * The page's Content Security Policy: inline styles, data and blob images (Pixi's textures),
 * the kit's typefaces carried as data, and the app's two scripts named by their hashes. Nothing
 * loads from anywhere, and no script source is allowed: a script runs only if its text hashes to
 * one of the two. The one reach out is `frame-src`: a frame may load only a player of the three
 * embeddable video providers (ADR-0259), on a privacy-enhanced origin, and the page creates one
 * only when a person plays a video link. Scripts, images, fonts, styles and requests of the page
 * itself still load from nowhere.
 */
export function appPageCsp(
  bundleHash: string,
  secondHash: string,
  extra?: { hash: string; connect: string },
): string {
  const script = extra === undefined ? "" : ` 'sha256-${extra.hash}'`;
  const connect = extra === undefined ? "" : `; connect-src ${extra.connect}`;
  return "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; " +
    `frame-src ${EMBED_FRAME_ORIGINS.join(" ")}; ` +
    `script-src 'sha256-${bundleHash}' 'sha256-${secondHash}'${script}${connect}`;
}

/**
 * Every style the page uses: the kit's tokens and sizes, the selection blue (ADR-0049), the board
 * palette (ADR-0055), then the bundled sheet, after a few rules that make it a desktop window rather than a web page (no page
 * scroll, no text selection on chrome), and last the rules the kit's build does not carry yet
 * (kitAmendments.ts), so each wins over the kit rule it amends.
 */
function pageStyles(bundled: string): string {
  return `  ${tokensCss({ followSystem: true })}
  :root { --font-sans: ${fontStack("sans")}; --font-mono: ${fontStack("mono")}; }
  :root { --font-canvas: ${CANVAS_FONT_STACK}; --font-canvas-mono: ${CANVAS_MONO_FONT_STACK}; }
  ${selectionCss({ followSystem: true })}
  ${areaDimCss({ followSystem: true })}
  ${canvasTypeCss()}
  ${boardPaletteCss({ followSystem: true })}
  ${densityCss()}
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--background); color: var(--foreground); font: var(--text-body) var(--font-sans);
    overflow: hidden; user-select: none;
  }
  input, textarea, .cm-content { user-select: text; }
  #root { height: 100%; }
  .nui-menu__item[style*="font-family"] > .nui-menu__text { font-family: inherit; }
  ${MENU_CSS}
${bundled.replaceAll("</style", "<\\/style")}
  ${KIT_AMENDMENTS_CSS}`;
}

/**
 * What a development page adds: for an ordinary browser tab, a script that stands in for the
 * bound functions and the address it may fetch from.
 */
export interface DevelopmentPage {
  readonly shim?: string;
  readonly connect?: string;
}

/**
 * Builds the page around the bundled app script. A `development` page carries the development
 * `<meta>` element, so it keeps the webview's reload keys and its right-click menu (ADR-0314),
 * and with a shim and an address it runs in an ordinary browser tab.
 */
export async function appPage(assets: PageAssets, development?: DevelopmentPage): Promise<string> {
  const script = inlineScript(assets.script);
  const shim = development?.shim === undefined ? undefined : inlineScript(development.shim);
  const connect = development?.connect;
  const extra = shim === undefined || connect === undefined
    ? undefined
    : { hash: await scriptHash(shim), connect };
  const first = await scriptHash(script);
  const second = await scriptHash(assets.second);
  const build = await pageBuild(assets);
  const csp = appPageCsp(first, second, extra);
  const developmentMeta = development === undefined
    ? ""
    : `<meta name="${PAGE_DEVELOPMENT_META}" content="">\n`;
  const fontsMeta = assets.fonts === undefined
    ? ""
    : `<meta name="${PAGE_FONTS_META}" content="${await scriptHash(assets.fonts)}">\n`;
  const facesMeta = assets.faces === undefined
    ? ""
    : `<meta name="${PAGE_FACES_META}" content="${await scriptHash(assets.faces)}">\n`;
  // The page carries its build, so it can tell when the core serves another (ADR-0047). The
  // development shim runs first, so the bindings are in place when the app starts.
  return `<!doctype html>
<html lang="en-US">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="${PAGE_BUILD_META}" content="${build}">
<meta name="${PAGE_SECOND_SCRIPT_META}" content="${second}">
${developmentMeta}${fontsMeta}${facesMeta}<title>Notorious</title>
<style>
${pageStyles(assets.styles)}
</style>
</head>
<body>
<div id="root"></div>
${shim === undefined || extra === undefined ? "" : `<script>${shim}</script>`}
<script type="module">${script}</script>
</body>
</html>
`;
}
