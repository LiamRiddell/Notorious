/**
 * @module
 * Notorious's published releases (#1203, ADR-0313): the version numbers they carry, how two of
 * them compare, and how the answer of the GitHub Releases API for the latest release is read.
 * The core asks that one address only, through a worker fenced to `api.github.com`, and keeps
 * nothing from the answer but the version: the page the person is sent to is built here from
 * that version, never copied from the answer, so a changed or hostile answer cannot send anyone
 * to another site.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["GET LATEST_RELEASE_ADDRESS"] --> ANSWER["JSON, at most MAX_RELEASE_ANSWER_BYTES"]
 *   ANSWER --> READ["readLatestRelease: tag v1.2.3, not a draft or a prerelease"]
 *   READ --> PAGE["releasePage: the release's page, built from the version"]
 * ```
 */
import { FormatError } from "@notorious/validation/errors";
import { boolean, check, fieldsOf, text } from "@notorious/validation";

/**
 * A version number of the form major.minor.patch: plain digits only, no leading zero, at most
 * six digits a part. Look-alike digits, a sign, a space or a suffix are not a version.
 */
export const VERSION_PATTERN: RegExp = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/**
 * True when `value` is a version number of the form major.minor.patch.
 */
export function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_PATTERN.test(value);
}

/**
 * Compares two versions; negative when `left` is older, zero when they are the same. Throws on a
 * malformed version.
 */
export function compareVersions(left: string, right: string): number {
  const leftParts = VERSION_PATTERN.exec(left);
  const rightParts = VERSION_PATTERN.exec(right);
  if (leftParts === null || rightParts === null) {
    throw new FormatError({
      message: `not a version: ${(leftParts === null ? left : right).slice(0, 64)}`,
    });
  }
  for (let part = 1; part <= 3; part++) {
    const difference = Number(leftParts[part]) - Number(rightParts[part]);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The one host the update worker may reach.
 */
export const RELEASES_HOST = "api.github.com";

/**
 * The repository Notorious is published from.
 */
export const RELEASES_REPOSITORY = "LiamRiddell/Notorious";

/**
 * The one address the update worker asks: the latest published release, which GitHub answers
 * without drafts or prereleases.
 */
export const LATEST_RELEASE_ADDRESS =
  `https://${RELEASES_HOST}/repos/${RELEASES_REPOSITORY}/releases/latest`;

/**
 * The most bytes of an answer the worker reads; a larger answer is refused as it arrives.
 */
export const MAX_RELEASE_ANSWER_BYTES = 512 * 1024;

/**
 * The page of the release of `version`, where the person downloads it.
 */
export function releasePage(version: string): string {
  return `https://github.com/${RELEASES_REPOSITORY}/releases/tag/v${version}`;
}

/**
 * The pages `releasePage` builds, and nothing else: what a ready update's `page` must be.
 */
export const RELEASE_PAGE_PATTERN: RegExp = new RegExp(
  `^https://github\\.com/LiamRiddell/Notorious/releases/tag/v${VERSION_PATTERN.source.slice(1)}`,
);

/**
 * True when `href` is the page `releasePage` builds for some version, and nothing else.
 */
export function isReleasePage(href: unknown): href is string {
  return typeof href === "string" && RELEASE_PAGE_PATTERN.test(href);
}

/**
 * The fields of the API's answer the core reads; every other field is left unread.
 */
const LATEST_RELEASE = fieldsOf({
  tag_name: text({ min: 1, max: 64 }),
  draft: boolean(),
  prerelease: boolean(),
});

/**
 * A published release: its version and the page it is downloaded from.
 */
export interface PublishedRelease {
  readonly version: string;
  readonly page: string;
}

/**
 * The release the API answered, or null when the answer is not a published release whose tag is
 * `v` and a version: not an object, a draft, a prerelease, or a tag such as `v1.2`, `1.2.3-beta`
 * or one written with look-alike characters.
 */
export function readLatestRelease(answer: unknown): PublishedRelease | null {
  const read = check(LATEST_RELEASE, answer);
  if (!read.ok || read.value.draft || read.value.prerelease) return null;
  const tag = read.value.tag_name;
  if (!tag.startsWith("v")) return null;
  const version = tag.slice(1);
  return isVersion(version) ? { version, page: releasePage(version) } : null;
}
