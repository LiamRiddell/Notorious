/**
 * @module
 * Builds the static website in `site/` (docs/architecture/site.md). The pages are written once
 * in `site/source/pages/`, share the header and footer in `site/source/partials/`, and take the
 * downloads' version, file names, sizes and checksums from `site/release.json`. The built pages
 * sit beside their sources in `site/` and are committed, so the folder can be served as it is.
 * Run with `deno task site:build`; `deno task site:check` fails when a built page is stale.
 */
import { dirname, fromFileUrl, join, relative, SEPARATOR } from "@std/path";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import { type Infer, nullable, number, object, read, text } from "@notorious/validation";
import { printLine } from "../terminal.ts";
import { escapeHtml } from "./escape.ts";
import { type ChangelogRelease, expandChangelog, readChangelog } from "./changelog.ts";
import { expandRoadmap, readRoadmap, type RoadmapInput } from "./roadmapSteps.ts";
import { type PictureDetails, readPictures, renderPictures } from "./pictures.ts";
import { renderKitTags } from "./kitMarkup.ts";
import { expandFaq, type FaqEntry, readFaq, shownFaqEntries } from "./faq.ts";
import {
  type BlogPost,
  buildFeed,
  expandPosts,
  isPostPath,
  newestPostDay,
  readPost,
} from "./blogPosts.ts";
import {
  dateInWords,
  isCalendarDay,
  lastModifiedDay,
  type PageDates,
  readPageDates,
} from "./pageDates.ts";
import { structuredDataFor } from "./structuredData.ts";
import { readVideos, renderStages, type VideoDetails } from "./videos.ts";
import { POSTER_NAMES, posterSvg, themeTokens } from "./posters.ts";
import { kitComponentCss, siteTokensCss } from "./siteStyles.ts";
import { densityCss, KIT_AMENDMENTS_CSS } from "@notorious/ui";
import { checkSiteLinks } from "./linkCheck.ts";
import { documentationPath, wrapDocumentationPage } from "./documentationNavigation.ts";

export { escapeHtml };

const HEX_64 = /^[0-9a-f]{64}$/;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const SAFE_ADDRESS = /^https:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?(\/[A-Za-z0-9._~%\-\/]*)?$/;
const WINDOWS_INSTALLER_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-windows-x64-setup\.exe$/;
const WINDOWS_ARCHIVE_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-windows-x64\.zip$/;
const MACOS_ARM64_INSTALLER_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-macos-arm64\.dmg$/;
const MACOS_ARM64_ARCHIVE_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-macos-arm64\.zip$/;
const MACOS_X64_INSTALLER_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-macos-x64\.dmg$/;
const MACOS_X64_ARCHIVE_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-macos-x64\.zip$/;
const LINUX_DEB_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-linux-x64\.deb$/;
const LINUX_APPIMAGE_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-linux-x64\.AppImage$/;
const LINUX_ARCHIVE_NAME = /^notorious-\d{1,4}\.\d{1,4}\.\d{1,4}-linux-x64\.tar\.gz$/;
const BASE_PATH = /^\/((?!\.{1,2}\/)[A-Za-z0-9._~\-]+\/)*$/;
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9.]*)\s*\}\}/g;
const INCLUDE = /<!--include:([A-Za-z][A-Za-z0-9]*)-->/g;
const BODY_CLASS = /^[a-z]+(-[a-z]+)*$/;
const INCLUDE_MARK = /<!--include:/;
const METADATA_LINE = /^<!--\s*([a-z]+):\s*(.*?)\s*-->\s*$/;
const MEGABYTE = 1024 * 1024;

/**
 * The words shown where the release's size or checksum is not known yet.
 */
export const PUBLISHED_WITH_RELEASE = "published with the release";

/**
 * The words shown where the release date is not known yet.
 */
export const DATE_WITH_RELEASE = "the date is set when it is published";

/**
 * The facts of one download: its file name (matching `pattern`), size, checksum and address. A
 * size or a checksum is `null` until it is known; a size is only ever shown rounded, as
 * approximate, because a build on the release machine differs a little from a local one.
 */
function downloadSchema(pattern: RegExp) {
  return object({
    file: text({ max: 64, pattern }),
    size: nullable(number({ min: 1, max: 4 * 1024 * MEGABYTE, whole: true })),
    sha256: nullable(text({ max: 64, min: 64, pattern: HEX_64 })),
    url: text({ max: 300, pattern: SAFE_ADDRESS }),
  });
}

/**
 * The shape of `site/release.json`: the one place the downloads' facts are kept. Each platform
 * lists its installer first and its archive second: `windows` (a setup and a zip), `macosArm64`
 * and `macosX64` (a dmg and a zip each) and `linux` (a deb, an AppImage and a tar.gz), all built
 * by the release workflow (ADR-0651). Each download has a `.sha256` file beside it on the release,
 * at its address plus `.sha256`. A size or a checksum is `null` until it is known.
 *
 * `macosVersion` is the version of the four macOS files. It is `version`, or an earlier one while the
 * macOS files of `version` are still being built, so a fix reaches Windows and Linux at once.
 */
export const releaseSchema = object({
  version: text({ max: 16, pattern: VERSION }),
  macosVersion: text({ max: 16, pattern: VERSION }),
  released: nullable(text({ min: 10, max: 10, pattern: ISO_DATE })),
  windows: object({
    installer: downloadSchema(WINDOWS_INSTALLER_NAME),
    archive: downloadSchema(WINDOWS_ARCHIVE_NAME),
  }),
  macosArm64: object({
    installer: downloadSchema(MACOS_ARM64_INSTALLER_NAME),
    archive: downloadSchema(MACOS_ARM64_ARCHIVE_NAME),
  }),
  macosX64: object({
    installer: downloadSchema(MACOS_X64_INSTALLER_NAME),
    archive: downloadSchema(MACOS_X64_ARCHIVE_NAME),
  }),
  linux: object({
    deb: downloadSchema(LINUX_DEB_NAME),
    appImage: downloadSchema(LINUX_APPIMAGE_NAME),
    archive: downloadSchema(LINUX_ARCHIVE_NAME),
  }),
});

/**
 * The shape of `site/site.json`: the addresses the owner may change. `siteUrl` is the address the
 * site will have, used only where a page must name itself in full (Open Graph and the sitemap).
 * `basePath` is the folder the site is served from, used only by `404.html`, which a host serves
 * at any depth.
 */
export const settingsSchema = object({
  githubUrl: text({ max: 200, pattern: SAFE_ADDRESS }),
  siteUrl: text({ max: 200, pattern: SAFE_ADDRESS }),
  basePath: text({ max: 100, pattern: BASE_PATH }),
});

/**
 * The download's facts, read through `releaseSchema`.
 */
export type ReleaseDetails = Infer<typeof releaseSchema>;

/**
 * The site's changeable addresses, read through `settingsSchema`.
 */
export type SiteSettings = Infer<typeof settingsSchema>;

/**
 * Everything one page is built from.
 */
export interface BuildInput {
  /**
   * The page's source text, metadata comments first.
   */
  readonly source: string;
  /**
   * The page's path under `site/`, with forward slashes: `blog/index.html`.
   */
  readonly path: string;
  /**
   * Every partial by name, `layout` included.
   */
  readonly partials: ReadonlyMap<string, string>;
  readonly release: ReleaseDetails;
  readonly settings: SiteSettings;
  /**
   * The pictures in `site/media/ui/` by name; none when left out.
   */
  readonly pictures?: ReadonlyMap<string, PictureDetails>;
  /**
   * The clips in `site/media/features/` by name; none when left out.
   */
  readonly videos?: ReadonlyMap<string, VideoDetails>;
  /**
   * The questions and answers of `docs/launch/faq.md`, for a page with `<site-faq>`.
   */
  readonly faq?: readonly FaqEntry[];
  /**
   * The blog's posts, for a page with `<site-posts>`.
   */
  readonly posts?: readonly BlogPost[];
  /**
   * The releases since the first public alpha, for a page with `<!--changelog-->`.
   */
  readonly releases?: readonly ChangelogRelease[];
  /**
   * The steps to come and how far each is, for a page with `<!--roadmaptimeline-->`.
   */
  readonly roadmap?: RoadmapInput;
}

/**
 * Splits the leading `<!-- key: value -->` comment lines from a page. The metadata stops at the
 * first line that is not one, so a comment further down the page stays part of the page.
 */
export function readMetadata(source: string): { metadata: Map<string, string>; body: string } {
  const metadata = new Map<string, string>();
  const lines = source.split(/\r?\n/);
  let index = 0;
  for (; index < lines.length; index += 1) {
    const match = METADATA_LINE.exec(lines[index] ?? "");
    if (match === null) break;
    const key = match[1] ?? "";
    if (metadata.has(key)) throw new ArgumentError({ message: `metadata "${key}" is set twice` });
    metadata.set(key, match[2] ?? "");
  }
  return { metadata, body: lines.slice(index).join("\n") };
}

/**
 * How far up from a page the site's root is: `""` for `index.html`, `"../"` for `blog/index.html`.
 */
export function rootOf(path: string): string {
  if (path.startsWith("/") || path.split("/").includes("..")) {
    throw new ArgumentError({ message: `page path "${path}" leaves the site folder` });
  }
  return "../".repeat(path.split("/").length - 1);
}

/**
 * The size as people read it: rounded to whole megabytes and said to be about that, since a build
 * on the release machine differs a little from the one measured, or the words for "not known yet".
 */
export function sizeText(size: number | null): string {
  return size === null
    ? PUBLISHED_WITH_RELEASE
    : `about ${Math.max(1, Math.round(size / MEGABYTE))} MB`;
}

/**
 * The release's date in words ("December 20, 2026"), or the words said where it is not known yet.
 */
export function releasedText(released: string | null): string {
  if (released === null) return DATE_WITH_RELEASE;
  return isCalendarDay(released) ? dateInWords(released) : DATE_WITH_RELEASE;
}

/**
 * One download's facts as the release file holds them.
 */
export type ReleaseDownload = ReleaseDetails["windows"]["installer"];

/**
 * Every download in the release by the name pages use for it (`windowsInstaller`, `windowsArchive`,
 * `macosArm64Installer`, `macosArm64Archive`, `macosX64Installer`, `macosX64Archive`, `linuxDeb`,
 * `linuxAppImage`, `linuxArchive`), each with the file name its version requires.
 */
export function releaseDownloads(
  release: ReleaseDetails,
): ReadonlyArray<{ name: string; expected: string; download: ReleaseDownload }> {
  const base = `notorious-${release.version}`;
  const macosBase = `notorious-${release.macosVersion}`;
  // Windows first, then both macOS builds, then Linux: the order the download page lists them.
  return [
    {
      name: "windowsInstaller",
      expected: `${base}-windows-x64-setup.exe`,
      download: release.windows.installer,
    },
    {
      name: "windowsArchive",
      expected: `${base}-windows-x64.zip`,
      download: release.windows.archive,
    },
    {
      name: "macosArm64Installer",
      expected: `${macosBase}-macos-arm64.dmg`,
      download: release.macosArm64.installer,
    },
    {
      name: "macosArm64Archive",
      expected: `${macosBase}-macos-arm64.zip`,
      download: release.macosArm64.archive,
    },
    {
      name: "macosX64Installer",
      expected: `${macosBase}-macos-x64.dmg`,
      download: release.macosX64.installer,
    },
    {
      name: "macosX64Archive",
      expected: `${macosBase}-macos-x64.zip`,
      download: release.macosX64.archive,
    },
    { name: "linuxDeb", expected: `${base}-linux-x64.deb`, download: release.linux.deb },
    {
      name: "linuxAppImage",
      expected: `${base}-linux-x64.AppImage`,
      download: release.linux.appImage,
    },
    { name: "linuxArchive", expected: `${base}-linux-x64.tar.gz`, download: release.linux.archive },
  ];
}

/**
 * Whether `version` is newer than `other`, both `major.minor.patch`, compared number by number.
 */
export function isNewerVersion(version: string, other: string): boolean {
  const others = other.split(".").map(Number);
  const parts = version.split(".").map(Number);
  // The first part that differs settles it.
  const index = parts.findIndex((part, position) => part !== others[position]);
  return index !== -1 && (parts[index] ?? 0) > (others[index] ?? 0);
}

/**
 * What the download page says where the macOS files are of an earlier version than the rest, or
 * nothing where they are the same.
 */
export function macosNote(release: ReleaseDetails): string {
  return release.macosVersion === release.version
    ? ""
    : `Version ${release.version} for macOS is still being built and will be here when it is ready.`;
}

/**
 * Refuses a release whose file name or address does not match its version, so a copied checksum
 * can never sit beside the wrong download, and macOS files newer than the release.
 */
export function checkRelease(release: ReleaseDetails): ReleaseDetails {
  if (isNewerVersion(release.macosVersion, release.version)) {
    throw new ArgumentError({ message: "the macOS files are newer than the release" });
  }
  for (const { expected, download } of releaseDownloads(release)) {
    if (download.file !== expected) {
      throw new ArgumentError({ message: "release file name does not match its version" });
    }
    if (!download.url.endsWith(`/${download.file}`)) {
      throw new ArgumentError({ message: "release address does not end in the file name" });
    }
  }
  return release;
}

/**
 * The class a page puts on its body, from its `body` metadata: lowercase words joined by
 * hyphens, or nothing.
 */
export function bodyClassOf(metadata: ReadonlyMap<string, string>): string {
  const value = metadata.get("body") ?? "";
  if (value !== "" && !BODY_CLASS.test(value)) {
    throw new ArgumentError({ message: `body class "${value}" is not lowercase words` });
  }
  return value;
}

/**
 * The values a page may name with `{{name}}`, all of them text and all escaped when written.
 * `root` is the way up to the site's folder from the page, relative so the site works from any
 * folder; a page that a host serves at any depth (`404.html`) asks with `root: base` for the
 * absolute `basePath` instead.
 */
export function pageVariables(
  input: BuildInput,
  metadata: ReadonlyMap<string, string>,
): Map<string, string> {
  const { release, settings, path } = input;
  const title = metadata.get("title") ?? "";
  const nav = metadata.get("nav") ?? "";
  const variables = new Map<string, string>([
    // A page a host serves at any depth sets its own base (see `baseMarkup`), so its links are plain.
    ["root", metadata.get("root") === "base" ? "" : rootOf(path)],
    ["basePath", settings.basePath],
    ["title", title],
    ["description", metadata.get("description") ?? ""],
    ["bodyClass", bodyClassOf(metadata)],
    ["ogType", metadata.has("published") ? "article" : "website"],
    ["headerTheme", metadata.get("header") === "dark" ? "dark" : "page"],
    ["pagePath", path === "index.html" ? "" : path],
    ["githubUrl", settings.githubUrl],
    ["siteUrl", settings.siteUrl.replace(/\/$/, "")],
    ["version", release.version],
    ["macosVersion", release.macosVersion],
    ["macosNote", macosNote(release)],
    ["released", releasedText(release.released)],
  ]);
  // Each download names its file, address, the address of its checksum file, size and checksum.
  for (const { name, download } of releaseDownloads(release)) {
    variables.set(`${name}File`, download.file);
    variables.set(`${name}Url`, download.url);
    variables.set(`${name}ChecksumUrl`, `${download.url}.sha256`);
    variables.set(`${name}Size`, sizeText(download.size));
    variables.set(`${name}Sha256`, download.sha256 ?? PUBLISHED_WITH_RELEASE);
    variables.set(`${name}Ready`, download.sha256 === null ? "false" : "true");
  }
  // The navigation marks the page it is on.
  for (const name of ["features", "roadmap", "blog", "download", "docs"]) {
    variables.set(`current.${name}`, nav === name ? "page" : "false");
  }
  return variables;
}

/**
 * Replaces every `{{name}}` with its escaped value (the formatter may write `{{ name }}`, which reads the same). A name nobody defined is an error, so a typo
 * never ships as literal braces.
 */
export function fillPlaceholders(text: string, variables: ReadonlyMap<string, string>): string {
  return text.replaceAll(PLACEHOLDER, (_whole, name: string) => {
    const value = variables.get(name);
    if (value === undefined) throw new NotFoundError({ message: `unknown placeholder "${name}"` });
    return escapeHtml(value);
  });
}

/**
 * Replaces every `<!--include:name-->` with that partial's text. A partial cannot include
 * another, which keeps the build free of loops.
 */
export function expandIncludes(text: string, partials: ReadonlyMap<string, string>): string {
  return text.replaceAll(INCLUDE, (_whole, name: string) => {
    const partial = partials.get(name);
    if (partial === undefined) throw new NotFoundError({ message: `unknown include "${name}"` });
    if (INCLUDE_MARK.test(partial)) {
      throw new ArgumentError({ message: `partial "${name}" includes another partial` });
    }
    return partial;
  });
}

/**
 * The markup a page served at any depth (`404.html`) puts at the top of its head, from its
 * `root: base` metadata. A host serves that page at whatever address was missing, so its relative
 * links need a base. The base starts as the project path (`/Notorious/` on GitHub Pages) and a
 * four-line script moves it to `/` when the page is not under that path, as on a local preview.
 * The script also points the skip link at the page itself, since a base would send `#main` away.
 */
export function baseMarkup(settings: SiteSettings): string {
  const base = escapeHtml(settings.basePath);
  return [
    `<base href="${base}">`,
    "<script>",
    `(function(){var b="${base}";if(location.pathname.indexOf(b)!==0){b="/";}`,
    'document.querySelector("base").setAttribute("href",b);',
    'document.addEventListener("DOMContentLoaded",function(){',
    'var s=document.querySelector(".skip-link");',
    'if(s){s.setAttribute("href",location.pathname+location.search+"#main");}});})();',
    "</script>",
  ].join("");
}

const MONO_REGULAR_USE = /<code[\s>]|\btext-mono(?![\w-])/;
const MONO_MEDIUM_USE = /<kbd[\s>]|\btext-mono-(?:medium|small)\b/;

function preloadFont(file: string): string {
  return `<link rel="preload" href="{{root}}fonts/${file}" as="font" type="font/woff2" crossorigin>`;
}

/**
 * The preload links for the monospace faces a page uses (the regular face for code and the copy
 * fields, the medium face for keys). A face that loads after the text is drawn changes the width
 * of every line of code and moves what follows it, so a page asks for exactly the faces it needs
 * at the start, and no page asks for one it never draws.
 */
export function monoFontPreloads(html: string): string {
  const links: string[] = [];
  if (MONO_REGULAR_USE.test(html)) links.push(preloadFont("dm-mono-400-latin.woff2"));
  if (MONO_MEDIUM_USE.test(html)) links.push(preloadFont("dm-mono-500-latin.woff2"));
  return links.join("\n    ");
}

/**
 * The JSON-LD scripts of a page, from its metadata, its dates and the questions its text shows.
 */
function pageStructuredData(
  input: BuildInput,
  metadata: ReadonlyMap<string, string>,
  dates: PageDates,
  text: string,
): string {
  return structuredDataFor({
    path: input.path,
    title: metadata.get("title") ?? "",
    description: metadata.get("description") ?? "",
    dates,
    siteUrl: input.settings.siteUrl.replace(/\/$/, ""),
    githubUrl: input.settings.githubUrl,
    version: input.release.version,
    questions: shownFaqEntries(text, input.faq),
  });
}

/**
 * Puts a post's day into its page head, before the first `</header>`: "Published December 22, 2026",
 * with the day it was updated after it where it was. A page with a `published` day and no header
 * to put it in is an error, so a date is never silently left off a post.
 */
export function withPublishedDate(body: string, dates: PageDates): string {
  if (dates.published === null) return body;
  const end = body.indexOf("</header>");
  if (end === -1) {
    throw new ArgumentError({
      message: "a page with a published day needs a header to show it in",
    });
  }
  const updated = dates.updated === null || dates.updated === dates.published
    ? ""
    : `. Updated <time datetime="${dates.updated}">${dateInWords(dates.updated)}</time>`;
  const line = `<p class="text-small muted">Published <time datetime="${dates.published}">${
    dateInWords(dates.published)
  }</time>${updated}.</p>\n`;
  return `${body.slice(0, end)}${line}${body.slice(end)}`;
}

/**
 * Puts the changelog and the roadmap's timeline where a page asks for them.
 */
function withReleases(page: string, { releases, roadmap }: BuildInput): string {
  const listed = releases === undefined ? page : expandChangelog(page, releases);
  return roadmap === undefined ? listed : expandRoadmap(listed, roadmap);
}

/**
 * Builds one page: its body goes into the layout at `<!--content-->`, the includes are expanded,
 * and the placeholders are filled. The page's metadata must carry a title and a description.
 */
export function buildPage(input: BuildInput): string {
  const { metadata, body } = readMetadata(input.source);
  for (const key of ["title", "description"]) {
    if (!metadata.get(key)) throw new ArgumentError({ message: `${input.path} has no ${key}` });
  }
  const layout = input.partials.get("layout");
  if (layout === undefined) throw new NotFoundError({ message: "there is no layout partial" });
  const base = metadata.get("root") === "base" ? baseMarkup(input.settings) : "";
  // A docs page names its slug; the shell (navigation, previous and next) is drawn around its text.
  const documentationSlug = metadata.get("docs");
  if (documentationSlug !== undefined && input.path !== documentationPath(documentationSlug)) {
    throw new ArgumentError({
      message: `${input.path} names the docs page "${documentationSlug}"`,
    });
  }
  const dates = readPageDates(metadata, input.path);
  const documented = documentationSlug === undefined
    ? body
    : wrapDocumentationPage(documentationSlug, body);
  const page = dates.published === null ? documented : withPublishedDate(documented, dates);
  const joined = expandIncludes(
    layout.replace("<!--base-->", () => base).replace(
      "<!--content-->",
      () => withReleases(page, input),
    ),
    input.partials,
  );
  const pictures = input.pictures ?? new Map<string, PictureDetails>();
  const expanded = renderPictures(
    renderStages(
      renderKitTags(expandPosts(expandFaq(joined, input.faq), input.posts)),
      input.videos ?? new Map<string, VideoDetails>(),
      pictures,
    ),
    pictures,
  );
  const withFonts = expanded.replace("<!--fontpreloads-->", () => monoFontPreloads(expanded));
  // The data goes in after the placeholders are filled, so no text of a page can be read as one.
  return fillPlaceholders(withFonts, pageVariables(input, metadata)).replace(
    "<!--structureddata-->",
    () => pageStructuredData(input, metadata, dates, joined),
  );
}

/**
 * The sitemap for the pages that ask to be listed, with each address written in full and, for a
 * page with a day of its own in `lastModified`, the day it last changed.
 */
export function buildSitemap(
  paths: readonly string[],
  siteUrl: string,
  lastModified: ReadonlyMap<string, string> = new Map(),
): string {
  const base = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
  const entries = paths.map((path) => {
    const address = path === "index.html" ? base : `${base}${path}`;
    const day = lastModified.get(path);
    // A page with no day of its own has no lastmod; the build's own time is never used.
    const modified = day === undefined ? "" : `<lastmod>${escapeHtml(day)}</lastmod>`;
    return `  <url><loc>${escapeHtml(address)}</loc>${modified}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

/**
 * The robots file: everything may be read, and the sitemap is named.
 */
export function buildRobots(siteUrl: string): string {
  const base = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
  return `User-agent: *\nAllow: /\n\nSitemap: ${base}sitemap.xml\n`;
}

/**
 * Every file under `folder` ending in `.html`, as paths relative to it with forward slashes.
 */
export async function listHtml(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for await (const entry of Deno.readDir(current)) {
      const full = join(current, entry.name);
      if (entry.isDirectory) await walk(full);
      else if (entry.isFile && entry.name.endsWith(".html")) {
        found.push(relative(folder, full).split(SEPARATOR).join("/"));
      }
    }
  };
  await walk(folder);
  return found.sort();
}

/**
 * Reads the partials folder into a map by name (`header.html` is `header`).
 */
async function readPartials(folder: string): Promise<Map<string, string>> {
  const partials = new Map<string, string>();
  for (const path of await listHtml(folder)) {
    partials.set(path.slice(0, -".html".length), await Deno.readTextFile(join(folder, path)));
  }
  return partials;
}

/**
 * The files made from the kit: its tokens as the site loads them, the kit's component styles for
 * the markup the pages hold, and the posters drawn in the kit's colors. `siteFolder` sits beside
 * `packages/`, which holds the one copy of each.
 */
export async function kitFiles(siteFolder: string, markup: string): Promise<Map<string, string>> {
  const root = join(siteFolder, "..", "packages", "ui");
  const tokens = await Deno.readTextFile(join(root, "tokens", "tokens.css"));
  const bundle = await Deno.readTextFile(join(root, "src", "kit", "bundle.css"));
  const light = themeTokens(tokens, "light");
  const dark = themeTokens(tokens, "dark");
  const files = new Map<string, string>([
    ["assets/kit/tokens.css", siteTokensCss(tokens)],
    [
      "assets/kit/density.css",
      `/* Generated by tools/site/build.ts: densityCss() from the kit's tokens. */\n${densityCss()}\n`,
    ],
    ["assets/kit/components.css", kitComponentCss(bundle, KIT_AMENDMENTS_CSS, markup)],
  ]);
  for (const name of POSTER_NAMES) {
    files.set(`media/${name}-poster.svg`, posterSvg(name, light, dark));
  }
  return files;
}

/**
 * The files the build writes, by path under `site/`, with their text.
 */
export async function buildSiteFiles(siteFolder: string): Promise<Map<string, string>> {
  // Every page is built from the same inputs; the kit's generated files come last, from all the pages' markup.
  const readJson = async (name: string): Promise<unknown> =>
    JSON.parse(await Deno.readTextFile(join(siteFolder, name)));
  const release = checkRelease(read(releaseSchema, await readJson("release.json"), "release.json"));
  const settings = read(settingsSchema, await readJson("site.json"), "site.json");
  const partials = await readPartials(join(siteFolder, "source", "partials"));
  const pagesFolder = join(siteFolder, "source", "pages");
  const pictures = await readPictures(siteFolder);
  const videos = await readVideos(siteFolder);
  const faq = readFaq(await Deno.readTextFile(join(siteFolder, "..", "docs", "launch", "faq.md")));
  const releases = readChangelog(await Deno.readTextFile(join(siteFolder, "..", "CHANGELOG.md")));
  const roadmap = {
    ...readRoadmap(await readJson("roadmap.json"), await readJson("progress.json")),
    releases,
  };
  const files = new Map<string, string>();
  const sources = new Map<string, string>();
  for (const path of await listHtml(pagesFolder)) {
    sources.set(path, await Deno.readTextFile(join(pagesFolder, path)));
  }
  const posts = [...sources].filter(([path]) => isPostPath(path)).map(([path, source]) =>
    readPost(path, readMetadata(source).metadata)
  );
  const listed: string[] = [];
  const lastModified = new Map<string, string>();
  for (const [path, source] of sources) {
    files.set(
      path,
      buildPage({
        ...{ source, path, partials, release, settings, pictures, videos, faq, posts },
        ...{ releases, roadmap },
      }),
    );
    const { metadata } = readMetadata(source);
    if (metadata.get("sitemap") === "no") continue;
    listed.push(path);
    const day = lastModifiedDay(readPageDates(metadata, path));
    if (day !== null) lastModified.set(path, day);
  }
  // The blog index changes when a post is added, so it is as new as the newest post.
  const newest = newestPostDay(posts);
  if (newest !== null && listed.includes("blog/index.html")) {
    lastModified.set("blog/index.html", newest);
  }
  files.set("sitemap.xml", buildSitemap(listed, settings.siteUrl, lastModified));
  const blogDescription = readMetadata(sources.get("blog/index.html") ?? "").metadata.get(
    "description",
  ) ?? "News and notes from the people who build Notorious.";
  files.set("blog/feed.xml", buildFeed(posts, settings.siteUrl, blogDescription));
  files.set("robots.txt", buildRobots(settings.siteUrl));
  for (const [path, text] of await kitFiles(siteFolder, [...files.values()].join("\n"))) {
    files.set(path, text);
  }
  return files;
}

/**
 * Writes the built files, or with `check` reads them and answers the paths whose text differs
 * from what is on disk.
 */
export async function writeSite(
  siteFolder: string,
  files: ReadonlyMap<string, string>,
  check: boolean,
): Promise<string[]> {
  const stale: string[] = [];
  for (const [path, text] of files) {
    const target = join(siteFolder, path);
    const current = await Deno.readTextFile(target).catch((error) => {
      // A page not written yet is stale, not a failure.
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    });
    if (current === text) continue;
    stale.push(path);
    if (!check) {
      await Deno.mkdir(dirname(target), { recursive: true });
      await Deno.writeTextFile(target, text);
    }
  }
  return stale;
}

if (import.meta.main) {
  const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));
  const check = Deno.args.includes("--check");
  const stale = await writeSite(siteFolder, await buildSiteFiles(siteFolder), check);
  if (check && stale.length > 0) {
    printLine(`stale built files, run deno task site:build: ${stale.join(", ")}`);
    Deno.exitCode = 1;
  } else if (check) {
    const settings = read(
      settingsSchema,
      JSON.parse(await Deno.readTextFile(join(siteFolder, "site.json"))),
      "site.json",
    );
    const problems = await checkSiteLinks(siteFolder, settings.siteUrl);
    for (const problem of problems) {
      printLine(`link problem in ${problem.file}: ${problem.message}`);
    }
    if (problems.length > 0) Deno.exitCode = 1;
    else printLine("site is up to date and every link resolves");
  } else {
    printLine(`wrote ${stale.length} changed files in site/`);
  }
  // The kit keeps a timer running after it loads, so the process is ended here.
  Deno.exit(Deno.exitCode);
}
