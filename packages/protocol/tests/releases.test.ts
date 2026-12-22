/**
 * Published releases (#1203, ADR-0313): how versions compare, which tags are versions, how
 * GitHub's answer for the latest release is read, and that the page a person is sent to is
 * built from the version alone, whatever the answer holds.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  compareVersions,
  isReleasePage,
  isVersion,
  LATEST_RELEASE_ADDRESS,
  readLatestRelease,
  releasePage,
  RELEASES_HOST,
} from "@notorious/protocol/releases";

/**
 * A published release as the API answers it, with `changes` over it.
 */
function answer(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: "v0.7.0",
    name: "Notorious v0.7.0",
    draft: false,
    prerelease: false,
    html_url: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.7.0",
    assets: [],
    ...changes,
  };
}

Deno.test("releases: versions order by number, part by part, not as text", () => {
  assert(compareVersions("0.10.0", "0.9.0") > 0);
  assert(compareVersions("1.0.0", "0.99.99") > 0);
  assert(compareVersions("0.6.0", "0.6.1") < 0);
  assertEquals(compareVersions("0.3.0", "0.3.0"), 0);
  assert(compareVersions("999999.0.0", "0.999999.999999") > 0);
});

Deno.test("releases: a malformed version is refused by name, never ordered", () => {
  for (const bad of ["", "1.2", "1.2.3.4", "01.2.3", "v1.2.3", "1.2.3-beta", " 1.2.3", "1e3.0.0"]) {
    assertThrows(() => compareVersions(bad, "0.0.0"), Error, "not a version");
    assertThrows(() => compareVersions("0.0.0", bad), Error, "not a version");
    assertEquals(isVersion(bad), false, bad);
  }
});

Deno.test("releases: look-alike digits and dots are not a version", () => {
  // Fullwidth digits, Arabic-Indic digits, a one-dot leader and a fullwidth stop.
  for (const lookAlike of ["１.0.0", "١.0.0", "1․0.0", "1．0.0", "1.0.0​"]) {
    assertEquals(isVersion(lookAlike), false, lookAlike);
    assertEquals(readLatestRelease(answer({ tag_name: `v${lookAlike}` })), null, lookAlike);
  }
  // A Cyrillic or fullwidth "v" before a good version is not the tag either.
  for (const tag of ["ѵ" + "1.0.0", "ｖ" + "1.0.0", "V1.0.0"]) {
    assertEquals(readLatestRelease(answer({ tag_name: tag })), null, tag);
  }
  for (const edge of TEXT_EDGES) assertEquals(isVersion(edge), false, JSON.stringify(edge));
  for (const value of VALUE_EDGES) assertEquals(isVersion(value), false, typeof value);
});

Deno.test("releases: the latest release is read as its version and a page built from it", () => {
  assertEquals(readLatestRelease(answer()), {
    version: "0.7.0",
    page: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.7.0",
  });
  assertEquals(LATEST_RELEASE_ADDRESS.startsWith(`https://${RELEASES_HOST}/`), true);
});

Deno.test("releases: the page never comes from the answer, whatever it points at", () => {
  const read = readLatestRelease(answer({
    html_url: "https://evil.example/download.exe",
    url: "javascript:alert(1)",
    body: "<script>alert(1)</script>",
  }));
  assertEquals(read?.page, releasePage("0.7.0"));
  assertEquals(isReleasePage(read?.page), true);
  for (
    const page of [
      "https://evil.example/LiamRiddell/Notorious/releases/tag/v1.0.0",
      "https://github.com/LiamRiddell/Notorious/releases/tag/v1.0.0/../../evil",
      "http://github.com/LiamRiddell/Notorious/releases/tag/v1.0.0",
      "https://github.com.evil.example/LiamRiddell/Notorious/releases/tag/v1.0.0",
      "https://github.com/LiamRiddell/Notorious/releases/tag/v１.0.0",
      null,
      42,
    ]
  ) {
    assertEquals(isReleasePage(page), false, String(page));
  }
});

Deno.test("releases: a draft, a prerelease or a tag that is not v and a version is no release", () => {
  assertEquals(readLatestRelease(answer({ draft: true })), null);
  assertEquals(readLatestRelease(answer({ prerelease: true })), null);
  for (const tag of ["0.7.0", "v0.7", "v0.7.0-rc.1", "release-0.7.0", "", "v", "x".repeat(65)]) {
    assertEquals(readLatestRelease(answer({ tag_name: tag })), null, tag);
  }
  // A field of the wrong type, or one missing, is no release either.
  assertEquals(readLatestRelease(answer({ draft: "false" })), null);
  assertEquals(readLatestRelease(answer({ tag_name: 7 })), null);
  assertEquals(readLatestRelease({ draft: false, prerelease: false }), null);
});

Deno.test("releases: an answer that is not an object is no release, and nothing is reached", async () => {
  for (const value of VALUE_EDGES) assertEquals(readLatestRelease(value), null, typeof value);
  assertEquals(readLatestRelease([answer()]), null);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      readLatestRelease(JSON.parse(`{"${word}":{"tag_name":"v9.9.9"}}`));
      readLatestRelease(
        JSON.parse(
          `{"tag_name":"v0.7.0","draft":false,"prerelease":false,"${word}":{"polluted":true}}`,
        ),
      );
    }
  });
  // A release whose inherited fields claim a tag is not read from the prototype.
  const inherited = Object.create({ tag_name: "v9.9.9", draft: false, prerelease: false });
  assertEquals(readLatestRelease(inherited), null);
});
