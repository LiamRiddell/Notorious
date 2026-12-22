import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { checkSiteLinks, linkValues } from "./linkCheck.ts";

const SITE = "https://example.github.io/Project";

Deno.test("linkValues reads links, assets, posters and srcset, and skips the base tag", () => {
  const html = '<base href="/Project/"><a href="a.html#x">a</a><video poster="m/p.webp">' +
    '<source src="m/v.webm"></video><img srcset="i.png 1x, j.png 2x">';
  assertEquals(linkValues(html, SITE), ["a.html#x", "m/p.webp", "m/v.webm", "i.png", "j.png"]);
});

Deno.test("checkSiteLinks refuses empty, missing, root-absolute and fragment-less links", async () => {
  const folder = await Deno.makeTempDir();
  await Deno.mkdir(join(folder, "blog"));
  const page = (body: string) => `<header class="site-header"></header>${body}`;
  await Deno.writeTextFile(
    join(folder, "index.html"),
    page(
      '<a href="">e</a><a href="gone.html">g</a><a href="/Project/x">r</a><a href="blog/p.html#nope">f</a><h1 id="ok"></h1>',
    ),
  );
  await Deno.writeTextFile(
    join(folder, "blog", "p.html"),
    page('<a href="../index.html#ok">fine</a>'),
  );
  await Deno.writeTextFile(join(folder, "sitemap.xml"), "");
  const messages = (await checkSiteLinks(folder, SITE)).map((problem) => problem.message);
  assert(messages.some((message) => message.startsWith("empty link")));
  assert(messages.some((message) => message.includes('"gone.html" does not exist')));
  assert(messages.some((message) => message.includes("host's root")));
  assert(messages.some((message) => message.includes("names an id")));
  assert(!messages.some((message) => message.includes("../index.html")));
  await Deno.remove(folder, { recursive: true });
});
