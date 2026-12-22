/**
 * @module
 * The window layers (agent chat step 2, docs/features/agent-chat.md section 15) around each screen
 * with a vault: Board, Home and Settings, each with the layer absent (the plugin off, which draws
 * nothing and leaves the layout as it was), present and empty (draws nothing a person sees and
 * moves no pixel), present and holding the end strip (the screen lays out beside it), and a layer
 * that throws (caught by its own boundary, the screen under it still working). The title bar's
 * slot before Search is drawn with one button, four of six, at 600 pixels, in the mirrored
 * language and with a button that throws. Every story runs in both themes with the accessibility
 * check. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  aLayerThatThrowsGivesTheKeyboardBack,
  aLayerThatThrowsIsCaught,
  aTitleItemThatThrowsIsCaught,
  drawsNothing,
  drawsNothingAPersonSees,
  screenLaysOutBesideTheStrip,
  theRingIsUnchanged,
  titleItemsAreCapped,
  titleItemsSitBesideSearch,
  until,
} from "../../../storybook/harness/windowLayersPlays.ts";
import { expectEqual } from "../../../storybook/harness/assertions.ts";
import {
  type WindowLayersArgs,
  WindowLayersStory,
} from "../../../storybook/harness/windowLayersStory.tsx";

const meta: StoryMeta<WindowLayersArgs> = {
  title: "App/Window layers",
  render: (args) => <WindowLayersStory {...args} />,
  args: { screen: "home", layer: "absent" },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const HomeAbsent: Story<WindowLayersArgs> = {
  name: "Home, layer absent",
  play: drawsNothing,
};

export const HomeEmpty: Story<WindowLayersArgs> = {
  name: "Home, empty layer",
  args: { layer: "empty" },
  play: drawsNothingAPersonSees,
};

export const SettingsAbsent: Story<WindowLayersArgs> = {
  name: "Settings, layer absent",
  args: { screen: "settings" },
  play: drawsNothing,
};

export const SettingsEmpty: Story<WindowLayersArgs> = {
  name: "Settings, empty layer",
  args: { screen: "settings", layer: "empty" },
  play: async (context) => {
    await drawsNothingAPersonSees(context);
    const frame = context.canvasElement.querySelector("[data-window-layer]")?.getAttribute(
      "data-frame",
    );
    expectEqual(frame, "none", "a screen with no canvas publishes no frame");
  },
};

export const BoardAbsent: Story<WindowLayersArgs> = {
  name: "Board, layer absent",
  args: { screen: "board" },
  play: drawsNothing,
};

export const BoardEmpty: Story<WindowLayersArgs> = {
  name: "Board, empty layer",
  args: { screen: "board", layer: "empty" },
  play: async (context) => {
    await drawsNothingAPersonSees(context);
    const given = () =>
      context.canvasElement.querySelector("[data-window-layer]")?.getAttribute("data-frame");
    expectEqual(
      await until(() => given() !== "none"),
      true,
      "the board publishes its frame to the layer",
    );
  },
};

export const HomeDock: Story<WindowLayersArgs> = {
  name: "Home, layer holding the end strip",
  args: { layer: "dock" },
  play: async (context) => {
    await screenLaysOutBesideTheStrip(context);
    await theRingIsUnchanged(context);
  },
};

export const BoardDock: Story<WindowLayersArgs> = {
  name: "Board, layer holding the end strip",
  args: { screen: "board", layer: "dock" },
  play: screenLaysOutBesideTheStrip,
};

export const HomeThrows: Story<WindowLayersArgs> = {
  name: "Home, a layer that throws",
  args: { layer: "throws" },
  play: aLayerThatThrowsIsCaught,
};

export const BoardThrows: Story<WindowLayersArgs> = {
  name: "Board, a layer that throws",
  args: { screen: "board", layer: "throws" },
  play: aLayerThatThrowsIsCaught,
};

export const SettingsThrows: Story<WindowLayersArgs> = {
  name: "Settings, a layer that throws",
  args: { screen: "settings", layer: "throws" },
  play: aLayerThatThrowsIsCaught,
};

export const TryAgain: Story<WindowLayersArgs> = {
  name: "A layer that throws gives the keyboard back, and Try again redraws it",
  args: { screen: "board", layer: "flaky" },
  play: aLayerThatThrowsGivesTheKeyboardBack,
};

export const TitleItems: Story<WindowLayersArgs> = {
  name: "Board, a button before Search",
  args: { screen: "board", titleItems: "one" },
  play: titleItemsSitBesideSearch,
};

export const TitleItemsNarrow: Story<WindowLayersArgs> = {
  name: "Board, a button before Search at 600 pixels",
  args: { screen: "board", titleItems: "one", width: 600 },
  play: titleItemsSitBesideSearch,
};

export const TitleItemsMany: Story<WindowLayersArgs> = {
  name: "Board, six buttons asked for, four drawn",
  args: { screen: "board", titleItems: "many" },
  play: titleItemsAreCapped,
};

export const TitleItemThrows: Story<WindowLayersArgs> = {
  name: "Board, a button that throws",
  args: { screen: "board", titleItems: "throws" },
  play: aTitleItemThatThrowsIsCaught,
};
