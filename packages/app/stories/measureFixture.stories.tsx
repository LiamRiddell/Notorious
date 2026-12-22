/**
 * @module
 * The measurement harness's fixture (fiveStars 05), in both themes: an island and a control drawn
 * from kit tokens whose values are known, which the harness measures against
 * `storybook/measure/targets/fixture.json`. Its play runs the harness's page reading on the story
 * and fails unless every row passes, and a second story checks a wrong target fails, so the
 * harness is tested on a page as well as in Deno. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  fixtureFailsAWrongTarget,
  fixtureMeasuresAsKnown,
  MeasureFixture,
} from "../../../storybook/harness/measurePlays.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The fixture alone on the page.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Measure/Fixture",
  render: () => <MeasureFixture />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every row of the fixture's table passes.
 */
export const Known: Story<Record<string, never>> = {
  name: "Known values",
  play: fixtureMeasuresAsKnown,
};

/**
 * A table that expects other values fails each of those rows, with the value measured.
 */
export const WrongTarget: Story<Record<string, never>> = {
  name: "Wrong target fails",
  play: fixtureFailsAWrongTarget,
};
