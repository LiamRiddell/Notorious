import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError, IOError, NotSupportedError } from "@notorious/validation/errors";
import {
  CANCELED,
  canChooseFolders,
  chooseFolder,
  CLSID_FILE_OPEN_DIALOG,
  DIALOG_LIBRARIES,
  DIALOG_METHODS,
  FOLDER_OPTIONS,
  guidBytes,
  IID_FILE_OPEN_DIALOG,
  IID_SHELL_ITEM,
  wideString,
} from "../module.ts";
import { readWideUnits, VARIANT_SIZE, variantBytes, windowsFailed } from "../src/win32Dialog.ts";

/**
 * The bytes as hex, for comparing with how Windows lays a GUID out.
 */
function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.test("guidBytes lays out the first three groups little-endian and the rest as written", () => {
  assertEquals(hex(guidBytes(IID_SHELL_ITEM)), "1e6d824318e7ee42bc55a1e261c37bfe");
  assertEquals(hex(guidBytes(CLSID_FILE_OPEN_DIALOG)), "9c5a1cdc8ae8de4da5a160f82a20aef7");
  assertEquals(hex(guidBytes(IID_FILE_OPEN_DIALOG)), "88727cd5add46847be029d969532d960");
  // Lowercase reads the same as uppercase.
  assertEquals(guidBytes(IID_SHELL_ITEM.toLowerCase()), guidBytes(IID_SHELL_ITEM));
});

Deno.test("guidBytes refuses anything that is not a GUID", () => {
  const hostile = [
    "",
    "{43826D1E-E718-42EE-BC55-A1E261C37BFE}",
    "43826D1E-E718-42EE-BC55-A1E261C37BF",
    "43826D1E-E718-42EE-BC55-A1E261C37BFEX",
    "G3826D1E-E718-42EE-BC55-A1E261C37BFE",
    "__proto__",
    "x".repeat(100_000),
  ];
  for (const text of hostile) {
    const error = assertThrows(() => guidBytes(text), ArgumentError);
    assertEquals([error.code, error.part], ["argument.invalid", "shell"]);
    // The log keeps at most the first 40 characters of what was given.
    assertEquals(error.message.length <= "not a GUID: ".length + 40, true);
  }
});

Deno.test("wideString ends in a zero and keeps every UTF-16 unit, and readWideUnits stops at the zero", () => {
  assertEquals([...wideString("C:\\")], [67, 58, 92, 0]);
  assertEquals([...wideString("")], [0]);
  const text = "Caf\u00e9 \u{1F4C1} \u202Eevil";
  assertEquals(readWideUnits(wideString(text)), text);
  assertEquals(readWideUnits(new Uint16Array([65, 0, 66])), "A");
  assertEquals(readWideUnits(new Uint16Array([65, 66])), "AB", "no zero reads the whole");
  assertEquals(readWideUnits(new Uint16Array(0)), "");
});

Deno.test("variantBytes tags a 32-bit and a 64-bit argument and puts the value at byte 8", () => {
  const small = new DataView(variantBytes({ ui4: FOLDER_OPTIONS }).buffer);
  assertEquals(small.byteLength, VARIANT_SIZE);
  assertEquals(small.getUint16(0, true), 19);
  assertEquals(small.getUint32(8, true), 0x860);
  const large = new DataView(variantBytes({ ui8: 0x1234_5678_9abcn }).buffer);
  assertEquals(large.getUint16(0, true), 21);
  assertEquals(large.getBigUint64(8, true), 0x1234_5678_9abcn);
  // Out-of-range values wrap rather than throw: a negative address is never made.
  assertEquals(
    new DataView(variantBytes({ ui8: -1n }).buffer).getBigUint64(8, true),
    0xffff_ffff_ffff_ffffn,
  );
  assertEquals(new DataView(variantBytes({ ui4: -1 }).buffer).getUint32(8, true), 0xffff_ffff);
});

Deno.test("the dialog's constants match Windows' own", () => {
  assertEquals(CANCELED, 0x800704c7 | 0);
  assertEquals(CANCELED < 0, true, "an HRESULT failure is negative as an i32");
  assertEquals(FOLDER_OPTIONS, 0x20 | 0x40 | 0x800);
  assertEquals(DIALOG_METHODS.show, 3);
  assertEquals(DIALOG_METHODS.getResult, 20);
  assertEquals(DIALOG_METHODS.getDisplayName, 5);
});

Deno.test("the dialog loads four system libraries, each by its full path", () => {
  assertEquals(Object.keys(DIALOG_LIBRARIES), ["ole32", "oleaut32", "shell32", "kernel32"]);
  for (const path of Object.values(DIALOG_LIBRARIES)) {
    assertEquals(path.startsWith("C:/Windows/System32/"), true, path);
    assertEquals(path.endsWith(".dll"), true, path);
  }
});

Deno.test("without the FFI grant the dialog is not available, and choosing refuses honestly", () => {
  // The tests run without --allow-ffi, as every thread but the dialog worker does.
  assertEquals(canChooseFolders(), false);
  const error = assertThrows(
    () => chooseFolder({ title: "Choose a folder", startIn: null }),
    NotSupportedError,
  );
  assertEquals([error.code, error.part], ["operation.not-supported", "shell"]);
});

Deno.test("windowsFailed names the call and the HRESULT as an IOError the watchdog may retry", () => {
  const error = windowsFailed("opening File Explorer", -2147467259);
  assertEquals(error instanceof IOError, true);
  assertEquals([error.code, error.part, error.severity, error.recovery], [
    "shell.windows-failed",
    "shell",
    "recoverable",
    "retry",
  ]);
  // E_FAIL, read as the unsigned number Windows documents it as.
  assertEquals(error.context["hresult"], 0x80004005);
  assertEquals(error.message, "opening File Explorer failed (0x80004005)");
  // The lowest and the highest failing HRESULT.
  assertEquals(windowsFailed("a call", -1).context["hresult"], 0xffffffff);
  assertEquals(windowsFailed("a call", -0x80000000).context["hresult"], 0x80000000);
});
