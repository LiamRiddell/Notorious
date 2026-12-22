import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  CJK_FAMILIES,
  CJK_SCRIPTS,
  fontSliceFile,
  indexSlices,
  isCjkCodePoint,
  isCjkScript,
  isFontSliceId,
  MAX_FONT_MANIFEST_LENGTH,
  parseFontRange,
  readFontManifest,
  scriptForLanguage,
  scriptForText,
} from "../module.ts";

const HASH = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

/**
 * A manifest as text, with `slices` in the one script `sc`.
 */
function manifestOf(slices: readonly unknown[], script = "sc"): string {
  return JSON.stringify({ version: 1, scripts: [{ id: script, slices }] });
}

/**
 * A well-formed slice.
 */
function slice(
  id: string,
  range: string,
): { id: string; range: string; bytes: number; sha256: string } {
  return { id, range, bytes: 100, sha256: HASH };
}

Deno.test("cjk fonts: the four scripts each have a family a person can read in the notices", () => {
  assertEquals([...CJK_SCRIPTS], ["sc", "tc", "jp", "kr"]);
  for (const script of CJK_SCRIPTS) assert(CJK_FAMILIES[script].startsWith("Noto Sans "), script);
  assert(isCjkScript("jp"));
  for (const word of [...PROTOTYPE_WORDS, "JP", "", 4, null]) assertFalse(isCjkScript(word));
});

Deno.test("cjk fonts: a manifest is read when its shape is right, and refused with a reason when not", () => {
  // A manifest of the right shape is read.
  const good = readFontManifest(manifestOf([slice("sc-004", "U+4e00-4e10,U+4e20")]));
  assert(good.ok);
  assertEquals(good.manifest.scripts[0]?.slices.length, 1);
  const refusals: Record<string, string> = {
    "": "empty",
    "not json": "not JSON",
    "[]": "manifest",
    [manifestOf([])]: "manifest",
    [manifestOf([slice("sc-4", "U+4e00")])]: "manifest",
    [manifestOf([slice("../sc-004", "U+4e00")])]: "manifest",
    [manifestOf([slice("sc-004", "U+4E00")])]: "manifest",
    [manifestOf([slice("sc-004", "U+4e00-")])]: "manifest",
    [manifestOf([slice("sc-004", "U+4e0?")])]: "manifest",
    [manifestOf([slice("sc-004", "U+4e00;}")])]: "manifest",
    [manifestOf([{ ...slice("sc-004", "U+4e00"), sha256: "short" }])]: "manifest",
    [manifestOf([{ ...slice("sc-004", "U+4e00"), bytes: 0 }])]: "manifest",
    [manifestOf([{ ...slice("sc-004", "U+4e00"), bytes: 10_000_000 }])]: "manifest",
    [manifestOf([slice("jp-004", "U+4e00")])]: "not in the script",
    [manifestOf([slice("sc-004", "U+4e00"), slice("sc-004", "U+4e01")])]: "listed twice",
    [JSON.stringify({ version: 2, scripts: [] })]: "manifest",
  };
  for (const [source, reason] of Object.entries(refusals)) {
    const read = readFontManifest(source);
    assertFalse(read.ok, source.slice(0, 80));
    if (!read.ok) assert(read.reason.includes(reason), `${read.reason} / ${reason}`);
  }
  const twice = JSON.stringify({
    version: 1,
    scripts: [
      { id: "sc", slices: [slice("sc-004", "U+4e00")] },
      { id: "sc", slices: [slice("sc-005", "U+4e01")] },
    ],
  });
  assertFalse(readFontManifest(twice).ok, "a script twice");
  assertFalse(readFontManifest("x".repeat(MAX_FONT_MANIFEST_LENGTH + 1)).ok, "oversized");
});

Deno.test("cjk fonts: a slice id makes a file path inside the fonts folder and nothing else", () => {
  // A good id makes a path under its script's folder.
  assertEquals(fontSliceFile("sc-004"), "sc/004.woff2");
  assertEquals(fontSliceFile("kr-119"), "kr/119.woff2");
  assert(isFontSliceId("jp-000"));
  const hostile = [
    "../x",
    "sc/004",
    "sc-004/../../x",
    "sc-04",
    "sc-0044",
    "SC-004",
    "xx-004",
    "sc-004\0",
    "sc-004\n",
    "sc‐004",
    "",
    ...PROTOTYPE_WORDS,
  ];
  for (const id of hostile) {
    assertFalse(isFontSliceId(id), id);
    let thrown: unknown;
    try {
      fontSliceFile(id);
    } catch (error) {
      thrown = error;
    }
    assert(thrown instanceof Error, id);
  }
  for (const value of [null, undefined, 4, {}, ["sc-004"]]) assertFalse(isFontSliceId(value));
});

Deno.test("cjk fonts: a unicode-range is read to pairs, and anything else is refused", () => {
  assertEquals(parseFontRange("U+4e00-4e02,U+4e10"), [[0x4e00, 0x4e02], [0x4e10, 0x4e10]]);
  assertEquals(parseFontRange("U+1f600-1f64f"), [[0x1f600, 0x1f64f]]);
  for (const bad of ["", "U+", "U+4e00-4d00", "U+110000", "U+4e0?", "4e00", "U+4e00,", "u+4e00"]) {
    assertEquals(parseFontRange(bad), null, bad);
  }
  assertEquals(parseFontRange("U+4e00,".repeat(5_000) + "U+4e01"), null, "too long");
});

Deno.test("cjk fonts: the CJK characters are told from Latin and Cyrillic at the edges", () => {
  for (const character of ["你", "か", "カ", "한", "ㄅ", "。", "、", "！", "𠀀", "豈"]) {
    assert(isCjkCodePoint(character.codePointAt(0) ?? 0), character);
  }
  for (
    const character of [
      "a",
      "é",
      "Ж",
      "ж",
      String.fromCodePoint(0x2014),
      "\u{1F600}",
      " ",
      "€",
      "Ω",
    ]
  ) {
    assertFalse(isCjkCodePoint(character.codePointAt(0) ?? 0), character);
  }
  assertFalse(isCjkCodePoint(-1));
  assertFalse(isCjkCodePoint(Number.NaN));
});

Deno.test("cjk fonts: the script follows the language for Han, and kana or Hangul decide for themselves", () => {
  assertEquals(scriptForLanguage("ja-JP"), "jp");
  assertEquals(scriptForLanguage("ja"), "jp");
  assertEquals(scriptForLanguage("ko-KR"), "kr");
  assertEquals(scriptForLanguage("zh-TW"), "tc");
  assertEquals(scriptForLanguage("zh-Hant-HK"), "tc");
  assertEquals(scriptForLanguage("zh-CN"), "sc");
  assertEquals(scriptForLanguage("en-US"), "sc");
  assertEquals(scriptForLanguage("jaxx"), "sc");
  for (const value of [undefined, null, 4, {}, "", "x".repeat(10_000), ...PROTOTYPE_WORDS]) {
    assertEquals(scriptForLanguage(value), "sc", String(value).slice(0, 20));
  }
  assertEquals(scriptForText("你好", "tc"), "tc");
  assertEquals(scriptForText("日本語のテキスト", "sc"), "jp");
  assertEquals(scriptForText("한국어", "sc"), "kr");
  assertEquals(scriptForText("漢字 and かな", "kr"), "jp");
  assertEquals(scriptForText("", "tc"), "tc");
});

Deno.test("cjk fonts: a script's index finds the slice holding a character, once, and leaves the rest", () => {
  const index = indexSlices([
    slice("sc-001", "U+4e00-4e02,U+4e20"),
    slice("sc-002", "U+4e01-4e03,U+3042"),
    { id: "sc-003", range: "not a range" },
  ]);
  assertEquals(index.slicesFor("一丁"), ["sc-001"]);
  assertEquals(index.slicesFor("丂あ"), ["sc-001", "sc-002"], "the first slice holds a shared one");
  assertEquals(index.slicesFor("abc Жж"), [], "Latin and Cyrillic are not asked of a CJK slice");
  assertEquals(index.slicesFor("鿿"), [], "a character no slice holds");
  assertEquals(index.slicesFor("一".repeat(10_000)), ["sc-001"]);
  assertEquals(index.rangeOf("sc-001"), "U+4e00-4e02,U+4e20");
  assertEquals(index.rangeOf("sc-003"), undefined, "an unreadable range leaves the slice out");
  assertEquals(index.rangeOf("constructor"), undefined);
  assertEquals(indexSlices([]).slicesFor("你好"), []);
});

Deno.test("cjk fonts: a hostile range cannot make an index that exhausts memory", async () => {
  const index = indexSlices([{ id: "sc-001", range: "U+0-10ffff" }]);
  assert(index.slicesFor("你").length <= 1);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) index.slicesFor(word);
  });
});

Deno.test("cjk fonts: the manifest the app carries reads, covers the four scripts and holds common characters", async () => {
  const text = await Deno.readTextFile(
    new URL("../../ui/fonts/cjk/manifest.json", import.meta.url),
  );
  const read = readFontManifest(text);
  assert(read.ok, read.ok ? "" : read.reason);
  assertEquals(read.manifest.scripts.slice(0, 4).map((script) => script.id), [...CJK_SCRIPTS]);
  const expected = { sc: "你好世界", tc: "你好世界", jp: "こんにちは世界", kr: "안녕하세요" };
  for (const script of read.manifest.scripts.slice(0, 4)) {
    assert(script.slices.length > 90, `${script.id} has its slices`);
    const index = indexSlices(script.slices);
    const found = index.slicesFor(Reflect.get(expected, script.id) ?? "");
    assert(found.length > 0, `${script.id} holds its sample text`);
  }
});
