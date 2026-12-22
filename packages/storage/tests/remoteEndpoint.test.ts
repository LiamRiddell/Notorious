import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  hostSkeleton,
  imitatesProvider,
  MAX_ENDPOINT_LENGTH,
  parseRemoteEndpoint,
  StorageEndpointError,
} from "../remote.ts";

const HOST = { allowPath: false };
const FOLDER = { allowPath: true };

function problemOf(text: unknown, rules = HOST): string {
  return assertThrows(() => parseRemoteEndpoint(text, rules), StorageEndpointError).problem;
}

Deno.test("remote endpoint: takes the providers' hosts and a folder, its path ending in /", () => {
  for (
    const text of [
      "https://s3.eu-west-1.amazonaws.com",
      "https://s3-us-west-2.amazonaws.com/",
      "https://0123456789abcdef.r2.cloudflarestorage.com",
      "https://s3.us-west-004.backblazeb2.com",
      "http://127.0.0.1:9000",
      "http://localhost:9000/",
      "http://[::1]:9000",
      "https://minio.example.org:9443",
    ]
  ) {
    assertEquals(parseRemoteEndpoint(text, HOST).url.pathname, "/", text);
  }
  const folder = parseRemoteEndpoint(
    "https://cloud.example.com/remote.php/dav/files/alex/Notorious",
    FOLDER,
  );
  assertEquals(folder.url.pathname, "/remote.php/dav/files/alex/Notorious/");
  assertEquals(folder.loopback, false);
  assert(parseRemoteEndpoint("http://127.0.0.1:8080/dav/", FOLDER).loopback);
});

Deno.test("remote endpoint: refuses plain http to anywhere but this computer", () => {
  for (
    const text of [
      "http://s3.amazonaws.com",
      "http://192.168.1.10:9000",
      "http://127.0.0.1.example.com",
    ]
  ) {
    assertEquals(problemOf(text), "not_https", text);
  }
  for (
    const text of [
      "ftp://host.example",
      "file:///C:/vault",
      "javascript:alert(1)",
      "data:text/plain,x",
    ]
  ) {
    assert(["not_https", "malformed"].includes(problemOf(text)), text);
  }
});

Deno.test("remote endpoint: refuses credentials, queries and fragments without repeating them", () => {
  for (
    const [text, problem] of [
      ["https://AKID:topsecret@s3.amazonaws.com", "credentials_in_url"],
      ["https://topsecret@s3.amazonaws.com", "credentials_in_url"],
      ["https://s3.amazonaws.com/?X-Amz-Credential=topsecret", "query_or_fragment"],
      ["https://s3.amazonaws.com/#topsecret", "query_or_fragment"],
    ] as const
  ) {
    const refused = assertThrows(() => parseRemoteEndpoint(text, HOST), StorageEndpointError);
    assertEquals(refused.problem, problem, text);
    assert(!refused.message.includes("topsecret"), refused.message);
    assertEquals(refused.code, "storage.endpoint-refused");
  }
});

Deno.test("remote endpoint: refuses look-alike hosts by their letters and by what they imitate", () => {
  for (
    const text of [
      "https://s3.am\u0430zonaws.com",
      "https://xn--s3-amazonaws-xyz.com",
      "https://s3-amazonaws.com",
      "https://s3.amaz0naws.com",
      "https://s3.arnazonaws.com",
      "https://amazonaws.com.example.net",
      "https://bucket.r2-cloudflarestorage.com",
      "https://s3.backbIazeb2.com",
      "https://s3.amazonaws.com.",
    ]
  ) {
    assertEquals(problemOf(text), "look_alike_host", text);
  }
  assert(!imitatesProvider("s3.eu-north-1.amazonaws.com"));
  assert(!imitatesProvider("amazonaws.com"));
  assert(imitatesProvider("amazonaws.com.evil.example"));
  assertEquals(hostSkeleton("S3-AMAZ0NAWS.COM"), "s3.amazonaws.com");
});

Deno.test("remote endpoint: refuses a path where only a host is taken, and steps out of a folder", () => {
  assertEquals(problemOf("https://s3.amazonaws.com/bucket"), "has_path");
  for (
    const text of [
      "https://cloud.example.com/dav/%2e%2e/other/",
      "https://cloud.example.com/dav/%2E%2E%2Fother/",
      "https://cloud.example.com/dav/..%5cother/",
      "https://cloud.example.com/dav/../other/",
      "https://cloud.example.com/dav/./",
    ]
  ) {
    assertEquals(problemOf(text, FOLDER), "malformed", text);
  }
});

Deno.test("remote endpoint: refuses what is not an address, hidden text and oversized input", () => {
  for (
    const value of [
      undefined,
      null,
      42,
      {},
      [],
      "",
      "not an address",
      "https://host.example/a b",
      "https://host.example/\u0000",
      "https://host.example\\evil.example",
      " https://host.example",
      "https://host_name.example",
      `https://${"a".repeat(MAX_ENDPOINT_LENGTH)}.example`,
    ]
  ) {
    assertEquals(problemOf(value), "malformed", String(value).slice(0, 40));
  }
});
