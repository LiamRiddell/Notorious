/**
 * @module
 * The boards whose edits wait for a plugin update, listed under the vault's health in Settings (#3566,
 * ADR-0319): each by name with calm words saying the work is safe. Stories: two held boards, nothing
 * held, and boards with hostile names, which are drawn as text. Each runs in light and dark like every
 * story (storybook/scripts/interactionTests.ts). Story files import the harness, the kit and the
 * surface under test (tools/boundaries.ts, ADR-0020).
 */
import type { ReactNode } from "react";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { TreeEntry } from "../src/types.ts";
import { HealthList } from "../src/vaultHealth.tsx";

/**
 * What a story is given: the boards the tree names and the document ids the core says are held.
 */
interface HeldRowArgs {
  readonly names: readonly string[];
  readonly held: readonly number[];
}

/**
 * A board entry named `name`, whose document id is made from its place.
 */
function boardAt(index: number, name: string): TreeEntry {
  return {
    id: `${index + 1}@1`,
    kind: "board",
    name,
    parent: null,
    index,
    documentId: `01JB8Q0000000000000000${String(index).padStart(4, "0")}`,
  };
}

const meta: StoryMeta<HeldRowArgs> = {
  title: "App/Held boards in vault health",
  render: (args): ReactNode => {
    const entries = args.names.map((name, index) => boardAt(index, name));
    return (
      <div className="p-6" data-held-health="">
        <HealthList
          health={{ saveProblem: null, diskFull: false, skipped: [], reach: "ok" }}
          vault="My vault"
          held={{
            ids: args.held.flatMap((index) => entries[index]?.documentId ?? []),
            entries,
          }}
        />
      </div>
    );
  },
  args: { names: ["Trip to Japan", "Packing list", "Budget"], held: [0, 2] },
};

export default meta;

/**
 * The page's text once the health list has drawn.
 */
async function pageText(): Promise<string> {
  const root = () => document.querySelector("[data-held-health]");
  for (let tries = 0; tries < 40 && !(root()?.textContent ?? "").includes("Your work"); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return root()?.textContent ?? "";
}

/**
 * Two of three boards are held: each is named, and the third is not.
 */
export const TwoHeld: Story<HeldRowArgs> = {
  name: "Two boards wait for the update",
  play: async () => {
    const text = await pageText();
    expectTrue(text.includes("Trip to Japan"), "the first held board is named");
    expectTrue(text.includes("Budget"), "the second held board is named");
    expectTrue(!text.includes("Packing list"), "a board that is not held is not listed");
  },
};

/**
 * Nothing is held: no section, only the skipped files line.
 */
export const NoneHeld: Story<HeldRowArgs> = {
  name: "No board is held",
  args: { held: [] },
  play: async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const text = document.querySelector("[data-held-health]")?.textContent ?? "";
    expectTrue(!text.includes("Trip to Japan"), "no board is listed");
  },
};

/**
 * Names that look like markup, or run on without a break for 200 characters, are drawn as text and
 * wrap inside the row: the whole name stays readable.
 */
export const HostileNames: Story<HeldRowArgs> = {
  name: "Hostile board names",
  args: {
    names: ["<img src=x onerror=alert(1)>", "A".repeat(200)],
    held: [0, 1],
  },
  play: async () => {
    const text = await pageText();
    expectTrue(text.includes("<img src=x"), "the markup-shaped name is text");
    expectTrue(text.includes("A".repeat(200)), "the whole unbroken name is kept");
    expectTrue(
      document.querySelector("[data-held-health] img") === null,
      "no element is made from a name",
    );
  },
};

/**
 * A long name with spaces wraps at its words.
 */
export const LongName: Story<HeldRowArgs> = {
  name: "A long board name with spaces",
  args: {
    names: ["Quarterly planning notes for the whole travel team ".repeat(3).trim()],
    held: [0],
  },
  play: async () => {
    const text = await pageText();
    expectTrue(text.includes("Quarterly planning notes"), "the long name is shown");
  },
};
