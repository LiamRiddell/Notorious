/**
 * @module
 * The link checker for the built website. It reads every built page in `site/` and every
 * stylesheet, and proves that each internal link, asset, font, video, poster and picture
 * resolves to a file that exists, that each `#fragment` names an id on its page, that no link is
 * empty, and that no link is written from the host's root (which would break under a project
 * path such as `/Notorious/` or on a local preview at the root). It also proves that the header,
 * the footer and the sitemap name every page. `deno task site:check` runs it.
 */
import { dirname, join, relative, resolve, SEPARATOR } from "@std/path";

const ATTRIBUTE = /\b([a-z][a-z0-9-]*)\s*=\s*"([^"]*)"/gi;
const TAG = /<[a-z][^>]*>/gi;
const STYLE_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
const ID_ATTRIBUTE = /\bid\s*=\s*"([^"]+)"/gi;
const FILE_EXTENSION =
  /\.(css|js|svg|png|webp|jpg|jpeg|gif|webm|mp4|woff2|ico|xml|txt|json|html)$/i;
const EXTERNAL = /^(https?:|mailto:|tel:|data:|javascript:)/i;
const LINK_ATTRIBUTES = new Set(["href", "src", "poster", "data-poster", "data-src"]);

/**
 * One problem found by the checker, written for the person who reads the report.
 */
export interface LinkProblem {
  /**
   * The page or stylesheet the problem is in, as a path under `site/`.
   */
  readonly file: string;
  /**
   * What is wrong, naming the value as written.
   */
  readonly message: string;
}

/**
 * The text of one page's ids and its own address, read once.
 */
interface PageFacts {
  readonly ids: ReadonlySet<string>;
}

/**
 * Every file under `folder` whose name ends with one of `extensions`, as paths relative to
 * `folder` with forward slashes. `source/` holds the page sources and is skipped.
 */
async function listFiles(folder: string, extensions: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for await (const entry of Deno.readDir(current)) {
      const full = join(current, entry.name);
      if (entry.isDirectory) {
        if (entry.name !== "source") await walk(full);
      } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
        found.push(relative(folder, full).split(SEPARATOR).join("/"));
      }
    }
  };
  await walk(folder);
  return found.sort();
}

/**
 * True when a file or folder named by `path` exists.
 */
async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/**
 * The values of every link-like attribute in a page: the named link attributes, each address in
 * a `srcset`, a `url()` in a `style` attribute, a `content` that holds a file in this site, and
 * any other attribute whose value is a relative path to a known kind of file.
 */
export function linkValues(html: string, siteUrl: string): string[] {
  const values: string[] = [];
  for (const tag of html.match(TAG) ?? []) {
    // The base tag of a page served at any depth names the project path on purpose.
    if (/^<base\b/i.test(tag)) continue;
    for (const match of tag.matchAll(ATTRIBUTE)) {
      const name = (match[1] ?? "").toLowerCase();
      const value = (match[2] ?? "").trim();
      if (name === "srcset") {
        for (const part of value.split(",")) values.push(part.trim().split(/\s+/)[0] ?? "");
      } else if (name === "style") {
        for (const found of value.matchAll(STYLE_URL)) values.push(found[1] ?? "");
      } else if (LINK_ATTRIBUTES.has(name)) {
        values.push(value);
      } else if (name === "content" && value.startsWith(siteUrl)) {
        values.push(value);
      } else if (!EXTERNAL.test(value) && FILE_EXTENSION.test(value) && !/\s/.test(value)) {
        values.push(value);
      }
    }
  }
  return values;
}

/**
 * Checks one address written in `file`. External addresses are not fetched. An address on this
 * site's own `siteUrl` is read as a path in the site. Anything else is resolved from the page's
 * own folder and must exist, and its `#fragment` must be an id on the target page.
 */
async function checkAddress(
  siteFolder: string,
  file: string,
  value: string,
  siteUrl: string,
  facts: ReadonlyMap<string, PageFacts>,
): Promise<LinkProblem | null> {
  if (value === "") return { file, message: 'empty link ("")' };
  // A full address on the site's own host is read as a path inside the site folder.
  const local = value.startsWith(`${siteUrl}/`) || value === siteUrl
    ? value.slice(siteUrl.length).replace(/^\//, "")
    : value;
  const isOwn = local !== value;
  if (!isOwn && EXTERNAL.test(value)) return null;
  if (!isOwn && value.startsWith("/")) {
    return {
      file,
      message: `"${value}" starts at the host's root and breaks under a project path`,
    };
  }
  // The path, without its query or fragment, resolves from the site root or from the page.
  const [withoutFragment = "", fragment = ""] = local.split("#");
  const path = withoutFragment.split("?")[0] ?? "";
  const targetPath = path === ""
    ? file
    : resolve(isOwn ? siteFolder : dirname(join(siteFolder, file)), path);
  const resolved = path === "" ? join(siteFolder, file) : targetPath;
  const inside = relative(siteFolder, resolved);
  if (inside.startsWith("..")) return { file, message: `"${value}" leaves the site folder` };
  const target = resolved.endsWith(SEPARATOR) || path.endsWith("/")
    ? join(resolved, "index.html")
    : resolved;
  if (!(await exists(target))) return { file, message: `"${value}" does not exist` };
  // A fragment must name an id the target page holds.
  if (fragment === "" || fragment === "top") return null;
  const key = relative(siteFolder, target).split(SEPARATOR).join("/");
  const page = facts.get(key);
  if (page !== undefined && !page.ids.has(fragment)) {
    return { file, message: `"${value}" names an id that "${key}" does not have` };
  }
  return null;
}

/**
 * The site's own stylesheet and kit files: every `url()` must reach a file, resolved from the
 * stylesheet's folder.
 */
async function checkStylesheet(siteFolder: string, file: string): Promise<LinkProblem[]> {
  const text = await Deno.readTextFile(join(siteFolder, file));
  const problems: LinkProblem[] = [];
  for (const match of text.matchAll(STYLE_URL)) {
    const value = (match[1] ?? "").trim();
    if (EXTERNAL.test(value) || value.startsWith("#")) continue;
    const target = resolve(dirname(join(siteFolder, file)), value.split(/[?#]/)[0] ?? "");
    if (!(await exists(target))) problems.push({ file, message: `"${value}" does not exist` });
  }
  return problems;
}

/**
 * The paths that the header, the footer and the sitemap must each name: every built page that is
 * listed in the sitemap, except the home page (named by the logo), the blog's posts (named by the
 * blog index) and the docs pages (named by the docs navigation, which `documentationTargets` checks). The
 * blog index and the docs home are named.
 */
function navigationTargets(pages: readonly string[]): string[] {
  return pages.filter((page) =>
    page !== "index.html" && page !== "404.html" && !page.startsWith("blog/") &&
      !page.startsWith("docs/") ||
    page === "blog/index.html" || page === "docs/index.html"
  );
}

/**
 * The docs pages other than the home: each must be in the sitemap and in the navigation of the
 * docs home, which every docs page draws the same.
 */
function documentationTargets(pages: readonly string[]): string[] {
  return pages.filter((page) => page.startsWith("docs/") && page !== "docs/index.html");
}

/**
 * The header and footer problems of one page for one navigation target: each region the page
 * draws must link to the target, except the privacy page, which only the footer names.
 */
function regionProblems(page: string, text: string, target: string): LinkProblem[] {
  const name = `${"../".repeat(page.split("/").length - 1)}${target}`;
  const problems: LinkProblem[] = [];
  for (const region of ["site-header", "site-footer"]) {
    // The privacy page is named in the footer, not in the header's navigation.
    if (region === "site-header" && target === "privacy.html") continue;
    const start = text.indexOf(`class="${region}`);
    if (start < 0) continue;
    const end = text.indexOf(region === "site-header" ? "</header>" : "</footer>", start);
    if (!text.slice(start, end).includes(`href="${name}"`)) {
      problems.push({ file: page, message: `${region} does not link to ${target}` });
    }
  }
  return problems;
}

/**
 * The navigation problems of the whole site: every top level page must be in the sitemap and in
 * each page's header and footer, and every documentation page in the sitemap and in the
 * navigation of the documentation home.
 */
function navigationProblems(
  pages: readonly string[],
  texts: ReadonlyMap<string, string>,
  sitemap: string,
  base: string,
): LinkProblem[] {
  const problems: LinkProblem[] = [];
  for (const target of navigationTargets(pages)) {
    if (!sitemap.includes(`${base}/${target}`)) {
      problems.push({ file: "sitemap.xml", message: `does not name ${target}` });
    }
    for (const page of pages) problems.push(...regionProblems(page, texts.get(page) ?? "", target));
  }
  const documentationHome = texts.get("docs/index.html") ?? "";
  const documentationNavigation = documentationHome.slice(
    Math.max(0, documentationHome.indexOf('class="docs-nav"')),
  );
  for (const target of documentationTargets(pages)) {
    if (!sitemap.includes(`${base}/${target}`)) {
      problems.push({ file: "sitemap.xml", message: `does not name ${target}` });
    }
    if (!documentationNavigation.includes(`href="../${target}"`)) {
      problems.push({
        file: "docs/index.html",
        message: `docs navigation does not link to ${target}`,
      });
    }
  }
  return problems;
}

/**
 * Checks the whole built site and answers every problem found: broken or empty links, missing
 * assets, fragments with no id, and pages missing from the header, the footer or the sitemap.
 */
export async function checkSiteLinks(siteFolder: string, siteUrl: string): Promise<LinkProblem[]> {
  const base = siteUrl.replace(/\/$/, "");
  const pages = (await listFiles(siteFolder, [".html"])).filter((path) =>
    !path.startsWith("source/")
  );
  // Each page is read once; its text and the ids it holds serve every check below.
  const texts = new Map<string, string>();
  const facts = new Map<string, PageFacts>();
  for (const page of pages) {
    const text = await Deno.readTextFile(join(siteFolder, page));
    texts.set(page, text);
    const ids = [...text.matchAll(ID_ATTRIBUTE)].map((match) => match[1] ?? "");
    facts.set(page, { ids: new Set(ids) });
  }
  const problems: LinkProblem[] = [];
  for (const [page, text] of texts) {
    for (const value of linkValues(text, base)) {
      const problem = await checkAddress(siteFolder, page, value, base, facts);
      if (problem !== null) problems.push(problem);
    }
  }
  for (const sheet of await listFiles(siteFolder, [".css"])) {
    problems.push(...await checkStylesheet(siteFolder, sheet));
  }
  const sitemap = await Deno.readTextFile(join(siteFolder, "sitemap.xml"));
  problems.push(...navigationProblems(pages, texts, sitemap, base));
  return problems;
}
