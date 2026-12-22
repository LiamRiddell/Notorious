/**
 * @module
 * What the Find a setting field and the commands that find or open a setting ask Settings to
 * show (design 4.2.6, #1733), apart from the app's own state: the words in the field, and the
 * setting to bring into view and flash once. The flash carries a counter so the same setting found
 * twice flashes twice.
 */
import { create } from "zustand";

/**
 * A setting to bring into view and flash: its id and the count of requests so far.
 */
export interface SettingFlash {
  readonly setting: string;
  readonly request: number;
}

/**
 * The state of the Find a setting field and of a requested flash.
 */
export interface SettingsFocusState {
  readonly query: string;
  readonly flash: SettingFlash | null;
  setQuery(query: string): void;
  /**
   * Asks Settings to bring `setting` into view and flash it.
   */
  show(setting: string): void;
  /**
   * The flash was played: it is not asked for again.
   */
  clearFlash(): void;
}

/**
 * The store.
 */
export const useSettingsFocus = create<SettingsFocusState>((set, get) => ({
  query: "",
  flash: null,
  setQuery: (query) => set({ query }),
  show: (setting) => set({ flash: { setting, request: (get().flash?.request ?? 0) + 1 } }),
  clearFlash: () => set({ flash: null }),
}));
