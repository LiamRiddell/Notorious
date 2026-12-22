/**
 * @module
 * What a plugin asks the board's polite live region to say (#1907), such as the comment a key
 * stepped to. Each ask is numbered, so the same words said twice are heard twice; the board's
 * reader (boardReader.tsx) says them through its announcer. Kept apart from the board store,
 * which every pan reads.
 */
import { create } from "zustand";
import type { AnnounceKind } from "./boardAnnouncer.ts";

/**
 * The last words asked for, and how many asks there have been.
 */
export interface AnnouncementState {
  readonly announcement: {
    readonly text: string;
    readonly count: number;
    readonly kind: AnnounceKind;
  } | null;
  /**
   * Has the live region say `text`, in the slot of `kind` (a plugin's words by default; the name of
   * a region the keyboard came into has its own, so neither overwrites the other, #1731).
   */
  announce(text: string, kind?: AnnounceKind): void;
}

/**
 * The announcement store.
 */
export const useAnnouncementStore = create<AnnouncementState>()((set) => ({
  announcement: null,
  announce: (text, kind = "plugin") =>
    set((state) => ({
      announcement: { text, kind, count: (state.announcement?.count ?? 0) + 1 },
    })),
}));
