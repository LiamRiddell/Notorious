/**
 * What a second start hands to the running copy (#246, ADR-0256). Ordinary: the first argument
 * that is not a flag is the vault folder, resolved against the start's working directory.
 * Boundary: a path at the limit and one past it, the argument count. Hostile: control, invisible and
 * direction characters, relative paths in a body, a body that is huge, not JSON or shaped like a
 * prototype, and a body read no further than its limit.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  isLaunchPath,
  launchRequestOf,
  MAX_LAUNCH_ARGUMENTS,
  MAX_LAUNCH_BODY,
  MAX_LAUNCH_PATH,
  NO_LAUNCH,
  readBoundedBody,
  readLaunchRequest,
} from "../launchRequest.ts";

const HOME = Deno.build.os === "windows" ? "C:\\Users\\Ana" : "/home/ana";
const VAULT = Deno.build.os === "windows" ? "C:\\Vaults\\Trips" : "/vaults/trips";

Deno.test("launch: the first argument that is not a flag is the vault, made absolute", () => {
  assertEquals(launchRequestOf([VAULT], HOME), { vault: VAULT });
  assertEquals(launchRequestOf(["--measure", VAULT, "other"], HOME), { vault: VAULT });
  const relative = launchRequestOf(["Trips"], HOME);
  assertEquals(relative.vault?.endsWith("Trips"), true);
  assert(relative.vault !== null && isLaunchPath(relative.vault));
  assertEquals(launchRequestOf([], HOME), NO_LAUNCH);
  assertEquals(launchRequestOf(["--measure", "-x"], HOME), NO_LAUNCH);
});

Deno.test("launch: an address is not a folder, and is not read as a relative one", () => {
  for (
    const address of [
      "notorious://board/abc",
      "https://example.com/x",
      "file:///C:/x",
      "a+b.c-d://x",
    ]
  ) {
    assertEquals(launchRequestOf([address], HOME), NO_LAUNCH, address);
  }
  // A drive letter or a UNC share is a path.
  assertEquals(launchRequestOf([VAULT], HOME), { vault: VAULT });
});

Deno.test("launch: boundary: a path at the limit is read and one past it is not", () => {
  const at = (length: number) =>
    VAULT + (Deno.build.os === "windows" ? "\\" : "/") + "a".repeat(length - VAULT.length - 1);
  assertEquals(isLaunchPath(at(MAX_LAUNCH_PATH)), true);
  assertEquals(isLaunchPath(at(MAX_LAUNCH_PATH + 1)), false);
  assertEquals(launchRequestOf([at(MAX_LAUNCH_PATH + 1)], HOME), NO_LAUNCH);
});

Deno.test("launch: boundary: only the first arguments are looked at", () => {
  const flags = Array.from({ length: MAX_LAUNCH_ARGUMENTS }, () => "-f");
  assertEquals(launchRequestOf([...flags, VAULT], HOME), NO_LAUNCH);
  assertEquals(launchRequestOf([...flags.slice(1), VAULT], HOME), { vault: VAULT });
});

Deno.test("launch: hostile: a path of hidden, control or direction characters is no path", () => {
  for (
    const odd of ["\u0000", "\u200b", "\u202e", "\u2066", "\u0007", "\u007f", "\ufeff", "\ud800"]
  ) {
    assertEquals(isLaunchPath(VAULT + odd + "x"), false, JSON.stringify(odd));
    assertEquals(launchRequestOf([VAULT + odd + "x"], HOME), NO_LAUNCH);
  }
  // Whatever an argument holds, the launch is nothing or a path the running copy will read.
  for (const text of TEXT_EDGES) {
    const { vault } = launchRequestOf([text], HOME);
    assertEquals(vault === null || isLaunchPath(vault), true, JSON.stringify(text.slice(0, 20)));
  }
  assertEquals(isLaunchPath(""), false);
  assertEquals(isLaunchPath("relative/path"), false);
});

Deno.test("launch: the body is read through its schema, and anything else is no launch", async () => {
  assertEquals(readLaunchRequest(JSON.stringify({ vault: VAULT })), { vault: VAULT });
  assertEquals(readLaunchRequest(JSON.stringify({ vault: VAULT, more: 1 })), { vault: VAULT });
  // Every body below is no launch; none may touch the prototypes.
  await expectPrototypeUntouched(() => {
    for (
      const body of [
        "",
        "not json",
        "null",
        "[]",
        "{}",
        JSON.stringify({ vault: "relative/path" }),
        JSON.stringify({ vault: 5 }),
        JSON.stringify({ vault: VAULT + "\u202e" }),
        JSON.stringify({ vault: "x".repeat(MAX_LAUNCH_PATH + 1) }),
        "x".repeat(MAX_LAUNCH_BODY + 1),
        ...PROTOTYPE_WORDS.map((word) =>
          `{"${word}": {"vault": "${VAULT.replaceAll("\\", "\\\\")}"}}`
        ),
        `{"__proto__": {"vault": 1}, "vault": null}`,
      ]
    ) {
      assertEquals(readLaunchRequest(body), NO_LAUNCH, body.slice(0, 40));
    }
  });
});

Deno.test("launch: a body is read to its limit and no further", async () => {
  const request = (body: BodyInit | null, headers: HeadersInit = {}) =>
    new Request("http://127.0.0.1:5000/open", { method: "POST", body, headers });
  assertEquals(await readBoundedBody(request("hello")), "hello");
  assertEquals(await readBoundedBody(request(null)), "");
  assertEquals(
    await readBoundedBody(request("x".repeat(MAX_LAUNCH_BODY))),
    "x".repeat(MAX_LAUNCH_BODY),
  );
  assertEquals(await readBoundedBody(request("x".repeat(MAX_LAUNCH_BODY + 1))), "");
  // A body that says it is small and is not, streamed in pieces, is cut off at the limit.
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1_000).fill(120));
    },
  });
  const liar = { headers: new Headers({ "content-length": "10" }), body: stream };
  assertEquals(await readBoundedBody(liar), "");
  // A multi-byte character cut by the limit is read as what it is, never thrown.
  assertEquals(
    await readBoundedBody(request("\u00e9\u20ac\ud83d\ude00")),
    "\u00e9\u20ac\ud83d\ude00",
  );
});
