/**
 * @module
 * The third-party notices (#1201): for every package `deno.lock` pins, its name, version, license,
 * the copyright lines its license file states and the license text, read from the registries.
 * An npm package's license files are read out of its published archive as it streams, so a large
 * archive is never held whole; a JSR package's are read from its published files. Every answer is
 * read under a size limit, and a package that names no license, or whose archive is not what the
 * registry promised, is a problem that stops the notices from being written.
 *
 * ```mermaid
 * flowchart LR
 *   LOCK["deno.lock"] --> PACKAGES["lockedPackages"]
 *   PACKAGES --> NPM["npm: version entry, then archive"]
 *   PACKAGES --> JSR["JSR: file list, then license files"]
 *   NPM --> NOTICE["PackageNotice"]
 *   JSR --> NOTICE
 *   NOTICE --> RENDER["renderNotices"]
 *   RENDER --> FILE["THIRD_PARTY_NOTICES.md"]
 * ```
 */
import { check, dictionary, fieldsOf, text, unknownValue } from "@notorious/validation";
import { checkedLicense, licenseOf, type LockedPackage, TRUSTED_JSR_SCOPES } from "./licenses.ts";
import { FormatError } from "@notorious/validation/errors";

/**
 * The most bytes a registry's answer about one version may hold. A version entry is a few
 * kilobytes; a JSR file list a few hundred.
 */
export const MAX_REGISTRY_ANSWER = 4 * 1024 * 1024;

/**
 * The most bytes a package's published archive may hold, compressed.
 */
export const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;

/**
 * The most bytes a package's archive may hold once unpacked. The largest the app locks is
 * pixi.js, at about 76 MB.
 */
export const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

/**
 * The most bytes one license file may hold. The longest common license, the GPL, is 35 KB.
 */
export const MAX_LICENSE_FILE = 256 * 1024;

/**
 * The most license files one package's notice carries.
 */
export const MAX_LICENSE_FILES = 8;

/**
 * The heading the generated part of the notices starts at. Everything above it (the typefaces)
 * is written by hand and kept as it is.
 */
export const PACKAGES_HEADING = "## Packages";

/**
 * A refusal while reading a package's notice, naming what was wrong.
 */
export class NoticeError extends FormatError {
  /**
   * Makes the refusal with its reason, and what it was raised for, if anything.
   */
  constructor(message: string, cause?: unknown) {
    super(cause === undefined ? { message } : { message, cause });
    this.name = "NoticeError";
  }
}

/**
 * One license file a package carries: its name in the package and its text.
 */
export interface LicenseFile {
  readonly name: string;
  readonly text: string;
}

/**
 * What the notices say about one package.
 */
export interface PackageNotice {
  readonly registry: "npm" | "jsr";
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly files: readonly LicenseFile[];
}

/**
 * How the notices reach the registries; `fetch` unless a test gives another.
 */
export type Fetcher = (address: string) => Promise<Response>;

/**
 * True for the name of a file that holds a license or a notice: LICENSE (or its British
 * spelling), COPYING or NOTICE, with or without an extension or a suffix such as `-MIT`, in any
 * case.
 */
export function isLicenseFileName(name: string): boolean {
  return /^(?:licen[cs]e|copying|notice)(?:[-._][\w.-]{0,40})?$/i.test(name);
}

/**
 * A license text with Windows line ends made plain and control characters other than a line
 * end or a tab taken out, so no byte of a package's file reaches the notices unread.
 */
export function cleanLicenseText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("")
    .filter((character) => !isControl(character.charCodeAt(0)))
    .join("")
    .trim();
}

/**
 * True for a control character other than a tab or a line end.
 */
function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f;
}

/**
 * The lines of a license text that state a copyright: those that start with "Copyright", "(c)"
 * or the copyright sign, leaving out a template's placeholder such as "[yyyy]". At most 20, each
 * once, in the order they appear.
 */
export function copyrightLines(license: string): string[] {
  const found: string[] = [];
  for (const line of license.split("\n")) {
    const trimmed = line.trim().replace(/\s+/g, " ");
    if (!/^(?:copyright\b|\(c\)|©)/i.test(trimmed)) continue;
    if (
      /[[{<](?:yyyy|year)[\]}>]/i.test(trimmed) || /^copyright (?:notice|license)\b/i.test(trimmed)
    ) {
      continue;
    }
    if (!found.includes(trimmed)) found.push(trimmed);
    if (found.length === 20) break;
  }
  return found;
}

/**
 * Reads a response's body whole, refusing one over `limit` bytes before reading past it.
 */
export async function readLimited(
  response: Response,
  limit: number,
  what: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > limit) {
    await response.body?.cancel();
    throw new NoticeError(`${what} is over ${limit} bytes`);
  }
  const reader = new ChunkReader(response.body ?? new ReadableStream(), limit, what);
  return await reader.rest();
}

/**
 * Reads a stream a piece at a time: so many bytes, or past so many, refusing a stream that runs
 * over its limit.
 */
class ChunkReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>;
  readonly #limit: number;
  readonly #what: string;
  #held: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  #total = 0;

  /**
   * Starts reading `stream`, which may give at most `limit` bytes.
   */
  constructor(stream: ReadableStream<Uint8Array<ArrayBuffer>>, limit: number, what: string) {
    this.#reader = stream.getReader();
    this.#limit = limit;
    this.#what = what;
  }

  /**
   * Reads the next piece into what is held; false at the end of the stream.
   */
  async #more(): Promise<boolean> {
    const { done, value } = await this.#reader.read();
    if (done) return false;
    this.#total += value.byteLength;
    if (this.#total > this.#limit) {
      await this.#reader.cancel();
      throw new NoticeError(`${this.#what} is over ${this.#limit} bytes`);
    }
    const joined = new Uint8Array(this.#held.byteLength + value.byteLength);
    joined.set(this.#held);
    joined.set(value, this.#held.byteLength);
    this.#held = joined;
    return true;
  }

  /**
   * The next `count` bytes, or null when the stream ends first.
   */
  async take(count: number): Promise<Uint8Array<ArrayBuffer> | null> {
    while (this.#held.byteLength < count) {
      if (!await this.#more()) return null;
    }
    const taken = this.#held.slice(0, count);
    this.#held = this.#held.slice(count);
    return taken;
  }

  /**
   * Passes over the next `count` bytes without keeping them; false when the stream ends first.
   */
  async skip(count: number): Promise<boolean> {
    let left = count;
    while (left > 0) {
      if (this.#held.byteLength === 0 && !await this.#more()) return false;
      const dropped = Math.min(left, this.#held.byteLength);
      this.#held = this.#held.slice(dropped);
      left -= dropped;
    }
    return true;
  }

  /**
   * Everything left in the stream.
   */
  async rest(): Promise<Uint8Array<ArrayBuffer>> {
    while (await this.#more()) {
      // Each piece is added to what is held.
    }
    return this.#held;
  }
}

/**
 * One entry of a tar archive's header: its path, its size and whether it is an ordinary file.
 */
interface TarEntry {
  readonly path: string;
  readonly size: number;
  readonly file: boolean;
}

/**
 * Reads a field of a tar header: text up to its first zero byte.
 */
function headerText(block: Uint8Array, start: number, length: number): string {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return new TextDecoder().decode(end === -1 ? field : field.subarray(0, end));
}

/**
 * Reads one 512-byte tar header, or null for the zero block that ends an archive. A size that
 * is not an octal number is refused.
 */
export function readTarHeader(block: Uint8Array): TarEntry | null {
  if (block.every((byte) => byte === 0)) return null;
  const name = headerText(block, 0, 100);
  const sizeText = headerText(block, 124, 12).trim();
  if (!/^[0-7]{1,11}$/.test(sizeText)) {
    throw new NoticeError("the archive has an unreadable header");
  }
  const ustar = headerText(block, 257, 6).startsWith("ustar");
  const prefix = ustar ? headerText(block, 345, 155) : "";
  const kind = block[156] ?? 0;
  return {
    path: prefix === "" ? name : `${prefix}/${name}`,
    size: parseInt(sizeText, 8),
    file: kind === 0 || kind === 0x30,
  };
}

/**
 * True when an archive entry is a license file at the package's top folder (`package/LICENSE`).
 */
function isTopLicense(entry: TarEntry): boolean {
  const parts = entry.path.split("/");
  return entry.file && parts.length === 2 && isLicenseFileName(parts[1] ?? "");
}

/**
 * The license files at the top of a gzipped tar archive, read as it streams: every other entry
 * is passed over unread. Refuses an archive that unpacks past `unpackedLimit` bytes, ends inside
 * an entry, or holds a license file over `MAX_LICENSE_FILE` bytes.
 */
export async function licenseFilesInArchive(
  archive: ReadableStream<Uint8Array<ArrayBuffer>>,
  unpackedLimit: number = MAX_UNPACKED_BYTES,
): Promise<LicenseFile[]> {
  const unpacked = archive.pipeThrough(new DecompressionStream("gzip"));
  const reader = new ChunkReader(unpacked, unpackedLimit, "the unpacked archive");
  const found: LicenseFile[] = [];
  for (;;) {
    const block = await reader.take(512);
    const entry = block === null ? null : readTarHeader(block);
    if (entry === null) return found;
    const padded = Math.ceil(entry.size / 512) * 512;
    if (!isTopLicense(entry) || found.length === MAX_LICENSE_FILES) {
      if (!await reader.skip(padded)) throw new NoticeError("the archive ends inside an entry");
      continue;
    }
    if (entry.size > MAX_LICENSE_FILE) {
      throw new NoticeError(`${entry.path} is over ${MAX_LICENSE_FILE} bytes`);
    }
    const body = await reader.take(entry.size);
    if (body === null || !await reader.skip(padded - entry.size)) {
      throw new NoticeError("the archive ends inside an entry");
    }
    const name = entry.path.split("/")[1] ?? entry.path;
    found.push({ name, text: cleanLicenseText(new TextDecoder().decode(body)) });
  }
}

/**
 * Where an npm version entry says its archive is.
 */
const NPM_ARCHIVE = fieldsOf({ dist: fieldsOf({ tarball: text({ max: 2_048 }) }) });

/**
 * The npm registry's address for a package name: a scoped name keeps its `@` and has its slash
 * encoded, as the registry asks.
 */
export function npmAddress(name: string, version: string): string {
  const encoded = encodeURIComponent(name).replace(/^%40/, "@");
  return `https://registry.npmjs.org/${encoded}/${encodeURIComponent(version)}`;
}

/**
 * Fetches an address, refusing an answer that is not a success.
 */
async function fetchOk(fetcher: Fetcher, address: string): Promise<Response> {
  const response = await fetcher(address);
  if (!response.ok) {
    await response.body?.cancel();
    throw new NoticeError(`${address} answered ${response.status}`);
  }
  return response;
}

/**
 * Reads a JSON answer under the registry limit.
 */
async function registryJson(fetcher: Fetcher, address: string): Promise<unknown> {
  const response = await fetchOk(fetcher, address);
  const body = await readLimited(response, MAX_REGISTRY_ANSWER, "the registry's answer");
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    throw new NoticeError("the registry's answer is not JSON", error);
  }
}

/**
 * Wraps a stream so it fails once more than `limit` bytes have passed.
 */
function limitedStream(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>,
  limit: number,
  what: string,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let total = 0;
  return stream.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > limit) controller.error(new NoticeError(`${what} is over ${limit} bytes`));
        else controller.enqueue(chunk);
      },
    }),
  );
}

/**
 * Reads an npm package's notice: its license from its version entry, and its license files from
 * the archive that entry names, which must be on the npm registry.
 */
export async function npmNotice(locked: LockedPackage, fetcher: Fetcher): Promise<PackageNotice> {
  const entry = await registryJson(fetcher, npmAddress(locked.name, locked.version));
  // A package whose entry names none passes only with the license its file states, read by hand.
  const license = licenseOf(entry) ?? checkedLicense(locked.name, locked.version);
  if (license === undefined) throw new NoticeError("its registry entry names no license");
  const archive = check(NPM_ARCHIVE, entry);
  if (!archive.ok) throw new NoticeError("its registry entry names no archive");
  const address = archive.value.dist.tarball;
  if (!address.startsWith("https://registry.npmjs.org/")) {
    throw new NoticeError(`its archive is not on the npm registry: ${address.slice(0, 200)}`);
  }
  const response = await fetchOk(fetcher, address);
  if (response.body === null) throw new NoticeError("its archive is empty");
  const files = await licenseFilesInArchive(
    limitedStream(response.body, MAX_ARCHIVE_BYTES, "the archive"),
  );
  return { ...locked, license, files };
}

/**
 * The files a JSR version lists, by their paths from the package's top.
 */
const JSR_FILES = fieldsOf({ manifest: dictionary(unknownValue(), { max: 100_000 }) });

/**
 * Reads a JSR package's notice: the license its scope was checked under by hand
 * (`TRUSTED_JSR_SCOPES`), and the license files at the top of its published files.
 */
export async function jsrNotice(locked: LockedPackage, fetcher: Fetcher): Promise<PackageNotice> {
  const scope = locked.name.split("/")[0] ?? "";
  if (!Object.hasOwn(TRUSTED_JSR_SCOPES, scope)) {
    throw new NoticeError(`scope ${scope} has not been checked`);
  }
  const license = TRUSTED_JSR_SCOPES[scope] ?? "";
  const parts = locked.name.split("/").map((part) => encodeURIComponent(part).replace(/^%40/, "@"));
  const base = `https://jsr.io/${parts.join("/")}/${encodeURIComponent(locked.version)}`;
  const listed = check(JSR_FILES, await registryJson(fetcher, `${base}_meta.json`));
  if (!listed.ok) throw new NoticeError("its file list is unreadable");
  const names = Object.keys(listed.value.manifest)
    .filter((path) => /^\/[^/]+$/.test(path) && isLicenseFileName(path.slice(1)))
    .sort()
    .slice(0, MAX_LICENSE_FILES);
  const files: LicenseFile[] = [];
  for (const path of names) {
    const response = await fetchOk(fetcher, `${base}/${encodeURIComponent(path.slice(1))}`);
    const body = await readLimited(response, MAX_LICENSE_FILE, path.slice(1));
    files.push({ name: path.slice(1), text: cleanLicenseText(new TextDecoder().decode(body)) });
  }
  return { ...locked, license, files };
}

/**
 * The notices of every package, read a few at a time, and one problem per package that could
 * not be read, naming it. A package locked twice (with different peers) is read once.
 */
export async function collectNotices(
  packages: readonly LockedPackage[],
  fetcher: Fetcher = fetch,
  parallel = 6,
): Promise<{ notices: PackageNotice[]; problems: string[] }> {
  const unique = [...new Map(packages.map((item) => [packageLabel(item), item])).values()];
  const notices: PackageNotice[] = [];
  const problems: string[] = [];
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < unique.length) {
      const item = unique[next++];
      if (item === undefined) return;
      try {
        notices.push(await (item.registry === "npm" ? npmNotice : jsrNotice)(item, fetcher));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        problems.push(`${packageLabel(item)}: ${reason}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, work));
  notices.sort((left, right) => packageLabel(left).localeCompare(packageLabel(right), "en"));
  return { notices, problems: problems.sort() };
}

/**
 * How the notices name a package: `npm:name@version` or `jsr:@scope/name@version`.
 */
export function packageLabel(item: Pick<LockedPackage, "registry" | "name" | "version">): string {
  return `${item.registry}:${item.name}@${item.version}`;
}

/**
 * A fence that no run of backticks in `body` can close, so a license text stays inside it.
 */
function fenceFor(body: string): string {
  const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((match) => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * The lines of one package's entry. A license text already written for an earlier package is
 * named rather than repeated.
 */
function noticeLines(notice: PackageNotice, written: Map<string, string>): string[] {
  // The heading, the license and each copyright line the license files state.
  const label = packageLabel(notice);
  const lines = [`### ${label}`, "", `- License: ${notice.license}`];
  const copyright = notice.files.flatMap((file) => copyrightLines(file.text));
  if (copyright.length === 0) lines.push("- Copyright: not stated in its license file");
  for (const line of [...new Set(copyright)]) lines.push(`- ${line}`);
  lines.push("");
  if (notice.files.length === 0) {
    const terms = /^[\w.+-]+$/.test(notice.license)
      ? `, whose text SPDX publishes at https://spdx.org/licenses/${notice.license}.html`
      : "";
    lines.push(
      `The package carries no license file; its registry entry names ${notice.license}${terms}.`,
      "",
    );
    return lines;
  }
  // A text already written is named; a new one is written whole, in a fence of its own.
  const key = notice.files.map((file) => `${file.name}\n${file.text}`).join("\n\n");
  const earlier = written.get(key);
  if (earlier !== undefined) {
    lines.push(`Its license text is the same as ${earlier}'s above.`, "");
    return lines;
  }
  written.set(key, label);
  for (const file of notice.files) {
    const fence = fenceFor(file.text);
    lines.push(`${file.name}:`, "", `${fence}text`, file.text, fence, "");
  }
  return lines;
}

/**
 * What the notices keep from the file they replace: everything before the packages heading, or
 * the whole file when it has none. Its line ends are made plain.
 */
export function keptPart(existing: string): string {
  const plain = existing.replace(/\r\n?/g, "\n");
  const at = plain.split("\n").findIndex((line) => line.trim() === PACKAGES_HEADING);
  const kept = at === -1 ? plain : plain.split("\n").slice(0, at).join("\n");
  return kept.trimEnd();
}

/**
 * The whole notices file: the kept part, then the packages heading, a sentence on how the
 * section is made, and an entry per package in label order.
 */
export function renderNotices(kept: string, notices: readonly PackageNotice[]): string {
  const written = new Map<string, string>();
  const intro = "Notorious is built from these npm and JSR packages, at the versions `deno.lock` " +
    "pins. Each entry names the package, its version, its license, the copyright lines its " +
    "license file states and the license text. `deno task licenses:notices` writes this " +
    "section from the registries, and a test fails when `deno.lock` holds a package it does " +
    "not list.";
  const lines = [kept === "" ? "# Third-party notices" : kept, "", PACKAGES_HEADING, "", intro, ""];
  for (const notice of notices) lines.push(...noticeLines(notice, written));
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * The labels of the packages a notices file lists, read from its entries' headings. A line
 * inside a license text's fence is never a heading, so a text cannot list a package.
 */
export function listedPackages(notices: string): Set<string> {
  const found = new Set<string>();
  let fence: string | null = null;
  for (const line of notices.split(/\r?\n/)) {
    if (fence !== null) {
      if (line === fence) fence = null;
      continue;
    }
    const opened = /^(`{3,})\S*$/.exec(line);
    if (opened?.[1] !== undefined) {
      fence = opened[1];
      continue;
    }
    const match = /^### ((?:npm|jsr):\S+@\S+)$/.exec(line);
    if (match?.[1] !== undefined) found.add(match[1]);
  }
  return found;
}

/**
 * The packages `deno.lock` holds that a notices file does not list, by label, each once.
 */
export function unlistedPackages(packages: readonly LockedPackage[], notices: string): string[] {
  const listed = listedPackages(notices);
  return [...new Set(packages.map(packageLabel))].filter((label) => !listed.has(label)).sort();
}
