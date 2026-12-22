/**
 * @module
 * The host of the Linux link test (dialogThread.test.ts): started with the permissions the Linux
 * app is built with, it opens each address it is given through the real `FolderDialog`, which
 * starts the real dialog worker fenced to GIO, and prints one JSON line: whether the folder dialog
 * and links are available here, and what each opening answered or the name of the error it was
 * refused with.
 */
import { FolderDialog } from "../../dialogThread.ts";

const dialog = new FolderDialog();
const outcomes: unknown[] = [];
for (const address of Deno.args) {
  try {
    outcomes.push(await dialog.open(address));
  } catch (error) {
    outcomes.push(error instanceof Error ? error.name : "thrown");
  }
}
// The parent reads the last line of standard output as the report.
Deno.stdout.writeSync(
  new TextEncoder().encode(
    JSON.stringify({ folderDialog: dialog.available, links: dialog.linksAvailable, outcomes }) +
      "\n",
  ),
);
Deno.exit(0);
