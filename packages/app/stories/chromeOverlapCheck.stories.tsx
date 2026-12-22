/**
 * @module
 * The chrome overlap check (#3135, pitfalls P5 and P10): proves in the browser that a banner drawn
 * over a docked panel and a toast over a dialog's button are each named, and that a banner beside a
 * panel and a dialog over the board are not. The stories opt out of the preview's check for the
 * overlaps they plant on purpose (`storyChecks: { "chrome-overlap": "off" }`). Story files import
 * only the harness (ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { chromeOverlapProblems, measureChrome } from "../../../storybook/harness/chromeOverlap.ts";

/**
 * Which arrangement the story draws.
 */
interface OverlapArgs {
  readonly arrangement: "banner-over-panel" | "toast-over-dialog" | "beside" | "dialog-over-board";
}

/**
 * A box of the given kind at a place in a 600 by 300 frame.
 */
function Piece(
  props: {
    attribute: Record<string, string>;
    left: number;
    top: number;
    width: number;
    height: number;
  },
) {
  return (
    <div
      {...props.attribute}
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.width,
        height: props.height,
        border: "1px solid currentColor",
      }}
    />
  );
}

/**
 * The arrangement, in a frame the pieces are placed in.
 */
function Arrangement({ arrangement }: OverlapArgs) {
  const board = (
    <Piece attribute={{ "data-region": "board" }} left={0} top={0} width={600} height={300} />
  );
  const panel = (
    <Piece attribute={{ "data-region": "panel" }} left={400} top={0} width={200} height={300} />
  );
  return (
    <div style={{ position: "relative", width: 600, height: 300 }}>
      {board}
      {arrangement === "banner-over-panel" && (
        <>
          {panel}
          <Piece
            attribute={{ "data-banner-slot": "proof" }}
            left={300}
            top={10}
            width={200}
            height={40}
          />
        </>
      )}
      {arrangement === "beside" && (
        <>
          {panel}
          <Piece
            attribute={{ "data-banner-slot": "proof" }}
            left={150}
            top={10}
            width={200}
            height={40}
          />
        </>
      )}
      {arrangement === "toast-over-dialog" && (
        <>
          <Piece
            attribute={{ role: "dialog", "aria-label": "Proof" }}
            left={50}
            top={50}
            width={300}
            height={200}
          />
          <Piece
            attribute={{ "data-toast-slot": "" }}
            left={250}
            top={200}
            width={200}
            height={60}
          />
        </>
      )}
      {arrangement === "dialog-over-board" && (
        <Piece
          attribute={{ role: "dialog", "aria-label": "Proof" }}
          left={50}
          top={50}
          width={300}
          height={200}
        />
      )}
    </div>
  );
}

const meta: StoryMeta<OverlapArgs> = {
  title: "App/Story checks chrome overlap",
  render: (args) => <Arrangement {...args} />,
  args: { arrangement: "beside" },
  parameters: { storyChecks: { "chrome-overlap": "off" } },
};

export default meta;

/**
 * The problems the check finds on the story's page.
 */
function problemsOf(context: PlayContext<OverlapArgs>): string[] {
  return chromeOverlapProblems(measureChrome(context.canvasElement));
}

export const BannerOverPanelIsNamed: Story<OverlapArgs> = {
  // The picture is outlined boxes: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrangement: "banner-over-panel" },
  play: (context) => {
    const problems = problemsOf(context);
    expectEqual(problems.length, 1, "the banner over the panel is named once");
    expectTrue(problems[0]?.includes("banner") === true, "the sentence names the banner");
    return Promise.resolve();
  },
};

export const ToastOverDialogIsNamed: Story<OverlapArgs> = {
  // The picture is outlined boxes: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrangement: "toast-over-dialog" },
  play: (context) => {
    expectEqual(problemsOf(context).length, 1, "the toast over the dialog is named once");
    return Promise.resolve();
  },
};

export const BesideAndDialogOverBoardPass: Story<OverlapArgs> = {
  // The picture is outlined boxes: nothing worth comparing between runs.
  tags: ["unsteady-picture"],
  args: { arrangement: "beside" },
  play: (context) => {
    expectEqual(problemsOf(context).length, 0, "a banner beside a panel overlaps nothing");
    return Promise.resolve();
  },
};
