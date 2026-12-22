/**
 * @module
 * A file attached to a table's row (#1411): its kind read by its bytes and its name, the name it
 * is shown and saved under, and every refusal by name: a kind the vault does not keep, bytes that
 * are not the kind the name says, a picture past its limits, and names made to escape a folder,
 * reach a device or disguise a program.
 */
import { assert, assertEquals } from "@std/assert";
import { MAX_FILE_NAME, MAX_ROW_FILE_BYTES } from "@notorious/protocol";
import {
  namedExtension,
  readRowFile,
  rowFileName,
  rowFileNameProblem,
  savedFileName,
  savedFileNameProblem,
} from "../blocks.ts";

/**
 * A one by one PNG's bytes.
 */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

/**
 * Text as UTF-8 bytes.
 */
function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * The bytes of a kind's signature, then a few more.
 */
function signed(...parts: (string | number[])[]): Uint8Array {
  const all: number[] = [];
  for (const part of parts) {
    if (typeof part === "string") all.push(...bytes(part));
    else all.push(...part);
  }
  return Uint8Array.from([...all, 0, 1, 2, 3]);
}

Deno.test("row file: each kind the vault keeps is read by its bytes and its name", () => {
  const read = (name: string, content: Uint8Array) => {
    const result = readRowFile(name, content);
    return result.ok ? result.extension : result.message;
  };
  assertEquals(read("photo.png", PNG), "png");
  assertEquals(read("report.pdf", bytes("%PDF-1.7\n...")), "pdf");
  // An ISO media file's boxes add up (#1665): one ftyp box that runs to the end.
  assertEquals(read("clip.mp4", signed([0, 0, 0, 20], "ftypisom", [0, 0, 0, 0])), "mp4");
  assertEquals(read("clip.webm", signed([0x1a, 0x45, 0xdf, 0xa3])), "webm");
  assertEquals(read("song.mp3", signed("ID3")), "mp3");
  assertEquals(read("song.mp3", signed([0xff, 0xfb])), "mp3");
  assertEquals(read("voice.wav", signed("RIFF", [0, 0, 0, 0], "WAVE")), "wav");
  assertEquals(read("photo.avif", signed([0, 0, 0, 20], "ftypavif", [0, 0, 0, 0])), "avif");
  assertEquals(read("data.csv", bytes("a,b\n1,2\n")), "csv");
  assertEquals(read("notes.txt", bytes("﻿Hello, 世界")), "txt");
  assertEquals(read("data.json", bytes('{"a": [1, 2]}')), "json");
  assertEquals(read("firmware.bin", Uint8Array.from([0, 255, 0, 255])), "bin");
  // An empty text or BIN file is a file; an empty PDF is not a PDF.
  assertEquals(read("empty.txt", new Uint8Array()), "txt");
  assertEquals(read("empty.bin", new Uint8Array()), "bin");
  assert(!readRowFile("empty.pdf", new Uint8Array()).ok);
  // A picture keeps its size in pixels.
  const picture = readRowFile("photo.png", PNG);
  assert(picture.ok);
  assertEquals([picture.width, picture.height], [1, 1]);
});

Deno.test("row file: a picture is told by its bytes, never its name", () => {
  // A PNG named as a PDF is kept as the picture it is.
  const misnamed = readRowFile("scan.pdf", PNG);
  assert(misnamed.ok);
  assertEquals(misnamed.extension, "png");
  // An SVG inside a text file stays the text its name says.
  const text = readRowFile("drawing.txt", bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  assert(text.ok);
  assertEquals(text.extension, "txt");
  // A file named as a picture whose bytes are not one is refused with the picture's reason.
  const fake = readRowFile("photo.png", bytes("MZ this is a program"));
  assert(!fake.ok);
  assert(fake.message.includes("PNG, JPEG"), fake.message);
});

Deno.test("hostile: kinds the vault does not keep, and bytes that are not their name's kind", () => {
  const refused = (name: string, content: Uint8Array) => {
    const result = readRowFile(name, content);
    assert(!result.ok, name);
    return result.message;
  };
  assert(refused("setup.exe", bytes("MZ")).includes("not .exe files"));
  assert(refused("Manual.docx", bytes("PK")).includes("not .docx files"));
  assert(refused("README", bytes("text")).includes("name says no kind"));
  assert(refused(".pdf", bytes("%PDF-")).includes("name says no kind"));
  assertEquals(refused("report.pdf", bytes("MZ")), "This file is not the PDF its name says");
  assertEquals(
    refused("notes.txt", Uint8Array.from([65, 0, 66])),
    "This file is not the text file its name says",
  );
  assertEquals(
    refused("bad.txt", Uint8Array.from([0xc3, 0x28])),
    "This file is not the text file its name says",
  );
  assertEquals(
    refused("data.json", bytes("{not json")),
    "This file is not the JSON file its name says",
  );
  assertEquals(
    refused("clip.mp4", bytes("not a video")),
    "This file is not the MP4 video its name says",
  );
  // A look-alike letter in the extension (a Cyrillic р) is no kind the vault keeps.
  assert(refused("invoice.рdf", bytes("%PDF-")).includes("not ."));
  // A direction override disguising a program is read by what really ends the name.
  assert(refused("photo‮gnp.exe", bytes("MZ")).includes("not .exe files"));
  // Script-shaped text is only ever a name; its bytes decide the kind.
  const script = readRowFile("<script>alert(1)</script>.txt", bytes("hello"));
  assert(script.ok);
  // Something that is not bytes reads as nothing.
  const notBytes: unknown = Reflect.apply(readRowFile, undefined, ["x.txt", { length: 3 }]);
  assertEquals(notBytes, { ok: false, message: "This file could not be read" });
});

Deno.test("hostile: a file past 100 MB is refused by name before anything reads it", () => {
  const large = new Uint8Array(MAX_ROW_FILE_BYTES + 1);
  const result = readRowFile("huge.bin", large);
  assert(!result.ok);
  assertEquals(result.message, "Larger than 100 MB, the most a row's file may be");
  // At the limit it is kept.
  assert(readRowFile("huge.bin", large.subarray(0, MAX_ROW_FILE_BYTES)).ok);
});

Deno.test("row file name: the last part of the name, its hidden characters and ends dropped", () => {
  assertEquals(rowFileName("..\\..\\Windows\\evil.pdf", "pdf"), "evil.pdf");
  assertEquals(rowFileName("/etc/passwd.txt", "txt"), "passwd.txt");
  assertEquals(rowFileName("photo‮gnp.png", "png"), "photognp.png");
  assertEquals(rowFileName("a\u0000b​.csv", "csv"), "ab.csv");
  assertEquals(rowFileName("  report.pdf.  ", "pdf"), "report.pdf");
  assertEquals(rowFileName("....", "pdf"), "File.pdf");
  assertEquals(rowFileName("", "bin"), "File.bin");
  assertEquals(rowFileName("\ud800broken.txt", "txt"), "�broken.txt");
  // A long name is cut, its extension kept, never half a character.
  const long = rowFileName(`${String.fromCodePoint(0x1f600).repeat(200)}.json`, "json");
  assert(long.length <= MAX_FILE_NAME);
  assert(long.endsWith(".json"));
  assert(long.isWellFormed());
  // Prototype names are only names.
  assertEquals(rowFileName("__proto__.json", "json"), "__proto__.json");
});

Deno.test("row file name: a name a command gives is refused by name when it hides anything", () => {
  assertEquals(rowFileNameProblem("plan.pdf"), undefined);
  assert(rowFileNameProblem("photo‮gnp.exe") !== undefined);
  assert(rowFileNameProblem("a\u0007b.txt") !== undefined);
  assert(rowFileNameProblem("..\\x.pdf") !== undefined);
  assert(rowFileNameProblem("a/b.pdf") !== undefined);
  assert(rowFileNameProblem(" . . ") !== undefined);
});

Deno.test("saved name: a file is saved as its own kind, never as a device", () => {
  const png = `${"a".repeat(64)}.png`;
  const jpg = `${"b".repeat(64)}.jpg`;
  assertEquals(savedFileName("scan.pdf", png), "scan.png");
  assertEquals(savedFileName("Photo.JPEG", jpg), "Photo.JPEG");
  assertEquals(savedFileName("README", `${"c".repeat(64)}.txt`), "README.txt");
  assertEquals(savedFileName("CON.png", png), "_CON.png");
  assertEquals(savedFileNameProblem("site.png", png), undefined);
  assertEquals(savedFileNameProblem("site.jpeg", jpg), undefined);
  assert(savedFileNameProblem("site.exe", png)?.includes(".png"));
  assert(savedFileNameProblem("CON.png", png)?.includes("device"));
  assert(savedFileNameProblem("x.png", "../../x.png") !== undefined);
  assertEquals(namedExtension("archive.tar.GZ"), "gz");
  assertEquals(namedExtension("noext"), null);
  assertEquals(namedExtension(".hidden"), null);
});
