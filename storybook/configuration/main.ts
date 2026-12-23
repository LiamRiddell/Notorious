/**
 * @module
 * Storybook's main configuration (ADR-0020): React with the Vite builder, the stories in each
 * package's `stories/` folder, the accessibility and Vitest addons, the app page's own style
 * sheet in the preview's head (written by storybook/scripts/pageStyles.ts), the plugin that
 * resolves imports as Deno does, and React DOM's profiling build (workspaceResolver.ts).
 * Storybook reads this file in its own process, so it imports only that plugin, the escaping
 * of the sheet (styleElement.ts) and the option merging (viteOptions.ts), and declares the
 * shapes it fills itself.
 */
import { insideStyleElement } from "./styleElement.ts";
import { optionsObject, withAliases, withPrepared } from "./viteOptions.ts";
import {
  pathOfFileUrl,
  readWorkspaceTables,
  storyAliases,
  workspaceResolver,
} from "./workspaceResolver.ts";

/**
 * The part of Vite's configuration this file changes.
 */
interface ViteConfiguration {
  readonly plugins?: readonly unknown[];
  readonly [key: string]: unknown;
}

/**
 * The repository root, two folders above this one.
 */
const ROOT = new URL("../../", import.meta.url);

/**
 * The libraries Vite prepares before the first page loads: ones the harness loads only once a
 * story starts, which Vite would otherwise find in the middle of a run (`withPrepared`).
 */
const PREPARED_DEPENDENCIES: readonly string[] = [
  "loro-crdt/base64",
  "solve-engine/language",
  "solve-engine/uom",
];

/**
 * The page's style sheet, as storybook/scripts/pageStyles.ts writes it.
 */
const PAGE_STYLES = new URL(
  "../../dist/storybook/styles/page.css",
  import.meta.url,
);

/**
 * The page's style sheet, or a rule that says how to make it when it has not been made.
 */
function pageStyles(): string {
  try {
    return insideStyleElement(Deno.readTextFileSync(PAGE_STYLES));
  } catch (error) {
    // A style sheet not made yet is said so on the page; any other failure is passed on.
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return `body::before { content: "Run deno task storybook:styles first"; }`;
  }
}

/**
 * The dev feedback overlay's script element for Storybook's preview (ADR-0562), or an empty string.
 * Only a run started with `NOTORIOUS_DEV_FEEDBACK=on` and a running feedback server (`deno task
 * feedback serve`) gets it, so builds and test runs never carry it. This file runs in Storybook's own
 * process and cannot import the workspace, so it reads the session file by hand and trusts only a
 * loopback port and a hex token.
 */
function feedbackScript(): string {
  if (Deno.env.get("NOTORIOUS_DEV_FEEDBACK") !== "on") return "";
  try {
    const session: unknown = JSON.parse(
      Deno.readTextFileSync(
        new URL("../../.feedback/session.json", import.meta.url),
      ),
    );
    const port = typeof session === "object" && session !== null
      ? Reflect.get(session, "port")
      : null;
    const token = typeof session === "object" && session !== null
      ? Reflect.get(session, "token")
      : null;
    if (
      !Number.isInteger(port) || typeof token !== "string" ||
      !/^[0-9a-f]{32,128}$/.test(token)
    ) {
      return "";
    }
    return `<script src="http://127.0.0.1:${port}/overlay.js?token=${token}"></script>`;
  } catch (error) {
    // No session file yet, or one that is not JSON: the preview has no overlay.
    if (
      !(error instanceof Deno.errors.NotFound || error instanceof SyntaxError)
    ) throw error;
    return "";
  }
}

/**
 * The configuration Storybook reads.
 */
const configuration = {
  // The dev feedback overlay's stories live with the tool, outside the shipped packages, and join only a
  // run started with `NOTORIOUS_DEV_FEEDBACK=on`, so a published build never carries them (ADR-0562).
  stories: [
    "../../packages/*/stories/*.stories.tsx",
    ...(Deno.env.get("NOTORIOUS_DEV_FEEDBACK") === "on"
      ? ["../../tools/devFeedback/stories/*.stories.tsx"]
      : []),
    // The stories that make the browser go silent are the proof of the story run's watchdog, and
    // join only a run that asks for them (storybook/fixtures/silentBrowser.stories.tsx).
    ...(Deno.env.get("NOTORIOUS_STORYBOOK_FIXTURES") === "silent-browser"
      ? ["../fixtures/silentBrowser.stories.tsx"]
      : []),
  ],
  addons: ["@storybook/addon-a11y", "@storybook/addon-vitest"],
  framework: { name: "@storybook/react-vite", options: {} },
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  typescript: { reactDocgen: false },
  // The app's styles go in the head of every story, as the app inlines them in its page.
  previewHead: (head: string): string =>
    `${head}
<style id="notorious-page-styles">
${pageStyles()}
</style>
${feedbackScript()}`,
  viteFinal: (vite: ViteConfiguration): ViteConfiguration => ({
    ...vite,
    plugins: [
      workspaceResolver(readWorkspaceTables(ROOT)),
      ...(vite.plugins ?? []),
    ],
    // The Solve worker the harness starts (solveSpawn.ts, #1502) is bundled apart from the page, and
    // Vite gives a worker's bundle its own plugins, so it resolves workspace imports the same way.
    worker: {
      ...optionsObject(vite["worker"]),
      format: "es",
      plugins: () => [workspaceResolver(readWorkspaceTables(ROOT))],
    },
    // A build for profiles keeps its code readable: `STORYBOOK_READABLE_BUILD=1` leaves it unminified,
    // so a CPU profile names the functions it blames.
    build: {
      ...optionsObject(vite["build"]),
      ...(Deno.env.get("STORYBOOK_READABLE_BUILD") === "1" ? { minify: false } : {}),
    },
    // One React for the page and the stories, with React DOM's profiling build, so the React
    // draws the plays and the performance probe count are counted in a built Storybook too.
    resolve: withAliases(vite["resolve"], storyAliases(pathOfFileUrl(ROOT))),
    // The library the harness loads in the middle of a run: declared here, Vite prepares it with
    // the rest, and a run's page is never reloaded under the story file it is importing.
    optimizeDeps: withPrepared(vite["optimizeDeps"], PREPARED_DEPENDENCIES),
    server: {
      ...optionsObject(vite["server"]),
      // Vite's option name, quoted because the style check reads it as ours: the files Vite
      // may serve are the repository's.
      "fs": { allow: [pathOfFileUrl(ROOT)] },
    },
  }),
};

export default configuration;
