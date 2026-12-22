/**
 * @module
 * Starts the page: finds the core's bridge on `window`, composes the plugin packages it is given,
 * and draws the app into `#root`. The page's entry is the app's
 * (`apps/desktop/plugins/pageEntry.ts`), which lists the plugins (ADR-0364) and is bundled with
 * everything it imports into one script by `deno task bundle` (ADR-0016). The page's watchdog (#1275) listens from the first line, and the
 * app is drawn inside its boundary.
 */
import { watchVaultRail } from "./railVaultSync.ts";
import { createRoot } from "react-dom/client";
import { markKeyPresses } from "@notorious/ui";
import { App } from "./app/app.tsx";
import { watchDialogExits } from "./dialogExit.ts";
import { Bridge } from "./bridge.ts";
import { installCjkFonts } from "./cjkFontPort.ts";
import { installFaceFonts } from "./faceFontPort.ts";
import { startDevice } from "./deviceStart.ts";
import { developmentPage, listenForBrowserKeys } from "./keyboard/browserKeys.ts";
import { startWindowWatch } from "./pageWatch.ts";
import { standDownWindowGuard } from "./startGuard.ts";
import { composePage } from "./plugins/pageComposition.ts";
import type { PagePlugin } from "./plugins/pagePlugin.ts";
import { RegionBoundary } from "./regionBoundary.tsx";
import { DocumentTooltips } from "./documentTooltips.tsx";
import { reportWindowShown } from "./windowShown.ts";
import { setWindowCommands, windowPortOf } from "./windowScreen.ts";

/**
 * Starts the page with `plugins`, the plugin packages the app composes.
 */
export function startPage(plugins: readonly PagePlugin[]): void {
  // What nothing on the page handles is caught and reported, and the page beats to its host.
  startWindowWatch();
  // The webview's browser keys are the app's from the first frame, on every screen (ADR-0314).
  listenForBrowserKeys(developmentPage(document), document, globalThis);
  // A held Enter or Space draws a control's pressed look, as a held pointer does.
  markKeyPresses(document);
  // A dialog or sheet that closes leaves over one beat (§4.9, dialogExit.ts).
  watchDialogExits(document.body);
  // The plugins join before anything reads the registry, the board menu or a board's parts.
  composePage(plugins);
  const root = document.getElementById("root");
  const bridge = Bridge.fromWindow(globalThis);
  if (root === null) return;
  if (bridge === undefined) {
    root.textContent = "Notorious must be opened as the desktop app.";
    return;
  }
  // An edit the last load of this window sent but never heard back about is sent again with
  // its own id; the core makes it once.
  void bridge.resend();
  // A window layer reaches the core through one port, from every screen (agent chat step 7).
  setWindowCommands(windowPortOf(bridge));
  // The core sends a minimized window's board only who is here, and a snapshot on return.
  reportWindowShown(bridge, globalThis);
  // CJK text brings in the faces holding its characters, a slice at a time (ADR-0261).
  installCjkFonts(globalThis, document);
  // The block faces come from the core on first need, not from the page (ADR-0263).
  installFaceFonts(globalThis, document);
  // The page has started and its watchdog listens, so the start's guard stands down; a start that
  // already failed keeps its crash screen.
  if (!standDownWindowGuard()) return;
  // The device state (the rail, shortcuts used, comment view) is read before the first draw.
  // A core out of reach is already the defaults; anything else goes to the watchdog, and the
  // page draws all the same.
  void startDevice(bridge).catch((error: unknown) => reportError(error)).then(() => {
    // The rail follows the open vault's pins as the app's state brings them (ADR-0465).
    watchVaultRail();
    createRoot(root).render(
      <>
        <RegionBoundary region="page">
          <App bridge={bridge} />
        </RegionBoundary>
        {/* The one tooltip of every control that names itself with `data-tip` (#1698). */}
        <RegionBoundary region="tooltips">
          <DocumentTooltips />
        </RegionBoundary>
      </>,
    );
  });
}
