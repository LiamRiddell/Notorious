/**
 * @module
 * A WebDAV `PROPFIND` answer (`207 Multi-Status`), read through a schema (#1447). Each
 * `response` in it names a resource by its `href` and, in the `propstat` whose status is `200`,
 * says whether it is a collection (a folder) and gives its ETag. The XML is read by the strict
 * reader, so a document type declaration, and with it any entity expansion, is refused, and a
 * multistatus cut short is refused rather than read as a shorter folder. Which entries are inside
 * the folder asked about is decided after, by `namesInside`, which holds each `href` to the
 * folder's own address: an entry on another host, outside the folder or deeper in it, or with a
 * name no vault takes, is left out.
 */
import { isVaultPath } from "@notorious/storage";
import { childNamed, childrenNamed, readXml, type XmlElement } from "@notorious/storage/remote";
import { boolean, check, type Infer, list, object, optional, text } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

/**
 * The namespace of every WebDAV element.
 */
export const DAV = "DAV:";

/**
 * The most resources one answer may name.
 */
export const MAX_RESOURCES = 1_000_000;

/**
 * One resource of an answer, as the schema reads it.
 */
export const DAV_RESOURCE = object({
  href: text({ max: 8192, min: 1 }),
  isFolder: boolean(),
  etag: optional(text({ max: 512, min: 1 })),
});

/**
 * One resource of an answer: its address, whether it is a folder, and its ETag when given.
 */
export type DavResource = Infer<typeof DAV_RESOURCE>;

const RESOURCES = list(DAV_RESOURCE, { max: MAX_RESOURCES });
const DECODER = new TextDecoder("utf-8", { fatal: true });

/**
 * The `prop` of a response's `propstat` whose status is 200, if it has one.
 */
function foundProperties(response: XmlElement): XmlElement | undefined {
  for (const propstat of childrenNamed(response, DAV, "propstat")) {
    const status = childNamed(propstat, DAV, "status")?.text ?? "";
    if (/^\s*HTTP\/\d(?:\.\d)?\s+200\b/.test(status)) return childNamed(propstat, DAV, "prop");
  }
  return undefined;
}

/**
 * One response as a plain value for the schema, or null for one that reports no properties (a
 * resource the server could not describe).
 */
function resourceOf(response: XmlElement): Record<string, unknown> | null {
  const properties = foundProperties(response);
  if (properties === undefined) return null;
  const type = childNamed(properties, DAV, "resourcetype");
  const etag = childNamed(properties, DAV, "getetag")?.text.trim();
  return {
    href: childNamed(response, DAV, "href")?.text.trim() ?? "",
    isFolder: type !== undefined && childNamed(type, DAV, "collection") !== undefined,
    ...(etag === undefined || etag === "" ? {} : { etag }),
  };
}

/**
 * Reads the resources of a multistatus answer. Throws a `FormatError` for one that is not one.
 */
export function readMultistatus(body: Uint8Array): DavResource[] {
  const root = readXml(DECODER.decode(body));
  if (root.namespace !== DAV || root.name !== "multistatus") {
    throw new FormatError({ message: "the WebDAV answer is not a multistatus" });
  }
  const responses = childrenNamed(root, DAV, "response");
  if (responses.length > MAX_RESOURCES) {
    throw new FormatError({
      message: `the WebDAV answer names more than ${MAX_RESOURCES} resources`,
    });
  }
  const read = check(
    RESOURCES,
    responses.flatMap((response) => resourceOf(response) ?? []),
    "multistatus",
  );
  if (!read.ok) {
    throw new FormatError({
      message: `the WebDAV answer could not be read: ${read.problem.path} ${read.problem.message}`,
    });
  }
  return read.value;
}

/**
 * The segments of a URL's path, each decoded once, or null when one does not decode. A trailing
 * slash leaves no empty last segment.
 */
export function decodedSegments(url: URL): string[] | null {
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  try {
    return segments.map((segment) => decodeURIComponent(segment));
  } catch (error) {
    // A path that is not percent-encoding names nothing here.
    if (!(error instanceof URIError)) throw error;
    return null;
  }
}

/**
 * Where a resource is relative to the folder asked about: the folder itself, an entry directly
 * inside it with its name, or neither.
 */
export type Placement =
  | { readonly kind: "self" }
  | { readonly kind: "inside"; readonly name: string }
  | { readonly kind: "elsewhere" };

/**
 * Where `href` is relative to the folder at `folder`, decoded segment by segment, so a server
 * that encodes a name differently from the request still matches. An `href` on another host or
 * port, outside the folder, deeper than one level or with a name no vault takes is elsewhere.
 */
export function placementOf(href: string, folder: URL): Placement {
  if (!URL.canParse(href, folder)) return { kind: "elsewhere" };
  const url = new URL(href, folder);
  const inside = decodedSegments(url);
  const outer = decodedSegments(folder);
  if (url.origin !== folder.origin || inside === null || outer === null) {
    return { kind: "elsewhere" };
  }
  if (!outer.every((segment, i) => inside[i] === segment)) return { kind: "elsewhere" };
  if (inside.length === outer.length) return { kind: "self" };
  const name = inside[outer.length];
  // A decoded name holding a slash is two segments pretending to be one.
  const single = name !== undefined && !name.includes("/") && isVaultPath(name);
  if (inside.length !== outer.length + 1 || name === undefined || !single) {
    return { kind: "elsewhere" };
  }
  return { kind: "inside", name };
}
