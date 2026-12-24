/**
 * @module
 * The page's error boundaries (#1275, ADR-0324). A region (the board, a panel, a dialog, Home's
 * grid, Settings' page) that throws while drawing is replaced, alone, by a calm card with Try
 * again (`RegionCard`), and the rest of the window keeps working; the failure goes to the host's
 * crash log as `region.failed`. Try again draws the region afresh. The same region failing three
 * times in 30 seconds is the page failing (`pageWatchPart.ts`).
 *
 * Around the whole app, the `page` boundary catches what no region did: the page can no longer run, so
 * it reports `page.failed` and the host reloads it with its state, or, after three reloads in a
 * minute, it shows the crash screen (the app store's failure, with the page as the part).
 * `RecoveredNotice` shows the banner once a page the host reloaded beats again.
 *
 * ```mermaid
 * flowchart TB
 *   APP["RegionBoundary page: the app"] --> REGION["RegionBoundary: board, panel, dialog, Home, Settings"]
 *   REGION -->|"throws"| CARD["RegionCard, Try again"]
 *   REGION -->|"3 times in 30 s"| FAILED["page.failed"]
 *   APP -->|"throws"| FAILED
 *   FAILED -->|"reload-page"| RELOAD["the host reloads the page with its state"]
 *   FAILED -->|"stopped"| SCREEN["the crash screen, part: the page"]
 * ```
 */
import { Component, Fragment, type ReactNode } from "react";
import type { PageReportCode } from "@notorious/protocol/pageWatch";
import type { ScreenParts } from "./codemirror/hostShape.ts";
import type { CrashWords } from "./crashFacts.ts";
import { inVaultMessages } from "./vaultMessages.tsx";
import { useCrashWords, useScreenParts } from "./crashParts.tsx";
import { watchReport } from "./pageWatch.ts";
import { CoreFailure } from "./coreFailure.tsx";
import { useAppStore } from "./store/appStore.ts";
import { useSetupShowing } from "./setupShowing.ts";

/**
 * Where a boundary reports: the watchdog's hold, or a stand-in in tests and stories.
 */
export type Reporter = (code: PageReportCode, thrown: unknown, region?: string) => void;

/**
 * What a region's boundary holds: the region's name for the log, a short id: `page` for the
 * boundary around the whole app, `screen` for the screen under the title bar, whose card takes
 * its place, and any other (`layers`, `dialogs`) for a part over the screen, whose card floats.
 */
export interface RegionBoundaryProps {
  readonly region: string;
  readonly report?: Reporter | undefined;
  readonly children?: ReactNode;
}

/**
 * Whether the region threw, and how many times it was tried again.
 */
interface RegionState {
  readonly failed: boolean;
  readonly tries: number;
}

/**
 * Draws its region, or the region's card once it threw.
 */
export class RegionBoundary extends Component<RegionBoundaryProps, RegionState> {
  override state: RegionState = { failed: false, tries: 0 };

  /**
   * Remembers that the region threw; React then draws the card.
   */
  static getDerivedStateFromError(): Partial<RegionState> {
    return { failed: true };
  }

  override componentDidCatch(thrown: unknown): void {
    const { region, report = watchReport } = this.props;
    // Around the whole app, a throw is the page that can no longer run.
    report(region === "page" ? "page.failed" : "region.failed", thrown, region);
  }

  override render(): ReactNode {
    // A new key on each try draws the region afresh rather than from the state that threw.
    if (!this.state.failed) {
      return <Fragment key={this.state.tries}>{this.props.children}</Fragment>;
    }
    if (this.props.region === "page") return <StoppedPage />;
    const retry = () => this.setState((state) => ({ failed: false, tries: state.tries + 1 }));
    const floating = this.props.region !== "screen";
    return (
      <ScreenPart
        draw={(parts, words) => (
          <parts.RegionCard words={words} floating={floating} onRetry={retry} />
        )}
      />
    );
  }
}

/**
 * What `draw` makes of the second script's screens and the words they say, once both are in
 * hand; nothing until then, and nothing where the second script cannot be had (a region then
 * stays empty, and the rest of the window works on).
 */
const ScreenPart = inVaultMessages(
  (props: { readonly draw: (parts: ScreenParts, words: CrashWords) => ReactNode }) => {
    const parts = useScreenParts();
    const words = useCrashWords();
    return parts === undefined || parts === null ? null : props.draw(parts, words);
  },
);

/**
 * "Notorious recovered. Your work is safe." once, after the host reloaded the page to recover it:
 * the second script's notice follows the watchdog. The first setup is over before it is said
 * (#4212); asked here, as the second script has no store to ask.
 */
export function RecoveredNotice(): ReactNode {
  const setup = useSetupShowing();
  if (setup) return null;
  return <ScreenPart draw={(parts, words) => <parts.RecoveredNotice words={words} />} />;
}

/**
 * The crash screen once the watchdog says the page stopped; nothing while the host reloads it.
 */
function StoppedPage(): ReactNode {
  const failure = useAppStore((state) => state.failure);
  return failure === null ? null : (
    <div className="nui-app nui-root flex h-full flex-col">
      <CoreFailure
        part="page"
        message={failure}
        onRetry={() => location.reload()}
      />
    </div>
  );
}
