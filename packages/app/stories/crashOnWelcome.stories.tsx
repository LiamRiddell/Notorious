/**
 * @module
 * The notices that wait for a new computer's first setup (#3971, #4212), in both themes: after a
 * crash, and when a newer version is ready. Neither shows over the setup, and both come once it is
 * done. The crash notice then says only that Notorious closed unexpectedly, because before the
 * vault was made there was no work to say was saved.
 */
import { type ReactNode, useLayoutEffect } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { CrashNotice } from "../src/crashNotice.tsx";
import { ExplorerContext } from "../src/explorer.tsx";
import { Onboarding } from "../src/onboarding.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot } from "../src/types.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { UpdateToast } from "../src/whatsNew.tsx";

/**
 * Which notice waits for the setup.
 */
interface NoticeArgs {
  readonly notice: "crash" | "update";
}

const NEW_COMPUTER: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

const WITH_VAULT: AppSnapshot = {
  ...NEW_COMPUTER,
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
};

const NOTHING = () => {};
const DONE = () => Promise.resolve();
const NONE = () => Promise.resolve(null);

/**
 * The setup's first step, or Home once there is a vault, as the app's store says.
 */
function SetupOrHome(): ReactNode {
  const app = useAppStore((state) => state.app);
  const onboarding = useAppStore((state) => state.onboarding);
  if (app === null) return null;
  if (onboarding === null) {
    return (
      <VaultHome
        app={app}
        actions={{
          createProject: NONE,
          createBoard: DONE,
          rename: DONE,
          remove: NONE,
          restore: DONE,
          setStar: DONE,
          move: DONE,
          openBoard: NOTHING,
          closeVault: NOTHING,
        }}
      />
    );
  }
  return (
    <Onboarding
      app={app}
      state={onboarding}
      actions={{
        createVault: DONE,
        openVault: DONE,
        createProject: NONE,
        move: NOTHING,
        finish: NOTHING,
        setUpAgents: NOTHING,
      }}
    />
  );
}

/**
 * The app on a new computer, with the notice over whatever shows.
 */
function NewComputer({ notice }: NoticeArgs): ReactNode {
  const app = useAppStore((state) => state.app);
  useLayoutEffect(() => {
    const { setApp, setOnboarding } = useAppStore.getState();
    setOnboarding({ step: 1, board: null });
    setApp(NEW_COMPUTER);
    return () => {
      setOnboarding(null);
      setApp(null);
    };
  }, []);
  return (
    <ExplorerContext.Provider value={NOTHING}>
      <div className="nui-app nui-root" style={{ height: "100vh" }}>
        <SetupOrHome />
        {notice === "update"
          ? (
            <UpdateToast
              update={{ state: "ready", version: "0.12.0", page: "https://example.com/release" }}
              onRestart={NOTHING}
            />
          )
          : null}
        {notice === "update" || app === null ? null : (
          <CrashNotice
            crash={{ startedAt: "2026-10-06T09:00:00.000Z" }}
            version="0.3.0"
            hasVault={app.vault !== null}
          />
        )}
      </div>
    </ExplorerContext.Provider>
  );
}

const meta: StoryMeta<NoticeArgs> = {
  title: "App/CrashNoticeOnWelcome",
  render: (args) => <NewComputer {...args} />,
  args: { notice: "crash" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits for the setup's first step, then long enough for a toast to have been drawn over it.
 */
async function seeNoToastOverSetup(page: Document): Promise<void> {
  await waitUntil(
    () => (page.querySelector("main")?.textContent ?? "").includes("Get started"),
    "the setup's first step",
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  expectTrue(page.querySelector(".nui-toast") === null, "no toast over the setup");
}

/**
 * On the setup's first step no toast shows.
 */
export const OnTheWelcomeStep: Story<NoticeArgs> = {
  name: "A crash toast waits while the setup shows",
  play: (context: PlayContext<NoticeArgs>) =>
    seeNoToastOverSetup(context.canvasElement.ownerDocument),
};

/**
 * Makes the vault and ends the setup, and answers the words of the toast that then comes.
 */
async function toastAfterSetup(page: Document): Promise<string> {
  useAppStore.getState().setApp(WITH_VAULT);
  useAppStore.getState().setOnboarding(null);
  await waitUntil(() => page.querySelector(".nui-toast") !== null, "the toast");
  return page.querySelector(".nui-toast")?.textContent ?? "";
}

/**
 * With the vault made and the setup done, the toast comes, and still claims no saved work.
 */
export const AfterTheSetup: Story<NoticeArgs> = {
  name: "A crash toast comes after the setup and claims no saved work",
  play: async (context: PlayContext<NoticeArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await seeNoToastOverSetup(page);
    const words = await toastAfterSetup(page);
    expectTrue(words.includes("Notorious closed unexpectedly."), "it says what happened");
    expectTrue(!words.includes("saved"), "it does not claim saved work: there was no vault");
  },
};

/**
 * With a newer version ready, nothing lies over the button that starts the setup.
 */
export const UpdateDuringSetup: Story<NoticeArgs> = {
  name: "The first setup is never covered by the update notice",
  args: { notice: "update" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await seeNoToastOverSetup(page);
    const start = expectDefined(
      [...page.querySelectorAll("main button")].find((button) =>
        button.textContent === "Get started"
      ),
      "the button that starts the setup",
    );
    const box = start.getBoundingClientRect();
    const front = page.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    expectTrue(start.contains(front), "nothing covers the button");
  },
};

/**
 * With the setup done, the notice of the newer version comes.
 */
export const UpdateAfterSetup: Story<NoticeArgs> = {
  name: "The update notice comes once the setup is done",
  args: { notice: "update" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await seeNoToastOverSetup(page);
    const words = await toastAfterSetup(page);
    expectTrue(words.includes("Notorious 0.12.0 is ready"), "it names the newer version");
  },
};
