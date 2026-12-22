/**
 * @module
 * What the board shows while the person follows someone's view (#153, ADR-0151): a 2 px border
 * in the leader's color round the canvas, as a design tool frames a follower's screen, and at the
 * top middle a pill saying "Following Ayo" with Stop. The border lets the pointer through to the
 * board; the pill takes it. The pill is announced politely when following starts, and nothing is
 * drawn while the person follows nobody.
 */
import { memo, type ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import {
  BannerSlot,
  type BoardViewProps,
  sessionColor,
  useBoardStore,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./presenceWords.ts";
import { bringingText, noticeText } from "./bringing.ts";
import { usePresenceShown } from "./presenceShown.ts";

/**
 * The longest name the pill shows before it ends in an ellipsis, in characters.
 */
export const FOLLOWED_NAME_MAX = 40;

/**
 * What the pill says: "Following" and the leader's name, cut at FOLLOWED_NAME_MAX characters
 * with an ellipsis, or "Following someone" for a name that is empty or only spaces.
 */
export function followingText(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") return translate("fol.someone");
  const letters = [...trimmed];
  const shown = letters.length > FOLLOWED_NAME_MAX
    ? `${letters.slice(0, FOLLOWED_NAME_MAX - 1).join("")}…`
    : trimmed;
  return translate("fol.following", { name: shown });
}

/**
 * The frame and the pill, while the person follows someone; Stop runs `app.view.unfollow`.
 */
export const FollowFrame = memo(function FollowFrame(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const leader = usePresenceShown().following;
  if (leader === null) return null;
  const color = sessionColor(leader.session);
  const text = followingText(leader.name);
  return (
    <>
      <div
        data-follow-frame={leader.session}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[var(--z-float)] rounded-[inherit] border-[length:var(--stroke-emphasis)]"
        style={{ borderColor: color }}
      />
      <BannerSlot name="follow">
        <div
          data-follow-pill=""
          role="status"
          aria-live="polite"
          className="nui-banner-pill flex items-center gap-[var(--space-2)] rounded-full border-[length:var(--stroke-emphasis)] bg-popover py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground shadow-float"
          style={{ borderColor: color }}
        >
          <span className="truncate text-body-medium" title={leader.name}>{text}</span>
          <Nui.Button
            size="sm"
            variant="ghost"
            onClick={() => props.run({ command: "app.view.unfollow", input: {} })}
          >
            {translate("u.stop")}
          </Nui.Button>
        </div>
      </BannerSlot>
    </>
  );
});

/**
 * What the way back says (#1254): "You left Ayo's view", the name cut at FOLLOWED_NAME_MAX
 * characters with an ellipsis, or "You left someone's view" for a name that is empty or only
 * spaces.
 */
export function awayText(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") return translate("fol.awaySomeone");
  const letters = [...trimmed];
  const shown = letters.length > FOLLOWED_NAME_MAX
    ? `${letters.slice(0, FOLLOWED_NAME_MAX - 1).join("")}…`
    : trimmed;
  return translate("fol.away", { name: shown });
}

/**
 * The way back after the person moved away from someone they followed (#1254): at the top
 * middle, "You left Ayo's view" with Stay here (`app.view.stay_here`) and, last as the primary,
 * Follow again (`app.view.follow_again`). Announced politely; nothing is drawn while there is no
 * one to go back to, or while a bring counts down in the same place.
 */
export const FollowAgainPill = memo(function FollowAgainPill(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const { awayFrom: away, bringNotice: notice } = usePresenceShown();
  if (away === null || notice !== null) return null;
  const color = sessionColor(away.session);
  return (
    <BannerSlot name="follow-again">
      <div
        data-follow-again={away.session}
        role="status"
        aria-live="polite"
        className="nui-banner-pill flex items-center gap-[var(--space-2)] rounded-full border-[length:var(--stroke-emphasis)] border-dotted bg-popover py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground shadow-float"
        style={{ borderColor: color }}
      >
        <span className="truncate text-body-medium" title={away.name}>{awayText(away.name)}</span>
        <Nui.Button
          size="sm"
          variant="ghost"
          onClick={() => props.run({ command: "app.view.stay_here", input: {} })}
        >
          {translate("fol.stayHere")}
        </Nui.Button>
        <Nui.Button
          size="sm"
          variant="default"
          onClick={() => props.run({ command: "app.view.follow_again", input: {} })}
        >
          {translate("fol.followAgain")}
        </Nui.Button>
      </div>
    </BannerSlot>
  );
});

/**
 * The ring and the banner while the person brings others to their view (#184, ADR-0227): a
 * dashed 2 px border in the person's own cursor color round the canvas, and at the top middle a
 * pill saying who is brought, with Stop, which runs `app.view.release`. Nothing is drawn while
 * the person brings no one. The ring lets the pointer through to the board; the pill takes it.
 */
export const BringFrame = memo(function BringFrame(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const bringing = usePresenceShown().bringing;
  const peers = useBoardStore((state) => state.peers);
  const own = useBoardStore((state) => state.own);
  if (bringing === null) return null;
  const color = sessionColor(own?.session ?? "");
  const text = bringingText(bringing, peers, own?.session ?? null);
  return (
    <>
      <div
        data-bring-frame=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[var(--z-float)] rounded-[inherit] border-[length:var(--stroke-emphasis)] border-dashed"
        style={{ borderColor: color }}
      />
      <BannerSlot name="bring">
        <div
          data-bring-pill=""
          role="status"
          aria-live="polite"
          className="nui-banner-pill flex items-center gap-[var(--space-2)] rounded-full border-[length:var(--stroke-emphasis)] border-dashed bg-popover py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground shadow-float"
          style={{ borderColor: color }}
        >
          <span className="truncate text-body-medium">{text}</span>
          <Nui.Button
            size="sm"
            variant="ghost"
            onClick={() => props.run({ command: "app.view.release", input: {} })}
          >
            {translate("u.stop")}
          </Nui.Button>
        </div>
      </BannerSlot>
    </>
  );
});

/**
 * The notice before a bring is followed (#184, ADR-0227): at the top middle, "Ana wants you to
 * follow them" with the seconds left and Not now, which runs `app.view.not_now`. Announced
 * politely; nothing is drawn while no bring is counting down.
 */
export const BringNoticeBar = memo(function BringNoticeBar(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const notice = usePresenceShown().bringNotice;
  if (notice === null) return null;
  const color = sessionColor(notice.session);
  return (
    <BannerSlot name="bring-notice">
      <div
        data-bring-notice={notice.session}
        role="status"
        aria-live="polite"
        className="nui-banner-pill flex items-center gap-[var(--space-2)] rounded-full border-[length:var(--stroke-emphasis)] bg-popover py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground shadow-float"
        style={{ borderColor: color }}
      >
        <span className="truncate text-body-medium">{noticeText(notice.name, notice.seconds)}</span>
        <Nui.Button
          size="sm"
          variant="ghost"
          onClick={() => props.run({ command: "app.view.not_now", input: {} })}
        >
          {translate("fol.notNow")}
        </Nui.Button>
      </div>
    </BannerSlot>
  );
});
