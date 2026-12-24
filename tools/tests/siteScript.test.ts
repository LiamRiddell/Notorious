/**
 * @module
 *
 * Tests of the website's one script (`site/assets/site.js`) in a small stand-in for a page: which
 * platform the download page shows (phones and tablets get the desktop note), where focus goes after a
 * choice, what the copy buttons say and copy from every built page, and which visitors are never
 * sent a video.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

const siteFolder = fromFileUrl(new URL("../../site", import.meta.url));
const source = await Deno.readTextFile(join(siteFolder, "assets", "site.js"));

type Listener = (event: { key?: string; preventDefault(): void }) => void;

/**
 * The part of a page element the script touches: attributes, listeners, children found by selector
 * and text.
 */
class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly found = new Map<string, FakeElement[]>();
  textContent = "";
  focused = false;

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  press(type: string): boolean {
    let prevented = false;
    for (const listener of this.listeners.get(type) ?? []) {
      listener({
        preventDefault() {
          prevented = true;
        },
      });
    }
    return prevented;
  }
  querySelector(selector: string): FakeElement | null {
    return this.found.get(selector)?.[0] ?? null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.found.get(selector) ?? [];
  }
  closest(): null {
    return null;
  }
  getClientRects(): number[] {
    return [1];
  }
  focus(): void {
    this.focused = true;
  }
  get tabindex(): string | null {
    return this.getAttribute("tabindex");
  }
}

interface Visitor {
  readonly userAgent: string;
  readonly platform?: string;
  readonly mobile?: boolean;
  readonly touchPoints?: number;
  readonly share?: boolean;
  readonly queries?: readonly string[];
  readonly connection?: { saveData?: boolean; effectiveType?: string };
}

interface Run {
  readonly root: FakeElement;
  readonly timers: Array<() => void>;
  readonly observers: number[];
  readonly shared: string[];
  readonly copied: string[];
  readonly clips: FakeElement[];
  readonly selections: number[];
  readonly copyButton: FakeElement;
  readonly copyLabel: FakeElement;
  readonly copyStatus: FakeElement;
}

/**
 * Runs the script for one visitor on a page with a download block, a copy field and two clips.
 */
function runScript(
  visitor: Visitor,
  options: { clipboard?: "ok" | "refused" | "none"; copyText?: string } = {},
): Run {
  const root = new FakeElement();
  const choose = ["windows", "macos", "linux"].map((name) => {
    const button = new FakeElement();
    button.setAttribute("data-choose", name);
    const heading = new FakeElement();
    root.found.set(`[data-primary='${name}'] h2`, [heading]);
    return button;
  });
  const shareButton = new FakeElement();
  root.found.set("[data-choose]", choose);
  root.found.set("[data-share]", [shareButton]);
  const field = new FakeElement();
  const button = new FakeElement();
  const label = new FakeElement();
  label.textContent = "Copy";
  button.found.set(".nui-button__label", [label]);
  const text = new FakeElement();
  text.textContent = options.copyText ?? "  abc123  ";
  const status = new FakeElement();
  field.found.set("button", [button]);
  field.found.set(".nui-copy-field__text", [text]);
  field.found.set("[role=status]", [status]);
  const clips = [new FakeElement(), new FakeElement()];
  const run: Run = {
    root,
    timers: [],
    observers: [],
    shared: [],
    copied: [],
    clips,
    selections: [],
    copyButton: button,
    copyLabel: label,
    copyStatus: status,
  };
  const queries = new Set(visitor.queries ?? []);
  const nobody = { observe() {}, unobserve() {}, disconnect() {} };
  class FakeObserver {
    constructor() {
      run.observers.push(1);
    }
    observe = nobody.observe;
    unobserve = nobody.unobserve;
    disconnect = nobody.disconnect;
  }
  const clipboard = options.clipboard ?? "ok";
  const fakeNavigator = {
    userAgent: visitor.userAgent,
    userAgentData: visitor.platform === undefined
      ? undefined
      : { platform: visitor.platform, mobile: visitor.mobile ?? false },
    maxTouchPoints: visitor.touchPoints ?? 0,
    connection: visitor.connection,
    share: visitor.share
      ? (data: { url: string }) => {
        run.shared.push(data.url);
        return Promise.reject(new Error("closed"));
      }
      : undefined,
    clipboard: clipboard === "none" ? undefined : {
      writeText: (value: string) => {
        if (clipboard === "refused") return Promise.reject(new Error("refused"));
        run.copied.push(value);
        return Promise.resolve();
      },
    },
  };
  const fakeDocument = {
    title: "Download",
    hidden: false,
    querySelectorAll(selector: string): FakeElement[] {
      if (selector === "[data-get]") return [root];
      if (selector === ".nui-copy-field") return [field];
      if (selector === "video[data-clip]") return clips;
      return [];
    },
    querySelector: () => null,
    addEventListener() {},
    createRange: () => ({ selectNodeContents: () => run.selections.push(1) }),
  };
  const fakeGlobal = {
    matchMedia: (query: string) => ({ matches: queries.has(query), addEventListener() {} }),
    setTimeout: (callback: () => void) => run.timers.push(callback),
    clearTimeout() {},
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    location: { href: "https://example.org/Notorious/download.html" },
    IntersectionObserver: FakeObserver,
    innerHeight: 800,
  };
  // The script names the observer on its own as well as through the global object.
  new Function("document", "navigator", "globalThis", "IntersectionObserver", source)(
    fakeDocument,
    fakeNavigator,
    fakeGlobal,
    FakeObserver,
  );
  return run;
}

async function settle(): Promise<void> {
  // Promise callbacks of the script run in the next turns.
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const LINUX = "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const CHROME_OS = "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0";

Deno.test("download page: a computer is shown its own system", () => {
  assertEquals(
    runScript({ userAgent: WINDOWS, platform: "Windows" }).root.getAttribute("data-platform"),
    "windows",
  );
  assertEquals(runScript({ userAgent: MAC }).root.getAttribute("data-platform"), "macos");
  assertEquals(
    runScript({ userAgent: MAC, platform: "macOS" }).root.getAttribute("data-platform"),
    "macos",
  );
  assertEquals(runScript({ userAgent: LINUX }).root.getAttribute("data-platform"), "linux");
  assertEquals(
    runScript({ userAgent: LINUX, platform: "Linux" }).root.getAttribute("data-platform"),
    "linux",
  );
});

Deno.test("download page: a phone, a tablet and a Chromebook get the desktop note, not an installer", () => {
  const none = (visitor: Visitor) =>
    runScript(visitor).root.getAttribute("data-platform") === "none";
  assert(none({ userAgent: IPHONE }));
  assert(none({ userAgent: ANDROID, platform: "Android", mobile: true }));
  // A tablet that is not sent as a phone, with only its platform and mobile hint to go on.
  assert(none({ userAgent: WINDOWS, platform: "Android", mobile: true }));
  // An iPad that asks for the desktop site says it is a Mac, and has a touch screen.
  assert(none({ userAgent: MAC, touchPoints: 5 }));
  assert(none({ userAgent: CHROME_OS, platform: "Chrome OS" }));
  assert(none({ userAgent: CHROME_OS }));
});

Deno.test("download page: odd and hostile user agents never throw and never show a phone's note to a computer", () => {
  assertEquals(runScript({ userAgent: "" }).root.getAttribute("data-platform"), "windows");
  assertEquals(
    runScript({ userAgent: "Plan9" }).root.getAttribute("data-platform"),
    "windows",
  );
  assertEquals(
    runScript({ userAgent: "<script>alert(1)</script>" }).root.getAttribute("data-platform"),
    "windows",
  );
  // A very long agent string is read in time, and a phone hidden at its end is still found.
  const long = `${"x".repeat(1_000_000)} iphone`;
  assertEquals(runScript({ userAgent: long }).root.getAttribute("data-platform"), "none");
  // A Mac with one touch point (a trackpad reported as a touch) is still a Mac.
  assertEquals(
    runScript({ userAgent: MAC, touchPoints: 1 }).root.getAttribute("data-platform"),
    "macos",
  );
});

Deno.test("download page: the share button is offered only where the browser can share", () => {
  assertEquals(
    runScript({ userAgent: IPHONE, share: true }).root.getAttribute("data-can-share"),
    "true",
  );
  assertEquals(runScript({ userAgent: IPHONE }).root.getAttribute("data-can-share"), null);
});

Deno.test("download page: sharing sends this page's address and a refused or closed sheet is harmless", async () => {
  const run = runScript({ userAgent: IPHONE, share: true });
  const [shareButton] = run.root.querySelectorAll("[data-share]");
  shareButton?.press("click");
  await settle();
  assertEquals(run.shared, ["https://example.org/Notorious/download.html"]);
});

Deno.test("download page: choosing a system shows it and moves focus to what appeared", () => {
  const run = runScript({ userAgent: IPHONE });
  const buttons = run.root.querySelectorAll("[data-choose]");
  const macos = buttons[1];
  assert(macos !== undefined);
  const prevented = macos.press("click");
  assert(prevented, "the link does not jump to the top of the page");
  assertEquals(run.root.getAttribute("data-platform"), "macos");
  const heading = run.root.querySelector("[data-primary='macos'] h2");
  assertEquals(heading?.focused, true);
  assertEquals(heading?.tabindex, "-1");
  // Choosing another moves focus again, and the earlier heading keeps nothing.
  buttons[2]?.press("click");
  assertEquals(run.root.getAttribute("data-platform"), "linux");
  assertEquals(run.root.querySelector("[data-primary='linux'] h2")?.focused, true);
});

/**
 * Lets every pending timer of the script run, as the clock would.
 */
function runTimers(run: Run): void {
  while (run.timers.length > 0) run.timers.shift()?.();
}

Deno.test("copy: the label comes back, a screen reader is told, and a second press speaks again", async () => {
  const run = runScript({ userAgent: WINDOWS });
  run.copyButton.press("click");
  await settle();
  assertEquals(run.copied, ["abc123"], "the value is copied without its padding");
  assertEquals(run.copyLabel.textContent, "Copied");
  runTimers(run);
  // The first timer cleared the status for the repeat and then wrote the words; the last gave the label back.
  assertEquals(run.copyLabel.textContent, "Copy");
  assertEquals(run.copyStatus.textContent, "");
  run.copyButton.press("click");
  await settle();
  assertEquals(run.copyLabel.textContent, "Copied");
  assertEquals(run.copied.length, 2);
});

Deno.test("copy: the words for a screen reader are written after the label changes", async () => {
  const run = runScript({ userAgent: WINDOWS });
  run.copyButton.press("click");
  await settle();
  assertEquals(run.copyStatus.textContent, "", "cleared first, so the same words are spoken again");
  run.timers[0]?.();
  assertEquals(run.copyStatus.textContent, "Copied to the clipboard");
});

Deno.test("copy: a refused clipboard selects the text and says so, and the label stays", async () => {
  for (const clipboard of ["refused", "none"] as const) {
    const run = runScript({ userAgent: WINDOWS }, { clipboard });
    run.copyButton.press("click");
    await settle();
    assertEquals(run.copyLabel.textContent, "Copy");
    assertEquals(run.selections.length, 1);
    run.timers[0]?.();
    assert(run.copyStatus.textContent.startsWith("Could not copy"));
    assertEquals(run.copied, []);
  }
});

/**
 * One copy field of a built page, as a browser reads it: the text it shows and its tooltip.
 */
interface CopyField {
  readonly shown: string;
  readonly tooltip: string;
}

const REFERENCES: ReadonlyMap<string, string> = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#x27;", "'"],
]);
const FIELD_TEXT =
  /<div(?=[^>]*\sclass="nui-copy-field__text[ "])[^>]*\stitle="([^"]*)"[^>]*>([^<]*)<\/div>/g;
const ESCAPED_ENTITY = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

/**
 * Markup's text as a browser reads it, each of the five references the kit writes read once. Any
 * other reference is left for the test to find.
 */
function readOnce(markup: string): string {
  return markup.replace(/&[a-z0-9#]+;/g, (reference) => REFERENCES.get(reference) ?? reference);
}

/**
 * The copy fields of one page. A field the pattern cannot read fails here, so none is passed over.
 */
function copyFieldsOf(page: string, html: string): CopyField[] {
  const fields = [...html.matchAll(FIELD_TEXT)].map(([, tooltip, shown]) => ({
    shown: readOnce(shown ?? ""),
    tooltip: readOnce(tooltip ?? ""),
  }));
  const drawn = html.split('data-slot="copy-field"').length - 1;
  assertEquals(fields.length, drawn, `${page} has a copy field this test cannot read`);
  return fields;
}

/**
 * The paths of the pages as they are published: every built page, without the sources.
 */
async function publishedPages(folder = ""): Promise<string[]> {
  const pages: string[] = [];
  for await (const entry of Deno.readDir(join(siteFolder, folder))) {
    const path = join(folder, entry.name);
    if (entry.isDirectory && path !== "source") pages.push(...await publishedPages(path));
    else if (entry.isFile && entry.name.endsWith(".html")) pages.push(path.replaceAll("\\", "/"));
  }
  return pages.sort();
}

Deno.test("copy: every copy field on every built page copies exactly the text it shows, with no escaped entity", async () => {
  const copiedFrom = new Map<string, string[]>();
  for (const page of await publishedPages()) {
    const fields = copyFieldsOf(page, await Deno.readTextFile(join(siteFolder, page)));
    for (const { shown, tooltip } of fields) {
      const run = runScript({ userAgent: LINUX }, { copyText: shown });
      run.copyButton.press("click");
      await settle();
      assertEquals(run.copied, [shown], `${page} copies something else than it shows`);
      assertEquals(tooltip, shown, `${page} has a tooltip that is not the text`);
      const escaped = ESCAPED_ENTITY.exec(shown)?.[0];
      assertEquals(escaped, undefined, `${page} copies an escaped entity in "${shown}"`);
      copiedFrom.set(page, [...copiedFrom.get(page) ?? [], ...run.copied]);
    }
  }
  // The command that was published broken, as a terminal needs it.
  const unpack =
    /^mkdir -p ~\/Applications && tar -xzf notorious-[\d.]+-linux-x64\.tar\.gz -C ~\/Applications$/;
  const linux = copiedFrom.get("docs/install-linux.html") ?? [];
  assertEquals(linux.filter((command) => unpack.test(command)).length, 1, linux.join("\n"));
});

Deno.test("videos: visitors who should not download them see posters and no observer watches them to play", () => {
  // A desktop with nothing asked of it watches clips near the screen and plays the ones on it.
  assertEquals(runScript({ userAgent: WINDOWS }).observers.length, 2);
  const frugal: Visitor[] = [
    { userAgent: IPHONE, queries: ["(hover: none) and (pointer: coarse)"] },
    { userAgent: WINDOWS, queries: ["(max-width: 40em)"] },
    { userAgent: WINDOWS, queries: ["(prefers-reduced-motion: reduce)"] },
    { userAgent: WINDOWS, queries: ["(prefers-reduced-data: reduce)"] },
    { userAgent: WINDOWS, connection: { saveData: true } },
    { userAgent: WINDOWS, connection: { effectiveType: "2g" } },
    { userAgent: WINDOWS, connection: { effectiveType: "slow-2g" } },
    { userAgent: WINDOWS, connection: { effectiveType: "3g" } },
  ];
  for (const visitor of frugal) {
    // Only the observer that loads posters near the screen exists; the one that starts playback does not.
    assertEquals(runScript(visitor).observers.length, 1, JSON.stringify(visitor));
  }
  // A fast connection is not slowed down.
  assertEquals(
    runScript({ userAgent: WINDOWS, connection: { effectiveType: "4g" } }).observers.length,
    2,
  );
});
