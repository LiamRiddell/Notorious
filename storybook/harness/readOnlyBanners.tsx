/**
 * @module
 * The banners a read-only board's story draws: the board's own (a newer format, a newer vault) and,
 * for a core that stopped answering, the connection banner the app draws under the title bar.
 */
import type { ReactNode } from "react";
import type { ReadOnlyReason } from "../../packages/app/src/boardAccess.ts";
import { ConnectionBanner } from "../../packages/app/src/connectionBanner.tsx";
import { ReadOnlyBanner } from "../../packages/app/src/readOnlyBanner.tsx";

/**
 * The board's own banner for `reason`, drawn in the board's banner lane.
 */
export function ReadOnlyBanners(props: { readonly reason: ReadOnlyReason | null }): ReactNode {
  return <ReadOnlyBanner reason={props.reason} onUpdate={() => {}} />;
}

/**
 * The connection banner for `reason`, drawn where the app draws it: between the title bar and the
 * workspace, in the page's flow, so it pushes the board down and never covers it (app.tsx). Nothing
 * for a reason that is not a lost core.
 */
export function ConnectionBannerFor(props: { readonly reason: ReadOnlyReason | null }): ReactNode {
  return props.reason === "core_disconnected"
    ? <ConnectionBanner loss="core" onReload={() => {}} />
    : null;
}
