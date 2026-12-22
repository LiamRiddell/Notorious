/**
 * The page's layer helpers (#140, ADR-0134): the active layer kept or dropped as the layers
 * change, new blocks put on it, the name a new layer takes and the selection's shared layer.
 * Ordinary, boundary and hostile inputs.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { DEFAULT_LAYER_ID, type Layer, MAX_LAYERS } from "@notorious/protocol";
import {
  activeLayerName,
  DEFAULT_LAYERS,
  keptActiveLayer,
  moveToLayerCall,
  nextLayerName,
  sharedLayer,
  withActiveLayer,
} from "../src/boardLayers.ts";

/**
 * A layer named `name` under id `id`.
 */
function layer(id: string, name: string, fields: Partial<Layer> = {}): Layer {
  return { id, name, z: id, hidden: false, locked: false, ...fields };
}

const BOARD: readonly Layer[] = [
  ...DEFAULT_LAYERS,
  layer("review", "Review"),
  layer("hidden", "Hidden", { hidden: true }),
  layer("locked", "Locked", { locked: true }),
];

Deno.test("board layers: the active layer stays while it is shown and unlocked", () => {
  assertEquals(keptActiveLayer(BOARD, "review"), "review");
  assertEquals(keptActiveLayer(BOARD, DEFAULT_LAYER_ID), DEFAULT_LAYER_ID);
  // Hidden, locked or removed, it is Default again.
  assertEquals(keptActiveLayer(BOARD, "hidden"), DEFAULT_LAYER_ID);
  assertEquals(keptActiveLayer(BOARD, "locked"), DEFAULT_LAYER_ID);
  assertEquals(keptActiveLayer(BOARD, "gone"), DEFAULT_LAYER_ID);
  assertEquals(keptActiveLayer([], "review"), DEFAULT_LAYER_ID);
});

Deno.test("board layers: new blocks name the active layer, never Default or an unusable one", () => {
  assertEquals(activeLayerName(BOARD, "review"), "Review");
  assertEquals(activeLayerName(BOARD, DEFAULT_LAYER_ID), null);
  assertEquals(activeLayerName(BOARD, "hidden"), null);
  assertEquals(activeLayerName(BOARD, "locked"), null);
  assertEquals(activeLayerName(BOARD, "gone"), null);
});

Deno.test("board layers: only an add naming no layer is put on the active layer", () => {
  const add = { command: "board.block.add", input: { block: { id: "b1", kind: "sticky" } } };
  const named = {
    command: "board.block.add",
    input: { block: { id: "b2", kind: "sticky", layer: "Default" } },
  };
  const move = { command: "board.block.move", input: { id: "b1", x: 0, y: 0 } };
  const calls = [add, named, move];
  assertEquals(withActiveLayer(calls, null), calls);
  assertEquals(withActiveLayer(calls, "Review"), [
    { ...add, input: { block: { id: "b1", kind: "sticky", layer: "Review" } } },
    named,
    move,
  ]);
  // An input that is not a block is left for the board to refuse.
  const odd = [
    { command: "board.block.add", input: {} },
    { command: "board.block.add", input: { block: "sticky" } },
    { command: "board.block.add", input: { block: null } },
  ];
  assertEquals(withActiveLayer(odd, "Review"), odd);
});

Deno.test("board layers: prototype names in an add's input are ordinary fields", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const call = { command: "board.block.add", input: { [word]: 1, block: { id: word } } };
      const [put] = withActiveLayer([call], word);
      assertEquals(put?.input["block"], { id: word, layer: word });
    }
  });
});

Deno.test("board layers: a new layer is named Layer and the lowest number free from 2", () => {
  assertEquals(nextLayerName(DEFAULT_LAYERS), "Layer 2");
  assertEquals(nextLayerName([...DEFAULT_LAYERS, layer("a", "Layer 2")]), "Layer 3");
  // A name taken in another case, or with look-alike letters, is taken.
  assertEquals(nextLayerName([...DEFAULT_LAYERS, layer("a", "LAYER 2")]), "Layer 3");
  assertEquals(nextLayerName([...DEFAULT_LAYERS, layer("a", "Layer 3")]), "Layer 2");
  // A full board takes no more.
  const full = Array.from({ length: MAX_LAYERS }, (_, at) => layer(`l${at}`, `Name ${at}`));
  assertEquals(nextLayerName(full), null);
  // Every number taken but the last still finds one.
  const named = Array.from(
    { length: MAX_LAYERS - 1 },
    (_, at) => layer(`l${at}`, `Layer ${at + 2}`),
  );
  assertEquals(nextLayerName(named), `Layer ${MAX_LAYERS + 1}`);
});

Deno.test("board layers: the selection's layer is shared by every block, or none", () => {
  const layers: Readonly<Record<string, string>> = { a: "review", b: "review", c: "default" };
  const layerOf = (id: string) => layers[id] ?? "default";
  assertEquals(sharedLayer(["a", "b"], layerOf), "review");
  assertEquals(sharedLayer(["a", "c"], layerOf), null);
  assertEquals(sharedLayer([], layerOf), null);
  assertEquals(sharedLayer(["missing"], layerOf), "default");
});

Deno.test("board layers: Move to layer is one call naming every block and the layer", () => {
  assertEquals(moveToLayerCall(["a", "b"], "Review"), {
    command: "board.block.move_to_layer",
    input: { ids: ["a", "b"], layer: "Review" },
  });
});
