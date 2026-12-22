import { assert, assertEquals, assertThrows } from "@std/assert";
import { StorageFailedError, VaultFenceError } from "@notorious/storage";
import { FormatError } from "@notorious/validation/errors";
import { expectPrototypeUntouched } from "#test-kit";
import { clockOffset, failureOf, readRefusal } from "../src/s3Errors.ts";
import { MAX_PAGE_ENTRIES, namesOnPage, readListingPage } from "../src/s3Listing.ts";

const ENCODER = new TextEncoder();

function answer(status: number, body = "", headers: Record<string, string> = {}) {
  return { status, headers: new Headers(headers), body: ENCODER.encode(body) };
}

function page(inner: string, truncated = "false"): Uint8Array {
  return ENCODER.encode(
    `<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
      `<IsTruncated>${truncated}</IsTruncated><EncodingType>url</EncodingType>${inner}` +
      "</ListBucketResult>",
  );
}

Deno.test("S3 refusal: reads the code, words and server time through its schema", () => {
  const refusal = readRefusal(
    ENCODER.encode(
      "<Error><Code>RequestTimeTooSkewed</Code><Message>off</Message>" +
        "<ServerTime>2026-11-03T10:00:00Z</ServerTime></Error>",
    ),
  );
  assertEquals(refusal, {
    code: "RequestTimeTooSkewed",
    message: "off",
    serverTime: "2026-11-03T10:00:00Z",
  });
  for (
    const body of [
      "",
      "<html>proxy</html>",
      "<Error><Code>",
      `<Error><Code>${"x".repeat(200)}</Code></Error>`,
    ]
  ) {
    assertEquals(readRefusal(ENCODER.encode(body)).code, "", body.slice(0, 20));
  }
  assertEquals(readRefusal(new Uint8Array([0xff, 0xfe, 0x00])).code, "", "not UTF-8");
});

Deno.test("S3 refusal: a bucket gone is moved, a full one full, a refused key denied, the rest failed", () => {
  // Each status and code is read as the vault reads a failure from any backend.
  const gone = failureOf(
    answer(404, "<Error><Code>NoSuchBucket</Code><Message>m</Message></Error>"),
  );
  assert(gone instanceof VaultFenceError && gone.problem === "vault_moved");
  const capped = "<Error><Code>AccessDenied</Code>" +
    "<Message>Cannot upload files, storage cap exceeded.</Message></Error>";
  const cases: [number, string, string][] = [
    [507, "", "full"],
    [403, "<Error><Code>XMinioStorageFull</Code><Message>m</Message></Error>", "full"],
    [403, capped, "full"],
    [403, "<Error><Code>SignatureDoesNotMatch</Code><Message>m</Message></Error>", "denied"],
    [401, "", "denied"],
    [500, "<Error><Code>InternalError</Code><Message>m</Message></Error>", "failed"],
    [400, "<Error><Code>XAmzContentSHA256Mismatch</Code><Message>m</Message></Error>", "failed"],
  ];
  for (const [status, body, problem] of cases) {
    const failure = failureOf(answer(status, body));
    assert(failure instanceof StorageFailedError, `${status}`);
    assertEquals(failure.problem, problem, `${status} ${body}`);
  }
  const words = failureOf(
    answer(500, "<Error><Code>Bad&#1;Code</Code><Message>line\nbreak\u202e</Message></Error>"),
  );
  assert(!/[\p{Cc}\u202e]/u.test(words.message), words.message);
});

Deno.test("S3 refusal: the clock offset comes from ServerTime, else the Date header", () => {
  const now = Date.parse("2026-11-03T09:00:00Z");
  const refusal = { code: "RequestTimeTooSkewed", message: "", serverTime: "2026-11-03T10:00:00Z" };
  assertEquals(clockOffset(answer(403), refusal, now), 60 * 60_000);
  const dated = answer(403, "", { date: "Tue, 03 Nov 2026 08:30:00 GMT" });
  assertEquals(clockOffset(dated, { code: "", message: "" }, now), -30 * 60_000);
  assertEquals(clockOffset(answer(403), { code: "", message: "" }, now), null);
  assertEquals(clockOffset(answer(403), { code: "", message: "", serverTime: "soon" }, now), null);
});

Deno.test("S3 listing: reads a page and the names directly inside its folder", () => {
  const read = readListingPage(page(
    "<Contents><Key>docs%2Fa.bin</Key></Contents><Contents><Key>docs%2F</Key></Contents>" +
      "<CommonPrefixes><Prefix>docs%2Fsub%2F</Prefix></CommonPrefixes>" +
      "<Contents><Key>other%2Fx.bin</Key></Contents><Contents><Key>docs%2F%2e%2e</Key></Contents>" +
      "<Contents><Key>docs%2F%ZZ</Key></Contents><Contents><Key>docs%2Fa+b</Key></Contents>",
    "true",
  ));
  assertEquals(read.truncated, true);
  assertEquals(namesOnPage(read, "docs/"), [
    { name: "a.bin", isFolder: false },
    { name: "sub", isFolder: true },
  ]);
});

Deno.test("S3 listing: refuses a page that is not one, cut short, unsure whether it ends or too long", () => {
  for (
    const body of [
      page("", "maybe"),
      page("", ""),
      ENCODER.encode("<ListBucketResult><IsTruncated>false"),
      ENCODER.encode("<Error><Code>x</Code></Error>"),
      ENCODER.encode("<!DOCTYPE x [<!ENTITY a 'b'>]><ListBucketResult/>"),
      page("<Contents><Key>a</Key></Contents>".repeat(MAX_PAGE_ENTRIES + 1)),
      page(`<NextContinuationToken>${"t".repeat(5000)}</NextContinuationToken>`),
    ]
  ) {
    assertThrows(() => readListingPage(body), FormatError);
  }
  assertThrows(() => readListingPage(new Uint8Array([0xc3, 0x28])), TypeError);
});

Deno.test("S3 listing: keys that name prototype members are plain names", async () => {
  await expectPrototypeUntouched(() => {
    const read = readListingPage(
      page("<Contents><Key>constructor</Key></Contents><Contents><Key>__proto__</Key></Contents>"),
    );
    assertEquals(namesOnPage(read, ""), [{ name: "constructor", isFolder: false }]);
  });
});
