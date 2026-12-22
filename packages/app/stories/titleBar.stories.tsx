/**
 * @module
 * The title bar's design checks (design specification 4.1, #1720), in both themes, on the app's
 * own bar with the window frame drawn custom so the caption buttons are there: at rest, every
 * control hovered, held and with the keyboard on it (its ring whole and unclipped), the mark
 * holding its fill with no tooltip while its panel is open and Escape giving the keyboard back to
 * it, the inactive window, a maximized window whose bar is shorter by the frame Windows keeps
 * above the page, and the caption buttons of a window that cannot be resized.
 */
import { Nui } from "@notorious/ui/kit";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  type BarState,
  controlInState,
  disabledMaximizeTakesNoFill,
  escapeReturnsToTheMark,
  everyControlShowsTheOuterRing,
  everyControlTakesItsHoverFill,
  everyControlTakesItsPressedFill,
  inactiveWindowDimsTheBar,
  noTooltipOverTheOpenPanel,
  titleBarReady,
} from "../../../storybook/harness/titleBarPlays.ts";
import { DocumentTooltips } from "../src/documentTooltips.tsx";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { AppTitleBar } from "../src/titleBar.tsx";
import type { AppSnapshot } from "../src/types.ts";

/**
 * What a story shows.
 */
interface TitleBarArgs {
  /**
   * Another window is in front.
   */
  readonly inactive: boolean;
  /**
   * The window is maximized: the shell reports `frameTop` device pixels of frame above the page,
   * which the bar gives up, and the caption buttons draw Restore.
   */
  readonly maximized?: boolean;
  /**
   * The caption buttons of a window that cannot be resized, on their own (the kit's disabled
   * Maximize; no window of the app is fixed size today).
   */
  readonly fixedSize?: boolean;
}

/**
 * The device pixels of frame the shell reports above the page of a maximized window
 * (`win32Frame.test.ts`).
 */
const MAXIMIZED_FRAME_TOP = 7;

/**
 * The shell's binding for the window, answering that the page draws the frame, so the bar draws
 * the caption buttons, whether this window is the active one and how far it is maximized.
 */
function installWindowBinding(args: TitleBarArgs): void {
  const answer = {
    chrome: "custom",
    maximized: args.maximized === true,
    active: !args.inactive,
    frameTop: args.maximized === true ? MAXIMIZED_FRAME_TOP : 0,
  };
  Reflect.set(globalThis, "bindings", { notoriousWindow: () => Promise.resolve(answer) });
}

/**
 * Gives the stores a small vault, so the panel the mark opens has rows to draw, and gives them
 * back empty when the story ends, so no other story inherits it.
 */
function useStoryVault(): void {
  useLayoutEffect(() => {
    const app: AppSnapshot = {
      vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
      entries: [
        {
          id: "1@1",
          kind: "project",
          name: "Japan trip 2027",
          parent: null,
          index: 0,
          documentId: null,
        },
        {
          id: "2@1",
          kind: "board",
          name: "Trip budget",
          parent: "1@1",
          index: 0,
          documentId: "doc-2",
        },
      ],
      recent: [],
      defaultLocation: "C:\\Vaults",
      person: "Sam",
      preferences: { launch: "last", theme: "system", language: "auto" },
      agentEndpoint: null,
      version: "0.3.0",
    };
    useAppStore.getState().setApp(app);
    useNavStore.setState({ recent: [] });
    return () => {
      useAppStore.getState().setApp(null);
      useNavStore.setState({ recent: [] });
    };
  }, []);
}

/**
 * The caption buttons of a window that cannot be resized: Maximize drawn disabled, as Windows does.
 */
function FixedSizeCaptions(): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ height: 360 }}>
      <div className="flex justify-end" style={{ height: "var(--topbar-height)" }}>
        <Nui.CaptionButtons platform="windows" glyphs="system" maximizable={false} />
      </div>
    </div>
  );
}

/**
 * The window as the app lays it out: the bar over a board's ground, the mark opening the panel
 * over it, and the page's one tooltip. The shell's answer is installed as the bar first reads it
 * and taken away with the story.
 */
function WindowWithBar(args: TitleBarArgs): ReactNode {
  const [open, setOpen] = useState(false);
  useMemo(() => installWindowBinding(args), [args.inactive, args.maximized]);
  useStoryVault();
  useEffect(() => () => void Reflect.deleteProperty(globalThis, "bindings"), []);
  return (
    <div className="nui-app nui-root" style={{ height: 360, position: "relative" }}>
      <DocumentTooltips />
      <AppTitleBar
        key={`${args.inactive}-${args.maximized}`}
        vault
        navigationOpen={open}
        actions={{ toggleNavigation: () => setOpen((now) => !now), search: () => {} }}
      />
      {open
        ? (
          <div className="nui-dock" data-mode="overlay" style={{ height: "100%" }}>
            <div className="nui-dock__slot" data-flow={false}>
              <NavigationPanel
                mode="overlay"
                onClose={() => setOpen(false)}
                onMainMenu={() => {}}
                onBoardMenu={() => {}}
              />
            </div>
          </div>
        )
        : null}
    </div>
  );
}

/**
 * The part a story draws: the caption buttons alone, or the bar in its window.
 */
function TitleBarWindow(args: TitleBarArgs): ReactNode {
  return args.fixedSize === true ? <FixedSizeCaptions /> : <WindowWithBar {...args} />;
}

const meta: StoryMeta<TitleBarArgs> = {
  title: "App/Title bar",
  render: (args) => <TitleBarWindow {...args} />,
  args: { inactive: false },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * At rest: the mark, Search in the middle and the caption buttons, on the ground.
 */
export const AtRest: Story<TitleBarArgs> = {
  name: "At rest",
  play: titleBarReady,
};

/**
 * The keyboard on each control draws the one ring, whole and unclipped.
 */
export const OuterRing: Story<TitleBarArgs> = {
  name: "Every control shows the outer ring",
  play: everyControlShowsTheOuterRing,
};

/**
 * Under the pointer each control takes its hover fill.
 */
export const Hover: Story<TitleBarArgs> = {
  name: "Every control takes its hover fill",
  play: everyControlTakesItsHoverFill,
};

/**
 * Holding each control shows its pressed fill.
 */
export const Pressed: Story<TitleBarArgs> = {
  name: "Every control takes its pressed fill",
  play: everyControlTakesItsPressedFill,
};

/**
 * Holding each control with motion reduced keeps the pressed fill.
 */
export const PressedReducedMotion: Story<TitleBarArgs> = {
  name: "Pressed, reduced motion",
  play: () => withReducedMotion(everyControlTakesItsPressedFill),
};

/**
 * The panel the mark opens: the mark holds its fill and shows no tooltip while it is open.
 */
export const OpenPanel: Story<TitleBarArgs> = {
  name: "The open mark shows no tooltip",
  play: noTooltipOverTheOpenPanel,
};

/**
 * Escape in the open panel gives the keyboard back to the mark.
 */
export const EscapeToTheMark: Story<TitleBarArgs> = {
  name: "Escape returns to the mark",
  play: escapeReturnsToTheMark,
};

/**
 * Another window in front: the bar steps down to the inactive foreground, Search included.
 * WCAG exempts an inactive component from its contrast minimum, and the kit chose 3:1 for the
 * step on purpose, so the check of color contrast stands aside for this one story.
 */
export const Inactive: Story<TitleBarArgs> = {
  name: "Inactive window",
  args: { inactive: true },
  parameters: { a11y: { config: { rules: [{ id: "color-contrast", enabled: false }] } } },
  play: inactiveWindowDimsTheBar,
};

/**
 * The caption buttons of a window that cannot be resized: Maximize disabled, with no hover or held
 * fill. Windows draws a disabled Maximize in its dimmed glyph and nothing else, and no window of
 * the app is fixed size yet, so this is the kit's part alone (ADR-0516).
 */
export const FixedSize: Story<TitleBarArgs> = {
  name: "Maximize disabled",
  args: { fixedSize: true },
  play: disabledMaximizeTakesNoFill,
};

/**
 * A maximized window: the shell reports 7 device pixels of frame above the page, the bar is that
 * much shorter, and every control's ring is still whole because the mark and Search give it its
 * room.
 */
export const MaximizedRing: Story<TitleBarArgs> = {
  name: "Maximized, every control shows the outer ring",
  args: { maximized: true },
  play: everyControlShowsTheOuterRing,
};

/**
 * A maximized window with the keyboard on the mark.
 */
export const MaximizedMarkFocus: Story<TitleBarArgs> = {
  name: "Maximized, the mark focus",
  args: { maximized: true },
  play: () => controlInState("the mark", "focus"),
};

/**
 * One control in one state, left so for its picture.
 */
function inState(control: string, state: BarState, name: string): Story<TitleBarArgs> {
  return { name, play: () => controlInState(control, state) };
}

/**
 * The mark under the pointer.
 */
export const MarkHover = inState("the mark", "hover", "The mark, hover");
/**
 * The mark held.
 */
export const MarkPressed = inState("the mark", "pressed", "The mark, pressed");
/**
 * The keyboard on the mark, its tooltip beside it.
 */
export const MarkFocus = inState("the mark", "focus", "The mark, focus");
/**
 * Search under the pointer.
 */
export const SearchHover = inState("Search", "hover", "Search, hover");
/**
 * Search held.
 */
export const SearchPressed = inState("Search", "pressed", "Search, pressed");
/**
 * The keyboard on Search, its tooltip under it.
 */
export const SearchFocus = inState("Search", "focus", "Search, focus");
/**
 * Minimize under the pointer.
 */
export const MinimizeHover = inState("Minimize", "hover", "Minimize, hover");
/**
 * Minimize held.
 */
export const MinimizePressed = inState("Minimize", "pressed", "Minimize, pressed");
/**
 * The keyboard on Minimize, its ring inside the button.
 */
export const MinimizeFocus = inState("Minimize", "focus", "Minimize, focus");
/**
 * Maximize under the pointer.
 */
export const MaximizeHover = inState("Maximize", "hover", "Maximize, hover");
/**
 * Maximize held.
 */
export const MaximizePressed = inState("Maximize", "pressed", "Maximize, pressed");
/**
 * The keyboard on Maximize, its ring inside the button.
 */
export const MaximizeFocus = inState("Maximize", "focus", "Maximize, focus");
/**
 * Close under the pointer, in Windows' red.
 */
export const CloseHover = inState("Close", "hover", "Close, hover");
/**
 * Close held, a step deeper than its hover.
 */
export const ClosePressed = inState("Close", "pressed", "Close, pressed");
/**
 * The keyboard on Close, its ring inside the button.
 */
export const CloseFocus = inState("Close", "focus", "Close, focus");
/**
 * The keyboard on Close with the pointer over it: the ring on the red fill.
 */
export const CloseFocusHover = inState("Close", "focus-hover", "Close, focus and hover");
