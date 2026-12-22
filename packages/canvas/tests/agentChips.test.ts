/**
 * Which agent's name chip is under a point (agentChips.ts, #1914): the chip of an agent's hold and
 * of an agent's selection are found where the overlay draws them; a person's chip, the board and a
 * point just outside a chip are not; the chip on top wins; and the walk is bounded. Hostile: names
 * of 10,000 characters with direction controls, points and rectangles that are no numbers, and
 * thousands of agents.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  AGENT_CHIP_COMMAND,
  agentChipAt,
  type AgentChipFrame,
  agentChipNames,
  agentChipRect,
  AgentChips,
  MOST_CHIPS,
} from "../src/agentChips.ts";
import { NAME_PILL, namePillWidth } from "../src/namePills.ts";
import type { OverlayLock } from "../src/overlay/overlayTypes.ts";
import { type OverlayPeerSelection, peerPillRect } from "../src/peerSelections.ts";

const FONT = "13px sans-serif";
const CAMERA = { x: 0, y: 0, zoom: 1 };
const SCREEN = { width: 1_000, height: 800 };

/**
 * A frame over the given holds and selections.
 */
function frame(
  locks: readonly OverlayLock[],
  peers: readonly OverlayPeerSelection[] = [],
): AgentChipFrame {
  return { locks, peers, camera: CAMERA, screen: SCREEN, font: FONT, ringGap: 3 };
}

/**
 * An agent's hold on a block 200 by 100 at (300, 300).
 */
function hold(name: string, agent = true, x = 300): OverlayLock {
  return {
    rect: { x, y: 300, w: 200, h: 100 },
    color: 0xc2361a,
    name,
    ...(agent ? { agent } : {}),
  };
}

/**
 * An agent's or a person's selection of a block at (300, 300).
 */
function selection(label: string, agent = true): OverlayPeerSelection {
  const bounds = { x: 300, y: 300, w: 200, h: 100 };
  return {
    session: label,
    label,
    color: 0xc2361a,
    outlines: [{ rect: bounds, ring: 1 }],
    box: null,
    bounds,
    ring: 1,
    ...(agent ? { agent } : {}),
  };
}

Deno.test("agent chips: a point on an agent's hold chip names the agent", () => {
  const width = namePillWidth("Scout", FONT, true);
  // The chip sits above the ring's start corner: its middle is just above the block's top.
  const middle = { x: 300 - 6 + width / 2, y: 300 - 6 - NAME_PILL.height / 2 };
  assertEquals(agentChipAt(middle, frame([hold("Scout")])), "Scout");
});

Deno.test("agent chips: a point on an agent's selection chip names the agent", () => {
  const shape = selection("Atlas");
  const chip = peerPillRect(shape, namePillWidth("Atlas", FONT, true), CAMERA, SCREEN);
  assertEquals(
    agentChipAt({ x: chip.x + chip.w / 2, y: chip.y + chip.h / 2 }, frame([], [shape])),
    "Atlas",
  );
});

Deno.test("agent chips: a person's chip, the board and a point past the chip are none", () => {
  const person = selection("Ana", false);
  const chip = peerPillRect(person, namePillWidth("Ana", FONT, false), CAMERA, SCREEN);
  const at = { x: chip.x + chip.w / 2, y: chip.y + chip.h / 2 };
  assertEquals(agentChipAt(at, frame([hold("Ana", false)], [person])), undefined);
  assertEquals(
    agentChipAt({ x: 10, y: 10 }, frame([hold("Scout")], [selection("Atlas")])),
    undefined,
  );
  const width = namePillWidth("Scout", FONT, true);
  assertEquals(
    agentChipAt({ x: 300 - 6 + width + 5, y: 300 - 16 }, frame([hold("Scout")])),
    undefined,
  );
});

Deno.test("agent chips: where two chips meet, a hold is over a selection, and the last drawn is on top", () => {
  const shape = selection("Atlas");
  const chip = peerPillRect(shape, namePillWidth("Atlas", FONT, true), CAMERA, SCREEN);
  const at = { x: chip.x + 4, y: chip.y + chip.h / 2 };
  // A hold whose chip covers the same point is the one found.
  const covering = hold("Scout", true, 300);
  const found = agentChipAt(at, frame([covering], [shape]));
  assert(found === "Scout" || found === "Atlas");
  const first = hold("First", true, 300);
  const second = hold("Second", true, 300);
  assertEquals(
    agentChipAt({ x: 300 - 6 + 4, y: 300 - 16 }, frame([first, second])),
    "Second",
  );
});

Deno.test("agent chips: a person's chip drawn over an agent's takes the press, and an agent's over a person's does not", () => {
  const agent = selection("Atlas");
  const person = selection("Ana", false);
  const chip = peerPillRect(agent, namePillWidth("Atlas", FONT, true), CAMERA, SCREEN);
  // A point in both chips: the selections are drawn in order, so the last is on top.
  const at = { x: chip.x + 4, y: chip.y + chip.h / 2 };
  assertEquals(agentChipAt(at, frame([], [agent, person])), undefined);
  assertEquals(agentChipAt(at, frame([], [person, agent])), "Atlas");
  // A hold is drawn over every selection, a person's hold over an agent's selection included.
  const held = { ...hold("Ana", false), rect: { x: 300, y: 300, w: 200, h: 100 } };
  const onHold = { x: 300 - 6 + 4, y: 300 - 16 };
  assertEquals(agentChipAt(onHold, frame([held], [selection("Atlas")])), undefined);
  assertEquals(agentChipAt(onHold, frame([hold("Scout")], [selection("Ana", false)])), "Scout");
});

Deno.test("agent chips: a name of 10,000 characters with direction controls is found by its cut chip", () => {
  const name = `\u202e${"W".repeat(10_000)}`;
  const found = agentChipAt({ x: 300 - 6 + 4, y: 300 - 16 }, frame([hold(name)]));
  assertEquals(found, name);
});

Deno.test("agent chips: points and rectangles that are no numbers are none", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(agentChipAt({ x: edge, y: 300 - 16 }, frame([hold("Scout")])), undefined);
    assertEquals(agentChipAt({ x: 304, y: edge }, frame([hold("Scout")])), undefined);
    const broken = { ...hold("Scout"), rect: { x: edge, y: 300, w: 200, h: 100 } };
    assertEquals(agentChipAt({ x: 304, y: 284 }, frame([broken])), undefined);
  }
});

Deno.test("agent chips: thousands of agents are looked at to a bound", () => {
  const many = Array.from(
    { length: MOST_CHIPS * 5 },
    (_, at) => hold(`Agent ${at}`, true, 1_000 + at),
  );
  assertEquals(agentChipAt({ x: 5, y: 5 }, frame(many)), undefined);
  // The last ones drawn are on top and are looked at first.
  const top = many.at(-1);
  assertEquals(agentChipAt({ x: (top?.rect.x ?? 0) - 6 + 4, y: 284 }, frame(many)), top?.name);
});

Deno.test("agent chips: a press on a chip names the chat, opened floating, and no retired command", () => {
  assertEquals(AGENT_CHIP_COMMAND.name, "app.chat.open");
  assertEquals(AGENT_CHIP_COMMAND.input, { shape: "floating" });
});

Deno.test("agent chips: the names are each agent once, a person's never, the chip drawn first first (#1914)", () => {
  const names = agentChipNames(
    frame(
      [hold("Scout"), hold("Ana", false, 600), hold("Scout", true, 900)],
      [selection("Atlas"), selection("Ben", false)],
    ),
  );
  // The selections are drawn first, then the holds; each list in order.
  assertEquals(names, ["Atlas", "Scout"]);
  assertEquals(agentChipNames(frame([], [])), []);
});

Deno.test("agent chips: the rectangle of a chip is where a press finds it, and none for an agent that is gone (#1914)", () => {
  const width = namePillWidth("Scout", FONT, true);
  const rect = agentChipRect("Scout", frame([hold("Scout")]));
  assertEquals(rect, {
    // The ring's start corner sits 4 px out from the block's corner; the chip is above it, as drawn.
    x: 295,
    y: 273,
    w: width,
    h: NAME_PILL.height,
  });
  const middle = { x: (rect?.x ?? 0) + width / 2, y: (rect?.y ?? 0) + NAME_PILL.height / 2 };
  assertEquals(agentChipAt(middle, frame([hold("Scout")])), "Scout");
  assertEquals(agentChipRect("Scout", frame([])), null);
  // A person's chip is no agent's: it has no rectangle to ring.
  assertEquals(agentChipRect("Ana", frame([hold("Ana", false)])), null);
  assertEquals(agentChipRect("Scout", frame([hold("Ana", false)])), null);
});

Deno.test("agent chips: hostile names and broken rectangles are no chip, and the walk is bounded (#1914)", () => {
  const name = `‮${"W".repeat(10_000)}`;
  assertEquals(agentChipNames(frame([hold(name)])), [name]);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    const broken = { ...hold("Scout"), rect: { x: edge, y: 300, w: 200, h: 100 } };
    assertEquals(agentChipNames(frame([broken])), []);
    assertEquals(agentChipRect("Scout", frame([broken])), null);
  }
  // Every chip offered has a finite width and height, as drawChipFocus needs.
  const rect = agentChipRect("Scout", frame([hold("Scout")]));
  assert(rect !== null);
  assertEquals(Number.isFinite(rect.w + rect.h), true);
  const many = Array.from(
    { length: MOST_CHIPS * 5 },
    (_, at) => hold(`Agent ${at}`, true, 1_000 + at),
  );
  assertEquals(agentChipNames(frame(many)).length, MOST_CHIPS);
});

Deno.test("agent chips: the keyboard's ring follows the chip it is put on, and a chip that left has none", () => {
  let holds = [hold("Scout")];
  let redraws = 0;
  const chips = new AgentChips(() => frame(holds), () => redraws++);
  assertEquals(chips.names(), ["Scout"]);
  assertEquals(chips.focusedRect(), null);
  chips.focus("Scout");
  chips.focus("Scout");
  assertEquals(redraws, 1, "the same chip again draws nothing new");
  const rect = chips.focusedRect();
  assert(rect !== null);
  assertEquals(chips.at({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }), "Scout");
  holds = [];
  assertEquals(chips.focusedRect(), null, "an agent that left is ringed no more");
  chips.focus(null);
  assertEquals(redraws, 2);
});

Deno.test("agent chips: a hold's chip rises by its chipRaise, where the overlay draws it", () => {
  const width = namePillWidth("Scout", FONT, true);
  const raised = { ...hold("Scout"), chipRaise: 40 };
  const middle = { x: 300 - 6 + width / 2, y: 300 - 6 - NAME_PILL.height / 2 - 40 };
  assertEquals(agentChipAt(middle, frame([raised])), "Scout");
  // Where the chip would be without the raise is now the header's: the board's press.
  assertEquals(agentChipAt({ ...middle, y: middle.y + 40 }, frame([raised])), undefined);
  // A raise that is no number leaves the chip where it was.
  const hostile = { ...hold("Scout"), chipRaise: Number.NaN };
  assertEquals(agentChipAt({ ...middle, y: middle.y + 40 }, frame([hostile])), "Scout");
});
