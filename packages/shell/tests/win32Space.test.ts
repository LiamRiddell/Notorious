/**
 * @module
 * The free space of a folder's drive (#1381): the path Windows is given is an absolute folder or
 * nothing, the 64-bit counts read whole past 4 GB, a drive that cannot be asked answers null, and
 * the dialog worker's `dialog.space` request is read before Windows is asked.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  DIALOG_LIBRARIES,
  DIALOG_REPLY,
  type DialogPost,
  driveFreeSpace,
  handleDialogMessage,
  readByteCount,
  readSpaceFolder,
  SPACE_ANSWER,
  spaceQueryPath,
} from "../module.ts";

const SLASH = String.fromCodePoint(0x5c);

/**
 * `path` written with backslashes, as Windows writes it.
 */
function windows(path: string): string {
  return path.replaceAll("/", SLASH);
}

/**
 * A count of `value` bytes as `ULARGE_INTEGER` lays it out: eight bytes, little endian.
 */
function count(value: bigint, size = 8): Uint8Array {
  const bytes = new Uint8Array(size);
  if (size >= 8) new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

Deno.test("space: a drive or a share's folder is asked with backslashes, ending in one", () => {
  assertEquals(spaceQueryPath("C:/Users/you/Exports"), windows("C:/Users/you/Exports/"));
  assertEquals(spaceQueryPath(windows("D:/")), windows("D:/"));
  assertEquals(spaceQueryPath(windows("//server/share")), windows("//server/share/"));
  assertEquals(
    spaceQueryPath(windows("//server/share/Exports/")),
    windows("//server/share/Exports/"),
  );
});

Deno.test("space: a path that is not an absolute folder is never given to Windows", () => {
  const refused = [
    "",
    "Exports",
    "C:",
    "C:Exports",
    windows("//server"),
    windows("//server/"),
    windows("C:/Exports/../Windows"),
    windows("C:/a/.."),
    `C:${SLASH}a${String.fromCodePoint(0)}b`,
    `C:${SLASH}bell${String.fromCodePoint(7)}`,
    windows("C:/*"),
    windows("C:/a?b"),
    windows('C:/"quoted"'),
    windows("C:/a|b"),
    `C:${SLASH}${"x".repeat(4_100)}`,
    // Look-alike letters and colons are not a drive.
    `\u0421:${SLASH}Exports`,
    `C\uFF1A${SLASH}Exports`,
    `C\u2236${SLASH}Exports`,
    ...PATH_ESCAPES.filter((path) => !path.startsWith(`${SLASH}${SLASH}`) && !/^C:/.test(path)),
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const path of refused) assertEquals(spaceQueryPath(path), null, JSON.stringify(path));
});

Deno.test("space: a count reads all 64 bits, so a drive past 4 GB reads whole", () => {
  assertEquals(readByteCount(count(0n)), 0);
  assertEquals(readByteCount(count(4_096n)), 4_096);
  // Past 2^32, where a 32-bit read would wrap to 5.
  assertEquals(readByteCount(count(2n ** 32n + 5n)), 4_294_967_301);
  assertEquals(readByteCount(count(6n * 1024n ** 4n)), 6 * 1024 ** 4);
  assertEquals(readByteCount(count(BigInt(Number.MAX_SAFE_INTEGER))), Number.MAX_SAFE_INTEGER);
  // Past what a number holds exactly, it is held at the safe limit rather than read wrong.
  assertEquals(readByteCount(count(2n ** 64n - 1n)), Number.MAX_SAFE_INTEGER);
});

Deno.test("space: a count of the wrong size, or read from inside a larger buffer, reads honestly", () => {
  assertEquals(readByteCount(new Uint8Array(0)), null);
  assertEquals(readByteCount(count(0n, 4)), null);
  assertEquals(readByteCount(new Uint8Array(9)), null);
  const larger = new Uint8Array(16);
  new DataView(larger.buffer).setBigUint64(8, 2n ** 33n, true);
  assertEquals(readByteCount(larger.subarray(8)), 2 ** 33);
});

Deno.test("space: the drive under a folder that is there answers bytes where it may be asked; one that is not answers null", () => {
  const folder = Deno.makeTempDirSync({ prefix: "notorious-space-" });
  try {
    const free = driveFreeSpace(folder);
    // Windows answers only where kernel32.dll may be loaded: `deno task test` grants no FFI.
    const granted = Deno.permissions.querySync({ name: "ffi", path: DIALOG_LIBRARIES.kernel32 });
    if (Deno.build.os === "windows" && granted.state === "granted") {
      assert(free !== null && Number.isSafeInteger(free) && free > 0, String(free));
    } else assertEquals(free, null);
    // A folder that is not there is a drive that cannot be asked for it.
    assertEquals(driveFreeSpace(join(folder, "gone", "deeper")), null);
    assertEquals(driveFreeSpace("Exports"), null);
    assertEquals(driveFreeSpace(""), null);
  } finally {
    Deno.removeSync(folder, { recursive: true });
  }
});

/**
 * Sends one message to the dialog worker's handler with `space` as its free space call.
 */
function sendSpace(
  data: unknown,
  space?: (folder: string) => number | null,
): { taken: boolean; replies: DialogPost[]; asked: string[] } {
  const replies: DialogPost[] = [];
  const asked: string[] = [];
  const taken = handleDialogMessage(data, (reply) => replies.push(reply), {
    choose: () => null,
    show: () => false,
    ...(space === undefined ? {} : {
      space: (folder: string) => {
        asked.push(folder);
        return space(folder);
      },
    }),
  });
  return { taken, replies, asked };
}

Deno.test("dialog.space answers the free space of the folder's drive, or null when Windows can't say", () => {
  const folder = windows("C:/Users/you/Exports");
  const sent = sendSpace({ type: "dialog.space", id: 3, folder }, () => 6 * 1024 ** 3);
  assertEquals(sent.taken, true);
  assertEquals(sent.asked, [folder]);
  assertEquals(sent.replies, [{ type: "dialog.reply", id: 3, value: { free: 6 * 1024 ** 3 } }]);
  assert(check(DIALOG_REPLY, sent.replies[0]).ok);
  const unknown = sendSpace({ type: "dialog.space", id: 4, folder }, () => null);
  assertEquals(unknown.replies, [{ type: "dialog.reply", id: 4, value: { free: null } }]);
});

Deno.test("dialog.space: a hostile folder is refused before Windows is asked", () => {
  const hostile: unknown[] = [
    "Exports",
    windows("C:/a/../b"),
    `C:${SLASH}a${String.fromCodePoint(0)}`,
    `\u0421:${SLASH}x`,
    ...PROTOTYPE_WORDS,
    ...VALUE_EDGES,
  ];
  hostile.forEach((folder, index) => {
    const sent = sendSpace({ type: "dialog.space", id: 5, folder }, () => 1);
    assertEquals(sent.asked, [], `hostile folder ${index}`);
    const [reply] = sent.replies;
    assertEquals(reply?.type, "error");
    assertEquals(reply !== undefined && "code" in reply ? reply.code : null, "invalid_message");
  });
  // No id is refused too, and nothing asked.
  const missing = sendSpace({ type: "dialog.space", folder: windows("C:/x") }, () => 1);
  assertEquals(missing.asked, []);
  assertEquals(missing.replies[0]?.type, "error");
});

Deno.test("dialog.space: a worker that cannot read free space refuses it as unsupported", () => {
  const sent = sendSpace({ type: "dialog.space", id: 6, folder: windows("C:/x") });
  const [reply] = sent.replies;
  assertEquals(reply?.type, "error");
  assert(reply !== undefined && "message" in reply && reply.message.includes("free space"));
});

Deno.test("dialog.space: a call into Windows that throws answers an error, never throws", () => {
  const sent = sendSpace({ type: "dialog.space", id: 8, folder: windows("C:/x") }, () => {
    throw new Error("the drive went away");
  });
  const [reply] = sent.replies;
  assertEquals(reply?.type, "error");
  assertEquals(reply !== undefined && "code" in reply ? reply.code : null, "handler_failed");
});

Deno.test("readSpaceFolder and SPACE_ANSWER read only what they should", () => {
  assertEquals(readSpaceFolder({ folder: windows("D:/Exports") }), windows("D:/Exports"));
  for (const free of [0, 1, Number.MAX_SAFE_INTEGER, null]) {
    assert(check(SPACE_ANSWER, { free }).ok, String(free));
  }
  for (const free of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "1", 2 ** 60, undefined]) {
    assert(!check(SPACE_ANSWER, { free }).ok, String(free));
  }
});
