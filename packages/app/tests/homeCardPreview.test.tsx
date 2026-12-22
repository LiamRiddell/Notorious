/**
 * @module
 * The cached preview pictures on Home's board cards (#160, ADR-0267), as far as a server render
 * shows them: a card with previews on offer is the kit's card in a wrapper with no picture until
 * one is read (reads run after the first render), a card without them is the kit's card alone, the
 * picture is an image that is hidden from assistive technology and takes no pointer, and Home with
 * a reader draws what Home without one does until a picture arrives. Hostile: names shaped like
 * markup, boards with no id, and a picture address shaped like script. The reading, the limits and
 * the clean-up are tested in cardPreviews.test.ts; the picture arriving is the story
 * "Project home, cached pictures on the cards".
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { Nui } from "@notorious/ui/kit";
import { CardPreviews } from "../src/cardPreviews.ts";
import { BridgeError } from "../src/bridge.ts";
import {
  CardPicture,
  CardPictureSkeleton,
  cardPictureStart,
  type CardPictureState,
  followCardPicture,
  miniatureUnder,
  NEAR_PX,
  PREVIEW_BOX,
  PreviewedBoardCard,
} from "../src/homeCardPreview.tsx";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

/**
 * Previews over a core that has no pictures.
 */
function emptyPreviews(): CardPreviews {
  return new CardPreviews({
    read: () => Promise.resolve({ preview: null }),
    address: () => null,
    revoke: () => {},
  });
}

const HOSTILE_ADDRESS = 'javascript:alert(1)"><script>alert(2)</script>';

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};
const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip budget",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};
const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, BOARD],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};
const ACTIONS = {
  createProject: () => Promise.resolve(null),
  createBoard: async () => {},
  rename: async () => {},
  remove: () => Promise.resolve(null),
  restore: async () => {},
  openBoard: () => {},
  closeVault: () => {},
};

Deno.test("home card preview: a card with previews on offer has no picture until one is read", () => {
  const previews = emptyPreviews();
  const html = renderToStaticMarkup(
    <PreviewedBoardCard
      previews={previews}
      board={BOARD.documentId}
      look="light"
      title="Trip budget"
      preview="notes"
    />,
  );
  assertStringIncludes(html, 'data-card-has-picture="no"');
  assertStringIncludes(html, "nui-board-card__preview");
  assertStringIncludes(html, "Trip budget");
  assertFalse(html.includes("data-card-preview"), "no picture in the first render");
  previews.close();
});

Deno.test("home card preview: a card with no board id, or no previews, is the kit's card", () => {
  const previews = emptyPreviews();
  for (const board of [null, "", "not a board id"]) {
    const html = renderToStaticMarkup(
      <PreviewedBoardCard previews={previews} board={board} look="dark" title="x" />,
    );
    assertStringIncludes(html, "nui-board-card");
    assertFalse(html.includes("data-card-preview"));
  }
  const bare = renderToStaticMarkup(
    <PreviewedBoardCard previews={null} board={BOARD.documentId} look="dark" title="x" />,
  );
  assertStringIncludes(bare, "nui-board-card");
  previews.close();
});

Deno.test("home card preview: the picture is an image hidden from assistive technology", () => {
  const html = renderToStaticMarkup(<CardPicture url="blob:http://localhost/picture" />);
  assertStringIncludes(html, "<img");
  assertStringIncludes(html, 'alt=""');
  assertStringIncludes(html, 'aria-hidden="true"');
  assertStringIncludes(html, "pointer-events-none");
  assertStringIncludes(html, 'data-card-preview="picture"');
  assertStringIncludes(html, 'draggable="false"');
});

Deno.test("home card preview: the picture is clear until it decodes, then fades in on the swap", () => {
  const html = renderToStaticMarkup(<CardPicture url="blob:http://localhost/picture" />);
  assertStringIncludes(html, "opacity-0");
  assertStringIncludes(html, "duration-[var(--duration-swap)]");
  assertStringIncludes(html, "motion-reduce:transition-none");
  assertFalse(html.includes("data-picture-shown"));
});

Deno.test("home card preview: the kit's preview box is found by its class, and near is 300 pixels", () => {
  const kit = renderToStaticMarkup(<Nui.BoardCard title="x" preview="empty" />);
  assertStringIncludes(kit, PREVIEW_BOX.slice(1));
  assertEquals(NEAR_PX, 300);
});

Deno.test("home card preview: hostile: a name shaped like markup, and an address shaped like script", () => {
  const name = '"><img src=x onerror=alert(1)><script>alert(2)</script>';
  const previews = emptyPreviews();
  const card = renderToStaticMarkup(
    <PreviewedBoardCard previews={previews} board={BOARD.documentId} look="light" title={name} />,
  );
  assertFalse(card.includes("<script>"), "the name was escaped");
  assertFalse(card.includes("<img src=x"), "the name was escaped");
  // An address is only ever an image source, escaped.
  const picture = renderToStaticMarkup(
    <CardPicture url={HOSTILE_ADDRESS} />,
  );
  assertFalse(picture.includes("<script>"));
  assertEquals(picture.match(/<img /g)?.length, 1);
  previews.close();
});

Deno.test("home: with a reader on offer the cards draw as without until a picture arrives", () => {
  const without = renderToStaticMarkup(<VaultHome app={APP} actions={ACTIONS} />);
  const reads: string[] = [];
  const withReader = renderToStaticMarkup(
    <VaultHome
      app={APP}
      actions={{
        ...ACTIONS,
        readPreview: (board, look) => {
          reads.push(`${look}:${board}`);
          return Promise.resolve({ preview: null });
        },
      }}
    />,
  );
  assertEquals(withReader, without);
  // Nothing is read by a first render: reads wait for the card to be near the screen, after it.
  assertEquals(reads, []);
  assert(without.includes("Trip budget"));
});

/**
 * The kit card's preview box as a server render draws it, and how many things are drawn in it.
 */
function boxChildren(html: string): number {
  const start = html.indexOf('class="nui-board-card__preview"');
  assert(start >= 0, "the card has its preview box");
  const open = html.indexOf(">", start) + 1;
  const close = html.indexOf('<div class="nui-board-card__body"', open);
  const inside = html.slice(open, close);
  return (inside.match(/<span /g) ?? []).length;
}

Deno.test("home card preview: a card with a picture draws no miniature under it (#1226)", () => {
  const tiles = [{ x: 0, y: 0, w: 10, h: 10 }, {
    x: 20,
    y: 0,
    w: 10,
    h: 10,
    tone: "amber" as const,
  }];
  const given = { title: "Trip budget", preview: "tiles" as const, blocks: tiles };
  // With no picture the kit draws the miniature it was given.
  assertEquals(miniatureUnder(given, null), given);
  assertEquals(boxChildren(renderToStaticMarkup(<Nui.BoardCard {...given} />)), 2);
  // With one, the kit draws its dotted canvas alone, whatever miniature the card was given.
  for (const preview of ["tiles", "notes", "empty"] as const) {
    const card = { ...given, preview };
    const under = miniatureUnder(card, "blob:http://localhost/picture");
    assertEquals(under.preview, "tiles");
    assertEquals(under.blocks, []);
    assertEquals(under.title, "Trip budget");
    const html = renderToStaticMarkup(<Nui.BoardCard {...under} />);
    assertEquals(boxChildren(html), 0, `nothing drawn under the picture of ${preview}`);
    assertFalse(html.includes("No notes yet"), "no words under the picture");
    assertStringIncludes(html, "Trip budget");
  }
  // The card it was given is left as it was.
  assertEquals(given.blocks.length, 2);
});

Deno.test("home card preview: hostile: the miniature goes under any address, kept as data", () => {
  const card = { title: "x", preview: "notes" as const, menuLabel: "More", starred: true };
  for (const url of [HOSTILE_ADDRESS, "", " ", "blob:‮", "__proto__", "x".repeat(100_000)]) {
    const under = miniatureUnder(card, url);
    assertEquals(under.preview, "tiles");
    assertEquals(under.blocks, []);
    // The rest of the card is kept: the star, the menu, the name.
    assertEquals(under.starred, true);
    assertEquals(under.menuLabel, "More");
    assertFalse(Object.hasOwn(under, "url"), "the address is never a prop of the card");
  }
  // A card named with prototype names keeps them as plain data, and a plain object.
  const shaped = { title: "__proto__", menuLabel: "constructor", preview: "notes" as const };
  const under = miniatureUnder(shaped, "blob:http://localhost/picture");
  assertEquals(under.title, "__proto__");
  assertEquals(under.menuLabel, "constructor");
  assertEquals(under.blocks, []);
  assertEquals(Object.getPrototypeOf(under), Object.prototype);
});

Deno.test("home card preview: while the picture is read the box holds a skeleton, no miniature (#3238)", () => {
  const given = {
    title: "Trip budget",
    preview: "notes" as const,
    blocks: [{ x: 0, y: 0, w: 10, h: 10 }],
  };
  // Loading blanks the miniature as a picture does, so nothing is drawn and then swapped out.
  for (const preview of ["tiles", "notes", "empty"] as const) {
    const under = miniatureUnder({ ...given, preview }, null, true);
    assertEquals(under.preview, "tiles");
    assertEquals(under.blocks, []);
    assertEquals(boxChildren(renderToStaticMarkup(<Nui.BoardCard {...under} />)), 0);
  }
  // A settled card with none keeps the miniature it was given.
  assertEquals(miniatureUnder(given, null, false), given);
  const html = renderToStaticMarkup(<CardPictureSkeleton />);
  assertStringIncludes(html, 'data-card-preview="skeleton"');
  assertStringIncludes(html, "bg-skeleton");
  assertStringIncludes(html, 'aria-hidden="true"');
  assertFalse(html.includes("animate"), "no shimmer and no spinner");
});

Deno.test("home card preview: the skeleton stays under a picture until it has decoded (#3238)", () => {
  const html = renderToStaticMarkup(<CardPicture url="blob:http://localhost/picture" />);
  assertStringIncludes(html, 'data-card-preview="skeleton"');
  assertStringIncludes(html, 'data-card-preview="picture"');
  assertEquals(html.match(/<img /g)?.length, 1);
});

Deno.test("home card preview: a card says where its picture stands, whatever its name (#3238)", () => {
  const previews = emptyPreviews();
  for (const title of ["__proto__", "constructor", '"><script>alert(1)</script>', "‮evil", ""]) {
    const html = renderToStaticMarkup(
      <PreviewedBoardCard previews={previews} board={BOARD.documentId} look="dark" title={title} />,
    );
    assertStringIncludes(html, 'data-card-picture="loading"');
    assertFalse(html.includes("<script>"));
  }
  // A card with no board or no previews has nothing to wait for.
  const none = renderToStaticMarkup(
    <PreviewedBoardCard previews={previews} board={null} look="dark" title="x" />,
  );
  assertStringIncludes(none, 'data-card-picture="none"');
  previews.close();
});

/**
 * Follows a board on stand-in previews, answering each state `followCardPicture` comes to.
 */
function follow(
  previews: CardPreviews | null,
  board: string | null,
  look: "light" | "dark",
  near: boolean,
) {
  const seen: CardPictureState[] = [];
  const stop = followCardPicture(previews, board, look, near, (state) => void seen.push(state));
  return { seen, stop, last: () => seen[seen.length - 1] };
}

/**
 * Previews whose core answers `answer` for every read, numbering the addresses it makes.
 */
function answering(answer: () => Promise<unknown>): CardPreviews {
  let made = 0;
  return new CardPreviews({
    read: answer,
    address: () => `blob:picture/${made++}`,
    revoke: () => {},
  });
}

const FOUND = {
  preview: {
    look: "light",
    seq: 1,
    area: { x: 0, y: 0, w: 640, h: 384 },
    width: 640,
    height: 384,
    data: "iVBORw0K",
  },
};

Deno.test("home card preview: a card's picture goes loading, then ready or none (#3238)", async () => {
  const found = follow(answering(() => Promise.resolve(FOUND)), "b1", "light", true);
  assertEquals(found.seen[0]?.phase, "loading");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(found.last()?.phase, "ready");
  assert(found.last()?.url?.startsWith("blob:") === true);
  found.stop();
  const none = follow(answering(() => Promise.resolve({ preview: null })), "b1", "light", true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(none.last(), { url: null, phase: "none" });
  none.stop();
});

Deno.test("home card preview: a card not near the screen has not asked and is loading (#3238)", async () => {
  let asked = 0;
  const previews = answering(() => {
    asked++;
    return Promise.resolve(FOUND);
  });
  const far = follow(previews, "b1", "light", false);
  assertEquals(far.last(), { url: null, phase: "loading" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(asked, 0, "a far card reads nothing");
  far.stop();
  // Coming near follows afresh and asks.
  const near = follow(previews, "b1", "light", true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals([asked, near.last()?.phase], [1, "ready"]);
  near.stop();
});

Deno.test("home card preview: a rejected read is none, never loading for good (#3238)", async () => {
  const failing = answering(() => Promise.reject(new BridgeError("the core is out of reach")));
  const run = follow(failing, "b1", "light", true);
  assertEquals(run.seen[0]?.phase, "loading");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(run.last(), { url: null, phase: "none" });
  run.stop();
});

Deno.test("home card preview: a look or board that changes never keeps the last picture (#3238)", async () => {
  const previews = answering(() => Promise.resolve(FOUND));
  const light = follow(previews, "b1", "light", true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(light.last()?.phase, "ready");
  light.stop();
  // The same board in the other look, and another board: each starts from loading, then answers.
  const dark = answering(() => Promise.resolve({ preview: null }));
  await dark.request("b1", "light");
  const other = follow(dark, "b1", "light", true);
  assertEquals(other.seen[0], { url: null, phase: "none" }, "answered none: reset at once");
  other.stop();
  const fresh = follow(previews, "b2", "dark", true);
  assertEquals(fresh.seen[0], { url: null, phase: "loading" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  fresh.stop();
});

Deno.test("home card preview: a picture arriving later, and a card with nothing to ask (#3238)", async () => {
  const previews = answering(() => Promise.resolve({ preview: null }));
  const run = follow(previews, "b1", "light", true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(run.last()?.phase, "none");
  // A stopped follow answers nothing more.
  run.stop();
  const count = run.seen.length;
  previews.invalidate("b1");
  assertEquals(run.seen.length, count);
  for (const [kept, board] of [[null, "b1"], [previews, null], [null, null]] as const) {
    const nothing = follow(kept, board, "dark", true);
    assertEquals(nothing.last(), { url: null, phase: "none" });
    nothing.stop();
  }
  assertEquals(cardPictureStart(null, "b1"), { url: null, phase: "none" });
  assertEquals(cardPictureStart(previews, "__proto__"), { url: null, phase: "loading" });
  previews.close();
});

/**
 * Runs `run` with the page's `reportError` replaced, answering what it was told: the watchdog is
 * the page's, and the real one would end the test.
 */
async function withReports(run: () => Promise<void>): Promise<unknown[]> {
  const told: unknown[] = [];
  const real = globalThis.reportError;
  globalThis.reportError = (error: unknown) => void told.push(error);
  try {
    await run();
  } finally {
    globalThis.reportError = real;
  }
  return told;
}

/**
 * Lets pending promise work finish.
 */
function settleWork(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("home card preview: a read that throws something else is reported and settles none (#3238)", async () => {
  const told = await withReports(async () => {
    for (const thrown of [new TypeError("not the core's"), new RangeError("x"), "text"]) {
      const run = follow(answering(() => Promise.reject(thrown)), "b1", "light", true);
      assertEquals(run.seen[0]?.phase, "loading");
      await settleWork();
      assertEquals(run.last(), { url: null, phase: "none" }, "never loading for good");
      run.stop();
    }
  });
  assertEquals(told.length, 3, "each failure went to the watchdog");
});

Deno.test("home card preview: a picture painted again replaces the one shown in place (#3238)", async () => {
  const previews = answering(() => Promise.resolve(FOUND));
  const run = follow(previews, "b1", "light", true);
  await settleWork();
  const first = run.last();
  assertEquals(first?.phase, "ready");
  const before = run.seen.length;
  // The core painted the board again: the kept address goes, the card reads the new one.
  previews.invalidate("b1");
  await settleWork();
  const after = run.seen.slice(before);
  assert(after.length > 0, "the new answer arrived");
  assert(
    after.every((state) => state.phase === "ready" && state.url !== null),
    "the image is never unmounted between the two pictures",
  );
  assert(run.last()?.url !== first?.url, "the new address replaced the old");
  run.stop();
  previews.close();
});

Deno.test("home card preview: a follow dropped mid-read tells nothing more (#3238)", async () => {
  let answer: (value: unknown) => void = () => {};
  const previews = answering(() => new Promise((resolve) => (answer = resolve)));
  const run = follow(previews, "b1", "light", true);
  run.stop();
  const count = run.seen.length;
  answer(FOUND);
  await settleWork();
  assertEquals(run.seen.length, count, "an unmounted card is not set");
  // The watch was let go too: an invalidation reaches nobody.
  previews.invalidate("b1");
  await settleWork();
  assertEquals(run.seen.length, count);
  // A failure after the card went still goes to the watchdog and sets nothing.
  const told = await withReports(async () => {
    const failing = answering(() => Promise.reject(new TypeError("late")));
    const gone = follow(failing, "b2", "light", true);
    gone.stop();
    await settleWork();
    assertEquals(gone.seen.length, 1);
  });
  assertEquals(told.length, 1);
  previews.close();
});

Deno.test("home card preview: one board's picture is dropped when the board or look changes (#3238)", async () => {
  const previews = answering(() => Promise.resolve(FOUND));
  // A card that is far, then near, then follows another board in the other look.
  const far = follow(previews, "b1", "light", false);
  assertEquals(far.last(), { url: null, phase: "loading" });
  far.stop();
  const near = follow(previews, "b1", "light", true);
  await settleWork();
  assertEquals(near.last()?.phase, "ready");
  near.stop();
  const other = follow(previews, "b2", "dark", true);
  // The new follow's first word is loading, so the card holds b1's picture for no one else.
  assertEquals(other.seen[0], { url: null, phase: "loading" });
  await settleWork();
  assert(other.last()?.url !== near.last()?.url, "its own address");
  other.stop();
  previews.close();
});

Deno.test("home card preview: an invalidation while following an answered-none board reads again (#3238)", async () => {
  let paintedBack = false;
  const previews = answering(() => Promise.resolve(paintedBack ? FOUND : { preview: null }));
  const run = follow(previews, "b1", "light", true);
  await settleWork();
  assertEquals(run.last(), { url: null, phase: "none" });
  paintedBack = true;
  previews.invalidate("b1");
  await settleWork();
  assertEquals(run.last()?.phase, "ready", "the card picked the new picture up");
  run.stop();
  previews.close();
});
