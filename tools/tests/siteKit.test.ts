/**
 * @module
 *
 * Tests of the parts that draw the website from the UI kit: the kit tags, the pictures, the
 * stages and their videos, the generated kit files and the posters. The kit leaves timers open after it loads, so
 * the tests that render it do not check for open handles.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { asLink, choose, passThrough, renderKitTags } from "../site/kitMarkup.ts";
import { pngSize, renderPictures } from "../site/pictures.ts";
import { readVideos, renderStages } from "../site/videos.ts";
import { expandFaq, readFaq, renderFaqRows } from "../site/faq.ts";
import {
  BACKDROP_WIDTH,
  backdropArguments,
  backdropIsStale,
  backdropJobs,
} from "../site/backdrops.ts";
import { siteTokensCss } from "../site/siteStyles.ts";
import { posterSvg, themeTokens, tokenValue } from "../site/posters.ts";
import { buildSiteFiles } from "../site/build.ts";

import { PATH_ESCAPES, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));
const kitFolder = fromFileUrl(new URL("../../packages/ui", import.meta.url));
const render = { sanitizeOps: false, sanitizeResources: false } as const;

Deno.test("choose: accepts the kit's choices only", () => {
  assertEquals(choose("variant", ["a", "b"] as const, undefined), undefined);
  assertEquals(choose("variant", ["a", "b"] as const, "b"), "b");
  for (const hostile of ["c", "A", "a b", '"><script>', "__proto__", "constructor", ""]) {
    assertThrows(() => choose("variant", ["a", "b"] as const, hostile), Error, "is not one of");
  }
});

Deno.test("passThrough: keeps data, aria, id and class only", () => {
  const kept = passThrough(
    new Map([
      ["data-demo-start", ""],
      ["aria-label", "x"],
      ["id", "y"],
      ["class", "z"],
      ["onclick", "alert(1)"],
      ["style", "color: red"],
      ["href", "javascript:alert(1)"],
      ["dangerouslySetInnerHTML", "x"],
    ]),
  );
  assertEquals(Object.keys(kept).sort(), ["aria-label", "className", "data-demo-start", "id"]);
});

Deno.test({
  name: "asLink: turns the kit's button into a link and refuses other markup",
  ...render,
  fn: () => {
    const link = asLink(
      '<button aria-current="page" type="button" class="nui-button"><span>Go</span></button>',
      'a"b',
    );
    assertEquals(
      link,
      '<a href="a&quot;b" aria-current="page" class="nui-button"><span>Go</span></a>',
    );
    assertThrows(() => asLink("<div></div>", "x"), Error, "not drawn as a button");
    assertThrows(() => asLink("<button >x", "x"), Error, "not drawn as a button");
  },
});

Deno.test({
  name: "renderKitTags: draws the kit's components with their own classes and states",
  ...render,
  fn: () => {
    const html = renderKitTags(
      '<kit-button variant="outline" size="lg" href="x.html">Go</kit-button>' +
        '<kit-badge tone="info" dot>New</kit-badge><kit-tabs variant="pill" label="Cases" items="A|B"></kit-tabs>' +
        '<kit-chat role="user">Hello</kit-chat><kit-section id="q" title="Why?" open>Because</kit-section>',
    );
    assertStringIncludes(html, '<a href="x.html"');
    assertStringIncludes(html, 'data-variant="outline"');
    assertStringIncludes(html, 'class="nui-badge');
    assertEquals((html.match(/role="tab"/g) ?? []).length, 2);
    assertStringIncludes(html, 'data-role="user"');
    assertStringIncludes(html, 'aria-expanded="true"');
  },
});

Deno.test({
  name: "renderKitTags: refuses an unknown tag, a bad choice and script-shaped attributes",
  ...render,
  fn: () => {
    assertThrows(() => renderKitTags("<kit-menu>x</kit-menu>"), Error, "kit tag");
    assertThrows(
      () => renderKitTags('<kit-button variant="evil">x</kit-button>'),
      Error,
      "is not one of",
    );
    const safe = renderKitTags('<kit-badge onclick="alert(1)" class="a">x</kit-badge>');
    assert(!safe.includes("onclick"));
    const escaped = renderKitTags("<kit-badge>&lt;b&gt;</kit-badge>");
    assert(!escaped.includes("<b>"));
  },
});

Deno.test({
  name: "renderKitTags: what an author wrote is escaped once, in every attribute and every text",
  ...render,
  fn: () => {
    // Each tag holds "Save & close" as HTML writes it, in the attribute or the text it is drawn from.
    const words = "Save &amp; close";
    const tags = [
      `<kit-copyfield value="${words}"></kit-copyfield>`,
      `<kit-copyfield>${words}</kit-copyfield>`,
      `<kit-copyfield value="x" label="${words}"></kit-copyfield>`,
      `<kit-button>${words}</kit-button>`,
      `<kit-button aria-label="${words}">x</kit-button>`,
      `<kit-badge>${words}</kit-badge>`,
      `<kit-chat role="user">${words}</kit-chat>`,
      `<kit-chat role="user" author="${words}">x</kit-chat>`,
      `<kit-card title="${words}">x</kit-card>`,
      `<kit-card title="x" description="${words}"></kit-card>`,
      `<kit-notice title="${words}">x</kit-notice>`,
      `<kit-section title="${words}">x</kit-section>`,
      `<kit-tabs label="x" items="${words}|B"></kit-tabs>`,
    ];
    for (const tag of tags) {
      const html = renderKitTags(tag);
      assertStringIncludes(html, words, tag);
      assert(!html.includes("&amp;amp;"), `${tag} is escaped twice`);
    }
    assertStringIncludes(
      renderKitTags('<kit-button href="x.html?a=1&amp;b=2">Go</kit-button>'),
      '<a href="x.html?a=1&amp;b=2"',
    );
  },
});

Deno.test({
  name: "renderKitTags: a copy field holds the command a shell needs, however the page writes it",
  ...render,
  fn: () => {
    // The same command with every character that has a reference, written by name, by number and plain.
    const drawn = ">a &amp;&amp; b &lt;c&gt; &quot;d&quot; &#x27;e&#x27; &amp;f=1</div>";
    for (
      const value of [
        "a &amp;&amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &amp;f=1",
        "a &#38;&#38; b &#60;c&#62; &#34;d&#34; &#39;e&#39; &#38;f=1",
        "a &#x26;&#x26; b &#x3c;c&#x3E; &#x22;d&#x22; &#x27;e&#x27; &#x26;f=1",
        "a && b <c> &quot;d&quot; 'e' &f=1",
      ]
    ) {
      const html = renderKitTags(`<kit-copyfield value="${value}"></kit-copyfield>`);
      assertStringIncludes(html, drawn, value);
    }
    // A command about HTML keeps the reference its author escaped, and a placeholder is still filled later.
    assertStringIncludes(
      renderKitTags('<kit-copyfield value="grep &amp;amp; {{linuxDebFile}}"></kit-copyfield>'),
      ">grep &amp;amp; {{linuxDebFile}}</div>",
    );
  },
});

Deno.test({
  name: "renderKitTags: a reference never becomes markup, a kit tag or a placeholder",
  ...render,
  fn: () => {
    const html = renderKitTags(
      '<kit-copyfield value="&lt;/div&gt;&lt;script&gt;x&lt;/script&gt; &lt;kit-menu&gt;"></kit-copyfield>',
    );
    assert(!html.includes("<script"));
    assertStringIncludes(html, "&lt;kit-menu&gt;</div>");
    for (const reference of ["&rarr;", "&constructor;", "&#0;", "&#xD800;", "&#123;", "&#x7D;"]) {
      assertThrows(
        () => renderKitTags(`<kit-copyfield value="a ${reference} b"></kit-copyfield>`),
        Error,
        reference,
      );
      assertThrows(() => renderKitTags(`<kit-badge>${reference}</kit-badge>`), Error, reference);
    }
  },
});

Deno.test("pngSize: reads the header and refuses anything else", () => {
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47]);
  new DataView(header.buffer).setUint32(16, 3200);
  new DataView(header.buffer).setUint32(20, 2000);
  assertEquals(pngSize(header), { width: 3200, height: 2000 });
  assertEquals(pngSize(new Uint8Array(10)), null);
  assertEquals(pngSize(new Uint8Array(24)), null);
});

Deno.test("renderPictures: draws a picture that follows the color scheme, or nothing, and refuses bad names", () => {
  const pictures = new Map([["board", { width: 400, height: 300, hasWebp: true, hasDark: true }]]);
  const html = renderPictures(
    '<site-picture name="board" alt="A &quot;board&quot;" shown="400"></site-picture>',
    pictures,
  );
  assertStringIncludes(html, 'media="(prefers-color-scheme: dark)"');
  assertStringIncludes(html, 'width="400" height="300"');
  assertStringIncludes(html, 'loading="lazy" decoding="async"');
  assertStringIncludes(html, 'alt="A &quot;board&quot;"');
  assertEquals(renderPictures('<site-picture name="missing"></site-picture>', pictures), "");
  assertThrows(
    () => renderPictures('<site-picture name="../x"></site-picture>', pictures),
    Error,
    "plain name",
  );
  assertThrows(
    () => renderPictures('<site-picture name="Board"></site-picture>', pictures),
    Error,
    "plain name",
  );
});

Deno.test("renderPictures: refuses a picture with more pixels than twice the width it is shown at", () => {
  const pictures = new Map([["big", { width: 1600, height: 900, hasWebp: false, hasDark: false }]]);
  assertThrows(
    () => renderPictures('<site-picture name="big" shown="800"></site-picture>', pictures),
    Error,
    "shown at most",
  );
  assertThrows(
    () => renderPictures('<site-picture name="big"></site-picture>', pictures),
    Error,
    "shown at most",
  );
  assertThrows(
    () => renderPictures('<site-picture name="big" shown="x"></site-picture>', pictures),
    Error,
    "shown at most",
  );
  assertStringIncludes(
    renderPictures(
      '<site-picture name="big" shown="1600" loading="eager"></site-picture>',
      pictures,
    ),
    'fetchpriority="high"',
  );
});

const stills = new Map([
  ["board", { width: 400, height: 300, hasWebp: true, hasDark: false }],
]);
const clips = new Map([["ask", { width: 800, height: 600, hasWebp: true }]]);

Deno.test("renderStages: a clip is a muted looping video that loads its poster later", () => {
  const html = renderStages(
    '<site-stage name="ask" still="board" shown="400" alt="A <clip> and it\'s"></site-stage>',
    clips,
    stills,
  );
  assertStringIncludes(html, '<div class="nui-media-panel">');
  assertStringIncludes(html, "<video muted loop playsinline");
  assertStringIncludes(html, 'preload="none"');
  assertStringIncludes(html, 'data-poster="{{root}}media/features/ask-poster.webp"');
  assert(!html.includes(' poster="'), "a lazy clip loads no poster up front");
  assertStringIncludes(html, 'type="video/webm"');
  assertStringIncludes(html, 'type="video/mp4"');
  assertStringIncludes(html, 'aria-label="A &lt;clip&gt; and it&#39;s"');
  assert(!html.includes("<img"), "the still is not drawn once the clip exists");
});

Deno.test("renderStages: a clip's name and a still's words are escaped once", () => {
  for (const name of ["ask", "none"]) {
    const html = renderStages(
      `<site-stage name="${name}" still="board" shown="400" alt="You &amp; an agent"></site-stage>`,
      clips,
      stills,
    );
    assertStringIncludes(html, `${name === "ask" ? "aria-label" : "alt"}="You &amp; an agent"`);
  }
});

Deno.test("renderStages: an eager clip has its poster at once, and the class and hidden pass on", () => {
  const html = renderStages(
    '<site-stage name="ask" shown="400" eager="true" class="stage--hero" hidden="true"></site-stage>',
    clips,
    stills,
  );
  assertStringIncludes(html, 'class="nui-media-panel stage--hero" hidden');
  assertStringIncludes(html, 'preload="metadata"');
  assertStringIncludes(html, ' poster="{{root}}media/features/ask-poster.webp"');
});

Deno.test("renderStages: without a clip the stage holds the real still, and without either nothing", () => {
  const still = renderStages(
    '<site-stage name="none" still="board" shown="400" alt="Board"></site-stage>',
    clips,
    stills,
  );
  assertStringIncludes(
    still,
    '<div class="nui-media-panel"><picture class="nui-media-panel__media">',
  );
  assertStringIncludes(still, 'src="{{root}}media/ui/board.png"');
  assertStringIncludes(still, 'loading="lazy"');
  assert(!still.includes("<video"));
  assertEquals(
    renderStages('<site-stage name="none" still="gone"></site-stage>', clips, stills),
    "",
  );
  assertEquals(renderStages("<p>x</p>", clips, stills), "<p>x</p>");
});

Deno.test("renderStages: refuses bad names, a bad width and pictures larger than they are shown", () => {
  // Hostile names, a width that is no number and a picture larger than its shown size are all refused.
  for (const name of ["../x", "Board", "__proto__", "a b"]) {
    assertThrows(
      () => renderStages(`<site-stage name="${name}"></site-stage>`, clips, stills),
      Error,
      "plain name",
    );
    assertThrows(
      () => renderStages(`<site-stage still="${name}"></site-stage>`, clips, stills),
      Error,
      "plain name",
    );
  }
  assertThrows(
    () => renderStages('<site-stage name="ask" shown="x"></site-stage>', clips, stills),
    Error,
    "no whole number",
  );
  assertThrows(
    () => renderStages('<site-stage name="ask" shown="300"></site-stage>', clips, stills),
    Error,
    "shown at most",
  );
  assertThrows(
    () => renderStages('<site-stage still="board" shown="300"></site-stage>', clips, stills),
    Error,
    "shown at most",
  );
});

Deno.test("renderStages: a panel with a backdrop draws the blurred copy first, for a clip and a still", () => {
  // The backdrop comes before the foreground in the markup, and only when its file exists.
  const withBackdrop = new Map([["ask", {
    width: 800,
    height: 600,
    hasWebp: true,
    hasBackdrop: true,
  }]]);
  const html = renderStages(
    '<site-stage name="ask" shown="400"></site-stage>',
    withBackdrop,
    stills,
  );
  assert(
    html.indexOf("nui-media-panel__backdrop") < html.indexOf("<video"),
    "the backdrop is behind the video",
  );
  assertStringIncludes(html, 'src="{{root}}media/features/ask-backdrop.webp"');
  assertStringIncludes(html, 'alt="" aria-hidden="true"');
  assertStringIncludes(html, 'class="nui-media-panel__media" data-clip');
  const still = renderStages(
    '<site-stage still="board" shown="400" eager="true"></site-stage>',
    clips,
    new Map([["board", {
      width: 400,
      height: 300,
      hasWebp: true,
      hasDark: false,
      hasBackdrop: true,
    }]]),
  );
  assertStringIncludes(still, 'src="{{root}}media/ui/board-backdrop.webp"');
  assertStringIncludes(still, 'loading="eager"');
  assert(
    !renderStages('<site-stage still="board" shown="400"></site-stage>', clips, stills)
      .includes("backdrop"),
    "no backdrop file, no backdrop",
  );
});

Deno.test("backdrops: the job list skips dark copies, the arguments scale small, and stale means missing or older", async () => {
  // Dark copies and other files are skipped, and a backdrop is stale when it is missing or older.
  const site = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(site, "media", "ui"), { recursive: true });
    await Deno.mkdir(join(site, "media", "features"), { recursive: true });
    for (
      const name of [
        "ui/board.png",
        "ui/board-dark.png",
        "features/clip-poster.png",
        "ui/readme.txt",
      ]
    ) {
      await Deno.writeFile(join(site, "media", name), new Uint8Array(1));
    }
    const jobs = await backdropJobs(site);
    assertEquals(
      jobs.map((job) => job.target.replaceAll("\\", "/").split("/media/")[1]).sort(),
      ["features/clip-backdrop.webp", "ui/board-backdrop.webp"],
    );
    const first = jobs[0];
    assert(first !== undefined, "a job");
    assertEquals(await backdropIsStale(first), true);
    await Deno.writeFile(first.target, new Uint8Array(1));
    await Deno.utime(first.source, new Date(1000), new Date(1000));
    assertEquals(await backdropIsStale(first), false);
    await Deno.utime(first.source, new Date(), new Date(Date.now() + 5000));
    assertEquals(await backdropIsStale(first), true);
    assertEquals((await backdropJobs(join(site, "none"))).length, 0);
    assertStringIncludes(backdropArguments(first).join(" "), `scale=${BACKDROP_WIDTH}:-2`);
  } finally {
    await removeWithRetry(site);
  }
});

Deno.test("site: every product picture and clip poster has its pre-blurred backdrop", async () => {
  // Only presence is checked here: a fresh clone or a merge writes files in any order, so their
  // times say nothing. The generator compares times when it is run.
  for (const job of await backdropJobs(siteFolder)) {
    const found = await Deno.stat(job.target).then((details) => details.isFile, (error) => {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    });
    assertEquals(found, true, `${job.target} is missing`);
  }
});

Deno.test({
  name: "kit-section: a closed section still holds its answer, hidden, with ids of its own",
  ...render,
  fn: () => {
    const html = renderKitTags(
      '<kit-section id="a" title="One?" open><p>First answer.</p></kit-section>' +
        '<kit-section id="b" title="Two?"><p>Second answer.</p></kit-section>',
    );
    assertStringIncludes(html, 'data-state="open"');
    assertStringIncludes(html, 'data-state="closed"');
    assertStringIncludes(html, "<p>Second answer.</p>");
    assertStringIncludes(html, 'aria-expanded="false"');
    assertEquals(html.split('hidden=""').length, 2, "only the closed section's content is hidden");
    assert(!html.includes("_R_0_"), "the kit's shared ids are replaced");
    assertStringIncludes(html, 'aria-controls="a-content"');
    assertStringIncludes(html, 'aria-controls="b-content"');
  },
});

Deno.test("readFaq: reads each question with its paragraphs, and skips the title and the note", () => {
  const entries = readFaq(
    "# FAQ\n\n> A draft note.\n\n## One?\n\nFirst line\nsecond line.\n\nSecond paragraph.\n\n## Two?\r\n\r\nShort.\r\n",
  );
  assertEquals(entries, [
    { question: "One?", paragraphs: ["First line second line.", "Second paragraph."] },
    { question: "Two?", paragraphs: ["Short."] },
  ]);
});

Deno.test("readFaq: refuses a question with no answer, no questions, and a question that holds a quote", () => {
  assertThrows(() => readFaq("## One?\n\n## Two?\n\nAnswer.\n"), Error, "has no answer");
  assertThrows(() => readFaq("## Last?\n\n"), Error, "has no answer");
  assertThrows(() => readFaq("# FAQ\n\nJust text.\n"), Error, "no question");
  assertThrows(() => readFaq(""), Error, "no question");
  assertThrows(() => readFaq('## Say "hi"?\n\nOk.\n'), Error, "double quote");
  assertThrows(() => readFaq("## \n\nOk.\n"), Error, "empty");
});

Deno.test("renderFaqRows: the first row is open, text is escaped and backticks draw code", () => {
  const html = renderFaqRows([
    { question: "A <b> question?", paragraphs: ["Use `docs/x.md` & <script>.", "Odd `tick."] },
    { question: "Second?", paragraphs: ["Fine."] },
  ]);
  assertStringIncludes(html, 'id="faq-1" title="A &lt;b&gt; question?" open>');
  assertStringIncludes(html, "<code>docs/x.md</code> &amp; &lt;script&gt;.");
  assertStringIncludes(html, "<p>Odd `tick.</p>");
  assert(!html.includes("<script>"));
  assertStringIncludes(html, 'id="faq-2" title="Second?">');
  assert(!html.includes('id="faq-2" title="Second?" open'));
});

Deno.test("renderFaqRows: a link in an answer is a link, beside code and more links", () => {
  const html = renderFaqRows([{
    question: "Where?",
    paragraphs: [
      "See the [tour & more](https://example.com/a?b=1&c=2), [here](https://example.com/) or `[x](y)`.",
      "A [note] and (this) stay as they are. [Run `deno`](https://example.com/run) draws its code.",
    ],
  }]);
  assertStringIncludes(
    html,
    '<a href="https://example.com/a?b=1&amp;c=2">tour &amp; more</a>, <a href="https://example.com/">here</a>',
  );
  assertStringIncludes(html, "or <code>[x](y)</code>.");
  assertStringIncludes(html, "A [note] and (this) stay as they are");
  assertStringIncludes(html, '<a href="https://example.com/run">Run <code>deno</code></a>');
});

Deno.test("renderFaqRows: a link to anything but an https address fails the build", () => {
  for (
    const address of [
      "javascript:alert",
      "http://example.com",
      "//example.com",
      "docs/export.html",
      "data:text/html,x",
      "https://",
      "HTTPS://example.com",
      "",
      ...PATH_ESCAPES,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertThrows(
      () => renderFaqRows([{ question: "Q?", paragraphs: [`Go [there](${address}).`] }]),
      Error,
      "the FAQ link",
      address,
    );
  }
  // Every other way to write a link is refused in words that say how to write it, and never drawn raw.
  for (
    const text of [
      "[a](javascript:alert(1))",
      '[a](https://example.com "title")',
      "[a](https://example.com/b(c))",
      "[a](https",
      "[a] (https://example.com)",
      "[a][1]",
      "See https://example.com for more.",
      "See HTTP://example.com for more.",
      "![a](https://example.com/a.png)",
      "[![a](https://example.com/a.png)](https://example.com)",
      "[[a]](x)",
    ]
  ) {
    const paragraphs = [text];
    assertThrows(() => renderFaqRows([{ question: "Q?", paragraphs }]), Error, "Q?", text);
  }
  // What is in the words or the address never becomes markup of its own.
  const html = renderFaqRows([{
    question: "Q?",
    paragraphs: ['[<b>"x"</b>](https://example.com/"onclick="x)'],
  }]);
  assertStringIncludes(
    html,
    '<a href="https://example.com/&quot;onclick=&quot;x">&lt;b&gt;&quot;x&quot;&lt;/b&gt;</a>',
  );
});

Deno.test({
  name: "renderFaqRows: a question is drawn as the file writes it, references included",
  ...render,
  fn: () => {
    const rows = renderFaqRows([{ question: "Is & or &lt; safe in <b>?", paragraphs: ["Yes."] }]);
    assertStringIncludes(renderKitTags(rows), "Is &amp; or &amp;lt; safe in &lt;b&gt;?");
  },
});

Deno.test("expandFaq: fills the tag, leaves other pages alone and refuses a page with no entries", () => {
  const entries = [{ question: "Q?", paragraphs: ["A."] }];
  assertStringIncludes(expandFaq("<div><site-faq></site-faq></div>", entries), "<kit-section");
  assertEquals(expandFaq("<p>x</p>", undefined), "<p>x</p>");
  assertThrows(() => expandFaq("<site-faq></site-faq>", undefined), Error, "has none");
});

Deno.test("expandFaq: a count keeps the first rows and refuses none", () => {
  const entries = ["A", "B", "C"].map((question) => ({
    question: `${question}?`,
    paragraphs: ["Yes."],
  }));
  const two = expandFaq('<site-faq count="2"></site-faq>', entries);
  assertEquals(two.split("<kit-section").length - 1, 2);
  assertStringIncludes(two, "A?");
  assertStringIncludes(two, "B?");
  assert(!two.includes("C?"), "a third row is left");
  assertThrows(() => expandFaq('<site-faq count="0"></site-faq>', entries), Error, "no FAQ rows");
  // More rows asked for than there are is every row, never an empty one.
  assertStringIncludes(expandFaq('<site-faq count="9"></site-faq>', entries), "C?");
});

Deno.test("renderStages: fill and plain stages draw no backdrop and an unknown variant is refused", () => {
  const clips = new Map([["demo", { width: 800, height: 500, hasWebp: true, hasBackdrop: true }]]);
  const tag = (variant: string) =>
    `<site-stage name="demo" variant="${variant}" shown="800" alt="x"></site-stage>`;
  const square = renderStages(tag(""), clips, new Map());
  assertStringIncludes(square, "nui-media-panel__backdrop");
  for (const variant of ["fill", "plain"]) {
    const html = renderStages(tag(variant), clips, new Map());
    assertStringIncludes(html, `nui-media-panel nui-media-panel--${variant}`);
    assert(!html.includes("nui-media-panel__backdrop"), `${variant} draws a backdrop`);
  }
  assertThrows(() => renderStages(tag("huge"), clips, new Map()), Error, "unknown variant");
  assertThrows(() => renderStages(tag('x" onload="y'), clips, new Map()), Error);
});

Deno.test("readVideos: finds a clip only when both videos and the poster are there", async () => {
  // Only a clip with both videos and a poster counts, and a name that is not plain is skipped.
  const site = await Deno.makeTempDir();
  try {
    assertEquals((await readVideos(site)).size, 0);
    const folder = join(site, "media", "features");
    await Deno.mkdir(folder, { recursive: true });
    const poster = new Uint8Array(24);
    poster.set([0x89, 0x50, 0x4e, 0x47]);
    new DataView(poster.buffer).setUint32(16, 1600);
    new DataView(poster.buffer).setUint32(20, 1000);
    for (const name of ["whole", "no-mp4", "Bad_Name"]) {
      await Deno.writeFile(join(folder, `${name}-poster.png`), poster);
    }
    await Deno.writeFile(join(folder, "whole.webm"), new Uint8Array(1));
    await Deno.writeFile(join(folder, "whole.mp4"), new Uint8Array(1));
    await Deno.writeFile(join(folder, "no-mp4.webm"), new Uint8Array(1));
    await Deno.writeFile(join(folder, "Bad_Name.webm"), new Uint8Array(1));
    await Deno.writeFile(join(folder, "Bad_Name.mp4"), new Uint8Array(1));
    await Deno.writeFile(join(folder, "whole-poster.webp"), new Uint8Array(1));
    const found = await readVideos(site);
    assertEquals([...found.keys()], ["whole"]);
    assertEquals(found.get("whole"), {
      width: 1600,
      height: 1000,
      hasWebp: true,
      hasBackdrop: false,
    });
  } finally {
    await removeWithRetry(site);
  }
});

/**
 * Writes a clip's files and a `features.json` for it into a temporary site, and answers the folder.
 */
async function writeListedClip(
  site: string,
  entry: Record<string, unknown>,
  poster = { width: 1600, height: 960 },
): Promise<string> {
  const folder = join(site, "media", "features");
  await Deno.mkdir(folder, { recursive: true });
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47]);
  new DataView(bytes.buffer).setUint32(16, poster.width);
  new DataView(bytes.buffer).setUint32(20, poster.height);
  await Deno.writeFile(join(folder, "ask-poster.png"), bytes);
  await Deno.writeFile(join(folder, "ask.webm"), new Uint8Array(10));
  await Deno.writeFile(join(folder, "ask.mp4"), new Uint8Array(20));
  const clip = {
    name: "ask",
    webm: "ask.webm",
    mp4: "ask.mp4",
    poster: "ask-poster.png",
    webmBytes: 10,
    mp4Bytes: 20,
    seconds: 6,
    width: 1600,
    height: 960,
    ...entry,
  };
  await Deno.writeTextFile(join(folder, "features.json"), JSON.stringify({ clips: [clip] }));
  return folder;
}

Deno.test("readVideos: reads features.json and checks every clip against its files", async () => {
  const site = await Deno.makeTempDir();
  try {
    await writeListedClip(site, {});
    const found = await readVideos(site);
    assertEquals(found.get("ask"), {
      width: 1600,
      height: 960,
      seconds: 6,
      webmBytes: 10,
      mp4Bytes: 20,
      hasWebp: false,
      hasBackdrop: false,
    });
  } finally {
    await removeWithRetry(site);
  }
});

Deno.test("readVideos: refuses a features.json that disagrees with the files or is hostile", async () => {
  // Each entry breaks one promise the list makes; none may reach a page.
  const broken: [Record<string, unknown>, string][] = [
    [{ webmBytes: 11 }, "of the size features.json gives"],
    [{ mp4Bytes: 1 }, "of the size features.json gives"],
    [{ width: 800 }, "that features.json says"],
    [{ webm: "other.webm" }, "names other files"],
    [{ poster: "../ask-poster.png" }, "features.json"],
    [{ name: "../ask" }, "features.json"],
    [{ name: "Ask Me" }, "features.json"],
    [{ webm: "ask.webm\u0000.png" }, "features.json"],
    [{ seconds: 0 }, "features.json"],
    [{ webmBytes: "10" }, "features.json"],
  ];
  for (const [entry, message] of broken) {
    const site = await Deno.makeTempDir();
    try {
      await writeListedClip(site, entry);
      await assertRejects(() => readVideos(site), Error, message);
    } finally {
      await removeWithRetry(site);
    }
  }
});

Deno.test("readVideos: refuses a clip that is listed but missing, listed twice, or not JSON", async () => {
  const site = await Deno.makeTempDir();
  try {
    const folder = await writeListedClip(site, {});
    const listing = await Deno.readTextFile(join(folder, "features.json"));
    const clip = JSON.parse(listing).clips[0];
    await Deno.writeTextFile(
      join(folder, "features.json"),
      JSON.stringify({ clips: [clip, clip] }),
    );
    await assertRejects(() => readVideos(site), Error, "twice");
    await Deno.writeTextFile(join(folder, "features.json"), JSON.stringify({ clips: "none" }));
    await assertRejects(() => readVideos(site), Error, "features.json");
    await Deno.writeTextFile(join(folder, "features.json"), "{not json");
    await assertRejects(() => readVideos(site));
    await Deno.writeTextFile(join(folder, "features.json"), listing);
    await Deno.remove(join(folder, "ask.mp4"));
    await assertRejects(() => readVideos(site), Error, "ask.mp4");
  } finally {
    await removeWithRetry(site);
  }
});

Deno.test("site: every clip features.json lists is the build's, with the sizes it gives", async () => {
  const found = await readVideos(siteFolder);
  const listing = JSON.parse(
    await Deno.readTextFile(join(siteFolder, "media", "features", "features.json")),
  );
  assert(listing.clips.length > 0);
  for (const clip of listing.clips) {
    assertEquals(found.get(clip.name)?.webmBytes, clip.webmBytes);
    assertEquals(found.get(clip.name)?.width, clip.width);
  }
});

Deno.test("siteTokensCss: keeps the kit's file and adds a color scheme block for dark", async () => {
  const kit = await Deno.readTextFile(join(kitFolder, "tokens", "tokens.css"));
  const site = siteTokensCss(kit);
  assert(site.startsWith(kit));
  assertStringIncludes(site, "@media (prefers-color-scheme: dark)");
  assertStringIncludes(site, ":root:not([data-theme])");
});

Deno.test("site: assets/kit/tokens.css is the kit's own file and the fonts are the kit's own bytes", async () => {
  const kit = await Deno.readTextFile(join(kitFolder, "tokens", "tokens.css"));
  const copy = await Deno.readTextFile(join(siteFolder, "assets", "kit", "tokens.css"));
  assert(copy.startsWith(kit));
  for await (const entry of Deno.readDir(join(siteFolder, "fonts"))) {
    if (!entry.isFile) continue;
    const ours = await Deno.readFile(join(siteFolder, "fonts", entry.name));
    const theirs = await Deno.readFile(join(kitFolder, "fonts", entry.name));
    assertEquals(ours, theirs, `${entry.name} differs from the kit's`);
  }
});

Deno.test("posters: every color is a token of the kit and the file is a plain SVG", async () => {
  const kit = await Deno.readTextFile(join(kitFolder, "tokens", "tokens.css"));
  const light = themeTokens(kit, "light");
  const dark = themeTokens(kit, "dark");
  const allowed = new Set(
    [...light.values(), ...dark.values()].map((value) => value.toLowerCase()),
  );
  for (const name of ["hero", "clip1", "clip2", "clip3"] as const) {
    const svg = posterSvg(name, light, dark);
    assert(svg.startsWith("<svg"));
    assert(!svg.includes("<script"));
    for (const hex of svg.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []) {
      assert(allowed.has(hex.toLowerCase()), `${name} has a color that is no token: ${hex}`);
    }
  }
  assertThrows(() => tokenValue(light, "no-such-token"), Error, "not defined");
  assertEquals(tokenValue(light, "foreground"), "#0a0a0a");
});

Deno.test({
  name:
    "site: the built home page uses the kit's tokens and sections, and its film parts are whole",
  ...render,
  fn: async () => {
    const files = await buildSiteFiles(siteFolder);
    const home = files.get("index.html") ?? "";
    assertStringIncludes(home, "nui-section");
    // The parts the page's script wires: the glass, the film, the rolling names, the approval card.
    for (const hook of ["data-glass", "data-film", "data-roll", "data-verdict"]) {
      assertStringIncludes(home, hook);
    }
    // Every clip and picture says what it shows, and a clip never starts with sound.
    for (const clip of home.match(/<video[^>]*data-clip[^>]*>/g) ?? []) {
      assertStringIncludes(clip, "aria-label=");
      assertStringIncludes(clip, "muted");
    }
    // The rolling names are read as one line.
    assertStringIncludes(home, 'aria-label="Ask any agent"');
    // Every file the page plays or shows is in the site.
    for (const [, file] of home.matchAll(/(?:src|poster|data-poster)="(media\/film\/[^"]+)"/g)) {
      assert((await Deno.stat(join(siteFolder, file ?? ""))).isFile, file);
    }
    // The phone menu is a kit disclosure in the header, and the home page carries no section label.
    assertStringIncludes(home, "site-menu");
    assert(!home.includes("text-mono-small"), "a mono label is left on the home page");
    assert(!home.includes("@keyframes"), "the page codes an animation");
    assertStringIncludes(home, "assets/kit/tokens.css");
    assert(!home.includes("<kit-"), "a kit tag is left");
    assert(!home.includes("<site-faq"), "the FAQ tag is left");
    assert(!home.includes("<site-stage"), "a stage tag is left");
    const components = files.get("assets/kit/components.css") ?? "";
    assertStringIncludes(components, ".nui-section");
    assertStringIncludes(components, ".nui-copy-field");
    assertStringIncludes(components, "@layer kit");
  },
});

Deno.test({
  name: "site: every inner page has one plain title, no section label and no mono prose",
  ...render,
  fn: async () => {
    const files = await buildSiteFiles(siteFolder);
    const pages = [
      "download.html",
      "how-it-works.html",
      "privacy.html",
      "404.html",
      "blog/index.html",
      "blog/public-alpha.html",
    ];
    for (const name of pages) {
      const page = files.get(name) ?? "";
      assert(page.length > 0, `${name} is not built`);
      assertEquals((page.match(/<h1[ >]/g) ?? []).length, 1, `${name} has not one h1`);
      assert(/<h1 class="(page-title|giant)"/.test(page), `${name} has no large title`);
      assert(!page.includes('class="label'), `${name} carries a section label`);
      assert(!page.includes('class="beat"'), `${name} carries a two-tone title`);
      assert(!page.includes("text-mono-small"), `${name} sets prose in mono`);
      assert(!page.includes("<kit-"), `${name} has a kit tag left`);
    }
    const download = files.get("download.html") ?? "";
    for (const hook of ["data-get", "data-platform", "data-choose", "data-install", "data-ready"]) {
      assertStringIncludes(download, hook);
    }
  },
});

Deno.test({
  name:
    "site: the home page's FAQ has the first six questions of docs/launch/faq.md, each with its answer",
  ...render,
  fn: async () => {
    const markdown = await Deno.readTextFile(
      join(siteFolder, "..", "docs", "launch", "faq.md"),
    );
    const entries = readFaq(markdown);
    const home = (await buildSiteFiles(siteFolder)).get("index.html") ?? "";
    const faq = home.slice(home.indexOf('class="faq"'));
    const rows = faq.split('class="nui-section"').slice(1);
    const shown = entries.slice(0, 6);
    assertEquals(rows.length, shown.length, "the page has the first six questions of the file");
    assertStringIncludes(home, "docs/launch/faq.md");
    for (const [index, entry] of shown.entries()) {
      const row = rows[index] ?? "";
      assertStringIncludes(row, entry.question.replaceAll("'", "&#x27;"));
      const content = row.slice(row.indexOf("nui-section__content"));
      const text = content.replace(/<[^>]*>/g, "").trim();
      assert(text.length > "nui-section__content".length + 20, `row ${index + 1} has an answer`);
    }
    assertEquals(entries[0]?.question, "Does the AI change my board without asking?");
    assertEquals(entries[1]?.question, "Can I leave with my files?");
  },
});
