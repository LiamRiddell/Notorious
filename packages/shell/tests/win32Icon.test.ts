import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { ArgumentOutOfRangeError, FormatError } from "@notorious/validation/errors";
import {
  checkWindowSpecification,
  icoImages,
  type IconImage,
  iconSetter,
  imageFor,
  loadWin32IconApi,
  MAX_ICON_FILE_BYTES,
  MAX_ICON_IMAGES,
  ShellError,
  type Win32IconApi,
  type WindowHandle,
  WindowIcon,
} from "../module.ts";

/**
 * Any object stands in for a handle: the fake never reads it, and making a real one needs FFI.
 */
function standIn(name: string): WindowHandle {
  const holder: object = { [name]: {} };
  return Reflect.get(holder, name);
}

const WINDOW = standIn("window");
const OTHER_WINDOW = standIn("other");

/**
 * The start of a PNG of `width` by `height`: its signature and IHDR header, which is all the
 * icon reader looks at; the rest is filler.
 */
function pngHeader(width: number, height = width, filler = 8): Uint8Array {
  const bytes = new Uint8Array(24 + filler);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/**
 * An ICO file holding these images, laid out as tools/ico.ts lays one out.
 */
function ico(images: readonly Uint8Array[], declared = images.length): Uint8Array {
  const headerLength = 6 + 16 * images.length;
  const out = new Uint8Array(headerLength + images.reduce((sum, png) => sum + png.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, declared, true);
  let offset = headerLength;
  images.forEach((png, i) => {
    view.setUint32(6 + 16 * i + 8, png.length, true);
    view.setUint32(6 + 16 * i + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}

const SIZES = [16, 32, 48, 64, 128, 256];
const BRAND_ICO = ico(SIZES.map((size) => pngHeader(size)));

/**
 * A stand-in for Windows that records each icon it makes and each window it dresses.
 */
function fakeIconApi(sizes = { big: 32, small: 16 }, refuse = false) {
  const calls: string[] = [];
  const api: Win32IconApi = {
    iconSizes: () => sizes,
    createIcon(png, size) {
      const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
      calls.push(`create ${view.getUint32(16)} at ${size}`);
      return refuse ? null : standIn(`icon${size}`);
    },
    setIcons: (window, big, small) =>
      void calls.push(
        `set ${window === WINDOW ? "window" : "other"} ${big === small ? "same" : "two"}`,
      ),
  };
  return { api, calls };
}

Deno.test("icoImages reads every PNG of the app's own icon file", async () => {
  const bytes = await Deno.readFile(
    new URL("../../../apps/desktop/icons/notorious.ico", import.meta.url),
  );
  assertEquals(icoImages(bytes).map((image) => image.size), SIZES);
  assertEquals(icoImages(BRAND_ICO).map((image) => image.size), SIZES);
});

Deno.test("icoImages: an icon of one image, and one at 1 px, are read", () => {
  assertEquals(icoImages(ico([pngHeader(1)])).map((image) => image.size), [1]);
  assertEquals(icoImages(ico([pngHeader(256)])).map((image) => image.size), [256]);
});

Deno.test("icoImages refuses anything that is not an icon file", () => {
  const cursor = ico([pngHeader(32)]);
  new DataView(cursor.buffer).setUint16(2, 2, true);
  const reserved = ico([pngHeader(32)]);
  new DataView(reserved.buffer).setUint16(0, 1, true);
  // Too short for an icon's header: out of range.
  for (const bytes of [new Uint8Array(0), new Uint8Array(5)]) {
    const error = assertThrows(() => icoImages(bytes), ArgumentOutOfRangeError);
    assertEquals(error.code, "argument.out-of-range");
    assertEquals(error.context["limit"], MAX_ICON_FILE_BYTES);
  }
  // Long enough, but not an icon: malformed.
  const hostile = [
    new Uint8Array(6),
    cursor,
    reserved,
    new TextEncoder().encode("<script>alert(1)</script>"),
    pngHeader(32),
  ];
  for (const bytes of hostile) {
    assertEquals(assertThrows(() => icoImages(bytes), FormatError).code, "data.malformed");
  }
});

Deno.test("icoImages: hostile: oversized files and image counts are refused", () => {
  const huge = new Uint8Array(MAX_ICON_FILE_BYTES + 1);
  huge.set(BRAND_ICO);
  assertThrows(() => icoImages(huge), ArgumentOutOfRangeError);
  const many = Array.from({ length: MAX_ICON_IMAGES + 1 }, (_, i) => pngHeader(i + 1));
  const tooMany = assertThrows(() => icoImages(ico(many)), ArgumentOutOfRangeError);
  assertEquals(tooMany.context["limit"], MAX_ICON_IMAGES);
  // A count that claims more entries than the file holds, and a count of none.
  assertThrows(() => icoImages(ico([pngHeader(16)], 4000)), ArgumentOutOfRangeError);
  assertThrows(() => icoImages(ico([pngHeader(16)], 0)), ArgumentOutOfRangeError);
});

Deno.test("icoImages: hostile: entries that point outside the file or into the header are passed over", () => {
  const bytes = ico([pngHeader(16), pngHeader(32)]);
  const view = new DataView(bytes.buffer);
  view.setUint32(6 + 8, 0xffffffff, true); // the first entry's length runs past the end
  assertEquals(icoImages(bytes).map((image) => image.size), [32]);
  view.setUint32(6 + 16 + 12, 0, true); // the second entry starts inside the header
  assertEquals(assertThrows(() => icoImages(bytes), FormatError).part, "shell");
});

Deno.test("icoImages: bitmaps, non-square or oversized PNGs and repeated sizes are passed over", () => {
  const bitmap = new Uint8Array(40);
  const images = icoImages(
    ico([bitmap, pngHeader(32, 16), pngHeader(512), pngHeader(48), pngHeader(48)]),
  );
  assertEquals(images.map((image) => image.size), [48]);
  assertThrows(() => icoImages(ico([bitmap])), FormatError);
});

Deno.test("icoImages: hostile: values that are not bytes are refused", () => {
  for (const value of VALUE_EDGES) {
    // Read as a value from outside would be, then handed over.
    const holder: object = { value };
    const bytes: Uint8Array = Reflect.get(holder, "value");
    assertThrows(() => icoImages(bytes), ArgumentOutOfRangeError);
  }
});

Deno.test("imageFor takes the smallest image at least as big, or the largest", () => {
  const images = icoImages(BRAND_ICO);
  const sizeFor = (size: number) => imageFor(images, size)?.size;
  assertEquals(sizeFor(16), 16, "the small cut at 100%");
  assertEquals(sizeFor(20), 32, "125%: shrink the 32");
  assertEquals(sizeFor(24), 32, "150%");
  assertEquals(sizeFor(32), 32);
  assertEquals(sizeFor(40), 48);
  assertEquals(sizeFor(256), 256);
  assertEquals(sizeFor(1), 16);
});

Deno.test("imageFor: hostile sizes fall back, and no images give null", () => {
  const images = icoImages(BRAND_ICO);
  for (const size of NUMERIC_EDGES) {
    const chosen = imageFor(images, size);
    assert(chosen !== null && SIZES.includes(chosen.size), String(size));
  }
  assertEquals(imageFor(images, Number.NaN)?.size, 32);
  assertEquals(imageFor(images, 100_000)?.size, 256);
  const none: IconImage[] = [];
  assertEquals(imageFor(none, 32), null);
});

Deno.test("WindowIcon makes the icon once and gives every window the same big and small", () => {
  const { api, calls } = fakeIconApi();
  const icon = new WindowIcon(api, BRAND_ICO);
  assertEquals(calls, [], "nothing is made before a window needs it");
  assert(icon.apply(WINDOW));
  assert(icon.apply(OTHER_WINDOW));
  assertEquals(calls, ["create 32 at 32", "create 16 at 16", "set window two", "set other two"]);
});

Deno.test("WindowIcon at 150% draws the 48 and shrinks the 32 to the small size", () => {
  const { api, calls } = fakeIconApi({ big: 48, small: 24 });
  assert(new WindowIcon(api, BRAND_ICO).apply(WINDOW));
  assertEquals(calls.slice(0, 2), ["create 48 at 48", "create 32 at 24"]);
});

Deno.test("WindowIcon: Windows refusing to make the icon leaves the window as it was", () => {
  const { api, calls } = fakeIconApi(undefined, true);
  const icon = new WindowIcon(api, BRAND_ICO);
  assertEquals(icon.apply(WINDOW), false);
  assertEquals(icon.apply(WINDOW), false, "and is not asked again");
  assertEquals(calls, ["create 32 at 32", "create 16 at 16"]);
});

Deno.test("WindowIcon refuses a file that is not an icon before any window", () => {
  const { api, calls } = fakeIconApi();
  assertThrows(() => new WindowIcon(api, new TextEncoder().encode("not an icon")), FormatError);
  assertEquals(calls, []);
});

Deno.test("iconSetter makes each icon file's icon once and does nothing without Windows", () => {
  const { api, calls } = fakeIconApi();
  let loads = 0;
  const set = iconSetter(() => (loads++, api));
  assert(set(WINDOW, BRAND_ICO));
  assert(set(OTHER_WINDOW, BRAND_ICO));
  assertEquals(loads, 1);
  assertEquals(calls.filter((call) => call.startsWith("create")).length, 2);
  const none = iconSetter(() => null);
  assertEquals(none(WINDOW, BRAND_ICO), false);
});

Deno.test("loadWin32IconApi answers null without the --allow-ffi grant or off Windows", () => {
  // The tests run without --allow-ffi, as the core's threads do.
  assertEquals(loadWin32IconApi(), null);
});

Deno.test("a window specification takes an icon file, and refuses one that is not", () => {
  const specification = { title: "Notorious", width: 800, height: 600, html: "<p>hi</p>" };
  checkWindowSpecification({ ...specification, icon: BRAND_ICO });
  const hostile: unknown[] = [
    new Uint8Array(0),
    new TextEncoder().encode("<script>alert(1)</script>"),
    new Uint8Array(MAX_ICON_FILE_BYTES + 1),
    "notorious.ico",
    [0, 0, 1, 0],
    ...PROTOTYPE_WORDS,
    ...VALUE_EDGES.filter((value) => value !== undefined),
  ];
  for (const value of hostile) {
    const holder: object = { value };
    const icon: Uint8Array = Reflect.get(holder, "value");
    assertThrows(() => checkWindowSpecification({ ...specification, icon }), ShellError, "icon");
  }
});
