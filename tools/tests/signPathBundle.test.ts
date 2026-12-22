/**
 * @module
 * Tests for the zip that goes to SignPath and the zip that comes back (tools/signPathBundle.ts,
 * ADR-0346): a signed copy is accepted only when it is the file sent with a certificate table
 * added, and a swapped, edited, truncated, repacked or extra file is refused before the build
 * folder is touched.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  bundleUnsigned,
  installSigned,
  MAX_SIGNATURE_BYTES,
  signedFileProblem,
  signingFields,
} from "../signPathBundle.ts";
import { zipArchive } from "../zipArchive.ts";
import { readZip } from "../zipReader.ts";
import { isSignedPe, makePe, signPe } from "./fakeSignPath.ts";

const NAMES = ["notorious.exe", "notorious.dll"] as const;

/**
 * A folder holding the two unsigned files, and an empty scratch folder beside it.
 */
async function buildFolders(): Promise<
  { build: string; scratch: string; exe: Uint8Array<ArrayBuffer>; dll: Uint8Array<ArrayBuffer> }
> {
  const root = await Deno.makeTempDir({ prefix: "notorious-bundle-" });
  const build = join(root, "build folder");
  const scratch = join(root, "scratch");
  await Deno.mkdir(build);
  await Deno.mkdir(scratch);
  const exe = makePe(1500, 1);
  const dll = makePe(4093, 2);
  await Deno.writeFile(join(build, "notorious.exe"), exe);
  await Deno.writeFile(join(build, "notorious.dll"), dll);
  return { build, scratch, exe, dll };
}

/**
 * Zips signed copies of the given files, with any changes `tamper` makes to the entries.
 */
async function signedZip(
  files: Record<string, Uint8Array<ArrayBuffer>>,
  tamper: (name: string, signed: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> = (
    _,
    signed,
  ) => signed,
): Promise<Uint8Array<ArrayBuffer>> {
  return await zipArchive(
    Object.entries(files).map(([name, content]) => ({
      name,
      content: tamper(name, signPe(content)),
    })),
  );
}

/**
 * The bytes of the files in a folder.
 */
async function contents(build: string): Promise<Uint8Array[]> {
  return await Promise.all(NAMES.map((name) => Deno.readFile(join(build, name))));
}

Deno.test("signingFields: finds the checksum and the security directory, or says what is wrong", () => {
  const pe = makePe(1000, 3);
  const fields = signingFields(pe);
  assert(typeof fields !== "string");
  assertEquals(fields.checksum, 0x98 + 64);
  assertEquals(fields.security, 0x98 + 144);
  for (
    const bad of [new Uint8Array(0), new Uint8Array(40), new TextEncoder().encode("MZ".repeat(100))]
  ) {
    assert(typeof signingFields(bad) === "string");
  }
  const noPe = pe.slice();
  noPe[0x80] = 0;
  assert(typeof signingFields(noPe) === "string");
  const odd = pe.slice();
  odd[0x98] = 0x01;
  odd[0x99] = 0x00;
  assertEquals(signingFields(odd), "its optional header is unknown");
  const farHeader = pe.slice();
  new DataView(farHeader.buffer).setUint32(0x3c, 0xffff_fff0, true);
  assert(typeof signingFields(farHeader) === "string");
});

Deno.test("signingFields: a 32-bit executable keeps its security directory 16 bytes earlier", () => {
  const pe = makePe(1000, 4);
  new DataView(pe.buffer).setUint16(0x98, 0x10b, true);
  const fields = signingFields(pe);
  assert(typeof fields !== "string");
  assertEquals(fields.security, 0x98 + 128);
});

Deno.test("signedFileProblem: the file sent with a certificate table added is accepted", () => {
  for (const size of [600, 1000, 1001, 1007, 1008, 5000]) {
    const sent = makePe(size, size);
    assertEquals(signedFileProblem(sent, signPe(sent)), undefined, `size ${size}`);
  }
});

Deno.test("signedFileProblem: a file sent back unsigned, or signed twice as large, is refused", () => {
  const sent = makePe(1000, 5);
  assert(signedFileProblem(sent, sent)?.includes("differs in size"));
  const huge = new Uint8Array(sent.length + MAX_SIGNATURE_BYTES + 8);
  huge.set(signPe(sent));
  assert(signedFileProblem(sent, huge)?.includes("differs in size"));
  const shorter = signPe(sent).subarray(0, sent.length - 10);
  assert(signedFileProblem(sent, shorter) !== undefined);
});

Deno.test("signedFileProblem: one changed byte anywhere in the file sent is refused", () => {
  const sent = makePe(3000, 6);
  const skipped = new Set([
    ...Array.from({ length: 4 }, (_, index) => 0x98 + 64 + index),
    ...Array.from({ length: 8 }, (_, index) => 0x98 + 144 + index),
  ]);
  for (let at = 0; at < sent.length; at += 37) {
    if (skipped.has(at)) continue;
    const signed = signPe(sent);
    signed[at] = (signed[at] ?? 0) ^ 0x01;
    const problem = signedFileProblem(sent, signed);
    assert(problem !== undefined, `a change at ${at} is caught`);
  }
  // The header fields signing really changes are allowed to differ.
  assertEquals(signedFileProblem(sent, signPe(sent)), undefined);
});

Deno.test("signedFileProblem: a security directory that points outside the file, or at nothing, is refused", () => {
  const sent = makePe(1000, 7);
  const setDirectory = (offset: number, size: number): Uint8Array<ArrayBuffer> => {
    const signed = signPe(sent);
    const view = new DataView(signed.buffer);
    view.setUint32(0x98 + 144, offset, true);
    view.setUint32(0x98 + 144 + 4, size, true);
    return signed;
  };
  assert(signedFileProblem(sent, setDirectory(0, 0))?.includes("no certificate table"));
  assert(signedFileProblem(sent, setDirectory(1000, 0))?.includes("no certificate table"));
  assert(signedFileProblem(sent, setDirectory(10, 64))?.includes("no certificate table"));
  assert(signedFileProblem(sent, setDirectory(1008, 5000))?.includes("no certificate table"));
  assert(signedFileProblem(sent, setDirectory(1100, 64))?.includes("no certificate table"));
  assertEquals(signedFileProblem(sent, setDirectory(1000, 64)), undefined);
});

Deno.test("signedFileProblem: things that are not executables are refused on either side", () => {
  const sent = makePe(1000, 8);
  const text = new TextEncoder().encode("not an executable ".repeat(200));
  assert(signedFileProblem(sent, text)?.includes("signed file is not usable"));
  assert(signedFileProblem(text, signPe(sent))?.includes("file sent is not usable"));
  assert(signedFileProblem(new Uint8Array(0), new Uint8Array(0)) !== undefined);
});

Deno.test("bundleUnsigned: the files are zipped under their own names and read back whole", async () => {
  const { build, exe, dll } = await buildFolders();
  const entries = await readZip(await bundleUnsigned(build, NAMES), {
    maxEntries: 4,
    maxEntryBytes: 1 << 20,
    maxTotalBytes: 1 << 22,
  });
  assertEquals(entries.map((entry) => entry.name), [...NAMES]);
  assertEquals(entries[0]?.content, exe);
  assertEquals(entries[1]?.content, dll);
  await Deno.remove(build, { recursive: true });
});

Deno.test("bundleUnsigned: a file that is not there is an error, not an empty entry", async () => {
  const { build } = await buildFolders();
  await Deno.remove(join(build, "notorious.dll"));
  await assertRejects(() => bundleUnsigned(build, NAMES), Deno.errors.NotFound);
});

Deno.test("installSigned: signed copies replace the unsigned files and the staging folder is gone", async () => {
  const { build, scratch, exe, dll } = await buildFolders();
  const zip = await signedZip({ "notorious.exe": exe, "notorious.dll": dll });
  await installSigned(zip, build, scratch, NAMES);
  const [newExe, newDll] = await contents(build);
  assert(newExe !== undefined && newDll !== undefined);
  assert(isSignedPe(newExe) && isSignedPe(newDll));
  assertEquals(newExe.subarray(0, 100), exe.subarray(0, 100));
  assertEquals([...Deno.readDirSync(scratch)], []);
});

Deno.test("installSigned: a swapped file, an extra file, a missing file and a wrong name each change nothing", async () => {
  // Each attempt builds a different hostile zip; none may change the build folder.
  const { build, scratch, exe, dll } = await buildFolders();
  const before = await contents(build);
  const other = makePe(1500, 99);
  const attempts: Record<string, Promise<Uint8Array<ArrayBuffer>>> = {
    "a swapped file": signedZip({ "notorious.exe": other, "notorious.dll": dll }),
    "one byte edited": signedZip({ "notorious.exe": exe, "notorious.dll": dll }, (name, signed) => {
      if (name === "notorious.dll") signed[2000] = (signed[2000] ?? 0) ^ 0xff;
      return signed;
    }),
    "an extra file": signedZip({ "notorious.exe": exe, "notorious.dll": dll, "extra.dll": dll }),
    "a missing file": signedZip({ "notorious.exe": exe }),
    "a wrong name": signedZip({ "notorious.exe": exe, "Notorious.dll": dll, "other.dll": dll }),
    "unsigned files": zipArchive([
      { name: "notorious.exe", content: exe },
      { name: "notorious.dll", content: dll },
    ]),
    "a folder prefix": signedZip({ "bin/notorious.exe": exe, "bin/notorious.dll": dll }),
  };
  for (const [what, zip] of Object.entries(attempts)) {
    await assertRejects(
      async () => await installSigned(await zip, build, scratch, NAMES),
      Error,
      "",
      what,
    );
    assertEquals(await contents(build), before, `${what} left the build alone`);
    assertEquals([...Deno.readDirSync(scratch)], [], `${what} left no staging folder`);
  }
});

Deno.test("installSigned: a signed zip that is damaged is a typed error and changes nothing", async () => {
  const { build, scratch, exe, dll } = await buildFolders();
  const before = await contents(build);
  const zip = await signedZip({ "notorious.exe": exe, "notorious.dll": dll });
  for (
    const damaged of [
      zip.subarray(0, zip.length - 30),
      new Uint8Array(500),
      zip.slice().fill(0, 100, 400),
    ]
  ) {
    await assertRejects(() => installSigned(damaged, build, scratch, NAMES), Error);
  }
  assertEquals(await contents(build), before);
});
