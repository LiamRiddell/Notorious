import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  amzDate,
  canonicalPath,
  canonicalQuery,
  EMPTY_PAYLOAD_HASH,
  encodeStrictly,
  sha256Hex,
  SignatureV4,
} from "../src/signatureV4.ts";

// The examples AWS publishes for SigV4 with S3 ("Signature Calculations for the Authorization
// Header: Transferring Payload in a Single Chunk"), so the signer is checked against the
// algorithm's own answers rather than against itself.
const EXAMPLE_CREDENTIALS = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};
const EXAMPLE_TIME = new Date("2013-05-24T00:00:00Z");
const SIGNER = new SignatureV4(EXAMPLE_CREDENTIALS, "us-east-1");

function signatureOf(headers: Headers): string {
  return /Signature=([0-9a-f]{64})$/.exec(headers.get("authorization") ?? "")?.[1] ?? "";
}

Deno.test("SigV4: signs AWS's GET object example to its published signature", async () => {
  const headers = new Headers({ range: "bytes=0-9" });
  const url = new URL("https://examplebucket.s3.amazonaws.com/test.txt");
  await SIGNER.sign({ method: "GET", url, headers }, EMPTY_PAYLOAD_HASH, EXAMPLE_TIME);
  assertEquals(
    signatureOf(headers),
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  assertEquals(
    headers.get("authorization"),
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request," +
      "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date," +
      "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
});

Deno.test("SigV4: signs AWS's PUT object example, with its body's hash, to its signature", async () => {
  const body = new TextEncoder().encode("Welcome to Amazon S3.");
  const payloadHash = await sha256Hex(body);
  assertEquals(payloadHash, "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
  const headers = new Headers({
    "date": "Fri, 24 May 2013 00:00:00 GMT",
    "x-amz-storage-class": "REDUCED_REDUNDANCY",
  });
  const url = new URL("https://examplebucket.s3.amazonaws.com/test$file.text");
  await SIGNER.sign({ method: "PUT", url, headers }, payloadHash, EXAMPLE_TIME);
  assertEquals(
    signatureOf(headers),
    "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  );
});

Deno.test("SigV4: signs AWS's lifecycle and list examples, whose queries sort and encode", async () => {
  // A query with an empty value and one with two pairs, each against AWS's published signature.
  const lifecycle = new Headers();
  await SIGNER.sign(
    {
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/?lifecycle"),
      headers: lifecycle,
    },
    EMPTY_PAYLOAD_HASH,
    EXAMPLE_TIME,
  );
  assertEquals(
    signatureOf(lifecycle),
    "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
  );
  const listing = new Headers();
  await SIGNER.sign(
    {
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"),
      headers: listing,
    },
    EMPTY_PAYLOAD_HASH,
    EXAMPLE_TIME,
  );
  assertEquals(
    signatureOf(listing),
    "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
  );
});

Deno.test("SigV4: a session token is sent and signed, and another day or region signs apart", async () => {
  const withToken = new Headers();
  const url = new URL("https://examplebucket.s3.amazonaws.com/test.txt");
  await new SignatureV4({ ...EXAMPLE_CREDENTIALS, sessionToken: "token" }, "us-east-1").sign(
    { method: "GET", url, headers: withToken },
    EMPTY_PAYLOAD_HASH,
    EXAMPLE_TIME,
  );
  assertEquals(withToken.get("x-amz-security-token"), "token");
  assert(withToken.get("authorization")?.includes("x-amz-security-token"));
  const signatures = new Set<string>();
  for (
    const [signer, time] of [
      [SIGNER, EXAMPLE_TIME],
      [SIGNER, new Date("2013-05-25T00:00:00Z")],
      [new SignatureV4(EXAMPLE_CREDENTIALS, "eu-west-1"), EXAMPLE_TIME],
    ] as const
  ) {
    const headers = new Headers();
    await signer.sign({ method: "GET", url, headers }, EMPTY_PAYLOAD_HASH, time);
    signatures.add(signatureOf(headers));
  }
  assertEquals(signatures.size, 3);
});

Deno.test("SigV4: the secret never appears in what is sent", async () => {
  const headers = new Headers();
  await SIGNER.sign(
    { method: "GET", url: new URL("https://h.example/a"), headers },
    EMPTY_PAYLOAD_HASH,
    EXAMPLE_TIME,
  );
  for (const [, value] of headers) {
    assert(!value.includes(EXAMPLE_CREDENTIALS.secretAccessKey));
  }
});

Deno.test("SigV4: encodes strictly, keeps paths encoded once and writes the time as AWS does", () => {
  assertEquals(encodeStrictly("a b!'()*~._-/+="), "a%20b%21%27%28%29%2A~._-%2F%2B%3D");
  assertEquals(encodeStrictly("\u00e9"), "%C3%A9");
  assertEquals(canonicalPath(new URL("https://h.example/a%20b/c$d")), "/a%20b/c%24d");
  assertEquals(canonicalPath(new URL("https://h.example/")), "/");
  assertEquals(
    canonicalQuery(new URL("https://h.example/?b=2&a=1&a=0&c")),
    "a=0&a=1&b=2&c=",
  );
  assertEquals(canonicalQuery(new URL("https://h.example/")), "");
  assertEquals(amzDate(EXAMPLE_TIME), "20130524T000000Z");
  assertNotEquals(amzDate(new Date("2013-05-24T23:59:59.999Z")), amzDate(EXAMPLE_TIME));
});
