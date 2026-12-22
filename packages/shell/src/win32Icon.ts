/**
 * @module
 * The window's own icon on Windows (#1224, ADR-0009's addendum). `deno desktop --icon` puts the Clover in the
 * executable's resources, but the window the runtime makes has no icon of its own: no `WM_SETICON`
 * and no class icon. The taskbar, Alt+Tab and the system menu read the window's icon, not the
 * file's, so they showed Windows' generic application icon. This file reads the app's ICO file,
 * makes an icon at the sizes Windows asks for, and gives it to the window as its big and small
 * icon and to its window class, through `user32.dll` alone, which the frame already loads.
 *
 * ```mermaid
 * flowchart LR
 *   File[notorious.ico bytes] --> Read[icoImages: PNG entries, checked]
 *   Read --> Pick[imageFor: big and small size]
 *   Pick --> Make[CreateIconFromResourceEx]
 *   Make --> Window[WM_SETICON big and small]
 *   Make --> Class[GCLP_HICON and GCLP_HICONSM]
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { icoImages, type IconImage, imageFor } from "./iconFile.ts";
import { WIN32_LIBRARIES, type WindowHandle } from "./win32Frame.ts";

/**
 * The Windows calls that give a window its icon, so tests can stand in for Windows.
 */
export interface Win32IconApi {
  /**
   * The sizes Windows draws a window's big and small icon at for this process, in pixels.
   */
  iconSizes(): { readonly big: number; readonly small: number };
  /**
   * Makes an icon from PNG bytes at `size` pixels, or answers null when Windows refuses.
   */
  createIcon(png: Uint8Array, size: number): WindowHandle | null;
  /**
   * Gives the window, and its window class, this big and small icon, without waiting on the
   * window's thread.
   */
  setIcons(window: WindowHandle, big: WindowHandle, small: WindowHandle): void;
}

/**
 * The app's icon, made once at the sizes Windows asks for and given to each window that opens.
 * The icons live as long as the process, as a window's icon must.
 */
export class WindowIcon {
  readonly #api: Win32IconApi;
  readonly #images: readonly IconImage[];
  #made: { readonly big: WindowHandle; readonly small: WindowHandle } | null | undefined;

  /**
   * Reads the ICO file's images now, so a file that is not an icon is refused before any window.
   */
  constructor(api: Win32IconApi, ico: Uint8Array) {
    this.#api = api;
    this.#images = icoImages(ico);
  }

  /**
   * Gives the window the icon; answers false, leaving the window as it was, when Windows could
   * not make it.
   */
  apply(window: WindowHandle): boolean {
    // Made once: a Windows that refused is not asked again for every window.
    if (this.#made === undefined) this.#made = this.#make();
    if (this.#made === null) return false;
    this.#api.setIcons(window, this.#made.big, this.#made.small);
    return true;
  }

  #make(): { readonly big: WindowHandle; readonly small: WindowHandle } | null {
    const sizes = this.#api.iconSizes();
    const bigImage = imageFor(this.#images, sizes.big);
    const smallImage = imageFor(this.#images, sizes.small);
    if (bigImage === null || smallImage === null) return null;
    const big = this.#api.createIcon(bigImage.png, sizes.big);
    const small = this.#api.createIcon(smallImage.png, sizes.small);
    return big === null || small === null ? null : { big, small };
  }
}

/**
 * The sizes Windows draws icons at when it cannot say: 32 and 16 pixels, as at 100%.
 */
const FALLBACK_SIZES = Object.freeze({ big: 32, small: 16 } as const);
const SM_CXICON = 11;
const SM_CXSMICON = 49;
const WM_SETICON = 0x0080;
const ICON_SMALL = 0n;
const ICON_BIG = 1n;
const GCLP_HICON = -14;
const GCLP_HICONSM = -34;
/**
 * The resource format version CreateIconFromResourceEx expects for an icon made since Windows 3.
 */
const ICON_RESOURCE_VERSION = 0x00030000;

// The icon handle goes into a message and a class slot as a pointer, so the grant never has to
// turn a pointer into a number (which needs FFI rights beyond the two libraries).
const ICON_USER32 = {
  GetSystemMetrics: { parameters: ["i32"], result: "i32" },
  CreateIconFromResourceEx: {
    parameters: ["buffer", "u32", "i32", "u32", "i32", "i32", "u32"],
    result: "pointer",
  },
  PostIconMessage: {
    name: "PostMessageW",
    parameters: ["pointer", "u32", "usize", "pointer"],
    result: "i32",
  },
  SetClassIcon: {
    name: "SetClassLongPtrW",
    parameters: ["pointer", "i32", "pointer"],
    result: "pointer",
  },
} as const;

/**
 * A size Windows reports, or the fallback when it reports nothing sensible.
 */
function metric(value: number, fallback: number): number {
  return Number.isInteger(value) && value >= 8 && value <= 256 ? value : fallback;
}

/**
 * Loads `user32.dll` for the icon calls, or answers null on any platform but Windows, or when the
 * build has not granted it.
 */
export function loadWin32IconApi(): Win32IconApi | null {
  if (Deno.build.os !== "windows") return null;
  let user32: Deno.DynamicLibrary<typeof ICON_USER32>["symbols"];
  try {
    user32 = Deno.dlopen(WIN32_LIBRARIES.user32, ICON_USER32).symbols;
  } catch (error) {
    // A build without the FFI grant keeps the runtime's own icon, as it is meant to; any other
    // failure to load the library is logged, and the own icon is kept either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    return null;
  }
  return {
    iconSizes: () => ({
      big: metric(user32.GetSystemMetrics(SM_CXICON), FALLBACK_SIZES.big),
      small: metric(user32.GetSystemMetrics(SM_CXSMICON), FALLBACK_SIZES.small),
    }),
    createIcon(png, size) {
      // Windows reads the PNG from the buffer while the call runs and keeps its own copy.
      const icon: Deno.PointerValue = user32.CreateIconFromResourceEx(
        png,
        png.length,
        1,
        ICON_RESOURCE_VERSION,
        size,
        size,
        0,
      );
      return icon;
    },
    setIcons(window, big, small) {
      user32.PostIconMessage(window, WM_SETICON, ICON_BIG, big);
      user32.PostIconMessage(window, WM_SETICON, ICON_SMALL, small);
      user32.SetClassIcon(window, GCLP_HICON, big);
      user32.SetClassIcon(window, GCLP_HICONSM, small);
    },
  };
}
