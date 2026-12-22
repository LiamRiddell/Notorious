/**
 * @module
 * The board's toast in the page's toast layer, in both themes (#1697), for the measure of where it
 * floats. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { ToastStory } from "../../../storybook/harness/toastStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The toast layer with one toast.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Toast layer",
  render: () => <ToastStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * One toast at the window's foot.
 */
export const OneToast: Story<Record<string, never>> = {
  name: "One toast",
};
