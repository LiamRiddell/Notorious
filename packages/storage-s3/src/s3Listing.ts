/**
 * @module
 * One page of an S3 `ListObjectsV2` answer, read through a schema (#1447): whether more pages
 * follow and the token for the next, the keys of the files in the folder and the prefixes of the
 * folders under it. A page that is not well formed XML (cut short by a dropped connection), says
 * it is truncated without a token, or holds more than a page may, is refused rather than read as
 * a shorter folder: a sync that took a cut listing for the whole would copy files the other side
 * already has. Keys arrive URL-encoded when the server honors `encoding-type=url`, so a name with
 * characters XML cannot carry still reads, and is then held to the vault name rules.
 */
import { isVaultPath } from "@notorious/storage";
import { childNamed, childrenNamed, readXml, type XmlElement } from "@notorious/storage/remote";
import { boolean, check, type Infer, list, object, optional, text } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

/**
 * The most keys and folders one page may hold together; S3 sends at most 1,000.
 */
export const MAX_PAGE_ENTRIES = 1000;

/**
 * One page, as the schema reads it.
 */
export const S3_LISTING_PAGE = object({
  truncated: boolean(),
  nextToken: optional(text({ max: 4096, min: 1 })),
  urlEncoded: boolean(),
  keys: list(text({ max: 4096 }), { max: MAX_PAGE_ENTRIES }),
  prefixes: list(text({ max: 4096 }), { max: MAX_PAGE_ENTRIES }),
});

/**
 * One page of a listing.
 */
export type S3ListingPage = Infer<typeof S3_LISTING_PAGE>;

/**
 * One entry of a folder, by its name inside the folder.
 */
export interface ListedName {
  readonly name: string;
  readonly isFolder: boolean;
}

const DECODER = new TextDecoder("utf-8", { fatal: true });

/**
 * The text of each `name` element inside each `outer` element directly under the root.
 */
function textsOf(root: XmlElement, outer: string | null, name: string): string[] {
  const holders = outer === null ? [root] : childrenNamed(root, root.namespace, outer);
  return holders.flatMap((holder) =>
    childrenNamed(holder, root.namespace, name).map((element) => element.text)
  );
}

/**
 * Reads a page from the bytes of an answer. Throws a `FormatError` for a page that is not one.
 */
export function readListingPage(body: Uint8Array): S3ListingPage {
  const root = readXml(DECODER.decode(body));
  if (root.name !== "ListBucketResult") {
    throw new FormatError({ message: "the bucket's listing is not a ListBucketResult" });
  }
  const truncated = childNamed(root, root.namespace, "IsTruncated")?.text.trim();
  const nextToken = childNamed(root, root.namespace, "NextContinuationToken")?.text;
  const encoding = childNamed(root, root.namespace, "EncodingType")?.text.trim();
  const keys = textsOf(root, "Contents", "Key");
  const prefixes = textsOf(root, "CommonPrefixes", "Prefix");
  const read = check(S3_LISTING_PAGE, {
    // Only the exact words are a yes or a no; anything else is left for the schema to refuse.
    truncated: truncated === "true" ? true : truncated === "false" ? false : truncated,
    ...(nextToken === undefined || nextToken === "" ? {} : { nextToken }),
    urlEncoded: encoding === "url",
    keys,
    prefixes,
  }, "listing");
  if (!read.ok) {
    throw new FormatError({
      message:
        `the bucket's listing could not be read: ${read.problem.path} ${read.problem.message}`,
    });
  }
  if (read.value.keys.length + read.value.prefixes.length > MAX_PAGE_ENTRIES) {
    throw new FormatError({
      message: `a listing page holds more than ${MAX_PAGE_ENTRIES} entries`,
    });
  }
  return read.value;
}

/**
 * A key as the server sent it, decoded when it was URL-encoded, or null when it does not decode.
 */
function decodedKey(key: string, urlEncoded: boolean): string | null {
  if (!urlEncoded) return key;
  try {
    return decodeURIComponent(key.replaceAll("+", " "));
  } catch (error) {
    // A key that is not percent-encoding is no vault name; the listing goes on without it.
    if (!(error instanceof URIError)) throw error;
    return null;
  }
}

/**
 * The name `key` has inside the folder `prefix`, or null when it is not directly inside it or is
 * no vault name. A folder's prefix ends in `/`, which is taken off.
 */
function nameInside(key: string | null, prefix: string, isFolder: boolean): string | null {
  if (key === null || !key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  const name = isFolder ? (rest.endsWith("/") ? rest.slice(0, -1) : null) : rest;
  if (name === null || name.includes("/") || !isVaultPath(name)) return null;
  return name;
}

/**
 * The entries a page shows directly inside the folder `prefix`: its files and its folders, each
 * a vault name. A key outside the folder, a key for the folder itself and a name no vault takes
 * are left out.
 */
export function namesOnPage(page: S3ListingPage, prefix: string): ListedName[] {
  const names: ListedName[] = [];
  for (const key of page.keys) {
    const name = nameInside(decodedKey(key, page.urlEncoded), prefix, false);
    if (name !== null) names.push({ name, isFolder: false });
  }
  for (const key of page.prefixes) {
    const name = nameInside(decodedKey(key, page.urlEncoded), prefix, true);
    if (name !== null) names.push({ name, isFolder: true });
  }
  return names;
}
