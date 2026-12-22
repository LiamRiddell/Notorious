/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The dialog worker: started for one folder dialog and fenced to `ole32.dll` and `shell32.dll`
 * with no folder access, it shows Windows' own folder dialog (win32Dialog.ts) and answers the
 * core's pings. The dialog's message loop blocks only this worker, never the core. It also answers
 * the free space of a folder's drive (win32Space.ts), so a drive slow to answer blocks only it.
 */
import { serveWorker } from "@notorious/protocol";
import { handleDialogMessage } from "./dialogMessages.ts";
import { chooseFolder, chooseSaveFile, openInBrowser, showInExplorer } from "./win32Dialog.ts";
import { driveFreeSpace } from "./win32Space.ts";

serveWorker(
  "dialog",
  self,
  (data) =>
    handleDialogMessage(data, (reply) => self.postMessage(reply), {
      choose: chooseFolder,
      show: showInExplorer,
      open: openInBrowser,
      save: chooseSaveFile,
      space: driveFreeSpace,
    }),
);
