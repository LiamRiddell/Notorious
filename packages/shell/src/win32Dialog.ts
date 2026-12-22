/**
 * @module
 * Windows' own folder dialog (ADR-0010): the Common Item Dialog (`IFileOpenDialog` with
 * `FOS_PICKFOLDERS`), called through Deno's FFI from the dialog worker only.
 *
 * Deno refuses every raw pointer call (`Deno.UnsafePointer`, `UnsafePointerView`,
 * `UnsafeFnPointer`) to a thread whose FFI grant names libraries rather than all of them, and
 * the dialog worker's grant names four. So the dialog is driven with plain numbers and buffers
 * only: COM objects are held as addresses (`usize`), their methods are called by table slot
 * through `DispCallFunc` (oleaut32), and the few values that need a fixed address (the call's
 * arguments, out parameters and the title) live in memory from `CoTaskMemAlloc`, copied in and
 * out with `RtlMoveMemory` (kernel32). The dialog runs its own message loop until the person
 * chooses or cancels, so it blocks only the worker that shows it.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: choose a folder"] -->|"dialog.folder"| WORKER["Dialog worker<br/>four system libraries"]
 *   WORKER -->|"CoCreateInstance"| DIALOG["IFileOpenDialog, FOS_PICKFOLDERS"]
 *   WORKER -->|"DispCallFunc by slot"| DIALOG
 *   DIALOG -->|"Show"| PERSON["The person chooses or cancels"]
 *   DIALOG -->|"GetResult, GetDisplayName"| WORKER
 *   WORKER -->|"the path, or null"| CORE
 * ```
 */
import {
  ArgumentError,
  IOError,
  LimitExceededError,
  NotSupportedError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The libraries the dialog worker may load, by full path.
 */
export const DIALOG_LIBRARIES = Object.freeze(
  {
    ole32: "C:/Windows/System32/ole32.dll",
    oleaut32: "C:/Windows/System32/oleaut32.dll",
    shell32: "C:/Windows/System32/shell32.dll",
    kernel32: "C:/Windows/System32/kernel32.dll",
  } as const,
);

/**
 * The class of the Common Item Dialog for opening.
 */
export const CLSID_FILE_OPEN_DIALOG = "DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7";

/**
 * The interface of the open dialog.
 */
export const IID_FILE_OPEN_DIALOG = "D57C7288-D4AD-4768-BE02-9D969532D960";

/**
 * The class of the Common Item Dialog for saving.
 */
export const CLSID_FILE_SAVE_DIALOG = "C0B4E2F3-BA21-4773-8DBA-335EC946EB8B";

/**
 * The interface of the save dialog.
 */
export const IID_FILE_SAVE_DIALOG = "84BCCD23-5FDE-4CDB-AEA4-AF64B83D78AB";

/**
 * The interface of a shell item (a folder or a file).
 */
export const IID_SHELL_ITEM = "43826D1E-E718-42EE-BC55-A1E261C37BFE";

/**
 * The dialog's options: pick folders, only real file system folders, and only ones that exist.
 */
export const FOLDER_OPTIONS = 0x20 | 0x40 | 0x800;

/**
 * The save dialog's options: only real file system paths, in a folder that exists, and never a
 * read-only file. Windows' own prompt to replace a file is taken off, since an export never
 * replaces anything: a taken name is written as the next free one instead.
 */
export const SAVE_OPTIONS = 0x40 | 0x800 | 0x8000;

/**
 * FOS_OVERWRITEPROMPT, which the save dialog sets unless it is taken off.
 */
export const OVERWRITE_PROMPT = 0x2;

/**
 * The HRESULT `Show` answers when the person cancels (HRESULT_FROM_WIN32(ERROR_CANCELED)).
 */
export const CANCELED = 0x800704c7 | 0;

/**
 * `GetDisplayName`'s request for the item's full file system path (SIGDN_FILESYSPATH).
 */
const SIGDN_FILESYSPATH = 0x80058000;

/**
 * Where each method is in the dialog's and the shell item's tables of methods.
 */
export const DIALOG_METHODS = Object.freeze(
  {
    release: 2,
    show: 3,
    setFileTypes: 4,
    setOptions: 9,
    getOptions: 10,
    setFolder: 12,
    setFileName: 15,
    setTitle: 17,
    getResult: 20,
    setDefaultExtension: 22,
    /**
     * IShellItem::GetDisplayName.
     */
    getDisplayName: 5,
  } as const,
);

/**
 * A VARIANT's type tags for the values the dialog's methods take and answer.
 */
export const VARIANT_TYPES = Object.freeze({ i4: 3, ui4: 19, ui8: 21 } as const);

/**
 * The size of a VARIANT on 64-bit Windows: its type tag, padding, and 16 bytes of value.
 */
export const VARIANT_SIZE = 24;

/**
 * A GUID as the 16 bytes Windows reads: the first three groups little-endian, the rest as
 * written. Throws on anything that is not a GUID.
 */
export function guidBytes(text: string): Uint8Array {
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(
    text,
  );
  if (match === null) {
    throw new ArgumentError({ message: `not a GUID: ${text.slice(0, 40)}`, part: "shell" });
  }
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  const [, first = "", second = "", third = "", fourth = "", fifth = ""] = match;
  view.setUint32(0, parseInt(first, 16), true);
  view.setUint16(4, parseInt(second, 16), true);
  view.setUint16(6, parseInt(third, 16), true);
  const rest = `${fourth}${fifth}`;
  for (let index = 0; index < 8; index++) {
    bytes[8 + index] = parseInt(rest.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Text as Windows reads it: UTF-16 code units ending in a zero.
 */
export function wideString(text: string): Uint16Array {
  const units = new Uint16Array(text.length + 1);
  for (let index = 0; index < text.length; index++) units[index] = text.charCodeAt(index);
  return units;
}

/**
 * Text Windows wrote as UTF-16 code units, up to the first zero.
 */
export function readWideUnits(units: Uint16Array): string {
  const end = units.indexOf(0);
  let text = "";
  for (const unit of units.subarray(0, end === -1 ? units.length : end)) {
    text += String.fromCharCode(unit);
  }
  return text;
}

/**
 * One argument to a COM method: a 32-bit number, or a 64-bit one (an address).
 */
export type MethodArgument = { readonly ui4: number } | { readonly ui8: bigint };

/**
 * The VARIANT that carries one argument, as its 24 bytes.
 */
export function variantBytes(argument: MethodArgument): Uint8Array {
  const bytes = new Uint8Array(VARIANT_SIZE);
  const view = new DataView(bytes.buffer);
  if ("ui4" in argument) {
    view.setUint16(0, VARIANT_TYPES.ui4, true);
    view.setUint32(8, argument.ui4 >>> 0, true);
  } else {
    view.setUint16(0, VARIANT_TYPES.ui8, true);
    view.setBigUint64(8, BigInt.asUintN(64, argument.ui8), true);
  }
  return bytes;
}

/**
 * A request to choose a folder.
 */
export interface FolderRequest {
  /**
   * What the folder is for, as the dialog's title says it ("Choose where to create My vault").
   */
  readonly title: string;
  /**
   * The folder the dialog opens in, or null for Windows' own choice.
   */
  readonly startIn: string | null;
}

/**
 * A request to choose where to save one file.
 */
export interface SaveRequest {
  /**
   * What the file is, as the dialog's title says it ("Export Trip budget").
   */
  readonly title: string;
  /**
   * The folder the dialog opens in, or null for Windows' own choice.
   */
  readonly startIn: string | null;
  /**
   * The name filled in, extension included ("Trip budget.canvas").
   */
  readonly fileName: string;
  /**
   * The extension the file gets when the person types none, without its dot ("canvas").
   */
  readonly extension: string;
  /**
   * The file type's name in the dialog's list ("JSON Canvas").
   */
  readonly typeName: string;
}

const OLE32 = {
  CoInitializeEx: { parameters: ["usize", "u32"], result: "i32" },
  CoCreateInstance: { parameters: ["buffer", "usize", "u32", "buffer", "buffer"], result: "i32" },
  CoTaskMemAlloc: { parameters: ["usize"], result: "usize" },
  CoTaskMemFree: { parameters: ["usize"], result: "void" },
} as const;

const OLEAUT32 = {
  DispCallFunc: {
    parameters: ["usize", "usize", "u32", "u16", "u32", "buffer", "buffer", "buffer"],
    result: "i32",
  },
} as const;

const SHELL32 = {
  SHCreateItemFromParsingName: {
    parameters: ["buffer", "usize", "buffer", "buffer"],
    result: "i32",
  },
  ILCreateFromPathW: { parameters: ["buffer"], result: "usize" },
  ILFree: { parameters: ["usize"], result: "void" },
  SHOpenFolderAndSelectItems: { parameters: ["usize", "u32", "usize", "u32"], result: "i32" },
  ShellExecuteW: {
    parameters: ["usize", "buffer", "buffer", "usize", "usize", "i32"],
    result: "usize",
  },
} as const;

const KERNEL32 = {
  copyIn: { name: "RtlMoveMemory", parameters: ["usize", "buffer", "usize"], result: "void" },
  copyOut: { name: "RtlMoveMemory", parameters: ["buffer", "usize", "usize"], result: "void" },
  lstrlenW: { parameters: ["usize"], result: "i32" },
} as const;

/**
 * The dialog's calls into Windows.
 */
interface DialogLibraries {
  readonly ole32: Deno.DynamicLibrary<typeof OLE32>["symbols"];
  readonly oleaut32: Deno.DynamicLibrary<typeof OLEAUT32>["symbols"];
  readonly shell32: Deno.DynamicLibrary<typeof SHELL32>["symbols"];
  readonly kernel32: Deno.DynamicLibrary<typeof KERNEL32>["symbols"];
}

/**
 * The libraries, loaded on first use; null off Windows or without the grant.
 */
let libraries: DialogLibraries | null | undefined;

/**
 * Loads the libraries and readies COM on this thread, or answers null when the dialog cannot
 * be shown here.
 */
function load(): DialogLibraries | null {
  if (libraries !== undefined) return libraries;
  libraries = null;
  if (Deno.build.os !== "windows") return null;
  try {
    const loaded: DialogLibraries = {
      ole32: Deno.dlopen(DIALOG_LIBRARIES.ole32, OLE32).symbols,
      oleaut32: Deno.dlopen(DIALOG_LIBRARIES.oleaut32, OLEAUT32).symbols,
      shell32: Deno.dlopen(DIALOG_LIBRARIES.shell32, SHELL32).symbols,
      kernel32: Deno.dlopen(DIALOG_LIBRARIES.kernel32, KERNEL32).symbols,
    };
    // A single-threaded apartment, as the dialog needs; already initialized is fine.
    loaded.ole32.CoInitializeEx(0n, 0x2);
    libraries = loaded;
  } catch (error) {
    // A thread without the FFI grant cannot show the dialog, and that is all it means here; any
    // other failure to load a system library is logged, and the dialog is not offered either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    libraries = null;
  }
  return libraries;
}

/**
 * True when this thread can show the dialog.
 */
export function canChooseFolders(): boolean {
  return load() !== null;
}

/**
 * Memory from CoTaskMemAlloc for the values that need a fixed address, handed out in 8-byte
 * aligned slices and freed together.
 */
class NativeMemory {
  readonly #calls: DialogLibraries;
  readonly #base: bigint;
  readonly #size: number;
  #used = 0;

  constructor(calls: DialogLibraries, size: number) {
    this.#calls = calls;
    this.#size = size;
    this.#base = BigInt(calls.ole32.CoTaskMemAlloc(BigInt(size)));
    if (this.#base === 0n) {
      throw new LimitExceededError({ message: "no memory for the folder dialog", part: "shell" });
    }
  }

  /**
   * Copies `bytes` in and answers their address.
   */
  put(bytes: Uint8Array | Uint16Array): bigint {
    const length = bytes.byteLength;
    if (this.#used + length > this.#size) {
      throw new LimitExceededError({
        message: "the folder dialog ran out of memory",
        part: "shell",
        context: { limit: this.#size },
      });
    }
    const address = this.#base + BigInt(this.#used);
    this.#calls.kernel32.copyIn(address, bytes, BigInt(length));
    this.#used += Math.ceil(length / 8) * 8;
    return address;
  }

  /**
   * Reads `length` bytes from `address` (which this memory or Windows handed out).
   */
  get(address: bigint, length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    this.#calls.kernel32.copyOut(bytes, address, BigInt(length));
    return bytes;
  }

  free(): void {
    this.#calls.ole32.CoTaskMemFree(this.#base);
  }
}

/**
 * Calls method `slot` of the COM object at `object` with `values`, answering its HRESULT
 * (or, for Release, its count).
 */
function call(
  calls: DialogLibraries,
  object: bigint,
  slot: number,
  values: readonly MethodArgument[] = [],
): number {
  const memory = new NativeMemory(calls, 8 + values.length * VARIANT_SIZE);
  try {
    // Each argument becomes a VARIANT in fixed memory; DispCallFunc takes their types and
    // addresses side by side.
    const types = new Uint16Array(Math.max(values.length, 1));
    const addresses = new BigUint64Array(Math.max(values.length, 1));
    values.forEach((value, index) => {
      types[index] = "ui4" in value ? VARIANT_TYPES.ui4 : VARIANT_TYPES.ui8;
      addresses[index] = memory.put(variantBytes(value));
    });
    // The method's slot is a byte offset into its table; 4 is the standard calling convention.
    const result = new Uint8Array(VARIANT_SIZE);
    const failed = calls.oleaut32.DispCallFunc(
      object,
      BigInt(slot * 8),
      4,
      VARIANT_TYPES.i4,
      values.length,
      types,
      addresses,
      result,
    );
    if (failed < 0) throw windowsFailed("calling a dialog method", failed);
    return new DataView(result.buffer).getInt32(8, true);
  } finally {
    memory.free();
  }
}

/**
 * An HRESULT as eight hex digits.
 */
function hex(result: number): string {
  return (result >>> 0).toString(16).padStart(8, "0");
}

/**
 * Throws when a COM call failed.
 */
function check(result: number, what: string): void {
  if (result < 0) throw windowsFailed(what, result);
}

/**
 * The error for a call into Windows that failed: `shell.windows-failed`, an IOError, saying what
 * was asked and the HRESULT Windows answered.
 */
export function windowsFailed(what: string, result: number): IOError {
  return new IOError({
    code: "shell.windows-failed",
    message: `${what} failed (0x${hex(result)})`,
    context: { hresult: result >>> 0 },
  });
}

/**
 * The error for a dialog Windows answered no handle for: `shell.windows-failed`, an IOError.
 */
function notCreated(message: string): IOError {
  return new IOError({ code: "shell.windows-failed", message });
}

/**
 * The error for a dialog or a Windows call this thread cannot make: not Windows, or no FFI grant.
 */
function notHere(message: string): NotSupportedError {
  return new NotSupportedError({ message, part: "shell" });
}

/**
 * An 8-byte slot for an out parameter, and a way to read what was written there.
 */
function outSlot(memory: NativeMemory): { address: bigint; read: () => bigint } {
  const address = memory.put(new Uint8Array(8));
  return {
    address,
    read: () => new DataView(memory.get(address, 8).buffer).getBigUint64(0, true),
  };
}

/**
 * Shows the folder dialog and answers the chosen folder's full path, or null when the person
 * cancels. Throws when the dialog cannot be shown.
 */
export function chooseFolder(request: FolderRequest): string | null {
  const calls = load();
  if (calls === null) throw notHere("the folder dialog is not available here");
  const out = new BigUint64Array(1);
  check(
    calls.ole32.CoCreateInstance(
      guidBytes(CLSID_FILE_OPEN_DIALOG),
      0n,
      0x1,
      guidBytes(IID_FILE_OPEN_DIALOG),
      out,
    ),
    "creating the folder dialog",
  );
  const dialog = out[0] ?? 0n;
  if (dialog === 0n) throw notCreated("the folder dialog was not created");
  const memory = new NativeMemory(calls, 1024);
  try {
    return showDialog(calls, memory, dialog, request);
  } finally {
    memory.free();
    call(calls, dialog, DIALOG_METHODS.release);
  }
}

/**
 * Shows Windows' save dialog for one file and answers the chosen file's full path, or null when
 * the person cancels. Throws when the dialog cannot be shown.
 */
export function chooseSaveFile(request: SaveRequest): string | null {
  const calls = load();
  if (calls === null) throw notHere("the save dialog is not available here");
  const out = new BigUint64Array(1);
  check(
    calls.ole32.CoCreateInstance(
      guidBytes(CLSID_FILE_SAVE_DIALOG),
      0n,
      0x1,
      guidBytes(IID_FILE_SAVE_DIALOG),
      out,
    ),
    "creating the save dialog",
  );
  const dialog = out[0] ?? 0n;
  if (dialog === 0n) throw notCreated("the save dialog was not created");
  const memory = new NativeMemory(calls, 4096);
  try {
    // The options, then the name filled in, its extension and its one file type.
    setOptions(calls, memory, dialog, (options) => (options & ~OVERWRITE_PROMPT) | SAVE_OPTIONS);
    const name = memory.put(wideString(request.fileName));
    call(calls, dialog, DIALOG_METHODS.setFileName, [{ ui8: name }]);
    const extension = memory.put(wideString(request.extension));
    call(calls, dialog, DIALOG_METHODS.setDefaultExtension, [{ ui8: extension }]);
    setFileType(calls, memory, dialog, request);
    return showAndRead(calls, memory, dialog, request);
  } finally {
    memory.free();
    call(calls, dialog, DIALOG_METHODS.release);
  }
}

/**
 * Gives the save dialog its one file type: the type's name and `*.<extension>`, as a
 * COMDLG_FILTERSPEC (two text addresses) in fixed memory.
 */
function setFileType(
  calls: DialogLibraries,
  memory: NativeMemory,
  dialog: bigint,
  request: SaveRequest,
): void {
  const name = memory.put(wideString(request.typeName));
  const pattern = memory.put(wideString(`*.${request.extension}`));
  const filter = memory.put(new Uint8Array(new BigUint64Array([name, pattern]).buffer));
  call(calls, dialog, DIALOG_METHODS.setFileTypes, [{ ui4: 1 }, { ui8: filter }]);
}

/**
 * Reads the dialog's options and sets them to what `change` makes of them.
 */
function setOptions(
  calls: DialogLibraries,
  memory: NativeMemory,
  dialog: bigint,
  change: (options: number) => number,
): void {
  const options = outSlot(memory);
  check(
    call(calls, dialog, DIALOG_METHODS.getOptions, [{ ui8: options.address }]),
    "reading the options",
  );
  const chosen = change(Number(options.read() & 0xffffffffn)) >>> 0;
  check(call(calls, dialog, DIALOG_METHODS.setOptions, [{ ui4: chosen }]), "setting the options");
}

/**
 * Opens File Explorer on the folder that holds `path`, with `path` selected (Show in File
 * Explorer). Answers false when Windows can't find `path`; throws when Explorer can't be asked.
 */
export function showInExplorer(path: string): boolean {
  const calls = load();
  if (calls === null) throw notHere("File Explorer can't be opened from here");
  // The shell parses only backslashes, though the rest of Windows takes either.
  const item = calls.shell32.ILCreateFromPathW(wideString(path.replaceAll("/", "\\")));
  if (item === 0n) return false;
  try {
    // With no items listed, Windows opens the item's own folder with the item selected.
    check(calls.shell32.SHOpenFolderAndSelectItems(item, 0, 0n, 0), "opening File Explorer");
    return true;
  } finally {
    calls.shell32.ILFree(item);
  }
}

/**
 * What ShellExecuteW answers above when it opened what it was given; 32 and below are its
 * errors.
 */
const SHELL_EXECUTE_OK = 32n;

/**
 * Windows' "show it in its normal window" for the program the address opens in.
 */
const SW_SHOWNORMAL = 1;

/**
 * Opens a web or email address in the person's default browser or mail program (#226,
 * ADR-0119). The worker reads the address with `readOpenUrl` first, so only `https:`, `http:` and
 * `mailto:` reach Windows; answers whether Windows opened it.
 */
export function openInBrowser(url: string): boolean {
  const calls = load();
  if (calls === null) throw notHere("links can't be opened from here");
  const opened = calls.shell32.ShellExecuteW(
    0n,
    wideString("open"),
    wideString(url),
    0n,
    0n,
    SW_SHOWNORMAL,
  );
  return BigInt(opened) > SHELL_EXECUTE_OK;
}

/**
 * Sets the dialog up, shows it, and reads the folder chosen.
 */
function showDialog(
  calls: DialogLibraries,
  memory: NativeMemory,
  dialog: bigint,
  request: FolderRequest,
): string | null {
  setOptions(calls, memory, dialog, (options) => options | FOLDER_OPTIONS);
  return showAndRead(calls, memory, dialog, request);
}

/**
 * Titles the dialog, opens it in its start folder, shows it, and reads the path chosen.
 */
function showAndRead(
  calls: DialogLibraries,
  memory: NativeMemory,
  dialog: bigint,
  request: FolderRequest,
): string | null {
  const title = memory.put(wideString(request.title.slice(0, 200)));
  call(calls, dialog, DIALOG_METHODS.setTitle, [{ ui8: title }]);
  if (request.startIn !== null) setStartFolder(calls, dialog, request.startIn);
  // Shown without an owner window; the core keeps to one dialog at a time instead.
  const shown = call(calls, dialog, DIALOG_METHODS.show, [{ ui8: 0n }]);
  if (shown === CANCELED) return null;
  check(shown, "showing the dialog");
  const result = outSlot(memory);
  check(
    call(calls, dialog, DIALOG_METHODS.getResult, [{ ui8: result.address }]),
    "reading the choice",
  );
  const item = result.read();
  if (item === 0n) return null;
  try {
    return itemPath(calls, memory, item);
  } finally {
    call(calls, item, DIALOG_METHODS.release);
  }
}

/**
 * The full path of a shell item, read from the text Windows allocates for it.
 */
function itemPath(calls: DialogLibraries, memory: NativeMemory, item: bigint): string | null {
  const name = outSlot(memory);
  check(
    call(calls, item, DIALOG_METHODS.getDisplayName, [
      { ui4: SIGDN_FILESYSPATH },
      { ui8: name.address },
    ]),
    "reading the chosen path",
  );
  const text = name.read();
  if (text === 0n) return null;
  try {
    // A path is at most 32,767 units; its length is read first so nothing past it is read.
    const length = Math.min(Math.max(calls.kernel32.lstrlenW(text), 0), 32_767);
    return readWideUnits(new Uint16Array(memory.get(text, length * 2).buffer));
  } finally {
    calls.ole32.CoTaskMemFree(text);
  }
}

/**
 * Opens the dialog in `folder`, when Windows knows it; otherwise the dialog keeps its own.
 */
function setStartFolder(calls: DialogLibraries, dialog: bigint, folder: string): void {
  const out = new BigUint64Array(1);
  const made = calls.shell32.SHCreateItemFromParsingName(
    // The shell parses only backslashes, though the rest of Windows takes either.
    wideString(folder.replaceAll("/", "\\")),
    0n,
    guidBytes(IID_SHELL_ITEM),
    out,
  );
  const item = out[0] ?? 0n;
  if (made < 0 || item === 0n) return;
  call(calls, dialog, DIALOG_METHODS.setFolder, [{ ui8: item }]);
  call(calls, item, DIALOG_METHODS.release);
}
