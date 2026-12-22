/**
 * @module
 * @notorious/protocol/releases: Notorious's published releases, their version numbers and the
 * reading of GitHub's answer for the latest one (#1203, ADR-0313). The core, the shell host and
 * the release tool import this entry point; the page never does, so the first script does not
 * carry it (ADR-0167).
 */
export {
  compareVersions,
  isReleasePage,
  isVersion,
  LATEST_RELEASE_ADDRESS,
  MAX_RELEASE_ANSWER_BYTES,
  type PublishedRelease,
  readLatestRelease,
  RELEASE_PAGE_PATTERN,
  releasePage,
  RELEASES_HOST,
  RELEASES_REPOSITORY,
  VERSION_PATTERN,
} from "./src/releases.ts";
