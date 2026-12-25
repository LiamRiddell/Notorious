/**
 * @module
 *
 * Tests of the website build (tools/site/build.ts): the template language, the release and
 * settings files, and the built pages in `site/`, whose links are all followed.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import { dirname, fromFileUrl, join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check, read } from "@notorious/validation";
import { isPostPath } from "../site/blogPosts.ts";
import { numberedHeadings, wrapDocumentationPage } from "../site/documentationNavigation.ts";
import {
  bodyClassOf,
  buildPage,
  buildRobots,
  buildSiteFiles,
  buildSitemap,
  checkRelease,
  escapeHtml,
  expandIncludes,
  fillPlaceholders,
  isNewerVersion,
  macosNote,
  monoFontPreloads,
  pageVariables,
  PUBLISHED_WITH_RELEASE,
  readMetadata,
  type ReleaseDetails,
  releaseDownloads,
  releasedText,
  releaseSchema,
  rootOf,
  settingsSchema,
  type SiteSettings,
  sizeText,
  writeSite,
} from "../site/build.ts";

const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));

/**
 * One download of the version 1.2.3 test release, at an address that ends in its file name.
 */
function download(file: string, size: number | null, sha256: string | null) {
  return { file, size, sha256, url: `https://example.org/dl/${file}` };
}

const release: ReleaseDetails = {
  version: "1.2.3",
  macosVersion: "1.2.3",
  released: "2026-12-20",
  windows: {
    installer: download("notorious-1.2.3-windows-x64-setup.exe", 134_902_801, "a".repeat(64)),
    archive: download("notorious-1.2.3-windows-x64.zip", 52_428_800, null),
  },
  macosArm64: {
    installer: download("notorious-1.2.3-macos-arm64.dmg", null, null),
    archive: download("notorious-1.2.3-macos-arm64.zip", 120_000_000, "b".repeat(64)),
  },
  macosX64: {
    installer: download("notorious-1.2.3-macos-x64.dmg", null, null),
    archive: download("notorious-1.2.3-macos-x64.zip", null, null),
  },
  linux: {
    deb: download("notorious-1.2.3-linux-x64.deb", 138_252_628, "c".repeat(64)),
    appImage: download("notorious-1.2.3-linux-x64.AppImage", 186_358_264, null),
    archive: download("notorious-1.2.3-linux-x64.tar.gz", 150_000_000, null),
  },
};

const settings: SiteSettings = {
  githubUrl: "https://github.com/someone/project",
  siteUrl: "https://someone.github.io/project/",
  basePath: "/project/",
};

const partials = new Map([
  [
    "layout",
    "<html><head><!--base--></head><title>{{title}}</title><!--include:header--><!--content--></html>",
  ],
  ["header", '<nav><a href="{{root}}download.html" aria-current="{{current.download}}"></a></nav>'],
]);

const page =
  "<!-- title: Hello -->\n<!-- description: A page -->\n<!-- nav: download -->\n<p>Body</p>";

Deno.test("escapeHtml: turns markup and quotes into text", () => {
  assertEquals(
    escapeHtml(`<script>"a" & 'b'</script>`),
    "&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;",
  );
  assertEquals(escapeHtml(""), "");
  assertEquals(escapeHtml("plain"), "plain");
});

Deno.test("readMetadata: reads the leading comments and leaves the rest as the body", () => {
  const read = readMetadata(
    "<!-- title: A -->\n<!-- nav: blog -->\n<p>x</p>\n<!-- note: later -->",
  );
  assertEquals([...read.metadata], [["title", "A"], ["nav", "blog"]]);
  assertEquals(read.body, "<p>x</p>\n<!-- note: later -->");
  assertEquals(readMetadata("").metadata.size, 0);
});

Deno.test("readMetadata: refuses a key set twice", () => {
  assertThrows(() => readMetadata("<!-- title: A -->\n<!-- title: B -->"), Error, "set twice");
});

Deno.test("rootOf: counts the folders a page sits in and refuses a path that leaves the site", () => {
  assertEquals(rootOf("index.html"), "");
  assertEquals(rootOf("blog/index.html"), "../");
  assertEquals(rootOf("a/b/c.html"), "../../");
  assertThrows(() => rootOf("../outside.html"), Error, "leaves the site folder");
  assertThrows(() => rootOf("/etc/passwd"), Error, "leaves the site folder");
  assertThrows(() => rootOf("blog/../../x.html"), Error, "leaves the site folder");
});

Deno.test("sizeText: shows whole megabytes as approximate, or says the size comes with the release", () => {
  assertEquals(sizeText(52_428_800), "about 50 MB");
  assertEquals(sizeText(134_902_801), "about 129 MB");
  assertEquals(sizeText(186_358_264), "about 178 MB");
  assertEquals(sizeText(1), "about 1 MB");
  assertEquals(sizeText(null), PUBLISHED_WITH_RELEASE);
});

Deno.test("releaseSchema: accepts a good release and the unfilled one", () => {
  assert(check(releaseSchema, release).ok);
  const unfilled = {
    ...release,
    released: null,
    windows: {
      installer: { ...release.windows.installer, size: null, sha256: null },
      archive: release.windows.archive,
    },
  };
  assert(check(releaseSchema, unfilled).ok);
});

Deno.test("releasedText: writes the date in words, or says it comes with the release", () => {
  assertEquals(releasedText("2026-12-20"), "December 20, 2026");
  assertEquals(releasedText("2027-01-05"), "January 5, 2027");
  assertEquals(releasedText(null), "the date is set when it is published");
  assertEquals(releasedText("2027-00-05"), "the date is set when it is published");
});

Deno.test("releaseSchema: refuses hostile and malformed values", () => {
  const installer = release.windows.installer;
  const withInstaller = (change: object) => ({
    ...release,
    windows: { ...release.windows, installer: { ...installer, ...change } },
  });
  const refused: unknown[] = [
    { ...release, version: "1.2" },
    { ...release, version: "<script>1.2.3" },
    withInstaller({ file: "../../evil.exe" }),
    withInstaller({ file: 'notorious-1.2.3-windows-x64-setup.exe"><script>' }),
    // The zip's name under the setup's entry is the wrong download.
    withInstaller({ file: "notorious-1.2.3-windows-x64.zip" }),
    withInstaller({ sha256: "A".repeat(64) }),
    { ...release, released: "2026-13-01" },
    { ...release, released: "December 20" },
    withInstaller({ sha256: "a".repeat(63) }),
    withInstaller({ sha256: "a".repeat(65) }),
    withInstaller({ size: 0 }),
    withInstaller({ size: -5 }),
    withInstaller({ size: 1.5 }),
    withInstaller({ size: Number.POSITIVE_INFINITY }),
    withInstaller({ url: "http://example.org/a.exe" }),
    withInstaller({ url: "javascript:alert(1)" }),
    withInstaller({ url: "https://example.org/a b.exe" }),
    withInstaller({ url: `https://example.org/${"a".repeat(400)}.exe` }),
    // The old flat shape, and any field nobody declared.
    { ...release, file: "notorious-1.2.3-windows-x64.zip" },
    { ...release, extra: "field" },
    withInstaller({ extra: "field" }),
  ];
  for (const value of refused) assert(!check(releaseSchema, value).ok, JSON.stringify(value));
  assert(!check(releaseSchema, null).ok);
  assert(!check(releaseSchema, "{}").ok);
});

Deno.test("settingsSchema: refuses an address that is not https and a base path that climbs", () => {
  assert(check(settingsSchema, settings).ok);
  assert(!check(settingsSchema, { ...settings, githubUrl: "http://github.com/a/b" }).ok);
  assert(!check(settingsSchema, { ...settings, siteUrl: 'https://a.b/"onload="x' }).ok);
  assert(!check(settingsSchema, { ...settings, basePath: "/../" }).ok);
  assert(!check(settingsSchema, { ...settings, basePath: "project/" }).ok);
});

Deno.test("checkRelease: refuses a file or address that does not match the version", () => {
  assertEquals(checkRelease(release), release);
  assertThrows(
    () => checkRelease({ ...release, version: "9.9.9" }),
    Error,
    "does not match",
  );
  const archive = release.windows.archive;
  assertThrows(
    () =>
      checkRelease({
        ...release,
        windows: {
          ...release.windows,
          archive: { ...archive, url: "https://example.org/other.zip" },
        },
      }),
    Error,
    "does not end",
  );
});

Deno.test("isNewerVersion: compares number by number, not as text", () => {
  assert(isNewerVersion("0.35.10", "0.35.9"));
  assert(isNewerVersion("1.0.0", "0.99.99"));
  assert(!isNewerVersion("0.35.9", "0.35.10"));
  assert(!isNewerVersion("0.35.4", "0.35.4"));
  assert(!isNewerVersion("0.9.9", "1.0.0"));
});

Deno.test("macosNote: speaks only while the macOS files are of an earlier version", () => {
  assertEquals(macosNote(release), "");
  const note = macosNote({ ...release, version: "1.2.4" });
  assert(note.includes("1.2.4") && note.includes("macOS"));
});

Deno.test("checkRelease: macOS files may be older than the release, never newer", () => {
  assertThrows(
    () => checkRelease({ ...release, macosVersion: "1.2.4" }),
    Error,
    "newer than the release",
  );
  // The macOS names follow the macOS version, so an older one with the release's names is refused.
  assertThrows(
    () => checkRelease({ ...release, macosVersion: "1.2.2" }),
    Error,
    "does not match",
  );
  for (const macosVersion of ["", "1.2", "<script>1.2.3", "v1.2.3"]) {
    assert(!check(releaseSchema, { ...release, macosVersion }).ok, macosVersion);
  }
});

Deno.test("fillPlaceholders: escapes values and refuses a name nobody defined", () => {
  const variables = new Map([["name", '<b>"x"</b>']]);
  assertEquals(fillPlaceholders("a {{name}} b", variables), "a &lt;b&gt;&quot;x&quot;&lt;/b&gt; b");
  assertThrows(() => fillPlaceholders("{{missing}}", variables), Error, "unknown placeholder");
  // Names that are prototype words are not defined either.
  assertThrows(() => fillPlaceholders("{{constructor}}", variables), Error, "unknown placeholder");
  assertThrows(() => fillPlaceholders("{{toString}}", variables), Error, "unknown placeholder");
  // Text that is not a placeholder is left alone.
  assertEquals(
    fillPlaceholders("{ {name} } {{__proto__}}", variables),
    "{ {name} } {{__proto__}}",
  );
  // The formatter's spacing reads the same.
  assertEquals(fillPlaceholders("{{ name }}", new Map([["name", "x"]])), "x");
});

Deno.test("fillPlaceholders: leaves the prototype untouched", async () => {
  await expectPrototypeUntouched(() => {
    try {
      fillPlaceholders("{{constructor}} {{hasOwnProperty}}", new Map());
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
  });
});

Deno.test("expandIncludes: puts a partial in, refuses an unknown or nested one, ignores odd names", () => {
  const known = new Map([["a", "<i>A</i>"], ["loop", "<!--include:a-->"]]);
  assertEquals(expandIncludes("x<!--include:a-->y", known), "x<i>A</i>y");
  assertThrows(() => expandIncludes("<!--include:nope-->", known), Error, "unknown include");
  assertThrows(
    () => expandIncludes("<!--include:loop-->", known),
    Error,
    "includes another partial",
  );
  // A path is not a name, so it is never read as a file.
  assertEquals(expandIncludes("<!--include:../secret-->", known), "<!--include:../secret-->");
});

Deno.test("buildPage: wraps the body in the layout and fills the page's values", () => {
  const html = buildPage({ source: page, path: "blog/post.html", partials, release, settings });
  assertEquals(
    html,
    '<html><head></head><title>Hello</title><nav><a href="../download.html" aria-current="page"></a></nav><p>Body</p></html>',
  );
});

Deno.test("buildPage: a body is put in as it is, dollar signs included", () => {
  const source = "<!-- title: T -->\n<!-- description: D -->\n<!--content--><p>$&</p>";
  const html = buildPage({ source, path: "index.html", partials, release, settings });
  assert(html.includes("<p>$&</p>"));
});

Deno.test("buildPage: asks for a title and a description, and a layout", () => {
  const base = { path: "index.html", partials, release, settings };
  assertThrows(
    () => buildPage({ ...base, source: "<!-- description: D -->\n<p/>" }),
    Error,
    "no title",
  );
  assertThrows(
    () => buildPage({ ...base, source: "<!-- title: T -->\n<p/>" }),
    Error,
    "no description",
  );
  assertThrows(() => buildPage({ ...base, source: page, partials: new Map() }), Error, "no layout");
});

Deno.test("buildPage: a page that asks for the base path gets it, whatever its depth", () => {
  const source = "<!-- title: T -->\n<!-- description: D -->\n<!-- root: base -->\n<p/>";
  const html = buildPage({ source, path: "404.html", partials, release, settings });
  // The links are plain and a base moves them to the project path (or to `/` on a local preview).
  assert(html.includes('<base href="/project/">'));
  assert(html.includes('href="download.html"'));
  assert(!html.includes('href="/project/download.html"'));
  const other = buildPage({
    source: "<!-- title: T -->\n<!-- description: D -->\n<p/>",
    path: "index.html",
    partials,
    release,
    settings,
  });
  assert(!other.includes("<base"));
});

Deno.test("buildPage: a hostile title is escaped, never run", () => {
  const source = '<!-- title: <script>alert(1)</script> -->\n<!-- description: "quoted" -->\n<p/>';
  const html = buildPage({ source, path: "index.html", partials, release, settings });
  assert(html.includes("<title>&lt;script&gt;alert(1)&lt;/script&gt;</title>"));
});

Deno.test("buildSitemap and buildRobots: name every page in full, with one slash", () => {
  const sitemap = buildSitemap(["index.html", "blog/index.html"], "https://a.b/site/");
  assert(sitemap.includes("<loc>https://a.b/site/</loc>"));
  assert(sitemap.includes("<loc>https://a.b/site/blog/index.html</loc>"));
  assert(buildSitemap([], "https://a.b").includes("</urlset>"));
  assertEquals(
    buildRobots("https://a.b/site"),
    "User-agent: *\nAllow: /\n\nSitemap: https://a.b/site/sitemap.xml\n",
  );
});

Deno.test("site: release.json and site.json are valid and agree", async () => {
  const read = async (name: string): Promise<unknown> =>
    JSON.parse(await Deno.readTextFile(join(siteFolder, name)));
  const readRelease = check(releaseSchema, await read("release.json"));
  const readSettings = check(settingsSchema, await read("site.json"));
  assert(readRelease.ok && readSettings.ok);
  checkRelease(readRelease.value);
  for (const { download } of releaseDownloads(readRelease.value)) {
    assert(download.url.startsWith(`${readSettings.value.githubUrl}/releases/download/`));
  }
});

Deno.test("site: the download page offers each installer before its archive, with every sum or none", async () => {
  const release = JSON.parse(await Deno.readTextFile(join(siteFolder, "release.json")));
  const checked = check(releaseSchema, release);
  assert(checked.ok);
  const html = await Deno.readTextFile(join(siteFolder, "download.html"));
  // The release workflow builds every file fresh on the tag, so no sum from a local build is kept:
  // before the release none is given, and after it every file has its size and sum.
  const published = checked.value.released !== null;
  for (const { name, download } of releaseDownloads(checked.value)) {
    assertEquals(download.sha256 !== null, published, `${name} has a sum only once released`);
    if (published) assert(download.size !== null, `${name} has its size once released`);
  }
  assertEquals(html.includes(`>${PUBLISHED_WITH_RELEASE}<`), !published);
  const position = (download: { url: string }) => {
    const at = html.indexOf(`href="${download.url}"`);
    assert(at >= 0, download.url);
    return at;
  };
  const { windows, macosArm64, macosX64, linux } = checked.value;
  assert(position(windows.installer) < position(windows.archive));
  assert(position(macosArm64.installer) < position(macosArm64.archive));
  assert(position(macosX64.installer) < position(macosX64.archive));
  assert(position(linux.deb) < position(linux.archive));
  assert(position(linux.appImage) < position(linux.archive));
  assert(html.includes("Published with the release"));
  assert(html.includes(`${windows.installer.url}.sha256`));
  assert(html.includes(`${linux.appImage.url}.sha256`));
});

Deno.test("site: no page says one platform is the only one tested, and the tested words match the facts", async () => {
  const files = await buildSiteFiles(siteFolder);
  for (const [path, text] of files) {
    if (!path.endsWith(".html")) continue;
    assertEquals(/only one tested|one tested by hand|untested/i.test(text), false, path);
  }
  const download = files.get("download.html") ?? "";
  for (
    const fact of [
      "Windows 11",
      "Kali Linux under WSL",
      "No person has used the macOS downloads on a Mac yet",
    ]
  ) {
    assert(download.includes(fact), fact);
  }
});

Deno.test("site: a primary button's label is set as the app sets it", async () => {
  const css = (await buildSiteFiles(siteFolder)).get("assets/kit/components.css") ?? "";
  assertStringIncludes(
    css,
    ':root .nui-button[data-variant="default"]:is(.text-body-medium, .text-label) {\n  font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 600;',
  );
});

Deno.test("site: the built pages are up to date with their sources", async () => {
  const stale = await writeSite(siteFolder, await buildSiteFiles(siteFolder), true);
  assertEquals(stale, [], "run deno task site:build");
});

Deno.test("site: every page is complete and none holds a leftover placeholder", async () => {
  const files = await buildSiteFiles(siteFolder);
  for (
    const name of [
      "index.html",
      "download.html",
      "privacy.html",
      "roadmap.html",
      "404.html",
      "blog/index.html",
      "blog/public-alpha.html",
    ]
  ) {
    const html = files.get(name) ?? "";
    assert(html.includes("<title>"), name);
    assert(html.includes('name="description"'), name);
    assert(html.includes('property="og:image"'), name);
    assert(html.includes('name="twitter:card"'), name);
    assert(!html.includes("{{"), `${name} has a placeholder left`);
    // Only the page a host serves at any depth holds a script, the one that sets its base. Structured
    // data is a block of JSON a browser never runs, so it is not one.
    const inline = /<script(?![^>]*application\/ld\+json)[^>]*>[^<]/.test(html);
    assert(inline === (name === "404.html"), `${name} inline script is wrong`);
  }
  assert(!(files.get("sitemap.xml") ?? "").includes("404.html"));
});

/**
 * The files a person adds later: the recorded clips and nothing else.
 */
const PENDING_MEDIA = /^media\/(hero|clip[123])\.(webm|mp4)$/;

/**
 * The outside pages a blog post may link to as the source of a claim about somebody else's tool:
 * its documentation, and what its own makers announced about it. Every other page links to our own
 * addresses alone.
 */
const POST_SOURCES = [
  "https://docs.deno.com/",
  "https://deno.com/blog/",
  "https://github.com/denoland/deno/issues/37030",
  "https://www.electronjs.org/docs/",
  "https://v2.tauri.app/",
  "https://jsoncanvas.org/",
];

Deno.test("site: every link and file reference resolves, and GitHub has one address", async () => {
  const files = await buildSiteFiles(siteFolder);
  const attribute = /\b(?:href|src|poster)="([^"]*)"/g;
  for (const [name, html] of files) {
    if (!name.endsWith(".html")) continue;
    for (const match of html.matchAll(attribute)) {
      const target = match[1] ?? "";
      if (target.startsWith("#") || target.startsWith("mailto:")) continue;
      if (target.startsWith("https://")) {
        const ours = target.startsWith("https://github.com/LiamRiddell/Notorious") ||
          target.startsWith("https://liamriddell.github.io/Notorious");
        const source = isPostPath(name) && POST_SOURCES.some((start) => target.startsWith(start));
        assert(ours || source, `${name}: ${target}`);
        continue;
      }
      const relative = target.split("#")[0] ?? "";
      const inSite = relative.startsWith("/Notorious/")
        ? relative.slice("/Notorious/".length)
        : join(dirname(name), relative).replaceAll("\\", "/");
      const exists = await Deno.stat(join(siteFolder, inSite)).then(() => true, () => false);
      assert(exists || PENDING_MEDIA.test(inSite), `${name}: ${target} does not exist`);
    }
  }
});

Deno.test("bodyClassOf: allows lowercase words and refuses anything that could close the attribute", () => {
  assertEquals(bodyClassOf(new Map()), "");
  assertEquals(bodyClassOf(new Map([["body", "page-home"]])), "page-home");
  for (const hostile of ['x" onload="y', "Page", "a b", "-a", "a-", "<b>"]) {
    assertThrows(() => bodyClassOf(new Map([["body", hostile]])), Error, "not lowercase words");
  }
});

Deno.test("releaseSchema: every platform's installer and archive are read and refused when hostile", () => {
  assert(check(releaseSchema, release).ok);
  const hostile = [
    // A file name under the wrong entry: the Intel dmg as the Apple silicon one, a zip as a dmg.
    { ...release, macosArm64: { ...release.macosArm64, installer: release.macosX64.installer } },
    { ...release, macosArm64: { ...release.macosArm64, installer: release.macosArm64.archive } },
    {
      ...release,
      macosX64: {
        ...release.macosX64,
        installer: { ...release.macosX64.installer, file: "../notorious-1.2.3-macos-x64.dmg" },
      },
    },
    { ...release, linux: { ...release.linux, deb: release.linux.appImage } },
    {
      ...release,
      linux: {
        ...release.linux,
        appImage: { ...release.linux.appImage, file: "notorious-1.2.3-linux-x64.appimage" },
      },
    },
    {
      ...release,
      linux: {
        ...release.linux,
        archive: { ...release.linux.archive, url: "http://example.org/a.tar.gz" },
      },
    },
    {
      ...release,
      linux: { ...release.linux, deb: { ...release.linux.deb, sha256: "C".repeat(64) } },
    },
    {
      ...release,
      macosArm64: { ...release.macosArm64, archive: { ...release.macosArm64.archive, size: 0 } },
    },
    { ...release, macosArm64: { ...release.macosArm64, extra: "field" } },
    // A platform missing a download, or a download that is not an object.
    { ...release, linux: { deb: release.linux.deb, appImage: release.linux.appImage } },
    { ...release, macosArm64: null },
    { ...release, macosX64: undefined },
    { ...release, macosArm64: "notorious-1.2.3-macos-arm64.dmg" },
    { ...release, windows: { installer: release.windows.installer } },
  ];
  for (const value of hostile) assert(!check(releaseSchema, value).ok, JSON.stringify(value));
  for (const word of PROTOTYPE_WORDS) {
    assert(!check(releaseSchema, { ...release, [word]: {} }).ok, word);
    assert(!check(releaseSchema, { ...release, linux: { ...release.linux, [word]: {} } }).ok, word);
  }
});

Deno.test("checkRelease: each download's file and address must match the version", () => {
  const stale = (file: string) => download(file, null, null);
  const wrong = [
    {
      ...release,
      macosArm64: { ...release.macosArm64, installer: stale("notorious-9.9.9-macos-arm64.dmg") },
    },
    {
      ...release,
      macosX64: { ...release.macosX64, archive: stale("notorious-9.9.9-macos-x64.zip") },
    },
    { ...release, linux: { ...release.linux, deb: stale("notorious-9.9.9-linux-x64.deb") } },
    {
      ...release,
      linux: { ...release.linux, appImage: stale("notorious-9.9.9-linux-x64.AppImage") },
    },
    // The Apple silicon file under the Intel entry names the wrong download.
    { ...release, macosX64: { ...release.macosX64, installer: release.macosArm64.installer } },
  ];
  for (const value of wrong) assertThrows(() => checkRelease(value), Error, "does not match");
  assertThrows(
    () =>
      checkRelease({
        ...release,
        linux: { ...release.linux, deb: { ...release.linux.deb, url: "https://example.org/x" } },
      }),
    Error,
    "does not end",
  );
});

Deno.test("pageVariables: every download's file, address, checksum address, size and checksum are named and honest when unknown", () => {
  const variables = pageVariables({
    source: page,
    path: "download.html",
    partials,
    release,
    settings,
  }, new Map());
  assertEquals(variables.get("windowsInstallerFile"), "notorious-1.2.3-windows-x64-setup.exe");
  assertEquals(variables.get("windowsInstallerSize"), "about 129 MB");
  assertEquals(variables.get("windowsInstallerReady"), "true");
  assertEquals(variables.get("windowsInstallerSha256"), "a".repeat(64));
  assertEquals(variables.get("windowsArchiveReady"), "false");
  assertEquals(variables.get("windowsArchiveSha256"), PUBLISHED_WITH_RELEASE);
  assertEquals(variables.get("macosArm64InstallerSize"), PUBLISHED_WITH_RELEASE);
  assertEquals(variables.get("macosArm64InstallerReady"), "false");
  assertEquals(variables.get("macosArm64ArchiveSize"), "about 114 MB");
  assertEquals(variables.get("macosX64InstallerSha256"), PUBLISHED_WITH_RELEASE);
  assertEquals(
    variables.get("linuxDebUrl"),
    "https://example.org/dl/notorious-1.2.3-linux-x64.deb",
  );
  assertEquals(
    variables.get("linuxDebChecksumUrl"),
    "https://example.org/dl/notorious-1.2.3-linux-x64.deb.sha256",
  );
  assertEquals(variables.get("linuxAppImageSize"), "about 178 MB");
  assertEquals(variables.get("linuxArchiveFile"), "notorious-1.2.3-linux-x64.tar.gz");
  // Nine downloads, and nothing left from the old flat shape.
  const downloadNames = [...variables.keys()].filter((name) => name.endsWith("File"));
  assertEquals(downloadNames.length, 9);
  assertEquals(variables.has("file"), false);
  assertEquals(variables.has("downloadUrl"), false);
});

Deno.test("docs: headings get unique ids, and a long page lists them", () => {
  const { body, headings } = numberedHeadings(
    '<h1>T</h1><h2>Add blocks</h2><h2>Add blocks</h2><h2><code>!!!</code></h2><h2 class="x">Kept</h2>',
  );
  assertEquals(headings.map((heading) => heading.id), ["add-blocks", "add-blocks-2", "section"]);
  assert(body.includes('<h2 id="add-blocks-2">'));
  assert(body.includes('<h2 class="x">Kept</h2>'));
  const page = wrapDocumentationPage(
    "board",
    '<h1>T</h1><p class="lede">Line.</p><h2>A</h2><h2>B</h2><h2>C</h2>',
  );
  assert(page.includes('aria-label="On this page"'));
  assert(page.indexOf("On this page") > page.indexOf("Line."));
  assertEquals(
    wrapDocumentationPage("board", "<h1>T</h1><h2>A</h2>").includes("On this page"),
    false,
  );
  // A heading's reference reaches the list as it reaches the heading, escaped once.
  const listed = wrapDocumentationPage(
    "board",
    '<h1>T</h1><p class="lede">Line.</p><h2>Cut &amp; paste</h2><h2>B</h2><h2>C</h2>',
  );
  assert(listed.includes(">Cut &amp; paste</a>"), listed);
  // Script-shaped heading text is escaped in the list and never closes the id attribute.
  const hostile = numberedHeadings('<h2>"><script>x</script></h2>');
  assert(!hostile.body.includes('id=""><script'));
});

Deno.test("monoFontPreloads: asks for the monospace faces a page draws, and no others", () => {
  assertEquals(monoFontPreloads("<p>Plain words</p>"), "");
  const regular = monoFontPreloads("<p>Open <code>setup.exe</code></p>");
  assert(regular.includes("dm-mono-400-latin.woff2") && !regular.includes("dm-mono-500"));
  assert(monoFontPreloads('<div class="nui-copy-field__text text-mono">sum</div>').includes("400"));
  const medium = monoFontPreloads("<p><kbd>Ctrl</kbd></p>");
  assert(medium.includes("dm-mono-500-latin.woff2") && !medium.includes("dm-mono-400"));
  assert(monoFontPreloads('<span class="text-mono-small">x</span>').includes("500"));
  assert(!monoFontPreloads('<span class="text-mono-small">x</span>').includes("400"));
  const both = monoFontPreloads("<code>a</code><kbd>b</kbd>");
  assertEquals(both.split("<link").length - 1, 2);
});

Deno.test("monoFontPreloads: look-alike words are not the faces they resemble", () => {
  // Tag and class names that only begin like the ones that matter ask for nothing.
  assertEquals(monoFontPreloads("<codex>x</codex><kbdx>y</kbdx>"), "");
  assertEquals(monoFontPreloads('<p class="text-monospace">x</p>'), "");
  assertEquals(monoFontPreloads("&lt;code&gt; written as text"), "");
  // A hostile page cannot put anything but the two fixed links into the head.
  const hostile = monoFontPreloads('<code>"><script>alert(1)</script></code>');
  assert(!hostile.includes("script"));
  assert(hostile.startsWith('<link rel="preload" href="{{root}}fonts/'));
});

Deno.test("buildPage: puts the font preloads where the layout asks, and is quiet where it does not", () => {
  const withMarker = new Map(partials);
  withMarker.set("layout", "<head><!--fontpreloads--></head><!--content-->");
  const source = "<!-- title: T -->\n<!-- description: D -->\n<p>Open <code>a$&b</code></p>";
  const asked = buildPage({ source, path: "docs/x.html", partials: withMarker, release, settings });
  assert(asked.includes('<link rel="preload" href="../fonts/dm-mono-400-latin.woff2"'));
  assert(asked.includes("<code>a$&b</code>"));
  assert(!asked.includes("<!--fontpreloads-->"));
  const plain = "<!-- title: T -->\n<!-- description: D -->\n<p>Words</p>";
  assertEquals(
    buildPage({ source: plain, path: "index.html", partials: withMarker, release, settings }),
    "<head></head><p>Words</p>",
  );
});

Deno.test("site: every page title fits a link preview and the film fits a launch day", async () => {
  const folders = ["", "docs", "blog"];
  for (const folder of folders) {
    for await (const entry of Deno.readDir(join(siteFolder, folder))) {
      if (!entry.isFile || !entry.name.endsWith(".html")) continue;
      const html = await Deno.readTextFile(join(siteFolder, folder, entry.name));
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
      assert(
        title.length > 0 && title.length <= 60,
        `${folder}/${entry.name} title is ${title.length}`,
      );
    }
  }
  // A browser fetches the whole film within seconds of Play, so its size is the cost of each play.
  const film = await Deno.stat(join(siteFolder, "media", "film", "trailer.mp4"));
  assert(film.size <= 10 * 1024 * 1024, `the film is ${film.size} bytes`);
});

Deno.test("site: the download page tells a phone it is a desktop app and a Mac owner which chip to pick", async () => {
  const html = await Deno.readTextFile(join(siteFolder, "download.html"));
  assert(html.includes("data-touch"));
  assert(html.includes("Notorious is a desktop app."));
  assert(html.includes("Windows, macOS and Linux computers"));
  assert(html.includes("About This Mac"));
  // The note starts hidden and the page starts on Windows, so a visitor without the script is not shown it.
  assert(html.includes('data-platform="windows"'));
});

/**
 * Every built page's text by path under `site/`, for the pages whose sources sit in the source folder.
 */
async function builtPages(): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  for (const folder of ["", "docs", "blog"]) {
    for await (const entry of Deno.readDir(join(siteFolder, folder))) {
      if (!entry.isFile || !entry.name.endsWith(".html")) continue;
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      pages.set(path, await Deno.readTextFile(join(siteFolder, path)));
    }
  }
  return pages;
}

Deno.test("site: every description is a sentence under 155 characters and no title or description repeats", async () => {
  const seen = new Set<string>();
  for (const [path, html] of await builtPages()) {
    const description = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? "";
    assert(
      description.length >= 40 && description.length < 155,
      `${path} description is ${description.length}`,
    );
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
    assertFalse(seen.has(title) || seen.has(description), `${path} repeats a title or description`);
    seen.add(title);
    seen.add(description);
  }
});

Deno.test("site: the pages say the words people search, where they are true", async () => {
  const pages = await builtPages();
  const wanted: Array<[string, string]> = [
    ["index.html", "whiteboard"],
    ["index.html", "local first"],
    ["index.html", "works offline"],
    ["download.html", "whiteboard"],
    ["download.html", "local first"],
    ["download.html", "works offline"],
    ["how-it-works.html", "whiteboard"],
    ["how-it-works.html", "local first"],
    ["how-it-works.html", "works offline"],
    ["docs/mcp.html", "whiteboard"],
    ["docs/mcp.html", "local first"],
    ["docs/mcp.html", "works offline"],
  ];
  for (const [path, words] of wanted) {
    assert(pages.get(path)?.includes(words), `${path} does not say "${words}"`);
  }
});

/**
 * The `@type` a parsed JSON-LD block names, or nothing for a value that is not an object with one.
 */
function typeOfBlock(block: unknown): unknown {
  return typeof block === "object" && block !== null && "@type" in block
    ? block["@type"]
    : undefined;
}

Deno.test("site: structured data is valid JSON on the pages it belongs to and nowhere else", async () => {
  const release = read(
    releaseSchema,
    JSON.parse(await Deno.readTextFile(join(siteFolder, "release.json"))),
    "release.json",
  );
  for (const [path, html] of await builtPages()) {
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
      .map((match) => match[1] ?? "");
    const types = scripts.map((script) => typeOfBlock(JSON.parse(script)));
    const application = path === "index.html" || path === "download.html";
    assertEquals(types.includes("SoftwareApplication"), application, path);
    assertEquals(types.includes("Article"), isPostPath(path), path);
    // A page shows its questions only if it draws the FAQ section.
    assertEquals(types.includes("FAQPage"), html.includes('id="faq-1"'), path);
    if (application) assert(scripts[0]?.includes(`"softwareVersion":"${release.version}"`), path);
  }
});

Deno.test("site: a post is an article with its day shown, in the list, the feed and the sitemap", async () => {
  const pages = await builtPages();
  const post = pages.get("blog/public-alpha.html") ?? "";
  assert(post.includes('<meta property="og:type" content="article">'));
  assert(post.includes('Published <time datetime="2026-12-22">December 22, 2026</time>'));
  assert(pages.get("index.html")?.includes('<meta property="og:type" content="website">'));
  assert(post.includes('rel="alternate" type="application/rss+xml"'));
  const index = pages.get("blog/index.html") ?? "";
  assert(index.includes("Notorious public alpha: what it is and what is not done"));
  const feed = await Deno.readTextFile(join(siteFolder, "blog", "feed.xml"));
  assert(feed.includes("<pubDate>Tue, 22 Dec 2026 00:00:00 GMT</pubDate>"));
  const sitemap = await Deno.readTextFile(join(siteFolder, "sitemap.xml"));
  assert(sitemap.includes("/blog/public-alpha.html</loc><lastmod>2026-12-22</lastmod>"));
  assert(sitemap.includes("/blog/index.html</loc><lastmod>"));
  // A page with no day of its own has no lastmod, and the build never writes its own time.
  assert(sitemap.includes("/roadmap.html</loc></url>"));
});

Deno.test("site: building twice gives the same files", async () => {
  const first = await buildSiteFiles(siteFolder);
  const second = await buildSiteFiles(siteFolder);
  assertEquals([...first.keys()], [...second.keys()]);
  for (const [path, text] of first) assertEquals(second.get(path), text, path);
});
