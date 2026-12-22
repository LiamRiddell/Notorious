import { assertEquals, assertThrows } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import { expectPrototypeUntouched } from "#test-kit";
import { placementOf, readMultistatus } from "../src/multistatus.ts";

const ENCODER = new TextEncoder();
const FOLDER = new URL("https://cloud.example.com/dav/files/alex/Notorious/docs/");

function response(href: string, inner: string, status = "HTTP/1.1 200 OK"): string {
  return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${inner}</D:prop>` +
    `<D:status>${status}</D:status></D:propstat></D:response>`;
}

function multistatus(...responses: string[]): Uint8Array {
  return ENCODER.encode(
    `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${responses.join("")}</D:multistatus>`,
  );
}

Deno.test("multistatus: reads each resource's address, whether it is a folder, and its ETag", () => {
  const resources = readMultistatus(multistatus(
    response("/dav/files/alex/Notorious/docs/", "<D:resourcetype><D:collection/></D:resourcetype>"),
    response(
      "/dav/files/alex/Notorious/docs/a.bin",
      '<D:resourcetype/><D:getetag>"e1"</D:getetag>',
    ),
    response(
      "/dav/files/alex/Notorious/docs/gone.bin",
      "<D:resourcetype/>",
      "HTTP/1.1 404 Not Found",
    ),
  ));
  assertEquals(resources, [
    { href: "/dav/files/alex/Notorious/docs/", isFolder: true },
    { href: "/dav/files/alex/Notorious/docs/a.bin", isFolder: false, etag: '"e1"' },
  ]);
  const unprefixed = readMultistatus(ENCODER.encode(
    '<multistatus xmlns="DAV:"><response><href>/x</href><propstat><prop><resourcetype>' +
      "<collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>" +
      "</multistatus>",
  ));
  assertEquals(unprefixed, [{ href: "/x", isFolder: true }]);
});

Deno.test("multistatus: refuses what is not one, cut short, declaring entities or with no address", () => {
  for (
    const body of [
      ENCODER.encode("<html/>"),
      ENCODER.encode('<D:multistatus xmlns:D="urn:not-dav"/>'),
      multistatus(response("", "<D:resourcetype/>")),
      ENCODER.encode('<D:multistatus xmlns:D="DAV:"><D:response>'),
      ENCODER.encode('<!DOCTYPE m [<!ENTITY e "x">]><D:multistatus xmlns:D="DAV:"/>'),
      multistatus(response(`/${"x".repeat(9000)}`, "<D:resourcetype/>")),
    ]
  ) {
    assertThrows(() => readMultistatus(body), FormatError);
  }
});

Deno.test("multistatus: places an address as the folder, an entry inside it, or elsewhere", () => {
  // Each address with where it must be placed: the folder, a name inside it, or elsewhere.
  const cases: [string, string][] = [
    ["/dav/files/alex/Notorious/docs/", "self"],
    ["/dav/files/alex/Notorious/docs", "self"],
    ["https://cloud.example.com/dav/files/alex/Notorious/docs/", "self"],
    ["/dav/files/alex/Notorious/docs/a.bin", "inside:a.bin"],
    ["/dav/files/alex/Notorious/docs/sub/", "inside:sub"],
    ["/dav/files/alex/Notorious/do%63s/%61.bin", "inside:a.bin"],
    ["a.bin", "inside:a.bin"],
    ["https://other.example/dav/files/alex/Notorious/docs/a.bin", "elsewhere"],
    ["http://cloud.example.com/dav/files/alex/Notorious/docs/a.bin", "elsewhere"],
    ["/dav/files/alex/Notorious/other/a.bin", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/sub/b.bin", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/..", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/a%2Fb.bin", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/%ZZ", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/.hidden", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/nul", "elsewhere"],
    ["/dav/files/alex/Notorious/docs/caf%C3%A9", "elsewhere"],
    ["http://[", "elsewhere"],
  ];
  for (const [href, expected] of cases) {
    const placement = placementOf(href, FOLDER);
    const shown = placement.kind === "inside" ? `inside:${placement.name}` : placement.kind;
    assertEquals(shown, expected, href);
  }
});

Deno.test("multistatus: names that name prototype members stay plain", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(placementOf("/dav/files/alex/Notorious/docs/constructor", FOLDER), {
      kind: "inside",
      name: "constructor",
    });
    assertEquals(placementOf("/dav/files/alex/Notorious/docs/__proto__", FOLDER).kind, "elsewhere");
  });
});
