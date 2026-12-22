/**
 * @module
 * The agent address's Copy (#1198), as onboarding step 4 and Settings, Agents show it: Copy
 * reads Copied only once the clipboard took the address, a refused copy says what to do under
 * it, and a copy the clipboard has not answered yet still reads Copy. Each story presses Copy
 * on a clipboard of its own; every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { ClipboardWriter } from "../src/clipboardText.ts";
import { AgentAddress } from "../src/onboarding.tsx";

/**
 * Which clipboard the story's Copy writes to.
 */
type Clipboard = "resolving" | "refusing" | "pending";

/**
 * What an agent address story is given.
 */
interface AgentAddressArgs {
  readonly clipboard: Clipboard;
}

/**
 * The clipboards the stories copy into: one that takes the text, one that refuses it as a
 * webview denying access does, and one that never answers.
 */
const CLIPBOARDS: Readonly<Record<Clipboard, ClipboardWriter>> = {
  resolving: { writeText: () => Promise.resolve() },
  refusing: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) },
  pending: { writeText: () => new Promise<void>(() => {}) },
};

/**
 * The agent address in a column as wide as Settings', with the story's clipboard.
 */
const meta: StoryMeta<AgentAddressArgs> = {
  title: "App/Agent address",
  render: (args) => (
    <div className="max-w-xl p-6">
      <AgentAddress endpoint="http://127.0.0.1:47321/mcp" clipboard={CLIPBOARDS[args.clipboard]} />
    </div>
  ),
  args: { clipboard: "resolving" },
};

export default meta;

/**
 * Waits for the address's Copy button (its messages load first) and presses it, then waits a
 * moment for the clipboard's answer; answers the page's text after.
 */
async function pressCopy(context: PlayContext<AgentAddressArgs>): Promise<string> {
  const find = () => context.canvasElement.querySelector<HTMLElement>(".nui-copy-field__button");
  for (let tries = 0; tries < 20 && find() === null; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const button = find();
  expectTrue(button !== null, "the address has a Copy button");
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  return context.canvasElement.textContent ?? "";
}

/**
 * The clipboard took the address: Copy reads Copied, with no refusal.
 */
export const CopyTaken: Story<AgentAddressArgs> = {
  name: "Copy, the clipboard took it",
  args: { clipboard: "resolving" },
  play: async (context) => {
    const text = await pressCopy(context);
    expectTrue(text.includes("Copied"), "Copy reads Copied");
    expectTrue(!text.includes("Couldn't copy"), "no refusal");
  },
};

/**
 * The clipboard refused: Copy still reads Copy, a refusal says what to do, and the address
 * stays on screen to select.
 */
export const CopyRefused: Story<AgentAddressArgs> = {
  name: "Copy, the clipboard refused",
  args: { clipboard: "refusing" },
  play: async (context) => {
    const text = await pressCopy(context);
    expectTrue(!text.includes("Copied"), "a refused copy never reads Copied");
    expectTrue(
      text.includes("Couldn't copy. Select the address and press Ctrl+C."),
      "the refusal says what to do",
    );
    expectTrue(text.includes("http://127.0.0.1:47321/mcp"), "the address stays to select");
  },
};

/**
 * The clipboard has not answered: Copy reads Copy until it does.
 */
export const CopyPending: Story<AgentAddressArgs> = {
  name: "Copy, the clipboard has not answered",
  args: { clipboard: "pending" },
  play: async (context) => {
    const text = await pressCopy(context);
    expectTrue(!text.includes("Copied"), "no Copied before the clipboard answers");
    expectTrue(!text.includes("Couldn't copy"), "no refusal either");
  },
};
