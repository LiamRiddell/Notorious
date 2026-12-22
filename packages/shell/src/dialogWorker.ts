/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The dialog worker: started for one folder dialog and fenced to `ole32.dll` and `shell32.dll`
 * with no folder access, it shows Windows' own folder dialog (win32Dialog.ts) and answers the
 * core's pings. The dialog's message loop blocks only this worker, never the core. It also answers
 * the free space of a folder's drive (win32Space.ts), so a drive slow to answer blocks only it.
 * Started for one link, it opens a web page or an email address with the system's own library
 * (linkPlatform.ts: `shell32.dll` on Windows, Launch Services on macOS, GIO on Linux, ADR-0676),
 * fenced to that system's libraries alone.
 */
import { serveWorker } from "@notorious/protocol";
import { handleDialogMessage } from "./dialogMessages.ts";
import { openLinkOnThisSystem } from "./linkPlatform.ts";
import { chooseFolder, chooseSaveFile, showInExplorer } from "./win32Dialog.ts";
import { driveFreeSpace } from "./win32Space.ts";

serveWorker(
  "dialog",
  self,
  (data) =>
    handleDialogMessage(data, (reply) => self.postMessage(reply), {
      choose: chooseFolder,
      show: showInExplorer,
      open: (url) => openLinkOnThisSystem(url),
      save: chooseSaveFile,
      space: driveFreeSpace,
    }),
);
