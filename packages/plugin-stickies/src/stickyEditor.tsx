/**
 * @module
 * Editing a sticky where it sits, as the reference whiteboard does: the caret goes inside the kit's
 * Sticky itself, in its own type, inset and tone (tone.ts), with no extra box, border or Done
 * button, and the board's own 1 px selection line round it, never the kit's selected edge
 * (ADR-0418). A sticky whose title was set (by an agent or an import) shows it as a bold first
 * line, edited as its own one line field: Enter at its end goes to the text, and Backspace at the
 * start of empty text comes back. A sticky without one shows only its text, as in the reference
 * whiteboard. The sticky keeps its size while it is typed into, and its text is fitted again on
 * every keystroke (#106), with the same `stickyFit` its card and the canvas draw with, so the size
 * seen while editing is the size drawn after. Text too long for the sticky scrolls inside it rather
 * than being clipped. Tab, Shift+Tab and Ctrl or Cmd with D in either field end the edit and make
 * the next sticky to the right or below, open for typing (#205).
 */
import { memo, type ReactNode, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { EditorView } from "@notorious/app/noteEditor";
import { TextField } from "@notorious/app/fieldEditor";
import { Nui } from "@notorious/ui/kit";
import {
  type BlockEditorProps,
  bodyField,
  cardStyle,
  type FieldBehavior,
  TagChips,
  titleField,
  useFontsVersion,
} from "@notorious/app/plugin";
import { STICKY, STICKY_TEXT } from "./stickyDefinition.ts";
import {
  fittedSticky,
  stickyAuthorBoxStyle,
  stickyBoxStyle,
  stickyTagLift,
  stickyTextHeight,
  stickyTextStyle,
} from "./stickyFittedText.ts";
import { StickyAuthorLine } from "./stickyAuthorLine.tsx";
import { stickyPaperStyle, StickyToneContext } from "./stickyTone.ts";
import { translate } from "./stickyWords.ts";

/**
 * The sticky's bold first line, which wraps inside the sticky as its text does.
 */
const TITLE = titleField(() => translate("sticky.titleLabel"), () => translate("sticky.titleTip"), {
  wraps: true,
  tab: "next",
});

/**
 * The sticky's text when it has no title.
 */
const TEXT = bodyField(() => translate("sticky.textLabel"), "", {
  slash: true,
  tab: "next",
  marks: STICKY_TEXT.marks,
});

/**
 * The sticky's text under a title: Backspace at its start, when it is empty, goes back.
 */
const TEXT_UNDER_TITLE = bodyField(() => translate("sticky.textLabel"), "", {
  slash: true,
  backToPrevious: true,
  tab: "next",
  marks: STICKY_TEXT.marks,
});

/**
 * The sticky's fields as its editor hands them to their views: its title, its text alone and its
 * text under a title. Tab in each makes the next sticky (#205).
 */
export function stickyFieldBehaviors(): readonly FieldBehavior[] {
  return [TITLE, TEXT, TEXT_UNDER_TITLE];
}

/**
 * What an edit's fit is worked out from: the sticky's size and style, and its title and text as
 * typed so far.
 */
interface LiveSticky {
  block: BlockEditorProps["block"];
  title: string;
  text: string;
}

/**
 * The text box's CSS for the sticky as typed so far, written straight onto the box, so a
 * keystroke refits without drawing the editor again.
 */
function refit(box: HTMLElement | null, live: LiveSticky): void {
  if (box === null) return;
  const fit = fittedSticky({ ...live.block, title: live.title, text: live.text });
  const css = stickyTextStyle(fit, stickyTextHeight(live.block), true);
  box.style.fontSize = String(css.fontSize ?? "");
  // A keystroke that makes the text fit or stop fitting hides or shows the thin bar (#1814).
  box.style.scrollbarWidth = String(css.scrollbarWidth ?? "");
  box.dataset["fontSize"] = String(fit.fontSize);
  box.dataset["fit"] = fit.fits ? "fits" : "clipped";
}

/**
 * A sticky being edited where it sits on the board.
 */
export const StickyEditor = memo(
  function StickyEditor(props: BlockEditorProps): ReactNode {
    const { block, link, session } = props;
    const tone = useContext(StickyToneContext);
    // Whether the title shows is fixed when the edit opens, so emptying it never moves the caret.
    const titled = (session.opened.title ?? "").trim() !== "" || session.field === "title";
    const box = useRef<HTMLDivElement>(null);
    // Fitted again when a font loads (#613).
    const fonts = useFontsVersion();
    const live = useRef<LiveSticky | null>(null);
    live.current ??= {
      block,
      title: titled ? link.initial("title") : "",
      text: link.initial("text"),
    };
    live.current.block = block;
    // Each field tells the fit what it holds after every change, read once when it mounts.
    const listeners = useMemo(() => ({
      title: EditorView.updateListener.of((update) => {
        if (!update.docChanged || live.current === null) return;
        live.current.title = update.state.doc.toString();
        refit(box.current, live.current);
      }),
      text: EditorView.updateListener.of((update) => {
        if (!update.docChanged || live.current === null) return;
        live.current.text = update.state.doc.toString();
        refit(box.current, live.current);
      }),
    }), []);
    const fit = fittedSticky({ ...block, title: live.current.title, text: live.current.text });
    const css = cardStyle(STICKY, block.style);
    useLayoutEffect(() => {
      if (live.current !== null) refit(box.current, live.current);
    }, [block.w, block.h, block.style, block.chips, fonts]);
    return (
      <Nui.Sticky
        width={block.w}
        tone={tone}
        style={{
          ...stickyPaperStyle(css, block.style),
          ...stickyBoxStyle(block),
          ...stickyAuthorBoxStyle(block),
        }}
        // Editing keeps the board's 1 px selection line, as the reference whiteboard does
        // (ADR-0418): the kit's selected edge and halo would draw a second, heavier line round the
        // sticky.
        handles={false}
      >
        <div
          ref={box}
          className="nui-sticky__fit flex min-w-0 flex-col"
          data-sticky-text=""
          data-font-size={fit.fontSize}
          data-fit={fit.fits ? "fits" : "clipped"}
          style={{
            ...stickyTextStyle(fit, stickyTextHeight(block), true),
            fontFamily: css.fontFamily,
          }}
        >
          {titled
            ? (
              <TextField
                link={link}
                field="title"
                behavior={TITLE}
                extensions={listeners.title}
                className="font-semibold"
              />
            )
            : null}
          <TextField
            link={link}
            field="text"
            behavior={titled ? TEXT_UNDER_TITLE : TEXT}
            extensions={listeners.text}
          />
        </div>
        <TagChips chips={block.chips} lift={stickyTagLift(block)} />
        <StickyAuthorLine block={block} />
      </Nui.Sticky>
    );
  },
  (previous, next) =>
    previous.block.w === next.block.w && previous.block.h === next.block.h &&
    previous.block.style === next.block.style && previous.link === next.link &&
    previous.block.chips === next.block.chips &&
    previous.block.author?.kind === next.block.author?.kind &&
    previous.block.author?.name === next.block.author?.name,
);
