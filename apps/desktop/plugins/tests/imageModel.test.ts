/**
 * @module
 * Images in the model (#176, ADR-0117): the image kind's definition, its picture as the board
 * stores, reads and refuses it, two replicas sharing a picture, a fragment and a copy carrying the
 * picture, the history reading it, its original size, and every export writing it, read back by an
 * import. The image's definition is the images plugin's (ADR-0368, ADR-0388), joined here as the
 * app joins it in every process; what a picture is (its export path, its sizes) is the model's and
 * is tested there (`packages/model/tests/picture.test.ts`).
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  exportBoard,
  exportCollection,
  fragmentOf,
  importJsonCanvas,
  picturesOf,
  readArchivedBlock,
  readFragment,
} from "@notorious/model";
import { copyOperations, plainFragmentSource } from "@notorious/model/fragment";
import {
  BLOCK_KINDS,
  blockDefinition,
  croppedSize,
  imageExportPath,
} from "@notorious/model/blocks";
import { IMAGE, imageMarkdown } from "@notorious/plugin-images/model";

/**
 * A photo's picture: a PNG blob 4,000 by 3,000 pixels.
 */
const PHOTO = Object.freeze({ asset: `${"ab".repeat(32)}.png`, width: 4000, height: 3000 });

/**
 * A board with an image i (alt text and a caption) and a sticky s.
 */
function pictured(): Board {
  const board = Board.create();
  board.addBlock({
    id: "i",
    kind: "image",
    x: 100,
    y: 100,
    w: 400,
    h: 300,
    image: { ...PHOTO },
    title: "Kyoto, 2024",
    text: "A temple gate at dusk",
  });
  board.addBlock({ id: "s", kind: "sticky", x: 600, y: 0, w: 220, h: 200 });
  return board;
}

Deno.test("image: the one kind that shows a picture; it turns, keeps its ratio and edits no text", () => {
  const imageKinds = BLOCK_KINDS.filter((kind) => blockDefinition(kind)?.fields.image === true);
  assertEquals(imageKinds, ["image"]);
  assertEquals(IMAGE.noun, { bare: "image", indefinite: "an image", plural: "images" });
  assertEquals([IMAGE.rotatable, IMAGE.canContain, IMAGE.solve], [true, false, false]);
  assertEquals(IMAGE.resize, "keep-ratio");
  assertEquals([IMAGE.defaultSize, IMAGE.minimumSize], [{ w: 320, h: 240 }, { w: 16, h: 16 }]);
  assertEquals([IMAGE.layer, IMAGE.marquee, IMAGE.defaultTitle([])], ["card", "touch", ""]);
  assertEquals(IMAGE.fields, {
    title: "name",
    body: false,
    collapsible: false,
    target: false,
    image: true,
    maxText: 1_000,
  });
  // It flips (ADR-0218), and its border is never a note's sweep of colors (ADR-0250).
  assertEquals(IMAGE.flips, true);
  assertEquals(IMAGE.style.borderStyle?.choices.includes("turbo"), false);
  // A border, none until chosen, and rounded corners (ADR-0124).
  assertEquals(Object.keys(IMAGE.style), [
    "border",
    "borderOpacity",
    "borderStyle",
    "borderWidth",
    "cornerRadius",
  ]);
});

Deno.test("image: its picture is stored as given and read back; other kinds hold none", () => {
  const board = pictured();
  assertEquals(board.block("i")?.image, PHOTO);
  assertEquals([board.block("i")?.title, board.block("i")?.text], [
    "Kyoto, 2024",
    "A temple gate at dusk",
  ]);
  assertEquals(Object.hasOwn(board.block("s") ?? {}, "image"), false);
  // A move, a resize and a turn leave the picture as it came in.
  board.moveBlock("i", 0, 0);
  board.resizeBlock("i", 800, 600);
  board.rotateBlock("i", 30);
  assertEquals(board.block("i")?.image, PHOTO);
  assertEquals(board.block("i")?.rotation, 30);
});

Deno.test("hostile: an image without a picture, a picture on another kind, and bad pictures are refused", () => {
  const board = Board.create();
  const add = (fields: Record<string, unknown>) => () =>
    board.addBlock({ id: "x", kind: "image", x: 0, y: 0, w: 10, h: 10, ...fields });
  const refused = (run: () => void, message: string) => {
    const error = assertThrows(run, BoardError);
    assertEquals(error.problem, "bad_block");
    assert(error.message.includes(message), error.message);
  };
  refused(add({}), "an image needs its picture");
  refused(
    () => board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 10, h: 10, image: PHOTO }),
    "a note shows no picture",
  );
  const hex = "ab".repeat(32);
  const bad: unknown[] = [
    { ...PHOTO, asset: `${hex.toUpperCase()}.png` },
    { ...PHOTO, asset: `${hex}.exe` },
    { ...PHOTO, asset: `${hex}.jpeg` },
    { ...PHOTO, asset: `../${hex}.png` },
    { ...PHOTO, asset: `${hex}.png/../../x` },
    { ...PHOTO, asset: `${hex.slice(1)}.png` },
    { ...PHOTO, asset: `${hex}.png\n` },
    { ...PHOTO, asset: `${hex.slice(0, 63)}ɑ.png` },
    { ...PHOTO, width: 0 },
    { ...PHOTO, width: 65_536 },
    { ...PHOTO, height: 1.5 },
    { ...PHOTO, height: Number.NaN },
    { ...PHOTO, width: "4000" },
    { asset: PHOTO.asset, width: 4000 },
    `${hex}.png`,
    null,
    [PHOTO],
  ];
  for (const image of bad) refused(add({ image }), "image");
  // Alt text past its 1,000 characters.
  const long = assertThrows(add({ image: PHOTO, text: "x".repeat(1_001) }), BoardError);
  assert(long.message.includes("1000"), long.message);
  assertEquals(board.blocks().size, 0, "a refused image leaves nothing behind");
});

Deno.test("image: a stored picture that is hostile reads as none", () => {
  // The history's reader reads a stored block as the board does.
  const stored = {
    kind: "image",
    x: 0,
    y: 0,
    w: 40,
    h: 30,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  const hostile = [
    "picture.png",
    { asset: "x", width: 1, height: 1 },
    { ...PHOTO, width: -1 },
    null,
    true,
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: PHOTO })),
  ];
  for (const value of hostile) {
    // As stored data comes in: read from its JSON, never typed.
    const read = readArchivedBlock("i", JSON.parse(JSON.stringify({ ...stored, image: value })));
    assertEquals(read?.image, undefined, JSON.stringify(value));
  }
  assertEquals(readArchivedBlock("i", { ...stored, image: { ...PHOTO } })?.image, PHOTO);
});

Deno.test("image: two replicas adding the same picture point at one blob", () => {
  const one = Board.create();
  const two = Board.create();
  one.addBlock({ id: "a", kind: "image", x: 0, y: 0, w: 40, h: 30, image: { ...PHOTO } });
  two.addBlock({ id: "b", kind: "image", x: 50, y: 0, w: 40, h: 30, image: { ...PHOTO } });
  one.document.import(two.document.exportSince(null));
  two.document.import(one.document.exportSince(null));
  const assets = (board: Board) =>
    new Set([...board.blocks().values()].map((block) => block.image?.asset));
  assertEquals(assets(one), new Set([PHOTO.asset]));
  assertEquals([...one.blocks().keys()].sort(), [...two.blocks().keys()].sort());
  assertEquals(one.block("b")?.image, two.block("b")?.image);
});

Deno.test("image: a fragment and its copy keep the picture; a fragment without them still reads", () => {
  const board = pictured();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["i", "s"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks.find((block) => block.id === "i")?.image, PHOTO);
  // Read back from its JSON and pasted onto another board, the picture comes with it.
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  let next = 0;
  const copied = copyOperations(read.fragment, {
    dx: 10,
    dy: 10,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const copy = [...target.blocks().values()].find((block) => block.kind === "image");
  assertEquals([copy?.image, copy?.title, copy?.text], [
    PHOTO,
    "Kyoto, 2024",
    "A temple gate at dusk",
  ]);
  const older = made.fragment.blocks.filter((block) => block.kind !== "image");
  assert(readFragment({ ...made.fragment, blocks: older }).ok);
});

Deno.test("hostile: a fragment's sticky with a picture, or an image without one, is refused", async () => {
  const board = pictured();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["i", "s"], null);
  assert(made.ok);
  const read = (blocks: unknown) =>
    readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks })));
  const sticky = read(
    made.fragment.blocks.map((block) =>
      block.kind === "sticky" ? { ...block, image: PHOTO } : block
    ),
  );
  assert(!sticky.ok);
  assertEquals(sticky.code, "bad_block");
  const bare = read(made.fragment.blocks.map(({ image: _i, ...block }) => block));
  assert(!bare.ok);
  assertEquals(bare.code, "bad_block");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const odd = read(made.fragment.blocks.map((block) => ({ ...block, image: { [word]: 1 } })));
      assert(!odd.ok, word);
    }
  });
});

Deno.test("image: the history reads a picture as the board does", () => {
  const archived = {
    kind: "image",
    x: 0,
    y: 0,
    w: 40,
    h: 30,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  assertEquals(readArchivedBlock("i", { ...archived, image: PHOTO })?.image, PHOTO);
  assertEquals(readArchivedBlock("i", archived)?.image, undefined);
  assertEquals(
    readArchivedBlock("s", { ...archived, kind: "sticky", image: PHOTO })?.image,
    undefined,
  );
});

Deno.test("image: original size is the picture's, at most 1,000 units long and 16 short", () => {
  assertEquals(IMAGE.originalSize({ w: 1, h: 1, image: PHOTO }), { w: 1000, h: 750 });
  assertEquals(IMAGE.originalSize({ w: 1, h: 1, image: { ...PHOTO, width: 640, height: 480 } }), {
    w: 640,
    h: 480,
  });
  // A sliver keeps its long side, its short side at the smallest an image may be.
  assertEquals(
    IMAGE.originalSize({ w: 1, h: 1, image: { ...PHOTO, width: 100, height: 20_000 } }),
    {
      w: 16,
      h: 1000,
    },
  );
  assertEquals(IMAGE.originalSize({ w: 10, h: 10 }), null, "no picture, no size");
  // The block's own size never changes the answer.
  for (const side of [0, -1, Number.NaN, Infinity, 1e9]) {
    assertEquals(IMAGE.originalSize({ w: side, h: side, image: PHOTO }), { w: 1000, h: 750 });
  }
});

Deno.test("image: JSON Canvas writes a file node with its picture, read back exactly; Markdown and CSV", () => {
  const board = pictured();
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  // JSON Canvas: a file node naming the original in the export, read back exactly.
  const file = JSON.parse(boardToJsonCanvas(exported));
  const node = file.nodes.find((each: { id: string }) => each.id === "i");
  assertEquals([node.type, node.file], ["file", `images/${PHOTO.asset}`]);
  assertEquals(node.notorious, {
    kind: "image",
    style: {},
    image: PHOTO,
    alt: "A temple gate at dusk",
    caption: "Kyoto, 2024",
  });
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const images = imported.blocks.filter((block) => block.kind === "image");
  assertEquals(images.map((block) => [block.image, block.title, block.text]), [
    [PHOTO, "Kyoto, 2024", "A temple gate at dusk"],
  ]);
  // Markdown and CSV name the same file.
  const markdown = boardToMarkdown(exported);
  const written = markdown.find((each) => each.name === "Images.md");
  assert(written !== undefined, JSON.stringify(markdown.map((each) => each.name)));
  assert(
    written.text.includes(`![A temple gate at dusk](images/${PHOTO.asset})`),
    written.text,
  );
  assert(written.text.includes("*Kyoto, 2024*"), written.text);
  const csv = IMAGE.formats.csv;
  assert("row" in csv);
  const image = board.block("i");
  assert(image !== undefined);
  // A flipped image's row says which way it is mirrored (ADR-0218).
  assertEquals(csv.row({ ...image, flipX: true, flipY: true }).at(-1), "both");
  assertEquals(csv.row(image), [
    `images/${PHOTO.asset}`,
    "A temple gate at dusk",
    "Kyoto, 2024",
    "4000",
    "3000",
    "",
  ]);
});

Deno.test("hostile: a node's picture, alt text or caption that is not an image's never breaks the import", () => {
  const board = pictured();
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const node = file.nodes.find((each: { id: string }) => each.id === "i");
  // A picture that is not an image's brings the node in as a note, never a broken image.
  const values = VALUE_EDGES.filter((value) => typeof value !== "bigint");
  for (const image of [...values, { ...PHOTO, asset: "../../etc/passwd" }]) {
    node.notorious.image = image;
    const read = importJsonCanvas(JSON.stringify(file));
    assert(read.ok);
    assertEquals(read.blocks.filter((block) => block.kind === "image").length, 0);
  }
  node.notorious.image = PHOTO;
  // Alt text and captions are text as written, cut to their limits; anything else reads as none.
  for (const text of [...TEXT_EDGES, 12, { text: "x" }, ["x"], "x".repeat(5_000)]) {
    node.notorious.alt = text;
    node.notorious.caption = text;
    const read = importJsonCanvas(JSON.stringify(file));
    assert(read.ok);
    const image = read.blocks.find((block) => block.kind === "image");
    assert(image !== undefined);
    assert(image.text.length <= 1_000 && image.title.length <= 500, JSON.stringify(text));
  }
});

Deno.test("image: Markdown alt text and captions stay text, whatever they hold", () => {
  const block = pictured().block("i");
  assert(block !== undefined);
  const hostile = { ...block, text: "a](x) ![b", title: "*bold*" };
  assertEquals(
    imageMarkdown(hostile),
    `![a\\](x) \\!\\[b](images/${PHOTO.asset})\n\n*\\*bold\\**\n`,
  );
  assertEquals(
    imageMarkdown({ ...block, title: "" }),
    `![A temple gate at dusk](${imageExportPath(PHOTO)})\n`,
  );
  const { image: _image, ...bare } = block;
  assertEquals(imageMarkdown(bare), "");
});

Deno.test("image: an export names each picture's original once, where its node and link point", () => {
  const board = pictured();
  board.addBlock({ id: "j", kind: "image", x: 0, y: 900, w: 40, h: 30, image: { ...PHOTO } });
  const exported = {
    name: "Kyoto",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const picture = { name: `images/${PHOTO.asset}`, text: "", asset: PHOTO.asset };
  // A lone board: beside its file, once however many images show it.
  const canvas = exportBoard(exported, "canvas");
  assertEquals(canvas.map((file) => file.name), ["Kyoto.canvas", picture.name]);
  assertEquals(canvas[1], picture);
  assertEquals(exportBoard(exported, "markdown").filter((file) => file.asset !== undefined), [
    picture,
  ]);
  assertEquals(picturesOf(exported.blocks), [PHOTO.asset]);
  // A collection as JSON Canvas: one folder at its top, as its board files name pictures.
  const at = (folders: string[]) => ({ folders, board: exported });
  const boards = [at([]), at(["images"])];
  const collected = exportCollection("Trips", boards, "canvas");
  assertEquals(collected.filter((file) => file.asset !== undefined).map((file) => file.name), [
    `Trips/images/${PHOTO.asset}`,
  ]);
  assert(
    collected.some((file) => file.name === "Trips/images (2)/Kyoto.canvas"),
    "a project named images is numbered",
  );
  // As CSV: each board's folder holds the pictures its images' rows name.
  const tables = exportCollection("Trips", [at([])], "csv");
  assertEquals(tables.filter((file) => file.asset !== undefined).map((file) => file.name), [
    `Trips/Kyoto/images/${PHOTO.asset}`,
  ]);
  // As Markdown: each board's folder holds the pictures its notes link to.
  const markdown = exportCollection("Trips", [at([])], "markdown");
  assertEquals(markdown.filter((file) => file.asset !== undefined).map((file) => file.name), [
    `Trips/Kyoto/images/${PHOTO.asset}`,
  ]);
});

Deno.test("image crop: stored on the picture, kept by copies and exports, its size the part shown", () => {
  const board = pictured();
  const crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  board.setPicture("i", { ...PHOTO, crop });
  assertEquals(board.block("i")?.image?.crop, crop);
  assertEquals(croppedSize({ ...PHOTO, crop }), { width: 2000, height: 750 });
  assertEquals(IMAGE.originalSize({ w: 1, h: 1, image: { ...PHOTO, crop } }), { w: 1000, h: 375 });
  // A copy and a JSON Canvas round trip keep the crop.
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["i"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks[0]?.image?.crop, crop);
  const exported = {
    name: "B",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const imported = importJsonCanvas(boardToJsonCanvas(exported));
  assert(imported.ok);
  assertEquals(imported.blocks.find((block) => block.kind === "image")?.image?.crop, crop);
});

Deno.test("hostile: a picture set on a note, or a crop past its picture, is refused and nothing changes", () => {
  const board = pictured();
  const refused = (run: () => void) => assertThrows(run, BoardError);
  refused(() => board.setPicture("s", PHOTO));
  refused(() => board.setPicture("i", { ...PHOTO, crop: { x: 0.9, y: 0, w: 0.5, h: 1 } }));
  refused(() => board.setPicture("i", { ...PHOTO, asset: "../x.png" }));
  refused(() => board.setPicture("ghost", PHOTO));
  assertEquals(board.block("i")?.image, PHOTO);
});
