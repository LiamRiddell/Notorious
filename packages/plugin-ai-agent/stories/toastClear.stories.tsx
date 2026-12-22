/**
 * @module
 * The chat's raise of the toast stack, on the real page (#3169), in both themes: written on the
 * stack, also on one made again after the page was reset, never on the root, and gone with the
 * observer once released. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  type ToastClearArgs,
  toastClearFollowsTheStack,
  ToastClearStory,
} from "../../../storybook/harness/toastClearStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ToastClearArgs> = {
  title: "App/Agent chat toast raise",
  render: (args) => <ToastClearStory {...args} />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

export const ToastClear: Story<ToastClearArgs> = {
  name: "The toast raise is written on the toast stack",
  play: toastClearFollowsTheStack,
};
