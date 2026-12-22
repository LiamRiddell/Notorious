/**
 * @module
 * The built-in templates on a board (#1008, ADR-0242): Brainstorm, Retrospective, Kanban,
 * Flowchart starter and Mind map starter placed side by side, as Place puts each down. Every story
 * runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { everyBuiltInTemplateShows } from "../../../storybook/harness/templatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Every built-in template on one board at 10%, so all of them are in view.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Built-in templates",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "built-in-templates", count: 0, zoom: 0.1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The five built-in templates, each whole.
 */
export const EveryBuiltIn: Story<BoardStoryArgs> = {
  name: "Every built-in template",
  play: everyBuiltInTemplateShows,
};
