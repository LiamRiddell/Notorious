/**
 * @module
 * The zip that goes to SignPath and the zip that comes back (ADR-0346). The unsigned files are
 * zipped under their own names; the signed zip is read with `readZip`, and every file in it is
 * compared with the file that was sent before it is allowed into the build folder.
 *
 * Authenticode signs a portable executable by appending a certificate table and changing two
 * fields of its header: the checksum and the entry for the security directory. Nothing else in the
 * file moves. So a file that came back is accepted only when its first bytes, outside those two
 * fields, are the bytes that were sent, and what follows them is a certificate table inside the
 * file and no larger than a signature can be. A download swapped, truncated, repacked or edited on
 * the way fails this check even if it carries a valid signature of some other file, and
 * `signtool verify /pa` then checks the signature itself.
 */
import { join } from "@std/path";
import { FormatError } from "@notorious/validation/errors";
import { readZip } from "./zipReader.ts";
import { zipArchive, type ZipEntry } from "./zipArchive.ts";

/**
 * The most a signature can add to a file: certificates, a timestamp and padding are a few
 * kilobytes, so four megabytes is far more than any real one.
 */
export const MAX_SIGNATURE_BYTES = 4 * 1024 * 1024;

/**
 * The most a signed file may hold once read. The runtime library is 446 MB today; this leaves
 * room to grow, and no more.
 */
export const MAX_SIGNED_FILE_BYTES = 1024 * 1024 * 1024;

/**
 * The most the signed zip may hold, as bytes downloaded and once inflated.
 */
export const MAX_SIGNED_BUNDLE_BYTES = 1536 * 1024 * 1024;

/**
 * Where the pieces of a portable executable are: the pointer to the PE header, the optional
 * header after the signature and the file header, the checksum inside it, and the security
 * directory in the data directories, which differ between 32 and 64 bits.
 */
const PE_POINTER = 0x3c;
const PE_SIGNATURE = 0x0000_4550;
const OPTIONAL_HEADER_FROM_PE = 24;
const CHECKSUM_FROM_OPTIONAL = 64;
const PE32_MAGIC = 0x10b;
const PE32_PLUS_MAGIC = 0x20b;
const SECURITY_FROM_OPTIONAL_32 = 128;
const SECURITY_FROM_OPTIONAL_64 = 144;

/**
 * The two header fields signing changes, as byte positions in the file.
 */
interface SigningFields {
  readonly checksum: number;
  readonly security: number;
}

/**
 * Finds the checksum field and the security directory entry of a portable executable, or says
 * what is wrong with the file.
 */
export function signingFields(file: Uint8Array): SigningFields | string {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < PE_POINTER + 4 || view.getUint16(0, true) !== 0x5a4d) {
    return "it is not a portable executable (no MZ header)";
  }
  const header = view.getUint32(PE_POINTER, true);
  if (
    header + OPTIONAL_HEADER_FROM_PE + 2 > file.length ||
    view.getUint32(header, true) !== PE_SIGNATURE
  ) {
    return "it is not a portable executable (no PE header)";
  }
  const optional = header + OPTIONAL_HEADER_FROM_PE;
  const magic = view.getUint16(optional, true);
  if (magic !== PE32_MAGIC && magic !== PE32_PLUS_MAGIC) return "its optional header is unknown";
  const security = optional +
    (magic === PE32_MAGIC ? SECURITY_FROM_OPTIONAL_32 : SECURITY_FROM_OPTIONAL_64);
  if (security + 8 > file.length) return "its header is cut short";
  return { checksum: optional + CHECKSUM_FROM_OPTIONAL, security };
}

/**
 * True when `left` and `right` hold the same bytes from `from` up to `to`.
 */
function sameBytes(left: Uint8Array, right: Uint8Array, from: number, to: number): boolean {
  for (let at = from; at < to; at++) {
    if (left[at] !== right[at]) return false;
  }
  return true;
}

/**
 * What is wrong with a signed file as a signed copy of `sent`, or undefined when it is one: the
 * same executable with a certificate table added. Checks that the first bytes match outside the
 * checksum and the security directory entry, that the entry points inside the file at a table
 * that ends with it, and that the file grew by no more than a signature can add.
 */
export function signedFileProblem(sent: Uint8Array, signed: Uint8Array): string | undefined {
  const sentFields = signingFields(sent);
  const signedFields = signingFields(signed);
  if (typeof sentFields === "string") return `the file sent is not usable: ${sentFields}`;
  if (typeof signedFields === "string") return `the signed file is not usable: ${signedFields}`;
  const growth = signed.length - sent.length;
  if (growth <= 0 || growth > MAX_SIGNATURE_BYTES) {
    return `the signed file differs in size from the one sent by ${growth} bytes`;
  }
  // The checksum and the directory entry are skipped; every other byte sent must be unchanged.
  const skipped = [
    [sentFields.checksum, sentFields.checksum + 4],
    [sentFields.security, sentFields.security + 8],
  ].sort((first, second) => (first[0] ?? 0) - (second[0] ?? 0));
  let from = 0;
  for (const [start, end] of skipped) {
    if (!sameBytes(sent, signed, from, start ?? 0)) {
      return "the signed file's content differs from the file sent";
    }
    from = end ?? 0;
  }
  if (!sameBytes(sent, signed, from, sent.length)) {
    return "the signed file's content differs from the file sent";
  }
  const view = new DataView(signed.buffer, signed.byteOffset, signed.byteLength);
  const tableAt = view.getUint32(signedFields.security, true);
  const tableSize = view.getUint32(signedFields.security + 4, true);
  // The certificate table starts where the file sent ended (rounded up to 8) and ends the file.
  const alignedEnd = Math.ceil(sent.length / 8) * 8;
  if (
    tableAt < sent.length || tableAt > alignedEnd || tableSize === 0 ||
    tableAt + tableSize > signed.length
  ) {
    return "the signed file has no certificate table where one belongs";
  }
  return undefined;
}

/**
 * Zips the job's files, read from the build folder under their own names, for upload.
 */
export async function bundleUnsigned(
  buildFolder: string,
  names: readonly string[],
): Promise<Uint8Array<ArrayBuffer>> {
  const entries: ZipEntry[] = [];
  for (const name of names) {
    entries.push({ name, content: await Deno.readFile(join(buildFolder, name)) });
  }
  return await zipArchive(entries);
}

/**
 * Reads the signed zip, checks it holds exactly the files sent and that each is a signed copy of
 * the one on disk, and writes them over the unsigned files. A file is compared with the original
 * read again from disk, one at a time, so the build is not held in memory twice. Throws a
 * `FormatError` on any difference and writes nothing in that case: every file is checked before
 * the first is replaced.
 */
export async function installSigned(
  zip: Uint8Array,
  buildFolder: string,
  scratchFolder: string,
  names: readonly string[],
): Promise<void> {
  // Read and check everything first, so a bad download changes nothing in the build folder.
  const entries = await readZip(zip, {
    maxEntries: names.length,
    maxEntryBytes: MAX_SIGNED_FILE_BYTES,
    maxTotalBytes: MAX_SIGNED_BUNDLE_BYTES,
  });
  const returned = entries.map((entry) => entry.name).sort();
  if (JSON.stringify(returned) !== JSON.stringify([...names].sort())) {
    throw new FormatError({
      message:
        `the signed zip holds ${entries.length} entries that are not exactly the ${names.length} files sent`,
    });
  }
  for (const entry of entries) {
    const problem = signedFileProblem(
      await Deno.readFile(join(buildFolder, entry.name)),
      entry.content,
    );
    if (problem !== undefined) throw new FormatError({ message: `${entry.name}: ${problem}` });
  }
  const staging = await Deno.makeTempDir({ dir: scratchFolder, prefix: ".signpath-" });
  try {
    for (const entry of entries) await Deno.writeFile(join(staging, entry.name), entry.content);
    for (const entry of entries) {
      await Deno.rename(join(staging, entry.name), join(buildFolder, entry.name));
    }
  } finally {
    await Deno.remove(staging, { recursive: true });
  }
}
