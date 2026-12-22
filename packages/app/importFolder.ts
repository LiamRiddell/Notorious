/**
 * @module
 * @notorious/app/importFolder: bringing a folder an export wrote into the open vault (#1663), the
 * pure parts the page runs, for the desktop's tests that drive them through the real core.
 */
export {
  assetsNeeded,
  boardNameOf,
  exportedBoards,
  exportedCopy,
  type FolderFile,
  storeAssets,
  withStoredAssets,
} from "./src/importFolder.ts";
export { base64ToBytes, bytesToBase64 } from "./src/base64.ts";
