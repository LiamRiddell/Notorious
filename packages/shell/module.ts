/**
 * @module
 * @notorious/shell: the shell interface and its adapters. See README.md for its job and
 * what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/shell";

/**
 * The dialog worker's module: one is started per folder dialog, fenced to the two system
 * libraries the dialog needs and no folders (ADR-0010).
 */
export const DIALOG_WORKER_URL: URL = new URL("./src/dialogWorker.ts", import.meta.url);

/**
 * The credential worker's module: one is started per request for a secret, fenced to the
 * computer's credential store (Credential Manager's library and the memory calls beside it, the
 * Keychain's frameworks, or the one program `secret-tool`), and no folders (#1439, #1462,
 * ADR-0207).
 */
export const CREDENTIAL_WORKER_URL: URL = new URL("./src/credentialWorker.ts", import.meta.url);

export {
  CREDENTIAL_DONE_ANSWER,
  CREDENTIAL_READ_ANSWER,
  CREDENTIAL_REPLY,
  CREDENTIAL_STORE_FAILED,
  type CredentialPost,
  type CredentialReply,
  CREDENTIALS_UNAVAILABLE,
  handleCredentialMessage,
  NOT_A_SECRET,
  NOT_A_TARGET,
} from "./src/credentialMessages.ts";
export {
  CREDENTIAL_ACCOUNT,
  CREDENTIAL_FAILED,
  CREDENTIAL_LIBRARIES,
  CREDENTIAL_RECORD,
  type CredentialCalls,
  credentialRecord,
  ERROR_NOT_FOUND,
  loadCredentialCalls,
  readCredentialRecord,
  type RecordAddresses,
  secretBytes,
  secretFromBytes,
} from "./src/win32Credentials.ts";

export {
  type CredentialAccess,
  credentialAccess,
  type CredentialPlatform,
  credentialPlatform,
  credentialStoreKind,
  loadPlatformCredentialCalls,
} from "./src/credentialPlatform.ts";
export {
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_FAILED,
  KEYCHAIN_LIBRARIES,
  keychainCalls,
  type KeychainSymbols,
  loadKeychainCalls,
  MAX_KEPT_SECRET_BYTES,
  secretFromUtf8,
  STATUS_DUPLICATE_ITEM,
  STATUS_ITEM_NOT_FOUND,
  STATUS_SUCCESS,
  utf8Bytes,
} from "./src/macKeychain.ts";
export {
  KEYRING_FAILED,
  KEYRING_SERVICE,
  loadSecretServiceCalls,
  NO_KEYRING,
  noKeyring,
  SECRET_TOOL,
  secretServiceCalls,
  secretToolRunner,
  type ToolResult,
  type ToolRunner,
} from "./src/secretService.ts";

export {
  DIALOG_REPLY,
  type DialogCalls,
  type DialogPost,
  type DialogReply,
  FOLDER_ANSWER,
  handleDialogMessage,
  MAX_DIALOG_TITLE,
  MAX_FILE_NAME,
  MAX_START_FOLDER,
  readFolderRequest,
  readOpenUrl,
  readSaveRequest,
  readShowPath,
  readSpaceFolder,
  SAVE_ANSWER,
  type SaveDialogRequest,
  SHOW_ANSWER,
  SPACE_ANSWER,
} from "./src/dialogMessages.ts";
export { driveFreeSpace, readByteCount, spaceQueryPath } from "./src/win32Space.ts";
export { isOpenableAddress, LINK_REFUSED, linkAddressBytes } from "./src/linkAddress.ts";
export {
  GIO_LIBRARIES,
  type LinuxLinkSymbols,
  loadLinuxLinkCalls,
  openOnLinux,
} from "./src/linuxLinks.ts";
export {
  CF_STRING_ENCODING_UTF8,
  loadMacLinkCalls,
  LS_NO_ERROR,
  MAC_LINK_LIBRARIES,
  type MacLinkSymbols,
  openOnMac,
} from "./src/macLinks.ts";
export {
  linkLibraries,
  linkLibrariesGranted,
  type LinkPlatform,
  linkPlatform,
  openLinkOnThisSystem,
} from "./src/linkPlatform.ts";
export {
  CANCELED,
  canChooseFolders,
  chooseFolder,
  chooseSaveFile,
  CLSID_FILE_OPEN_DIALOG,
  CLSID_FILE_SAVE_DIALOG,
  DIALOG_LIBRARIES,
  DIALOG_METHODS,
  FOLDER_OPTIONS,
  type FolderRequest,
  guidBytes,
  IID_FILE_OPEN_DIALOG,
  IID_FILE_SAVE_DIALOG,
  IID_SHELL_ITEM,
  OVERWRITE_PROMPT,
  SAVE_OPTIONS,
  type SaveRequest,
  showInExplorer,
  wideString,
} from "./src/win32Dialog.ts";

export {
  BINDING_NAME,
  checkPage,
  checkWindowSpecification,
  cleanTitle,
  type CloseReason,
  MAX_PAGE_LENGTH,
  MAX_WINDOW_SIZE,
  type PageBinding,
  pageUrl,
  type Shell,
  ShellError,
  type ShellWindow,
  type WindowSpecification,
} from "./src/shell.ts";
export {
  APPEARANCE_SCRIPT,
  DEFAULT_TITLE_BAR_COLORS,
  DenoDesktopShell,
  type DesktopWindow,
  type DesktopWindowConstructor,
  desktopWindowConstructor,
  FRAME_READY_EVENT,
  FRAME_RETRY_MS,
  FRAME_SEARCH_MS,
  type FrameOpener,
  iconSetter,
  OFF_SCREEN,
  platformFrameOpener,
} from "./src/denoDesktop.ts";
export {
  escapeHtml,
  MAX_NOTICE_LINE,
  MAX_NOTICE_LINES,
  noticePage,
  retryAddress,
  type WindowNotice,
} from "./src/windowNotice.ts";
export {
  BLANK_WAIT_MS,
  isBlankOrigin,
  LOADED_PAGE_SCRIPT,
  type LoadingWindow,
  readLoadedPage,
  scriptValue,
  watchPageLoad,
} from "./src/pageLoad.ts";
export {
  icoImages,
  type IconImage,
  imageFor,
  MAX_ICON_FILE_BYTES,
  MAX_ICON_IMAGES,
} from "./src/iconFile.ts";
export { loadWin32IconApi, type Win32IconApi, WindowIcon } from "./src/win32Icon.ts";
export {
  type Appearance,
  cssColorToHex,
  handleWindowAction,
  parseWindowAction,
  type ResizeEdge,
  WINDOW_ACTIONS,
  WINDOW_BINDING,
  type WindowAction,
  type WindowChrome,
  type WindowFrame,
  type WindowHandlers,
  type WindowState,
} from "./src/windowFrame.ts";
export {
  colorRef,
  customFrameStyle,
  DRAG_INTERVAL_MS,
  firstOwnWindow,
  type FrameColors,
  halfOf,
  loadWin32Api,
  MAX_TITLE_MATCHES,
  maximizedRect,
  MIN_WINDOW_SIZE,
  openWin32Frame,
  type Point,
  pointParam,
  type Rect,
  type Repeat,
  resizedRect,
  restoreUnderCursor,
  type Snap,
  snapAt,
  SW_MINIMIZE,
  SW_RESTORE,
  WIN32_FFI_FLAG,
  WIN32_LIBRARIES,
  type Win32Api,
  Win32Frame,
  type WindowHandle,
} from "./src/win32Frame.ts";
export { HeadlessShell, type HeadlessWindow } from "./src/headless.ts";
export { LOW_BATTERY_PERCENT, savesPower, systemPowerSaving } from "./src/win32Power.ts";
export {
  failFastForRestart,
  isRestartCommandLine,
  loadRestartApi,
  MAX_RESTART_COMMAND_LINE,
  registerRestart,
  RESTART_FLAGS,
  RESTART_NO_PATCH,
  RESTART_NO_REBOOT,
  type RestartApi,
  unregisterRestart,
} from "./src/win32Restart.ts";

import { DenoDesktopShell, desktopWindowConstructor } from "./src/denoDesktop.ts";
import { HeadlessShell } from "./src/headless.ts";
import type { Shell } from "./src/shell.ts";

export {
  cleanMenu,
  cleanText,
  HeadlessTray,
  isMenuId,
  MAX_TRAY_ITEMS,
  MAX_TRAY_TEXT,
  menuIdOf,
  type ShellTray,
  type TrayMenuItem,
} from "./src/tray.ts";
export { type DesktopTray, desktopTray } from "./src/denoDesktop.ts";

/**
 * The deno desktop shell when running under it, otherwise the headless shell.
 */
export function detectShell(): Shell {
  return desktopWindowConstructor() === undefined ? new HeadlessShell() : new DenoDesktopShell();
}
export {
  LocalPageHost,
  type LocalPageHostOptions,
  MAX_STARTUP_LINE,
  newPagePath,
  PAGE_HEADERS,
  type PageHost,
  pageResponse,
  readServeAddress,
  SERVE_ADDRESS_VARIABLE,
  type ServeAddress,
  type ServeEnvironment,
  startupLine,
  type StartupLog,
  writeStartupLine,
} from "./src/pageServer.ts";
