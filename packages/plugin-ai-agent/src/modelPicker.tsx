/**
 * @module
 * The model chip and its menu as the composer uses them (agent chat step 12c and 12d, ADR-0547,
 * ADR-0548): reads the agent and the providers from the app the core last told, reads the lists of
 * models through `app.provider.models`, and runs the person's choices through registered commands,
 * `app.agent.model.set`, `app.model.favorite` and `app.provider.refresh`, and the way to the
 * provider's settings through `app.chat.provider.open`. It draws nothing from a core that reports no
 * agents.
 *
 * The menu opens from the lists the core kept, with no wait; each provider whose list is none or more
 * than ten minutes old is asked again in the background, and an answer that comes late redraws only
 * the group it belongs to. A model that went away between the menu opening and the pick is refused by
 * the core by code; the menu says so in one calm line, reads its lists again and changes nothing.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant P as Person
 *   participant M as Model menu
 *   participant C as Core
 *   P->>M: opens the menu
 *   M->>C: app.provider.models (lists kept)
 *   C-->>M: names, at once
 *   M->>C: app.provider.models (provider, refresh) for each
 *   C-->>M: a newer list, redraws that group
 *   P->>M: picks a model
 *   M->>C: app.agent.model.set
 *   C-->>M: set, or model.not-listed and nothing changed
 * ```
 */
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { BridgeError, unlessCoreFailed, useAppStore } from "@notorious/app/plugin";
import { PROVIDER_MODELS, type ProviderModelList } from "@notorious/protocol/providers";
import { useTranslate } from "./aiAgentWords.ts";
import { runChatCommand } from "./chatRun.ts";
import { chatStore } from "./chatStore.ts";
import { runAppCommand } from "./modelCommands.ts";
import { windowSendDeps } from "./chatSend.ts";
import { DisabledLine, ModelChip, offAnnouncement } from "./modelChip.tsx";
import { ModelMenu } from "./modelMenu.tsx";
import { chipState, menuChoices, menuProviders } from "./modelMenuData.ts";
import { subscribeToMenuRequests } from "./modelMenuBus.ts";

/**
 * The menu's life: shut, open, or leaving.
 */
type MenuState = "closed" | "open" | "closing";

/**
 * The way to the core for a choice: the board on screen's route, else the window's own port.
 */
function route() {
  return windowSendDeps(chatStore).commands();
}

/**
 * Runs a command that changes what the app says and shows what the core answers.
 */
function runApp(name: string, input: Readonly<Record<string, unknown>>): Promise<void> {
  return runAppCommand(route(), (app) => useAppStore.getState().setApp(app), name, input);
}

/**
 * Reads the lists the core kept for `provider` (every provider when none is named); with `refresh`,
 * asks the provider again first when its list is none or stale. An unreachable core is an empty answer.
 */
async function readLists(
  provider: string | undefined,
  refresh: boolean,
): Promise<readonly ProviderModelList[]> {
  const commands = route();
  if (commands === null) return [];
  const input = {
    ...(provider === undefined ? {} : { provider }),
    ...(refresh ? { refresh } : {}),
  };
  const answer = await commands.command("app.provider.models", input, PROVIDER_MODELS);
  return answer.lists;
}

/**
 * Hands the watchdog a failure of a call to the core that the call is not expected to end in; a
 * refusal, a request never answered and an answer that does not read are said to the person alone.
 */
function reportCoreFailure(failure: unknown): void {
  try {
    unlessCoreFailed(failure, undefined);
  } catch (unexpected) {
    reportError(unexpected);
  }
}

/**
 * Whether the core refused a choice because the provider no longer lists the model.
 */
function wasGone(failure: unknown): boolean {
  return failure instanceof BridgeError && failure.problem === "model.not-listed";
}

/**
 * The lists the menu draws, by provider, kept while it is open.
 */
function useLists(open: boolean, providers: readonly string[]) {
  const [lists, setLists] = useState<ReadonlyMap<string, ProviderModelList>>(new Map());
  const generation = useRef(0);
  const merge = useCallback((answers: readonly ProviderModelList[], gen: number) => {
    if (gen !== generation.current) return;
    setLists((now) => {
      const next = new Map(now);
      for (const answer of answers) next.set(answer.provider, answer);
      return next;
    });
  }, []);
  const read = useCallback(async (provider: string | undefined, refresh: boolean) => {
    const gen = generation.current;
    // A list that cannot be read leaves what the menu has; the provider's status says why.
    const answers = await readLists(provider, refresh).catch((error) =>
      unlessCoreFailed(error, [])
    );
    merge(answers, gen);
  }, [merge]);
  useEffect(() => {
    if (!open) return;
    generation.current += 1;
    void read(undefined, false);
    for (const provider of providers) void read(provider, true);
    return () => {
      generation.current += 1;
    };
  }, [open, providers.join("|"), read]);
  return { lists, read };
}

/**
 * The chip, its menu and, for a turned off agent, its line. Draws nothing for a core that reports
 * no agents, and the menu only while it is open.
 */
export function ModelPicker(): ReactNode {
  const translate = useTranslate();
  const app = useAppStore((state) => state.app);
  const [menu, setMenu] = useState<MenuState>("closed");
  const [notice, setNotice] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const anchor = useRef<HTMLSpanElement>(null);
  const menuId = useId();
  const providerIds = (app?.providers ?? []).map((provider) => provider.id);
  const { lists, read } = useLists(menu !== "closed", providerIds);
  useEffect(() => subscribeToMenuRequests(() => setMenu("open")), []);
  const state = chipState(app);
  if (state === null) return null;
  const close = (restoreFocus: boolean) => {
    setMenu("closing");
    if (restoreFocus) anchor.current?.querySelector("button")?.focus({ preventScroll: true });
  };
  const pick = (provider: string, model: string) => {
    if (route() === null) {
      setNotice(translate("agentChat.model.pickFailed"));
      return;
    }
    void runApp("app.agent.model.set", { provider, model }).then(() => {
      setNotice(null);
      setSaid(translate("agentChat.model.chosen", { model }));
      close(true);
    }, (failure: unknown) => {
      // A refusal the core gave (a model that went away) is said calmly; anything else goes to the
      // watchdog as well, so no failure is lost.
      reportCoreFailure(failure);
      setNotice(
        translate(wasGone(failure) ? "agentChat.model.gone" : "agentChat.model.pickFailed"),
      );
      void read(provider, true);
    });
  };
  const favorite = (provider: string, model: string, on: boolean) => {
    void runApp("app.model.favorite", { provider, model, favorite: on })
      .catch((error) => {
        reportCoreFailure(error);
        setNotice(translate("agentChat.model.pickFailed"));
      });
  };
  const refresh = (provider: string) => {
    void runApp("app.provider.refresh", { provider })
      .then(() => read(provider, false), (error: unknown) => {
        reportCoreFailure(error);
        setNotice(translate("agentChat.model.listFailed"));
      });
  };
  return (
    <>
      <ModelChip
        state={state}
        open={menu === "open"}
        anchor={anchor}
        controls={menuId}
        onPress={() => {
          if (menu === "open") close(true);
          else {
            setNotice(null);
            setMenu("open");
          }
        }}
      />
      <span role="status" className="sr-only" data-model-said="">{said}</span>
      {menu === "closed" ? null : (
        <ModelMenu
          id={menuId}
          providers={menuProviders(app, lists)}
          choices={menuChoices(app)}
          now={Date.now()}
          closing={menu === "closing"}
          notice={notice}
          outside={anchor}
          onGone={() => setMenu((now) => now === "closing" ? "closed" : now)}
          onClose={close}
          onPick={pick}
          onFavorite={favorite}
          onRefresh={refresh}
          onManage={() => {
            close(false);
            runChatCommand("app.chat.provider.open");
          }}
        />
      )}
    </>
  );
}

/**
 * The composer's line for a turned off agent, or nothing when the agent can be asked.
 */
export function AgentOffLine(): ReactNode {
  const translate = useTranslate();
  const app = useAppStore((state) => state.app);
  const state = chipState(app);
  const off = state !== null && state.kind === "off" ? state : null;
  // The live region is there before the line is, so a turn-off in the middle of a session is
  // announced; a region mounted with its text is not.
  return (
    <>
      <span role="status" className="sr-only" data-agent-off-live="">
        {off === null ? "" : offAnnouncement(off, translate)}
      </span>
      {off === null ? null : (
        <DisabledLine
          state={off}
          onChoose={() => runChatCommand("app.chat.model.menu")}
          onFix={() => runChatCommand("app.chat.provider.open")}
        />
      )}
    </>
  );
}
