/**
 * The strict checks of untrusted files (fileChecks.ts, #1665, #1685): the review's `sec_sniff`
 * cases each refused or retyped, every format told by its bytes and never its name, JSON held to
 * its depth and size, a gigabyte of `[` refused by its size within the budget, and names cleaned
 * of everything Windows refuses, streams, devices and look-alike dots.
 */
import { assert, assertEquals } from "@std/assert";
import { checkFile, cleanFileName, jsonDepth, MAX_FILE_NAME } from "../src/blocks/fileChecks.ts";
import { assertFasterThan } from "#test-kit";

const encoder = new TextEncoder();

/**
 * Bytes of text.
 */
function text(value: string): Uint8Array {
  return encoder.encode(value);
}

/**
 * The smallest PNG header: signature, IHDR with a width and a height.
 */
function png(width = 4, height = 3): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  bytes.set(text("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/**
 * An ISO media file: one `ftyp` box of `brand`, then a `free` box.
 */
function mp4(brand = "isom", tail: Uint8Array = new Uint8Array(0)): Uint8Array {
  const bytes = new Uint8Array(32 + tail.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 16);
  bytes.set(text("ftyp"), 4);
  bytes.set(text(brand), 8);
  view.setUint32(16, 16 + tail.length);
  bytes.set(text("free"), 20);
  bytes.set(tail, 32);
  return bytes;
}

/**
 * The type a check answers, or its refusal's problem.
 */
function verdict(bytes: Uint8Array, name = ""): string {
  const check = checkFile(bytes, name);
  return check.ok ? check.type : `refused:${check.problem}`;
}

Deno.test("file checks: the review's sec_sniff cases are each refused or retyped", () => {
  // An HTML page carrying a PDF marker, named report.pdf: no PDF starts there, so it is refused.
  assertEquals(
    verdict(text("<html><body>%PDF-1.7</body></html>"), "report.pdf"),
    "refused:bad_pdf",
  );
  // ftyp then SVG, named clip.mp4: its boxes do not add up.
  const ftypSvg = new Uint8Array([...mp4().subarray(0, 16), ...text("<svg onload=alert(1)>")]);
  assertEquals(verdict(ftypSvg, "clip.mp4"), "refused:bad_mp4");
  // HTML named notes.txt is kept as HTML, never as text, and so never shown.
  assertEquals(verdict(text("<!doctype html><script>x()</script>"), "notes.txt"), "text/html");
  // An SVG with a script, or an event handler, is refused.
  assertEquals(verdict(text('<svg xmlns="x"><script>1</script></svg>')), "refused:unsafe_svg");
  assertEquals(verdict(text('<svg onload="x()"></svg>')), "refused:unsafe_svg");
  // JSON 100,000 levels deep.
  assertEquals(
    verdict(text("[".repeat(100_000) + "]".repeat(100_000)), "deep.json"),
    "refused:deep_json",
  );
  // A PDF whose first kilobytes also hold HTML is a polyglot.
  assertEquals(verdict(text("%PDF-1.7\n<html><script>1</script>")), "refused:polyglot");
  // A picture with a ZIP inside its first kilobytes is a polyglot.
  const zipped = new Uint8Array([...png(), 0x50, 0x4b, 0x03, 0x04, ...new Uint8Array(40)]);
  assertEquals(verdict(zipped), "refused:polyglot");
});

Deno.test("file checks: a type comes from the bytes, never the name", () => {
  assertEquals(verdict(png(), "holiday.txt"), "image/png");
  assertEquals(verdict(text("%PDF-1.7\nbody"), "x.png"), "application/pdf");
  assertEquals(verdict(text("  \n%PDF-1.4\n"), "after-space.pdf"), "application/pdf");
  assertEquals(verdict(mp4(), "x.bin"), "video/mp4");
  assertEquals(verdict(mp4("avif")), "image/avif");
  assertEquals(verdict(text('{"a":[1,2]}'), "x.txt"), "application/json");
  assertEquals(verdict(text("a,b\n1,2"), "x.csv"), "text/csv");
  assertEquals(verdict(text("just words"), "x.pdf"), "text/plain");
  assertEquals(verdict(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), "application/zip");
  assertEquals(verdict(new Uint8Array([0, 1, 2, 255])), "application/octet-stream");
  const picture = checkFile(png(640, 480));
  assert(picture.ok && picture.picture?.width === 640 && picture.picture.height === 480);
});

Deno.test("file checks: an empty file and broken boxes are refused by name", () => {
  assertEquals(verdict(new Uint8Array(0)), "refused:empty");
  const short = mp4();
  new DataView(short.buffer).setUint32(16, 9_999);
  assertEquals(verdict(short), "refused:bad_mp4");
});

Deno.test("file checks: a gigabyte of [ is refused by its size within the budget", () => {
  const huge = new Uint8Array(1024 * 1024 * 1024).fill(0x5b);
  const started = performance.now();
  assertEquals(verdict(huge, "big.json"), "refused:bad_json");
  const took = performance.now() - started;
  assertFasterThan(took, 16, `took ${took} ms`);
});

Deno.test("file checks: the depth scanner skips strings and their escapes", () => {
  assertEquals(jsonDepth('["[[[", "\\"[["]'), "ok");
  assertEquals(jsonDepth("[[]"), "unbalanced");
  assertEquals(jsonDepth("]["), "unbalanced");
  assertEquals(jsonDepth("[".repeat(65) + "]".repeat(65)), "deep");
  assertEquals(jsonDepth("[".repeat(64) + "]".repeat(64)), "ok");
});

Deno.test("file names: folders, streams, devices, refused characters and look-alike dots go", () => {
  const cases: [string, string][] = [
    ["invoice.txt:Zone.Identifier", "invoice.txt"],
    ["CON", "_CON"],
    ["con.txt", "_con.txt"],
    ["LPT1", "_LPT1"],
    ["COM¹.log", "_COM¹.log"],
    ["report.pdf.html", "report.pdf.html"],
    ["report․pdf", "report_pdf"],
    ["photo。png", "photo_png"],
    ["..\\..\\Windows\\evil.exe", "evil.exe"],
    ["../../etc/passwd", "passwd"],
    ['a<b>c"d|e?f*g', "abcdefg"],
    ["trailing. . .", "trailing"],
    ["‮gnp.exe", "gnp.exe"],
    ["", "file"],
    ["...", "file"],
    ["__proto__", "__proto__"],
  ];
  for (const [given, expected] of cases) assertEquals(cleanFileName(given), expected, given);
  assertEquals([...cleanFileName("a".repeat(10_000))].length, MAX_FILE_NAME);
  const long = cleanFileName(`${"x".repeat(1_000)}.pdf`);
  assertEquals([...long].length, MAX_FILE_NAME);
  assert(long.endsWith(".pdf"));
});
