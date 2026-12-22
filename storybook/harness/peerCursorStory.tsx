/// <reference lib="dom" />
/**
 * @module
 * Collaborators' cursors as a gallery (#147, ADR-0144): one cursor in each of the theme's peer
 * colors, as a person, as an agent and idle, so both themes show every color's arrow and pill and
 * the text on it. The colors are read from the page's tokens, as the board reads them.
 */
import { pageContrast, pageSceneTheme, peerLabel } from "@notorious/canvas";
import type { ReactNode } from "react";
import { PeerCursor } from "../../packages/app/src/peerCursors.tsx";

/**
 * The names the gallery's cursors show, the last past the most a cursor shows.
 */
const NAMES = Object.freeze([
  "Ayo",
  "Mira Okafor",
  "Research agent",
  "Sam",
  "Lee",
  "A name longer than any cursor shows",
]);

/**
 * Each of the theme's peer colors as a person's, an agent's and an idle cursor.
 */
export function PeerCursorGallery(): ReactNode {
  const theme = pageSceneTheme(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token),
    pageContrast(),
  );
  const rows = [
    { form: "person", agent: false, idle: false },
    { form: "agent", agent: true, idle: false },
    { form: "idle", agent: false, idle: true },
  ] as const;
  return (
    <div className="nui-canvas grid gap-10 p-10" data-cursor-gallery="">
      {rows.map((row) => (
        <div key={row.form} className="flex gap-24" data-cursor-row={row.form}>
          {theme.peers.map((color, index) => (
            <div
              key={color}
              className="group relative h-10 w-28"
              style={{ opacity: row.idle ? 0.4 : 1 }}
              {...(row.idle ? { "data-idle": "" } : {})}
            >
              <PeerCursor
                label={peerName(index)}
                agent={row.agent}
                color={color}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * The gallery's name for the cursor at `index`, cut as a cursor cuts it.
 */
function peerName(index: number): string {
  return peerLabel(NAMES[index % NAMES.length]);
}
