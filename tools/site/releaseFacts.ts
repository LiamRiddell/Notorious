/**
 * @module
 * Writes a published release's facts into `site/release.json`, so nobody copies nine sizes and nine
 * checksums by hand on the day a release goes out (docs/owner-checks/hotfix.md). It reads what GitHub
 * answers for the release of one tag, checks it, and sets the version, the date and every download's
 * size and checksum:
 *
 *     gh api repos/LiamRiddell/Notorious/releases/tags/v0.35.4 | deno task site:release 0.35.4
 *
 * Nothing is written unless the release is published (not a draft, not a prerelease), its tag is `v` and
 * the version, and every download and its `.sha256` file is attached once with a checksum GitHub
 * computed from the upload. Then `deno task site:build` makes the pages from the file.
 *
 * A release that lacks any of its macOS files, because GitHub had no free Mac machine for one of the
 * two builds or both, keeps the macOS downloads the file already holds, at their own version. Run the
 * tool again when they have all arrived.
 */
import { fromFileUrl, join } from "@std/path";
import {
  boolean,
  check,
  fieldsOf,
  list,
  nullable,
  number,
  read,
  text,
} from "@notorious/validation";
import { ArgumentError, FormatError } from "@notorious/validation/errors";
import { printError, printLine } from "../terminal.ts";
import { checkRelease, type ReleaseDetails, releaseSchema, settingsSchema } from "./build.ts";

/**
 * One attached file in GitHub's answer: its name, size in bytes and the digest GitHub computed.
 */
const ASSET = fieldsOf({
  name: text({ min: 1, max: 200 }),
  size: number({ min: 0, max: 4 * 1024 * 1024 * 1024, whole: true }),
  digest: nullable(text({ max: 100 })),
});

/**
 * The fields of GitHub's answer for a release that this tool reads; every other field is left unread.
 */
const GITHUB_RELEASE = fieldsOf({
  tag_name: text({ min: 1, max: 64 }),
  draft: boolean(),
  prerelease: boolean(),
  published_at: nullable(text({ max: 40 })),
  assets: list(ASSET, { max: 1_000 }),
});

/**
 * A checksum as GitHub writes a digest: `sha256:` and 64 lowercase hexadecimal digits.
 */
const SHA256_DIGEST = /^sha256:([0-9a-f]{64})$/;

/**
 * A date as the start of GitHub's time stamp: `2026-12-23` of `2026-12-23T09:12:03Z`.
 */
const TIME_STAMP_DATE = /^(\d{4}-\d{2}-\d{2})T/;

/**
 * A download's size in bytes and its checksum.
 */
interface FileFacts {
  readonly size: number;
  readonly sha256: string;
}

/**
 * What the check of the answer settled on: the date of the release and each file's facts by name.
 */
interface PublishedFiles {
  readonly released: string;
  readonly facts: ReadonlyMap<string, FileFacts>;
}

/**
 * Reads GitHub's answer for a release and refuses anything that is not a published release of
 * `version` with every file in `names` and its `.sha256` file attached once, each with a digest.
 */
function readPublishedFiles(
  answer: unknown,
  version: string,
  names: readonly string[],
): PublishedFiles {
  const reading = check(GITHUB_RELEASE, answer);
  if (!reading.ok) throw new FormatError({ message: "the answer is not a GitHub release" });
  const release = reading.value;
  if (release.draft || release.prerelease) {
    throw new ArgumentError({ message: "the release is a draft or a prerelease, not published" });
  }
  if (release.tag_name !== `v${version}`) {
    throw new ArgumentError({ message: `the release is ${release.tag_name}, not v${version}` });
  }
  const stamp = TIME_STAMP_DATE.exec(release.published_at ?? "");
  if (stamp?.[1] === undefined) {
    throw new ArgumentError({ message: "the release has no publication date" });
  }
  // Each download is there once, and so is its checksum file.
  const facts = new Map<string, FileFacts>();
  for (const name of names) {
    facts.set(name, attachedOnce(release.assets, name));
    attachedOnce(release.assets, `${name}.sha256`);
  }
  return { released: stamp[1], facts };
}

/**
 * The size and checksum of the asset named `name`, which must be attached exactly once with a
 * checksum GitHub computed.
 */
function attachedOnce(
  assets: ReadonlyArray<
    { readonly name: string; readonly size: number; readonly digest: string | null }
  >,
  name: string,
): FileFacts {
  const matches = assets.filter((asset) => asset.name === name);
  const digest = SHA256_DIGEST.exec(matches[0]?.digest ?? "");
  if (matches.length !== 1 || digest?.[1] === undefined) {
    throw new ArgumentError({ message: `${name} is not attached once with a checksum` });
  }
  return { size: matches[0]?.size ?? 0, sha256: digest[1] };
}

/**
 * The nine downloads' file names for a version, grouped as `site/release.json` groups them.
 */
function fileNames(version: string) {
  const base = `notorious-${version}`;
  return {
    windows: { installer: `${base}-windows-x64-setup.exe`, archive: `${base}-windows-x64.zip` },
    macosArm64: { installer: `${base}-macos-arm64.dmg`, archive: `${base}-macos-arm64.zip` },
    macosX64: { installer: `${base}-macos-x64.dmg`, archive: `${base}-macos-x64.zip` },
    linux: {
      deb: `${base}-linux-x64.deb`,
      appImage: `${base}-linux-x64.AppImage`,
      archive: `${base}-linux-x64.tar.gz`,
    },
  };
}

/**
 * Whether GitHub's answer lacks any of the four macOS downloads or their checksum files, so a Mac is
 * still to be built or its upload has not finished. The two Macs are offered together or not at all.
 */
function lacksMacosFile(answer: unknown, version: string): boolean {
  const reading = check(GITHUB_RELEASE, answer);
  if (!reading.ok) return false;
  const names = fileNames(version);
  const attached = new Set(reading.value.assets.map((asset) => asset.name));
  return [...Object.values(names.macosArm64), ...Object.values(names.macosX64)]
    .some((name) => !attached.has(name) || !attached.has(`${name}.sha256`));
}

/**
 * The release file for `version` from GitHub's answer for its tag: the version, the date and every
 * download's file name, address, size and checksum. The addresses are built on `githubUrl` and the
 * tag. When the answer lacks a macOS file, the macOS downloads of `current`, the file the site holds
 * now, stay. Throws when the answer is not a published release of that version with every other file
 * attached, and writes nothing.
 */
export function releaseFromAnswer(
  answer: unknown,
  version: string,
  githubUrl: string,
  current: ReleaseDetails | null = null,
): ReleaseDetails {
  // Every download by name first, so one that is missing refuses the whole release.
  const names = fileNames(version);
  const kept = current !== null && lacksMacosFile(answer, version) ? current : null;
  const published = readPublishedFiles(
    answer,
    version,
    [
      ...Object.values(names.windows),
      ...(kept === null
        ? [...Object.values(names.macosArm64), ...Object.values(names.macosX64)]
        : []),
      ...Object.values(names.linux),
    ],
  );
  const download = (file: string) => ({
    file,
    size: published.facts.get(file)?.size ?? null,
    sha256: published.facts.get(file)?.sha256 ?? null,
    url: `${githubUrl}/releases/download/v${version}/${file}`,
  });
  // Then the file the site reads, checked as the site checks it.
  return checkRelease(read(releaseSchema, {
    version,
    macosVersion: kept?.macosVersion ?? version,
    released: published.released,
    windows: {
      installer: download(names.windows.installer),
      archive: download(names.windows.archive),
    },
    macosArm64: kept?.macosArm64 ?? {
      installer: download(names.macosArm64.installer),
      archive: download(names.macosArm64.archive),
    },
    macosX64: kept?.macosX64 ?? {
      installer: download(names.macosX64.installer),
      archive: download(names.macosX64.archive),
    },
    linux: {
      deb: download(names.linux.deb),
      appImage: download(names.linux.appImage),
      archive: download(names.linux.archive),
    },
  }, "release.json"));
}

/**
 * Runs the tool for the command line: `<version>`, GitHub's answer on standard input.
 */
async function main(args: readonly string[]): Promise<void> {
  const [version, ...extra] = args;
  if (version === undefined || extra.length > 0) {
    throw new ArgumentError({ message: "usage: deno task site:release <version> < release.json" });
  }
  const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));
  const releasePath = join(siteFolder, "release.json");
  const settings = read(
    settingsSchema,
    JSON.parse(await Deno.readTextFile(join(siteFolder, "site.json"))),
    "site.json",
  );
  const answer: unknown = JSON.parse(await new Response(Deno.stdin.readable).text());
  // The file the site holds now lends its macOS downloads to a release whose own are not built yet.
  const current = checkRelease(
    read(releaseSchema, JSON.parse(await Deno.readTextFile(releasePath)), "release.json"),
  );
  const next = releaseFromAnswer(answer, version, settings.githubUrl, current);
  await Deno.writeTextFile(releasePath, JSON.stringify(next, null, 2) + "\n");
  printLine(`site/release.json now holds ${next.version}, released ${next.released}`);
  if (next.macosVersion !== next.version) {
    printLine(`macOS stays at ${next.macosVersion}: run this again when its files are attached`);
  }
}

if (import.meta.main) {
  try {
    await main(Deno.args);
  } catch (error) {
    printError(`Site release: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
  // The kit that build.ts loads keeps a timer running, so the process is ended here.
  Deno.exit(0);
}
