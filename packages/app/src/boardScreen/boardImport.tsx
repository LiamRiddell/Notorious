/**
 * @module
 *
 * Bringing pictures and boards into the board screen: the file inputs and the import of what they pick.
 */
import { failure } from "../boardMessage.ts";
import { type ReactNode } from "react";
import type { Point } from "@notorious/canvas";
import { TREE_CHANGE } from "@notorious/protocol";
import type { Bridge } from "../bridge.ts";
import { BoardController } from "../boardController.ts";
import { translate } from "../language.ts";
import {
  IMPORT_ACCEPT,
  importCalls,
  importSummary,
  readImport,
  sizeRefusal,
} from "../importBoard.ts";
import type { BoardImport } from "@notorious/model/import";
import { newItemId } from "../edits.ts";
import { freshName } from "../vaultHome/homeHelpers.ts";
import { MAX_IMAGE_FILE } from "@notorious/model/blocks";
import { useAppStore } from "../store/appStore.ts";
import { useBoardStore } from "../store/boardStore.ts";
import { parentForNewBoard } from "../boardParent.ts";

/**
 * The id of the board's hidden file field, which Import opens.
 */
export const IMPORT_INPUT = "board-import";

/**
 * The id of the board's hidden field for pictures, which Image and Ctrl+Shift+K open (ADR-0117).
 */
const PICTURE_INPUT = "board-pictures";

/**
 * The files the picture field offers in Windows' Open dialog: the formats an image shows. What is
 * chosen is still told by its bytes, never this list or its name.
 */
const PICTURE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml," +
  ".png,.jpg,.jpeg,.gif,.webp,.bmp,.svg";

/**
 * What the pictures chosen next are for: added at the point asked for (null for the middle of the
 * view), or replacing an image's picture (ADR-0124).
 */
interface PictureUse {
  readonly at: Point | null;
  readonly replace: string | null;
}

/**
 * What the pictures chosen next are for, by field.
 */
const PICTURE_PLACES = new WeakMap<HTMLElement, PictureUse>();

/**
 * Opens Windows' Open dialog through the picture field, remembering what the pictures are for.
 */
export function openPictureInput(use: PictureUse): void {
  const input = document.getElementById(PICTURE_INPUT);
  if (!(input instanceof HTMLInputElement)) return;
  PICTURE_PLACES.set(input, use);
  // A replacement is one picture; added pictures may be several.
  input.multiple = use.replace === null;
  input.click();
}

/**
 * The board's hidden field for pictures: choosing files adds the pictures among them where asked
 * (pictureAdd.ts); the rest are refused by name in the status line.
 */
export function PictureInput(props: { readonly controller: BoardController }): ReactNode {
  return (
    <input
      id={PICTURE_INPUT}
      type="file"
      multiple
      accept={PICTURE_ACCEPT}
      className="hidden"
      aria-label={translate("scr.addImages")}
      onChange={(event) => {
        const input = event.currentTarget;
        const files = [...(input.files ?? [])];
        const use = PICTURE_PLACES.get(input) ?? { at: null, replace: null };
        // The same files can be chosen again after this.
        input.value = "";
        void (async () => {
          const read = await Promise.all(
            // A file past the limit is read only as far as the limit and a byte, enough to say so.
            files.map(async (file) => ({
              name: file.name,
              bytes: new Uint8Array(await file.slice(0, MAX_IMAGE_FILE + 1).arrayBuffer()),
            })),
          );
          const [first] = read;
          if (use.replace !== null && first !== undefined) {
            await props.controller.replaceWith(use.replace, first);
          } else await props.controller.addPictures(read, use.at);
        })();
      }}
    />
  );
}

/**
 * The board's hidden file field: choosing files in Windows' Open dialog imports them into the
 * board where the person is looking (importBoard.ts).
 */
export function ImportInput(
  props: {
    readonly controller: BoardController;
    readonly bridge: Bridge;
    readonly board: string;
  },
): ReactNode {
  return (
    <input
      id={IMPORT_INPUT}
      type="file"
      multiple
      accept={IMPORT_ACCEPT}
      className="hidden"
      aria-label={translate("scr.importFiles")}
      onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])];
        // The same files can be chosen again after this import.
        event.currentTarget.value = "";
        void importFiles(props, files);
      }}
    />
  );
}

/**
 * Reads the chosen files and imports them, or says why not.
 */
export async function importFiles(
  where: {
    readonly controller: BoardController;
    readonly bridge: Bridge;
    readonly board: string;
  },
  files: readonly File[],
): Promise<void> {
  const store = useBoardStore.getState();
  if (files.length === 0) return;
  const tooBig = sizeRefusal(files.map((file) => file.size));
  if (tooBig !== null) return store.refuse(tooBig);
  const read = await Promise.all(
    files.map(async (file) => ({ name: file.name, text: await file.text() })),
  );
  const result = readImport(read);
  if (!result.ok) {
    return store.refuse({
      title: result.reason,
      description: translate("scr.noImport"),
    });
  }
  // A JSON Canvas file becomes a board of its own beside this one; Markdown lands here.
  if (read.length === 1 && /\.canvas$/i.test(read[0]?.name ?? "")) {
    const name = (read[0]?.name ?? "").replace(/\.canvas$/i, "");
    return await importAsBoard(where.bridge, where.board, name, result);
  }
  const runs = await where.controller.importBlocks(result);
  if (runs > 0) store.notify(importSummary(result, "Markdown"), runs);
}

/**
 * Makes a board named `name` beside the board shown, in its project, fills it with the
 * import through registered commands, and opens it. Each answer is read through its shared
 * model (TREE_CHANGE, WRITE_RESULT); one that does not fit is said, and nothing opens.
 */
export async function importAsBoard(
  bridge: Bridge,
  shown: string,
  name: string,
  result: BoardImport & { ok: true },
): Promise<void> {
  const { app, setEntries, openBoard } = useAppStore.getState();
  const entries = app?.entries ?? [];
  const beside = entries.find((entry) => entry.documentId === shown)?.parent ?? null;
  const parent = await parentForNewBoard(entries, beside, async (projectName) => {
    const made = await bridge.command("vault.project.create", { name: projectName }, TREE_CHANGE);
    setEntries(made.entries);
    return made.created;
  });
  const taken = entries.filter((entry) => entry.parent === parent).map((entry) => entry.name);
  const title = freshName(
    name.trim() === "" ? translate("scr.imported") : name.slice(0, 200),
    taken,
  );
  try {
    const change = await bridge.command(
      "vault.board.create",
      { name: title, parent },
      TREE_CHANGE,
    );
    setEntries(change.entries);
    const made = change.entries.find((entry) => entry.id === change.created);
    if (made === undefined || made.documentId === null) return;
    const { runs } = importCalls(
      result,
      { x: 0, y: 0 },
      () => newItemId("b"),
      () => newItemId("c"),
    );
    for (const commands of runs) {
      // An import keeps the blocks of a plugin that is off, drawn as placeholders (ADR-0362).
      await bridge.call("board.run", {
        board: made.documentId,
        commands,
        note: null,
        import: true,
      });
    }
    // The new board opening, with the import on it, says it was imported.
    openBoard(made);
  } catch (error) {
    useBoardStore.getState().say(
      failure(error instanceof Error ? error.message : String(error)),
    );
  }
}
