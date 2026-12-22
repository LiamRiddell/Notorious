/**
 * @module
 * A vault's files leave it safely (#1676): hostile labels export under names every system
 * accepts, a file's extension comes from its sniffed type alone, HTML, SVG, a program and a
 * shortcut export inert, and the asset list is the same bytes whoever writes it.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  exportedAssetName,
  exportExtension,
  INTERNET_ZONE,
  sortedJson,
  UNKNOWN_EXTENSION,
} from "../module.ts";

/**
 * Whether `name` is one Windows, macOS and Linux all accept and none of them runs as a shortcut.
 */
function isSafe(name: string): boolean {
  if (/[<>:"/\\|?*]/.test(name)) return false;
  // A control character, below the space, is in no safe name.
  if (Array.from(name).some((character) => (character.codePointAt(0) ?? 0) < 0x20)) return false;
  if (name.startsWith(".") || name.endsWith(".") || name.endsWith(" ")) return false;
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(name)) return false;
  if (/\.(url|lnk|scf|library-ms|desktop|exe|bat|cmd|ps1|html?|svg|js)$/i.test(name)) return false;
  return name.length <= 120 && name.toLowerCase() !== "desktop.ini";
}

Deno.test("asset export: hostile labels export under safe names", () => {
  const taken = new Set<string>();
  const labels = [
    "CON",
    "con.txt",
    "a:b",
    "..",
    ".",
    "",
    "x".repeat(300),
    "report\u2024pdf",
    "report\uFF0Eexe",
    "desktop.ini",
    "Desktop",
    "../../escape",
    "C:\\Windows\\system32",
    "name\u202Etxt.exe",
    "trailing. ",
  ];
  const names = labels.map((label) => exportedAssetName(label, "text/plain", taken));
  for (const name of names) assert(isSafe(name), name);
  assertEquals(new Set(names.map((name) => name.toLowerCase())).size, names.length);
  assertEquals(names[0], "_CON.txt");
  assertEquals(names[3], "Untitled.txt");
});

Deno.test("asset export: the extension is the sniffed type's, never the label's", () => {
  const taken = new Set<string>();
  assertEquals(exportedAssetName("photo.png", "image/png", taken), "photo.png");
  assertEquals(
    exportedAssetName("invoice.pdf.exe", "application/pdf", taken),
    "invoice.pdf.exe.pdf",
  );
  // A program, a shortcut and anything unknown are written as bytes to look at, not to run.
  assertEquals(exportedAssetName("setup.exe", "application/x-msdownload", taken), "setup.exe.bin");
  assertEquals(exportedAssetName("site.url", "text/x-url", taken), "site.url.bin");
  assertEquals(exportedAssetName("evil.lnk", "", taken), "evil.lnk.bin");
  assertEquals(exportExtension("__proto__"), UNKNOWN_EXTENSION);
  assertEquals(exportExtension("constructor"), UNKNOWN_EXTENSION);
});

Deno.test("asset export: HTML and SVG are written as text, so neither runs", () => {
  const taken = new Set<string>();
  assertEquals(exportedAssetName("page.html", "text/html", taken), "page.html.txt");
  assertEquals(exportedAssetName("logo.svg", "image/svg+xml", taken), "logo.svg.txt");
  assertEquals(exportedAssetName("logo.svg", "image/svg+xml", taken), "logo (2).svg.txt");
  assertEquals(INTERNET_ZONE, "[ZoneTransfer]\r\nZoneId=3\r\n");
});

Deno.test("asset export: the asset list is the same bytes whatever order it was built in", () => {
  const first = { b: [2, { y: 1, x: 2 }], a: "one", c: null };
  const second = { c: null, a: "one", b: [2, { x: 2, y: 1 }] };
  assertEquals(sortedJson(first), sortedJson(second));
  assertEquals(sortedJson(first), '{"a":"one","b":[2,{"x":2,"y":1}],"c":null}');
  assertEquals(
    sortedJson({ n: Number.NaN, i: Infinity, u: undefined }),
    '{"i":null,"n":null,"u":null}',
  );
});

Deno.test("asset export: prototype names are labels and keys like any other", async () => {
  await expectPrototypeUntouched(() => {
    const taken = new Set<string>();
    for (const word of PROTOTYPE_WORDS) {
      assert(isSafe(exportedAssetName(word, "text/plain", taken)));
    }
    const keyed = Object.fromEntries(PROTOTYPE_WORDS.map((word) => [word, 1]));
    assert(sortedJson(keyed).startsWith("{"));
  });
});
