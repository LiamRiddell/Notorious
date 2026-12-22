/**
 * @module
 * The people bar at the top end of the board (#151, ADR-0152): an avatar for each of the first
 * three others on the board, people before agents, ringed in the color their cursor is drawn in
 * (ADR-0144), an agent's showing the agent glyph, and anyone who has done nothing for a minute
 * at half opacity. Past three, a "+N" button opens a list of everyone. An avatar opens that
 * person's menu: Go to their cursor, with the rows the plugins add (the presence plugin's Follow,
 * ADR-0151, and Bring to me, ADR-0373). The bar is one Tab stop, the arrow
 * keys moving along it; avatars grow in as someone joins and fade out as they leave, over
 * 150 ms, with no motion when the person asks for less. Joins and leaves are spoken by the board
 * reader (`boardReader.tsx`), so the bar adds no second announcement.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Board store: peers"] --> ROSTER["rosterOf, ActivityClock"]
 *   ROSTER --> BAR["Avatars and +N"]
 *   BAR -->|"an avatar"| MENU["Person menu"] -->|"Go to their cursor, the plugins' rows"| RUN["run: a view command"]
 *   BAR -->|"+N"| LIST["Everyone, each with the person menu"] --> RUN
 * ```
 */
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { SIZE_TOKENS } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { sessionColor } from "./sessionColor.ts";
import { prefersReducedMotion } from "./foldMotion.ts";
import { ISLAND_CLASSES } from "./islandClasses.ts";
import { translate, useFormats, useTranslate } from "./language.ts";
import { PopupMenu } from "./overlays.tsx";
import {
  ActivityClock,
  avatarOf,
  everyoneEntries,
  ownLabel,
  personEntries,
  personLabel,
  rosterOf,
} from "./peopleRoster.ts";
import {
  pluginOwnRows,
  pluginPersonRows,
  usePeopleRowsVersion,
} from "./plugins/pageComposition.ts";
import type { PageCall } from "./toolSlots.ts";
import type { PresenceEntry } from "./types.ts";
import type { FollowedPeer } from "./types.ts";
import { DURATION, EASING, OPACITY } from "@notorious/ui/motion";

/**
 * How long an avatar takes to grow in or fade out, in milliseconds: `duration-base`.
 */
export const PEOPLE_MOTION_MS: number = DURATION["duration-base"];

/**
 * How long an avatar takes to leave: `duration-swap`, shorter than its arrival (design 4.3.3).
 */
export const PEOPLE_LEAVE_MS: number = DURATION["duration-swap"];

/**
 * The opacity of someone idle for a minute (ADR-0152); the button's `data-[idle]:opacity-[var(--opacity-dimmed)]`
 * draws it, and the grow-in motion ends on it.
 */
export const IDLE_OPACITY: number = OPACITY["opacity-dimmed"];

/**
 * An avatar button's classes, all from the kit's tokens (#1182): a `stroke-emphasis` ring in the
 * person's color around a `chip-md` Avatar, so the button is 32 across; the idle fade over
 * `duration-fast`; and the kit's single focus treatment (`nui-focus`), a `focus-ring-gap` of the
 * bar's surface before the `ring`, so the focus ring never touches the person's color.
 */
export const AVATAR_BUTTON_CLASSES =
  "nui-focus flex shrink-0 rounded-full border-[length:var(--stroke-emphasis)] p-0 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] data-[idle]:opacity-[var(--opacity-dimmed)] data-[leaving]:pointer-events-none";

/**
 * The "+N" button's classes (#1182): a pill exactly as tall as an avatar button, `chip-md` and
 * its two `stroke-emphasis` ring edges, and at least as wide, padded `space-1-5` either side,
 * with the kit's focus treatment.
 */
export const MORE_BUTTON_CLASSES =
  "nui-focus flex h-[calc(var(--chip-md)_+_2_*_var(--stroke-emphasis))] min-w-[calc(var(--chip-md)_+_2_*_var(--stroke-emphasis))] shrink-0 items-center justify-center rounded-full bg-muted px-[var(--space-1-5)] text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] font-medium text-muted-foreground";

/**
 * The bar's classes (#1182): a floating island (`ISLAND_CLASSES`, design philosophy "Chrome
 * geometry"), `island-size` 48 high around the 32 avatar buttons, padded `island-padding` at
 * `radius-island`, its edge drawn inside it, as the reference whiteboard's people bar measures.
 */
export const PEOPLE_BAR_CLASSES = ISLAND_CLASSES;

/**
 * Which menu is open: one person's, or the list of everyone, each against the button it opened
 * from.
 */
export type OpenMenu =
  | { readonly kind: "person"; readonly session: string; readonly anchor: HTMLElement }
  | { readonly kind: "everyone"; readonly anchor: HTMLElement }
  | { readonly kind: "own"; readonly anchor: HTMLElement };

/**
 * The open menu and which opening it is. Every opening has its own serial, so the late close of
 * a menu that was still leaving cannot close the one opened after it.
 */
export interface OpenMenuState<Menu = OpenMenu> {
  readonly menu: Menu;
  readonly serial: number;
}

/**
 * The state after a press opens `menu` as opening number `serial`, replacing any menu open or
 * still leaving.
 */
export function opened<Menu>(menu: Menu, serial: number): OpenMenuState<Menu> {
  return { menu, serial };
}

/**
 * The state after opening `serial` finished closing: closed when that opening is still the
 * current one, and as it was when a newer opening has taken its place.
 */
export function closedBy<Menu>(
  current: OpenMenuState<Menu> | null,
  serial: number,
): OpenMenuState<Menu> | null {
  return current?.serial === serial ? null : current;
}

/**
 * The sessions drawn idle now, kept in step with presence and woken when the next person goes
 * idle, so a quiet board still dims its avatars.
 */
export function useIdlePeople(peers: readonly PresenceEntry[]): ReadonlySet<string> {
  const clock = useRef(new ActivityClock());
  const [idle, setIdle] = useState<ReadonlySet<string>>(new Set());
  const [wake, setWake] = useState(0);
  useEffect(() => {
    const now = performance.now();
    clock.current.seen(peers, now);
    const next = new Set(
      peers.filter((peer) => clock.current.idle(peer.session, now)).map((peer) => peer.session),
    );
    setIdle((before) =>
      before.size === next.size && [...next].every((session) => before.has(session)) ? before : next
    );
    const wait = clock.current.nextIdle(now);
    if (wait === null) return;
    const timer = setTimeout(() => setWake((count) => count + 1), wait + 1);
    return () => clearTimeout(timer);
  }, [peers, wake]);
  return idle;
}

/**
 * The avatars that just left, drawn fading out for PEOPLE_LEAVE_MS after they go.
 */
function useLeaving(shown: readonly PresenceEntry[]): readonly PresenceEntry[] {
  const [leaving, setLeaving] = useState<readonly PresenceEntry[]>([]);
  const before = useRef(shown);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const here = new Set(shown.map((peer) => peer.session));
    const gone = before.current.filter((peer) => !here.has(peer.session));
    before.current = shown;
    // Someone back before their fade ends is drawn once, as here.
    setLeaving((list) => {
      const kept = list.filter((peer) => !here.has(peer.session));
      return kept.length === list.length && gone.length === 0 ? list : kept;
    });
    if (gone.length === 0 || prefersReducedMotion()) return;
    setLeaving((list) => [...list, ...gone]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setLeaving((list) => list.filter((peer) => !gone.includes(peer)));
    }, PEOPLE_LEAVE_MS);
    timers.current.add(timer);
  }, [shown]);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);
  return leaving;
}

/**
 * The bar's own keys: the arrows and Home and End move along it, wrapping at the ends; the
 * index of the part to focus, or null for any other key.
 */
export function rovingIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/**
 * One avatar: a button ringed in the person's color, growing in as it mounts or fading out when
 * `leaving`. It takes plain values, so a pointer moving on the board draws it again only when
 * what it shows changes.
 */
const PersonAvatar = memo(function PersonAvatar(
  props: {
    readonly session: string;
    readonly name: string;
    readonly kind: PresenceEntry["kind"];
    readonly idle: boolean;
    readonly leaving: boolean;
    readonly index: number;
    readonly tabStop: boolean;
    readonly expanded: boolean;
    readonly onOpen: (session: string, anchor: HTMLElement) => void;
    readonly onFocusIndex: (index: number) => void;
    /**
     * What the avatar says in place of the person's name and state: the person's own reads
     * "Sam (you)".
     */
    readonly label?: string;
    /**
     * Whether this is the person's own avatar, drawn last (`data-own`).
     */
    readonly own?: boolean;
  },
): ReactNode {
  const { session, idle, leaving } = props;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = button.current;
    if (element === null || prefersReducedMotion() || typeof element.animate !== "function") return;
    const grown = { opacity: idle ? IDLE_OPACITY : 1, transform: "none" };
    // An avatar arrives from `scale-menu-enter` on `ease-out-strong` and leaves on `ease-exit`.
    const small = { opacity: 0, transform: "scale(var(--scale-menu-enter))" };
    element.animate(leaving ? [grown, small] : [small, grown], {
      duration: leaving ? PEOPLE_LEAVE_MS : PEOPLE_MOTION_MS,
      easing: EASING[leaving ? "ease-exit" : "ease-out-strong"],
      fill: leaving ? "forwards" : "none",
    });
    // The motion plays once, as the avatar arrives or goes; idle changes do not replay it.
  }, [leaving]);
  const person = { name: props.name, kind: props.kind };
  const label = props.label ?? personLabel(person, idle);
  const avatar = avatarOf(person);
  return (
    <button
      ref={button}
      type="button"
      data-people-item={leaving ? undefined : ""}
      data-person={session}
      data-kind={props.kind}
      data-idle={idle ? "" : undefined}
      data-leaving={leaving ? "" : undefined}
      data-own={props.own === true ? "" : undefined}
      aria-hidden={leaving ? true : undefined}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={props.expanded}
      data-tip={label}
      tabIndex={!leaving && props.tabStop ? 0 : -1}
      className={AVATAR_BUTTON_CLASSES}
      style={{ borderColor: sessionColor(session) }}
      onClick={(event) => props.onOpen(session, event.currentTarget)}
      onFocus={() => props.onFocusIndex(props.index)}
    >
      <Nui.Avatar
        name={avatar.name}
        size={SIZE_TOKENS["chip-md"]}
        {...(avatar.icon === undefined ? {} : { icon: avatar.icon })}
        aria-hidden="true"
      />
    </button>
  );
});

/**
 * The open menu: a person's, or the list of everyone, against the button that opened it.
 */
function PeopleMenu(
  props: {
    readonly menu: OpenMenu;
    readonly peers: readonly PresenceEntry[];
    readonly idle: ReadonlySet<string>;
    readonly run: (call: PageCall) => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const { menu, peers, run } = props;
  // The plugins' rows (Follow, Bring to me) are drawn again as what they read changes.
  usePeopleRowsVersion();
  if (menu.kind === "own") {
    return (
      <PopupMenu
        at={{ x: 0, y: 0 }}
        anchor={menu.anchor}
        placement="bottom-end"
        entries={pluginOwnRows(run)}
        label={translate("pbar.you")}
        width={220}
        glass
        onClose={props.onClose}
      />
    );
  }
  if (menu.kind === "everyone") {
    const entries = everyoneEntries(
      peers,
      (session) => props.idle.has(session),
      run,
      (peer) => pluginPersonRows(peer, run),
    );
    return (
      <PopupMenu
        at={{ x: 0, y: 0 }}
        anchor={menu.anchor}
        placement="bottom-end"
        entries={entries}
        label={translate("pbar.everyone")}
        glass
        onClose={props.onClose}
      />
    );
  }
  const peer = peers.find((entry) => entry.session === menu.session);
  // Someone who leaves while their menu is open takes it with them: no rows close it.
  const entries = peer === undefined ? [] : personEntries(peer, run, pluginPersonRows(peer, run));
  return (
    <PopupMenu
      at={{ x: 0, y: 0 }}
      anchor={menu.anchor}
      placement="bottom-end"
      entries={entries}
      label={peer === undefined
        ? translate("pbar.person")
        : personLabel(peer, props.idle.has(peer.session))}
      width={220}
      glass
      onClose={props.onClose}
    />
  );
}

/**
 * The "+N" button: how many more are on the board, opening the list of everyone.
 */
function MoreButton(
  props: {
    readonly more: number;
    readonly total: number;
    readonly expanded: boolean;
    readonly tabStop: boolean;
    readonly onOpen: (anchor: HTMLElement) => void;
    readonly onFocus: () => void;
  },
): ReactNode {
  const formats = useFormats();
  return (
    <button
      type="button"
      data-people-item=""
      data-people-more=""
      aria-label={translate("pbar.everyCount", { count: props.total })}
      aria-haspopup="menu"
      aria-expanded={props.expanded}
      data-tip={translate("pbar.everyone")}
      tabIndex={props.tabStop ? 0 : -1}
      className={MORE_BUTTON_CLASSES}
      onClick={(event) => props.onOpen(event.currentTarget)}
      onFocus={props.onFocus}
    >
      +{formats.number(props.more)}
    </button>
  );
}

/**
 * A leaving avatar opens nothing: it takes no press.
 */
function ignoreOpen(): void {}

/**
 * The people bar for `peers`, everyone else on the board, and `own`, the person themselves when
 * presence has named them (#151), drawn last; its menus run view commands through `run`.
 */
export const PeopleBar = memo(function PeopleBar(
  props: {
    readonly peers: readonly PresenceEntry[];
    readonly own: FollowedPeer | null;
    readonly run: (call: PageCall) => void;
    /**
     * What follows the people inside the same island (ADR-0462): the Comments button, so who is
     * here and Comments are one island and not two cards side by side.
     */
    readonly after?: ReactNode;
  },
): ReactNode {
  const { peers, own, run } = props;
  const translate = useTranslate();
  const { shown, more } = rosterOf(peers);
  const idle = useIdlePeople(peers);
  const leaving = useLeaving(shown);
  // A press that opens a menu while the last one is still leaving its beat starts a new opening:
  // the old menu unmounts at once, and its late close cannot take the new one with it. The count
  // only grows, so a late close never matches a later opening.
  const [open, setOpen] = useState<OpenMenuState | null>(null);
  const openings = useRef(0);
  const menu = open?.menu ?? null;
  const setMenu = useCallback((next: OpenMenu) => {
    openings.current += 1;
    setOpen(opened(next, openings.current));
  }, []);
  const [active, setActive] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const count = shown.length + (more > 0 ? 1 : 0) + (own === null ? 0 : 1);
  const stop = Math.min(active, count - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The part the key was pressed on is where it moves from, even before a focus has drawn. A
    // key pressed in the open menu bubbles here through React's tree; it is the menu's (#1244).
    const parts = [...(bar.current?.querySelectorAll<HTMLElement>("[data-people-item]") ?? [])];
    const from = parts.findIndex((part) => part === event.target);
    if (from === -1) return;
    const next = rovingIndex(event.key, from, count);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    parts[next]?.focus();
  };
  const openPerson = useCallback(
    (session: string, anchor: HTMLElement) => setMenu({ kind: "person", session, anchor }),
    [],
  );
  const openOwn = useCallback(
    (_: string, anchor: HTMLElement) => setMenu({ kind: "own", anchor }),
    [],
  );
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={translate("pbar.people")}
      data-slot="people-bar"
      className={PEOPLE_BAR_CLASSES}
      onKeyDown={onKeyDown}
    >
      {shown.map((peer, index) => (
        <PersonAvatar
          key={peer.session}
          session={peer.session}
          name={peer.name}
          kind={peer.kind}
          idle={idle.has(peer.session)}
          leaving={false}
          index={index}
          tabStop={index === stop}
          expanded={menu?.kind === "person" && menu.session === peer.session}
          onOpen={openPerson}
          onFocusIndex={setActive}
        />
      ))}
      {leaving.map((peer, index) => (
        <PersonAvatar
          key={`leaving-${peer.session}`}
          session={peer.session}
          name={peer.name}
          kind={peer.kind}
          idle={false}
          leaving
          index={index}
          tabStop={false}
          expanded={false}
          onOpen={ignoreOpen}
          onFocusIndex={setActive}
        />
      ))}
      {more > 0 && (
        <MoreButton
          more={more}
          total={peers.length}
          expanded={menu?.kind === "everyone"}
          tabStop={stop === shown.length}
          onOpen={(anchor) => setMenu({ kind: "everyone", anchor })}
          onFocus={() => setActive(shown.length)}
        />
      )}
      {own !== null && (
        <PersonAvatar
          session={own.session}
          name={own.name}
          kind={own.kind}
          idle={false}
          leaving={false}
          index={count - 1}
          tabStop={stop === count - 1}
          expanded={menu?.kind === "own"}
          onOpen={openOwn}
          onFocusIndex={setActive}
          label={ownLabel(own.name)}
          own
        />
      )}
      {props.after === undefined
        ? null
        : <div className="flex items-center" data-presence-trailing="">{props.after}</div>}
      {open !== null && (
        <PeopleMenu
          key={open.serial}
          menu={open.menu}
          peers={peers}
          idle={idle}
          run={run}
          onClose={() => setOpen((current) => closedBy(current, open.serial))}
        />
      )}
    </div>
  );
});
