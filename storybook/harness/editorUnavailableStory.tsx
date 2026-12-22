/// <reference lib="dom" />
/**
 * @module
 * The notice an edit shows when its editor could not load (ADR-0167): the app's own
 * `EditorUnavailable` over a stand-in card, as the lazy editor draws it when the second script
 * that carries CodeMirror was refused. Try again is counted in EDITOR_RETRIES for the play to read.
 */
import type { ReactNode } from "react";
import { EditorUnavailable } from "../../packages/app/src/blocks/shared/lazyEditor.tsx";

/**
 * How many times Try again was pressed.
 */
export const EDITOR_RETRIES = { count: 0 };

/**
 * The editor-unavailable story: a read-only note card with the notice under it.
 */
export function EditorUnavailableStory(): ReactNode {
  return (
    <div className="bg-background p-8" style={{ minHeight: 320 }}>
      <EditorUnavailable
        card={
          <div
            data-story-card=""
            className="rounded-[var(--radius-xl)] border border-border bg-card p-3 text-body"
            style={{ width: 280, height: 120 }}
          >
            2 * 640 = 1280
          </div>
        }
        retry={() => {
          EDITOR_RETRIES.count += 1;
        }}
      />
    </div>
  );
}
