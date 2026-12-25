/**
 * @module
 * The line above one writer's changes (#4328): who, how many, and one action that undoes them all.
 * It is the kit's `ListRow`, not pressable itself, with the action always in sight. The action has
 * the states of a change row's Undo (`changeRow.tsx`). Every word, already translated, and the
 * handler are props.
 */
import { type ReactElement, useEffect, useId, useRef } from "react";
import { KIT } from "../kitLoaded.ts";
import {
  type ChangeUndo,
  type ChangeWriter,
  CUT_REASON,
  tipCutWords,
  undoOnRow,
  writerAvatar,
} from "./changeRow.tsx";

/**
 * What a writer line is given.
 */
export interface WriterLineProps {
  readonly writer: ChangeWriter;
  /**
   * How many changes, in words ("23 changes").
   */
  readonly count: string;
  /**
   * The action that undoes them all, or none.
   */
  readonly undoAll?: ChangeUndo | undefined;
}

/**
 * A line that says who made the changes under it and how many there are.
 */
export function WriterLine({ writer, count, undoAll }: WriterLineProps): ReactElement {
  const id = useId();
  const line = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLElement>(null);
  // On the name for the pointer, and on the line for the keyboard, which only reaches Undo all.
  const tip = () => {
    for (const target of [name.current, line.current]) {
      tipCutWords(target, [[name.current, writer.name]]);
    }
  };
  useEffect(tip, [writer.name]);
  return (
    <div ref={line} className="nui-writer-line" onPointerOver={tip} onFocus={tip}>
      <KIT.ListRow
        size="sm"
        media={writerAvatar(writer)}
        title={
          <bdi
            ref={name}
            id={`${id}-name`}
            className="nui-writer-line__name"
            data-clip-reason={CUT_REASON}
          >
            {writer.name}
          </bdi>
        }
        description={count}
        {...undoOnRow(undoAll, `${id}-name`, `${id}-why`)}
        reveal="always"
      />
    </div>
  );
}
