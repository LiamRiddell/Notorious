/**
 * @module
 * The presence plugin's rows in the people bar's menus (#151, #153, #184, ADR-0373): in a
 * person's menu, Follow (or Stop following while they are followed) before the board's Go to
 * their cursor, and Bring to me (or Stop bringing while they are brought) after it; in the
 * person's own menu, Bring everyone to me (or Stop bringing people). Each row runs its
 * `app.view.*` command, and the rows read who is followed and brought from the shown presence.
 */
import {
  type MenuEntry,
  type PageCall,
  type PeopleMenuEntry,
  type PresenceEntry,
} from "@notorious/app/plugin";
import { translate } from "./presenceWords.ts";
import type { Bringing } from "./bringing.ts";
import { type PresenceShownStore, SHOWN_PRESENCE } from "./presenceShown.ts";

/**
 * Follow, which runs `app.view.follow` with their session, or Stop following, which runs
 * `app.view.unfollow`, while they are the one followed.
 */
export function followEntry(
  peer: PresenceEntry,
  following: string | null,
  run: (call: PageCall) => void,
): MenuEntry {
  if (following === peer.session) {
    return {
      label: translate("ros.stopFollowing"),
      icon: "eye-off",
      run: () => run({ command: "app.view.unfollow", input: {} }),
    };
  }
  return {
    label: translate("ros.follow"),
    icon: "eye",
    run: () => run({ command: "app.view.follow", input: { session: peer.session } }),
  };
}

/**
 * A person's row for bringing them to the person's view (#184): Bring to me, which runs
 * `app.view.summon` for their session alone, or Stop bringing while they are brought (by name
 * or with everyone). An agent has no screen to move, so bringing one tells it, through its
 * people resource, where the person is looking (#1254); its row says so.
 */
export function bringEntry(
  peer: PresenceEntry,
  bringing: Bringing | null,
  run: (call: PageCall) => void,
): MenuEntry {
  const brought = bringing !== null &&
    (bringing.everyone || bringing.sessions.includes(peer.session));
  if (brought) {
    return {
      label: translate("ros.stopBringing"),
      icon: "users",
      run: () => run({ command: "app.view.release", input: {} }),
    };
  }
  return {
    label: translate("ros.bringToMe"),
    icon: "users",
    description: translate(peer.kind === "agent" ? "ros.agentFol" : "ros.viewFol"),
    run: () => run({ command: "app.view.summon", input: { sessions: [peer.session] } }),
  };
}

/**
 * The person's own menu (#151, ADR-0153): Bring everyone to me, which runs `app.view.summon`, or
 * Stop bringing people, which runs `app.view.release`, while they bring anyone.
 */
export function ownEntries(
  run: (call: PageCall) => void,
  bringing: Bringing | null = null,
): MenuEntry[] {
  if (bringing !== null) {
    return [{
      label: translate("ros.unbringAll"),
      icon: "users",
      run: () => run({ command: "app.view.release", input: {} }),
    }];
  }
  return [{
    label: translate("ros.bringAll"),
    icon: "users",
    description: translate("ros.viewsFol"),
    run: () => run({ command: "app.view.summon", input: {} }),
  }];
}

/**
 * The presence plugin's people menu rows, reading `shown`.
 */
export function presencePeople(shown: PresenceShownStore = SHOWN_PRESENCE): PeopleMenuEntry {
  return {
    person: (peer, run) => {
      const now = shown.shown;
      return {
        first: [followEntry(peer, now.following?.session ?? null, run)],
        last: [bringEntry(peer, now.bringing, run)],
      };
    },
    own: (run) => ownEntries(run, shown.shown.bringing),
    subscribe: (listener) => shown.subscribe(listener),
  };
}

/**
 * The rows as the presence plugin hands them to the people bar.
 */
export const PRESENCE_PEOPLE: PeopleMenuEntry = Object.freeze(presencePeople());
