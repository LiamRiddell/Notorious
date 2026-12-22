/**
 * @module
 * The third-party notices (#1201): license files read out of a package's archive as it streams,
 * the registries' answers read under their limits, and the notices file written so every
 * package `deno.lock` pins is listed. Hostile: a registry entry with no license, an oversized
 * answer, an archive that is truncated, unpacks too far or points off the registry, prototype
 * names and license text shaped like a fence or a script.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { lockedPackages } from "../licenses.ts";
import {
  cleanLicenseText,
  collectNotices,
  copyrightLines,
  type Fetcher,
  isLicenseFileName,
  jsrNotice,
  keptPart,
  licenseFilesInArchive,
  listedPackages,
  MAX_LICENSE_FILE,
  MAX_REGISTRY_ANSWER,
  NoticeError,
  npmAddress,
  npmNotice,
  type PackageNotice,
  PACKAGES_HEADING,
  readTarHeader,
  renderNotices,
  unlistedPackages,
} from "../packageNotices.ts";

const MIT = "MIT License\n\nCopyright (c) 2020 Sam Writer\n\nPermission is hereby granted.";

/**
 * One tar entry to pack: a path, its bytes and whether it is a folder.
 */
interface Packed {
  readonly path: string;
  readonly body?: string | Uint8Array<ArrayBuffer>;
  readonly folder?: boolean;
}

/**
 * A 512-byte ustar header for one entry. The reader does not check the checksum.
 */
function header(path: string, size: number, folder: boolean): Uint8Array<ArrayBuffer> {
  const block = new Uint8Array(512);
  const encoder = new TextEncoder();
  block.set(encoder.encode(path).subarray(0, 100), 0);
  block.set(encoder.encode(`${size.toString(8).padStart(11, "0")}\0`), 124);
  block[156] = folder ? 0x35 : 0x30;
  block.set(encoder.encode("ustar\u000000"), 257);
  return block;
}

/**
 * A tar archive of `entries`, ended by two zero blocks.
 */
function tar(entries: readonly Packed[], end = true): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (const entry of entries) {
    const raw = entry.body ?? "";
    const body = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
    parts.push(header(entry.path, body.byteLength, entry.folder === true), body);
    parts.push(new Uint8Array((512 - (body.byteLength % 512)) % 512));
  }
  if (end) parts.push(new Uint8Array(1024));
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.byteLength;
  }
  return joined;
}

/**
 * `bytes` gzipped, as a stream.
 */
function gzipped(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
}

/**
 * `bytes` gzipped, whole.
 */
async function gzippedBytes(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(gzipped(bytes)).arrayBuffer());
}

/**
 * A fetcher answering from a table of addresses; any other address answers 404.
 */
function fakeRegistry(answers: Readonly<Record<string, () => Response>>): Fetcher {
  return (address) => {
    const answer = Object.hasOwn(answers, address) ? answers[address] : undefined;
    return Promise.resolve(
      answer === undefined ? new Response("missing", { status: 404 }) : answer(),
    );
  };
}

const CLSX_ENTRY = "https://registry.npmjs.org/clsx/2.1.1";
const CLSX_ARCHIVE = "https://registry.npmjs.org/clsx/-/clsx-2.1.1.tgz";

/**
 * A registry holding clsx with a license file, and its archive.
 */
async function clsxRegistry(entry: unknown = {
  license: "MIT",
  dist: { tarball: CLSX_ARCHIVE },
}): Promise<Fetcher> {
  const archive = await gzippedBytes(tar([
    { path: "package/", folder: true },
    { path: "package/license", body: MIT },
    { path: "package/dist/LICENSE", body: "nested, not read" },
    { path: "package/index.js", body: "x".repeat(2_000) },
  ]));
  return fakeRegistry({
    [CLSX_ENTRY]: () => Response.json(entry),
    [CLSX_ARCHIVE]: () => new Response(archive),
  });
}

Deno.test("isLicenseFileName: the names a license or notice file goes by", () => {
  // The British spelling is put together, so the spelling check reads none here.
  const british = ["LICEN", "CE"].join("");
  for (
    const name of [
      "LICENSE",
      "license",
      british,
      "License.md",
      "LICENSE-MIT",
      "COPYING",
      "NOTICE.txt",
    ]
  ) {
    assert(isLicenseFileName(name), name);
  }
  for (
    const name of [
      "",
      "README.md",
      "MYLICENSE",
      "LICENSE/x",
      "../LICENSE",
      `LICENSE-${"x".repeat(41)}`,
    ]
  ) {
    assert(!isLicenseFileName(name), name);
  }
  for (const word of PROTOTYPE_WORDS) assert(!isLicenseFileName(word), word);
});

Deno.test("cleanLicenseText: plain line ends, and control characters taken out", () => {
  assertEquals(cleanLicenseText("  a\r\nb\rc\u0000\u001B[31md\t \n"), "a\nb\nc[31md");
  assertEquals(cleanLicenseText(""), "");
});

Deno.test("copyrightLines: stated copyrights once each, placeholders and boilerplate left out", () => {
  assertEquals(copyrightLines(MIT), ["Copyright (c) 2020 Sam Writer"]);
  assertEquals(
    copyrightLines(
      "Copyright [yyyy] [name of copyright owner]\nCopyright notice applies\n(c) 2021  Ann\n© 2022 Bo\n(c) 2021 Ann",
    ),
    ["(c) 2021 Ann", "© 2022 Bo"],
  );
  assertEquals(copyrightLines("The above copyright notice shall be included."), []);
  const many = Array.from({ length: 40 }, (_, index) => `Copyright ${index}`).join("\n");
  assertEquals(copyrightLines(many).length, 20);
});

Deno.test("readTarHeader: a file, a folder, the end block and an unreadable size", () => {
  assertEquals(readTarHeader(header("package/LICENSE", 10, false)), {
    path: "package/LICENSE",
    size: 10,
    file: true,
  });
  assertEquals(readTarHeader(header("package/", 0, true))?.file, false);
  assertEquals(readTarHeader(new Uint8Array(512)), null);
  const broken = header("package/LICENSE", 10, false);
  broken.set(new TextEncoder().encode("9z"), 124);
  assertThrows(() => readTarHeader(broken), NoticeError, "unreadable header");
});

Deno.test("licenseFilesInArchive: top license files only, the rest passed over", async () => {
  const files = await licenseFilesInArchive(gzipped(tar([
    { path: "package/LICENSE", body: MIT },
    { path: "package/lib/LICENSE", body: "nested" },
    { path: "package/NOTICE", body: "Notice text\r\n" },
    { path: "package/big.bin", body: new Uint8Array(70_000) },
  ])));
  assertEquals(files, [{ name: "LICENSE", text: MIT }, { name: "NOTICE", text: "Notice text" }]);
  // An archive with no zero blocks at its end still reads to its end.
  assertEquals(await licenseFilesInArchive(gzipped(tar([], false))), []);
});

Deno.test("licenseFilesInArchive: hostile: truncated, unpacked too far, a license file too large", async () => {
  const whole = tar([{ path: "package/index.js", body: "x".repeat(5_000) }], false);
  await assertRejects(
    () => licenseFilesInArchive(gzipped(whole.subarray(0, 1_000))),
    NoticeError,
    "ends inside an entry",
  );
  await assertRejects(
    () =>
      licenseFilesInArchive(gzipped(tar([{ path: "package/a", body: "x".repeat(4_096) }])), 2_048),
    NoticeError,
    "over 2048 bytes",
  );
  await assertRejects(
    () =>
      licenseFilesInArchive(
        gzipped(tar([{ path: "package/LICENSE", body: new Uint8Array(MAX_LICENSE_FILE + 1) }])),
      ),
    NoticeError,
    "package/LICENSE is over",
  );
  // Bytes that are not gzip are refused, not read as an archive.
  await assertRejects(() => licenseFilesInArchive(new Blob(["not gzip"]).stream()));
});

Deno.test("npmAddress: a scoped name keeps its @ and has its slash encoded", () => {
  assertEquals(
    npmAddress("@codemirror/view", "6.38.0"),
    "https://registry.npmjs.org/@codemirror%2Fview/6.38.0",
  );
  assertEquals(npmAddress("clsx", "2.1.1"), CLSX_ENTRY);
  assertEquals(
    npmAddress("../x", "1.0.0/../y"),
    "https://registry.npmjs.org/..%2Fx/1.0.0%2F..%2Fy",
  );
});

Deno.test("npmNotice: the license from the entry and the license files from the archive", async () => {
  const notice = await npmNotice(
    { registry: "npm", name: "clsx", version: "2.1.1" },
    await clsxRegistry(),
  );
  assertEquals(notice, {
    registry: "npm",
    name: "clsx",
    version: "2.1.1",
    license: "MIT",
    files: [{ name: "license", text: MIT }],
  });
});

Deno.test("npmNotice: hostile: no license field, no archive, an archive off the registry, a 404", async () => {
  const clsx = { registry: "npm", name: "clsx", version: "2.1.1" } as const;
  // An entry with no license field is refused before its archive is fetched.
  await assertRejects(
    async () => npmNotice(clsx, await clsxRegistry({ dist: { tarball: CLSX_ARCHIVE } })),
    NoticeError,
    "names no license",
  );
  await assertRejects(
    async () => npmNotice(clsx, await clsxRegistry({ license: "MIT" })),
    NoticeError,
    "names no archive",
  );
  await assertRejects(
    async () =>
      npmNotice(
        clsx,
        await clsxRegistry({ license: "MIT", dist: { tarball: "https://evil.example/x.tgz" } }),
      ),
    NoticeError,
    "not on the npm registry",
  );
  await assertRejects(
    () => npmNotice({ ...clsx, name: "missing" }, fakeRegistry({})),
    NoticeError,
    "answered 404",
  );
  await assertRejects(
    () => npmNotice(clsx, fakeRegistry({ [CLSX_ENTRY]: () => new Response("<html>") })),
    NoticeError,
    "not JSON",
  );
});

Deno.test("npmNotice: hostile: an oversized registry answer is refused, declared or not", async () => {
  const clsx = { registry: "npm", name: "clsx", version: "2.1.1" } as const;
  const huge = "x".repeat(MAX_REGISTRY_ANSWER + 1);
  await assertRejects(
    () =>
      npmNotice(
        clsx,
        fakeRegistry({ [CLSX_ENTRY]: () => new Response(new Blob([huge]).stream()) }),
      ),
    NoticeError,
    "the registry's answer is over",
  );
  const declared = () =>
    new Response("{}", { headers: { "content-length": String(MAX_REGISTRY_ANSWER + 1) } });
  await assertRejects(
    () => npmNotice(clsx, fakeRegistry({ [CLSX_ENTRY]: declared })),
    NoticeError,
    "over",
  );
});

Deno.test("jsrNotice: a checked scope's license and its top license file; an unchecked scope refused", async () => {
  const base = "https://jsr.io/@std/path/1.1.6";
  const fetcher = fakeRegistry({
    [`${base}_meta.json`]: () =>
      Response.json({ manifest: { "/LICENSE": {}, "/mod.ts": {}, "/posix/LICENSE": {} } }),
    [`${base}/LICENSE`]: () => new Response(MIT),
  });
  const notice = await jsrNotice({ registry: "jsr", name: "@std/path", version: "1.1.6" }, fetcher);
  assertEquals(notice.license, "MIT");
  assertEquals(notice.files, [{ name: "LICENSE", text: MIT }]);
  await assertRejects(
    () => jsrNotice({ registry: "jsr", name: "@stranger/x", version: "1.0.0" }, fetcher),
    NoticeError,
    "has not been checked",
  );
  await assertRejects(
    () =>
      jsrNotice(
        { registry: "jsr", name: "@std/path", version: "1.1.6" },
        fakeRegistry({ [`${base}_meta.json`]: () => Response.json([]) }),
      ),
    NoticeError,
    "file list is unreadable",
  );
});

Deno.test("collectNotices: each package once, in order, with a problem naming each that failed", async () => {
  const fetcher = await clsxRegistry();
  const { notices, problems } = await collectNotices(
    [
      { registry: "npm", name: "clsx", version: "2.1.1" },
      { registry: "npm", name: "clsx", version: "2.1.1" },
      { registry: "npm", name: "gone", version: "1.0.0" },
      { registry: "jsr", name: "@stranger/x", version: "1.0.0" },
    ],
    fetcher,
    2,
  );
  assertEquals(notices.map((notice) => notice.name), ["clsx"]);
  assertEquals(problems, [
    "jsr:@stranger/x@1.0.0: scope @stranger has not been checked",
    "npm:gone@1.0.0: https://registry.npmjs.org/gone/1.0.0 answered 404",
  ]);
});

/**
 * A notice for the render tests.
 */
function notice(name: string, files: PackageNotice["files"], license = "MIT"): PackageNotice {
  return { registry: "npm", name, version: "1.0.0", license, files };
}

Deno.test("renderNotices: the kept part, an entry a package, a repeated text named once", () => {
  // Two packages with one text, and two with no license file.
  const written = renderNotices("# Third-party notices\n\n## Typefaces\n\nInter.", [
    notice("a", [{ name: "LICENSE", text: MIT }]),
    notice("b", [{ name: "LICENSE", text: MIT }]),
    notice("c", [], "ISC"),
    notice("d", [], "MIT OR Apache-2.0"),
  ]);
  assert(written.startsWith("# Third-party notices\n\n## Typefaces\n\nInter.\n\n## Packages\n"));
  assertStringIncludes(
    written,
    "### npm:a@1.0.0\n\n- License: MIT\n- Copyright (c) 2020 Sam Writer",
  );
  assertStringIncludes(written, "```text\nMIT License");
  assertStringIncludes(written, "Its license text is the same as npm:a@1.0.0's above.");
  assertStringIncludes(
    written,
    "names ISC, whose text SPDX publishes at https://spdx.org/licenses/ISC.html.",
  );
  assertStringIncludes(written, "names MIT OR Apache-2.0.\n");
  assertStringIncludes(
    written,
    "### npm:c@1.0.0\n\n- License: ISC\n- Copyright: not stated in its license file",
  );
  assertEquals([...listedPackages(written)], [
    "npm:a@1.0.0",
    "npm:b@1.0.0",
    "npm:c@1.0.0",
    "npm:d@1.0.0",
  ]);
  assert(written.endsWith("\n") && !written.endsWith("\n\n"));
  assertEquals(renderNotices("", []).split("\n")[0], "# Third-party notices");
});

Deno.test("renderNotices: hostile: a text with fences and a heading stays inside its fence", () => {
  const sneaky = "````\n### npm:fake@9.9.9\n<script>alert(1)</script>\n```";
  const written = renderNotices("", [notice("a", [{ name: "LICENSE", text: sneaky }])]);
  assertStringIncludes(written, `\`\`\`\`\`text\n${sneaky}\n\`\`\`\`\``);
  // A heading inside the text lists nothing, so a license text cannot hide a missing package.
  assertEquals([...listedPackages(written)], ["npm:a@1.0.0"]);
});

Deno.test("keptPart: everything above the packages heading, or the whole file without one", () => {
  assertEquals(
    keptPart(`# Notices\r\n\r\n## Typefaces\r\n\r\n${PACKAGES_HEADING}\r\n\r\n### npm:a@1\r\n`),
    "# Notices\n\n## Typefaces",
  );
  assertEquals(keptPart("# Notices\n\n## Typefaces\n\n"), "# Notices\n\n## Typefaces");
  assertEquals(keptPart(""), "");
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(keptPart(word), word);
  });
});

Deno.test("unlistedPackages: what the lock holds and the notices do not list, each once", () => {
  const packages = lockedPackages({
    npm: {
      "clsx@2.1.1": {},
      "react@19.2.0": {},
      "lucide-react@1.0.0_react@19.2.0": {},
      "lucide-react@1.0.0_react@19.1.0": {},
    },
    jsr: { "@std/path@1.1.6": {} },
  });
  const notices = "### npm:clsx@2.1.1\n\n### jsr:@std/path@1.1.6\n\n#### npm:react@19.2.0\n";
  assertEquals(unlistedPackages(packages, notices), ["npm:lucide-react@1.0.0", "npm:react@19.2.0"]);
  assertEquals(unlistedPackages([], notices), []);
});

Deno.test("THIRD_PARTY_NOTICES.md lists every package deno.lock pins, under the typefaces", async () => {
  const root = new URL("../../", import.meta.url);
  const lock: unknown = JSON.parse(await Deno.readTextFile(new URL("deno.lock", root)));
  const notices = await Deno.readTextFile(new URL("THIRD_PARTY_NOTICES.md", root));
  assertEquals(
    unlistedPackages(lockedPackages(lock), notices),
    [],
    "deno.lock holds packages THIRD_PARTY_NOTICES.md does not list; run deno task licenses:notices",
  );
  assertStringIncludes(keptPart(notices), "## Typefaces");
  assertStringIncludes(keptPart(notices), "## CJK typefaces");
});
