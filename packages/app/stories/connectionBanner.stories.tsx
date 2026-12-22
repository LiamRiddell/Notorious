/**
 * @module
 * The banner of a lost connection (ADR-0319, §4.10.2), in both themes: the core restarting, the
 * page's connection to the core lost (with Reload), sync unable to reach its storage, the banner
 * going when the connection is back, and the same under reduced motion. The banner sits between the
 * title bar and the workspace, so each play checks the workspace is pushed below it and back under
 * the title bar when it goes, and that the words sit in a polite live region.
 */
import { type ReactNode, useEffect, useState } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { StoryMinimalTitleBar } from "../../../storybook/harness/chromeStory.tsx";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { ConnectionBanner } from "../src/connectionBanner.tsx";
import type { ConnectionLoss } from "../src/connectionState.ts";

/**
 * What a story plays: the loss at first and, when given, the loss a moment later (null for the
 * connection coming back).
 */
interface ConnectionArgs {
  readonly loss: ConnectionLoss | null;
  readonly then?: ConnectionLoss | null;
}

/**
 * The window as the app lays it out: the title bar, the banner and a workspace after it.
 */
function Harness(props: ConnectionArgs): ReactNode {
  const [loss, setLoss] = useState<ConnectionLoss | null>(props.loss);
  const [reloaded, setReloaded] = useState(0);
  useEffect(() => {
    if (props.then === undefined) return;
    // After the banner has come, so the story shows it and then its going.
    const later = setTimeout(() => setLoss(props.then ?? null), 800);
    return () => clearTimeout(later);
  }, [props.then]);
  return (
    <div className="nui-app nui-root h-screen bg-background">
      <StoryMinimalTitleBar />
      <ConnectionBanner loss={loss} onReload={() => setReloaded((count) => count + 1)} />
      <div
        className="min-h-0 flex-1 bg-card p-6 text-small text-muted-foreground"
        data-workspace=""
      >
        The board
        <span data-reloaded={reloaded} />
      </div>
    </div>
  );
}

const meta: StoryMeta<ConnectionArgs> = {
  title: "App/Connection banner",
  render: (args) => <Harness {...args} />,
  args: { loss: null },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The banner's box, or null while none is drawn.
 */
function banner(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-connection-banner] .nui-banner");
}

/**
 * The workspace's top, in pixels from the window's top.
 */
function workspaceTop(): number {
  return document.querySelector<HTMLElement>("[data-workspace]")?.getBoundingClientRect().top ?? 0;
}

/**
 * Waits for the banner to be on the page and its slide in to end, and answers its box.
 */
async function bannerCame(): Promise<HTMLElement> {
  await waitUntil(() => banner() !== null, "the banner");
  const drawn = banner();
  if (drawn === null) throw new Error("the banner went");
  const region = document.querySelector("[data-connection-banner]");
  await Promise.all([...(region?.getAnimations({ subtree: true }) ?? [])].map((a) => a.finished));
  await Promise.all(
    [...document.querySelectorAll("[data-workspace]")].flatMap((part) => part.getAnimations()).map((
      a,
    ) => a.finished),
  );
  return drawn;
}

/**
 * Checks the banner's words: the work is safe first, then `part` of what is true, in a polite
 * live region, never an alert.
 */
function expectWords(part: string): void {
  const region = document.querySelector("[data-connection-banner]");
  const text = region?.textContent ?? "";
  expectTrue(text.startsWith("Your work is safe"), "the work is safe, first");
  expectTrue(text.includes(part), `says ${part}`);
  expectEqual(region?.getAttribute("aria-live"), "polite", "a polite live region");
  expectTrue(document.querySelector('[role="alert"]') === null, "calm: no alert");
}

/**
 * The workspace is pushed below the banner, not covered by it.
 */
function expectPushed(box: HTMLElement): void {
  // The kit's title bar carries the id the harness gives it; the class is not on it any more.
  const titleBottom = document.getElementById("titlebar")?.getBoundingClientRect().bottom ?? 0;
  expectTrue(
    Math.abs(box.getBoundingClientRect().top - titleBottom) <= 1,
    "the banner starts under the title bar",
  );
  expectTrue(
    workspaceTop() >= box.getBoundingClientRect().bottom - 1,
    "the workspace is below the banner, never under it",
  );
}

/**
 * The core restarts: the work is safe, and no action, as nothing the person does helps.
 */
export const Restarting: Story<ConnectionArgs> = {
  name: "The core is restarting",
  args: { loss: "restarting" },
  play: async () => {
    const box = await bannerCame();
    expectWords("starting its background service again");
    expectPushed(box);
    expectTrue(box.querySelector("button") === null, "no action");
  },
};

/**
 * The page lost its connection to the core: read-only, retrying, and Reload does something real.
 */
export const CoreLost: Story<ConnectionArgs> = {
  name: "Lost the connection to the core",
  args: { loss: "core" },
  play: async () => {
    const box = await bannerCame();
    expectWords("keeps trying to reconnect");
    expectPushed(box);
    const reload = box.querySelector("button");
    expectTrue(reload?.textContent?.includes("Reload window") === true, "Reload is offered");
    reload?.click();
    await waitUntil(
      () => document.querySelector("[data-reloaded='1']") !== null,
      "Reload pressed",
    );
  },
};

/**
 * Sync cannot reach its storage: said, with no action.
 */
export const SyncOffline: Story<ConnectionArgs> = {
  name: "Sync is offline",
  args: { loss: "sync" },
  play: async () => {
    const box = await bannerCame();
    expectWords("tries again on its own");
    expectPushed(box);
    expectTrue(box.querySelector("button") === null, "no action");
  },
};

/**
 * The connection returns: the banner slides up and the workspace returns under the title bar.
 */
export const Back: Story<ConnectionArgs> = {
  name: "The connection is back",
  args: { loss: "core", then: null },
  play: async () => {
    const box = await bannerCame();
    const pushedTop = workspaceTop();
    expectTrue(pushedTop >= box.getBoundingClientRect().bottom - 1, "pushed while it is lost");
    await waitUntil(() => banner() === null, "the banner gone with the connection back");
    await waitUntil(() => workspaceTop() < pushedTop, "the workspace back up");
    expectTrue(
      document.querySelector("[data-connection-banner]")?.textContent === "",
      "nothing left in the live region",
    );
  },
};

/**
 * One loss replaced by another: the words change in place, still one banner.
 */
export const OneForAnother: Story<ConnectionArgs> = {
  name: "One loss replaced by another",
  args: { loss: "sync", then: "core" },
  play: async () => {
    await bannerCame();
    await waitUntil(
      () => (document.body.textContent ?? "").includes("keeps trying to reconnect"),
      "the words of the core",
    );
    expectEqual(document.querySelectorAll("[data-connection-banner] .nui-banner").length, 1, "one");
  },
};

/**
 * Under reduced motion the banner is there and gone at once: nothing slides.
 */
export const ReducedMotion: Story<ConnectionArgs> = {
  name: "Reduced motion: nothing slides",
  args: { loss: null, then: "core" },
  play: async () => {
    await withReducedMotion(async () => {
      await waitUntil(() => banner() !== null, "the banner");
      const moving = [
        ...document.querySelectorAll("[data-connection-banner], [data-connection-banner] *"),
        ...document.querySelectorAll("[data-workspace]"),
      ].flatMap((part) => part.getAnimations()).filter((animation) =>
        !(animation instanceof CSSTransition)
      );
      expectEqual(moving.length, 0, "no slide");
      expectPushed(banner() ?? document.body);
    });
  },
};
