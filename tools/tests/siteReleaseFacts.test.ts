/**
 * @module
 *
 * Tests of the tool that writes a published release's facts into `site/release.json`
 * (tools/site/releaseFacts.ts): an ordinary release, and the answers it must refuse.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { releaseDownloads } from "../site/build.ts";
import { releaseFromAnswer } from "../site/releaseFacts.ts";

const GITHUB_URL = "https://github.com/LiamRiddell/Notorious";

/**
 * The nine downloads' file names for a version.
 */
function names(version: string): string[] {
  const base = `notorious-${version}`;
  return [
    `${base}-windows-x64-setup.exe`,
    `${base}-windows-x64.zip`,
    `${base}-macos-arm64.dmg`,
    `${base}-macos-arm64.zip`,
    `${base}-macos-x64.dmg`,
    `${base}-macos-x64.zip`,
    `${base}-linux-x64.deb`,
    `${base}-linux-x64.AppImage`,
    `${base}-linux-x64.tar.gz`,
  ];
}

/**
 * The digest of the nth file: sixty-four hexadecimal digits that differ for each.
 */
function digest(index: number): string {
  return `sha256:${String(index + 10).padStart(2, "0").repeat(32)}`;
}

/**
 * One attached file as GitHub lists it.
 */
interface Asset {
  readonly name: string;
  readonly size: number;
  readonly digest: string | null;
}

/**
 * Every download of `version` and its checksum file, each with a digest.
 */
function assetsOf(version: string): Asset[] {
  return names(version).flatMap((name, index) => [
    { name, size: 1_000 + index, digest: digest(index) },
    { name: `${name}.sha256`, size: 100, digest: digest(index + 40) },
  ]);
}

/**
 * What GitHub answers for a published release of `version`, with every file and its checksum file.
 */
function answer(version: string, changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    published_at: "2026-12-23T09:12:03Z",
    assets: assetsOf(version),
    html_url: "https://example.invalid/not-read",
    ...changes,
  };
}

Deno.test("a published release gives the version, the date, and each file's size and checksum", () => {
  const release = releaseFromAnswer(answer("0.35.4"), "0.35.4", GITHUB_URL);
  assertEquals(release.version, "0.35.4");
  assertEquals(release.released, "2026-12-23");
  const downloads = releaseDownloads(release);
  assertEquals(downloads.length, 9);
  downloads.forEach(({ expected, download }) => {
    assertEquals(download.file, expected);
    assertEquals(download.url, `${GITHUB_URL}/releases/download/v0.35.4/${expected}`);
    assertEquals(download.size, 1_000 + names("0.35.4").indexOf(expected));
    assertEquals(
      download.sha256,
      digest(names("0.35.4").indexOf(expected)).slice("sha256:".length),
    );
  });
});

Deno.test("a draft, a prerelease and another tag are refused", () => {
  for (
    const changes of [{ draft: true }, { prerelease: true }, { tag_name: "v0.35.3" }, {
      tag_name: "0.35.4",
    }]
  ) {
    assertThrows(() => releaseFromAnswer(answer("0.35.4", changes), "0.35.4", GITHUB_URL));
  }
});

Deno.test("a release with a file missing, doubled or without a checksum is refused", () => {
  const whole = answer("0.35.4");
  const assets = assetsOf("0.35.4");
  // A download gone, its checksum file gone, one attached twice, then sums missing or of a kind nobody asked for.
  const without = (name: string) => assets.filter((asset) => asset.name !== name);
  assertThrows(() =>
    releaseFromAnswer(
      { ...whole, assets: without("notorious-0.35.4-macos-arm64.dmg") },
      "0.35.4",
      GITHUB_URL,
    )
  );
  assertThrows(() =>
    releaseFromAnswer(
      { ...whole, assets: without("notorious-0.35.4-linux-x64.deb.sha256") },
      "0.35.4",
      GITHUB_URL,
    )
  );
  assertThrows(() =>
    releaseFromAnswer(
      { ...whole, assets: [...assets, ...assets.slice(0, 1)] },
      "0.35.4",
      GITHUB_URL,
    )
  );
  const unsummed = assets.map((asset) => ({ ...asset, digest: null }));
  assertThrows(() => releaseFromAnswer({ ...whole, assets: unsummed }, "0.35.4", GITHUB_URL));
  const odd = assets.map((asset) => ({ ...asset, digest: "md5:abc" }));
  assertThrows(() => releaseFromAnswer({ ...whole, assets: odd }, "0.35.4", GITHUB_URL));
});

Deno.test("a release for another version, a missing date and hostile text are refused", () => {
  assertThrows(() => releaseFromAnswer(answer("0.35.3"), "0.35.4", GITHUB_URL));
  assertThrows(() =>
    releaseFromAnswer(answer("0.35.4", { published_at: null }), "0.35.4", GITHUB_URL)
  );
  assertThrows(() =>
    releaseFromAnswer(answer("0.35.4", { published_at: "tomorrow" }), "0.35.4", GITHUB_URL)
  );
  for (const hostile of ["0.35.4/../x", "0.35.4 & calc", "v0.35.4", "", "<script>"]) {
    assertThrows(() => releaseFromAnswer(answer("0.35.4"), hostile, GITHUB_URL));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => releaseFromAnswer(answer("0.35.4", { assets: word }), "0.35.4", GITHUB_URL));
    assertThrows(() => releaseFromAnswer(word, "0.35.4", GITHUB_URL));
  }
  for (const notARelease of [null, 7, "text", [], {}]) {
    assertThrows(() => releaseFromAnswer(notARelease, "0.35.4", GITHUB_URL));
  }
});

Deno.test("an address built from the site's own address never takes one from the answer", () => {
  const release = releaseFromAnswer(
    answer("0.35.4", { html_url: "https://evil.invalid/", url: "https://evil.invalid/" }),
    "0.35.4",
    GITHUB_URL,
  );
  for (const { download } of releaseDownloads(release)) {
    assert(download.url.startsWith(`${GITHUB_URL}/releases/download/v0.35.4/`));
  }
});

Deno.test("a release with no macOS file keeps the macOS downloads the site holds, at their version", () => {
  const current = releaseFromAnswer(answer("0.35.4"), "0.35.4", GITHUB_URL);
  const withoutMacs = assetsOf("0.35.6").filter((asset) => !asset.name.includes("-macos-"));
  const next = releaseFromAnswer(
    answer("0.35.6", { assets: withoutMacs }),
    "0.35.6",
    GITHUB_URL,
    current,
  );
  assertEquals([next.version, next.macosVersion], ["0.35.6", "0.35.4"]);
  assertEquals(next.macosArm64, current.macosArm64);
  assertEquals(next.macosX64, current.macosX64);
  assert(next.windows.installer.file.includes("0.35.6"));
  assert(next.linux.deb.file.includes("0.35.6"));
  // When its own macOS files arrive, the same command moves them on.
  const whole = releaseFromAnswer(answer("0.35.6"), "0.35.6", GITHUB_URL, next);
  assertEquals(whole.macosVersion, "0.35.6");
  assert(whole.macosX64.archive.file.includes("0.35.6"));
});

Deno.test("macOS files that came in part keep the ones the site holds, and with none to keep are refused", () => {
  const current = releaseFromAnswer(answer("0.35.4"), "0.35.4", GITHUB_URL);
  const assets = assetsOf("0.35.6");
  // Only the Intel files, then only one stray checksum file.
  const partly = assets.filter((asset) => !asset.name.includes("-macos-arm64"));
  const stray = assets.filter((asset) =>
    !asset.name.includes("-macos-") || asset.name.endsWith("macos-x64.zip.sha256")
  );
  // And a download whose own checksum file has not come yet.
  const unsummed = assets.filter((asset) => !asset.name.endsWith("macos-arm64.dmg.sha256"));
  for (const some of [partly, stray, unsummed]) {
    const next = releaseFromAnswer(
      answer("0.35.6", { assets: some }),
      "0.35.6",
      GITHUB_URL,
      current,
    );
    assertEquals([next.version, next.macosVersion], ["0.35.6", "0.35.4"]);
    assertEquals([next.macosArm64, next.macosX64], [current.macosArm64, current.macosX64]);
    // With nothing to keep, half a set is still refused.
    assertThrows(() => releaseFromAnswer(answer("0.35.6", { assets: some }), "0.35.6", GITHUB_URL));
  }
  // A download attached twice is a broken release, whatever the site holds.
  const doubled = [...assets, ...assets.filter((asset) => asset.name.endsWith("macos-x64.dmg"))];
  assertThrows(() =>
    releaseFromAnswer(answer("0.35.6", { assets: doubled }), "0.35.6", GITHUB_URL, current)
  );
  const none = assets.filter((asset) => !asset.name.includes("-macos-"));
  assertThrows(() => releaseFromAnswer(answer("0.35.6", { assets: none }), "0.35.6", GITHUB_URL));
  // A site already ahead of the release would hold macOS files newer than it.
  const later = releaseFromAnswer(answer("0.35.7"), "0.35.7", GITHUB_URL);
  assertThrows(() =>
    releaseFromAnswer(answer("0.35.6", { assets: none }), "0.35.6", GITHUB_URL, later)
  );
});
