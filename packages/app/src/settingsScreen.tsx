/**
 * @module
 * Settings (docs/product/app-flows.md, S-SETTINGS): in place of Home, with its sections down
 * the side and Back, or Escape, to where Home was. Built here: General (on launch, closing the
 * last window, language), Appearance (theme, Reduce motion), Notes and numbers (exchange rates), Keyboard (Check
 * spelling while typing, single-key shortcuts on or off, and every shortcut, searchable), Privacy
 * (Link previews and Check for updates), Agents (models with their keys, the agents added by name
 * with their keys, #1558, and the address an agent connects to), Vault (its name and
 * folder, how long it keeps every change, its encryption, the encryption plugin's while it is on,
 * ADR-0398, its health, Remove from this device's list), Storage
 * (the sync plugin's page, listed only while that plugin is on, ADR-0383) and About (the version, the open source licenses and the source code, #1201). Every change
 * applies at once through a registered command. Interface size, Updates and Change scope wait for
 * the features they set.
 */
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { PREFERENCE_CHOICES, type Retention } from "@notorious/protocol";
import { createFormats, type Formats, SHIPPED_LANGUAGES } from "@notorious/i18n";
import { appTranslator, type Translate, useFormats, useTranslate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import { WithMessages } from "./withMessages.tsx";
import { restoreFocusAfterSettings, sceneOf, takeFocusForSettings } from "./settingsFocus.ts";
import { AgentAddress } from "./onboarding.tsx";
import type { AppCommandPort, SettingsViewProps } from "./plugins/appViews.ts";
import { useSettingsView } from "./plugins/pluginAppViews.tsx";
import { type ShortcutGroup, shortcutGroups } from "./keyboard/shortcutGroups.ts";
import { useShortcutGroups, WithToolWords } from "./keyboard/shortcutWords.tsx";
import { listenForSettingsEscape } from "./keyboard/settingsKeys.ts";
import { HealthList } from "./vaultHealth.tsx";
import { UpdateFailed } from "./whatsNew.tsx";
import { SHOW_IN_EXPLORER, useExplorer } from "./explorer.tsx";
import { ForgetVaultConfirm } from "./forgetVaultConfirm.tsx";
import type { AppSnapshot, Preferences, UpdateStatus } from "./types.ts";
import { AgentKeys } from "./agentKeys.tsx";
import type { AgentKeyActions } from "./agentKeyActions.ts";
export { agentKeyActions } from "./agentKeyActions.ts";
import type { ExchangeRatesStatusView, OpenSourceNoticesView } from "@notorious/protocol";
import { OpenSourceLicenses } from "./openSourceNotices.tsx";
import { useCrashWords, useScreenParts } from "./crashParts.tsx";
import type { CrashLogSource } from "./crashFacts.ts";
import { Labs, type SetPlugin } from "./labsSettings.tsx";
import { FindSetting, useSettingsFind } from "./settingsFind.tsx";
import { sectionIsShown } from "./settingsIndex.ts";
import { HistoryKept, shownRetention } from "./settingsHistory.tsx";
import { WheelChoiceSettings, type WheelWords } from "./wheelChoicePicker.tsx";

/**
 * A section of Settings.
 */
export type SettingsSection =
  | "general"
  | "appearance"
  | "numbers"
  | "keyboard"
  | "privacy"
  | "agents"
  | "vault"
  | "storage"
  | "labs"
  | "about";

/**
 * The sections, in the sidebar's order, with their icons.
 */
export const SETTINGS_SECTIONS: readonly {
  id: SettingsSection;
  message: MessageId;
  icon: string;
}[] = [
  { id: "general", message: "settings.section.general", icon: "settings" },
  { id: "appearance", message: "settings.section.appearance", icon: "palette" },
  { id: "numbers", message: "settings.section.numbers", icon: "calculator" },
  { id: "keyboard", message: "settings.section.keyboard", icon: "keyboard" },
  { id: "privacy", message: "settings.section.privacy", icon: "lock" },
  { id: "agents", message: "settings.section.agents", icon: "assistant" },
  { id: "vault", message: "settings.section.vault", icon: "database" },
  { id: "storage", message: "settings.section.storage", icon: "cloud" },
  { id: "labs", message: "settings.section.labs", icon: "puzzle" },
  { id: "about", message: "settings.section.about", icon: "info" },
];

/**
 * What Settings asks the app to do.
 */
export interface SettingsActions {
  setPreference<Name extends keyof Preferences>(name: Name, value: Preferences[Name]): void;
  /**
   * Lists, adds, changes, rekeys and revokes the open vault's agents (`vault.agent.*`, #1558).
   */
  readonly agentKeys: AgentKeyActions;
  /**
   * Takes the open vault off this device's list and closes it.
   */
  forgetVault(): void;
  /**
   * Runs app commands for a section a plugin draws (ADR-0383); absent where the app cannot, and
   * such a section then draws with no actions.
   */
  readonly commands?: AppCommandPort;
  /**
   * Sets how long the open vault keeps every change (`app.vault.retention`). Resolves once the
   * core has it, and rejects with the core's reason when it refuses.
   */
  setRetention(retention: Retention): Promise<void>;
  /** Turns a plugin on or off, or back to the build's choice (`app.plugin.set`, Labs). */
  readonly setPlugin?: SetPlugin;
  choose(section: SettingsSection): void;
  back(): void;
  /**
   * Tries a failed update again.
   */
  retryUpdate?(): void;
  /**
   * Reads the license and the third-party notices the build carries (`app.notices.read`, #1201).
   */
  readNotices?(): Promise<OpenSourceNoticesView>;
  /**
   * The local crash log, for About's Crash reports with Clear (#1272).
   */
  readonly crashLog?: CrashLogSource | undefined;
  /**
   * Opens a web address in the browser (`app.link.open`): About's link to the source. Resolves
   * whether the browser was opened.
   */
  openLink?(address: string): Promise<boolean>;
}

/**
 * The preferences as shown: the app's, or the defaults from a core that sends none.
 */
export function shownPreferences(app: AppSnapshot): Preferences {
  return app.preferences ?? { launch: "last", theme: "system" };
}

/**
 * Settings, on the section chosen, once its messages have arrived (ADR-0275).
 */
export function SettingsScreen(props: SettingsScreenProps): ReactNode {
  return (
    <WithMessages slice="settings">
      <SettingsPage {...props} />
    </WithMessages>
  );
}

/**
 * What Settings is given.
 */
interface SettingsScreenProps {
  readonly app: AppSnapshot;
  readonly section: SettingsSection;
  readonly actions: SettingsActions;
}

function SettingsPage(props: SettingsScreenProps): ReactNode {
  const { app, section, actions } = props;
  const translate = useTranslate();
  useEffect(() => listenForSettingsEscape(actions.back), [actions.back]);
  // The keyboard goes into Settings as it draws and, once it is left and nothing took it, to the
  // mark (settingsFocus.ts, ADR-0574).
  useEffect(() => {
    takeFocusForSettings(sceneOf(document));
    return () => {
      // The screen that replaces Settings draws in the same commit; look once it has.
      requestAnimationFrame(() => restoreFocusAfterSettings(sceneOf(document)));
    };
  }, []);
  // Storage is the sync plugin's: listed only while it is on, and Labs in its place when off.
  const storage = useSettingsView("storage");
  // A section held back (Numbers, ADR-0421) opens General instead.
  const shown = section === "storage" && storage === undefined
    ? "labs"
    : sectionIsShown(section)
    ? section
    : "general";
  const found = useSettingsFind(translate, shown);
  // The section Settings opened on: the column fades in only when another one is switched to.
  const first = useRef(shown);
  const switched = useRef(false);
  if (shown !== first.current) switched.current = true;
  // Below bp-narrow the sections are a drawer over the page, opened from the page's menu button
  // (#3310); at any other width the state is not read. A choice, a press outside and Escape close it.
  const [drawer, setDrawer] = useState(false);
  const choose = (section: SettingsSection) => {
    setDrawer(false);
    actions.choose(section);
  };
  return (
    <div
      className="nui-workspace relative"
      role="tabpanel"
      aria-label={translate("settings.title")}
    >
      <Nui.Sidebar
        id="settings-sidebar"
        open={drawer}
        onClose={() => setDrawer(false)}
        label={translate("settings.title")}
        header={
          <span className="contents rtl:[&_.nui-icon]:-scale-x-100">
            <Nui.Button
              variant="ghost"
              surface="ground"
              icon="arrow-left"
              onClick={actions.back}
            >
              {translate("settings.back")}
            </Nui.Button>
          </span>
        }
      >
        <FindSetting found={found} choose={choose} />
        <Nui.SidebarGroup label={translate("settings.title")}>
          {SETTINGS_SECTIONS.filter((item) =>
            (item.id !== "storage" || storage !== undefined) && sectionIsShown(item.id) &&
            found.keeps(item.id)
          ).map((
            item,
          ) => (
            <Nui.SidebarItem
              key={item.id}
              icon={item.icon}
              label={translate(item.message)}
              active={item.id === shown}
              onClick={() => choose(item.id)}
            />
          ))}
        </Nui.SidebarGroup>
      </Nui.Sidebar>
      <SectionPage
        app={app}
        section={shown}
        actions={actions}
        storage={storage}
        swap={switched.current}
        menu={{ open: drawer, toggle: () => setDrawer(!drawer) }}
      />
    </div>
  );
}

/**
 * The page for one section.
 */
function SectionPage(
  props: {
    readonly app: AppSnapshot;
    readonly section: SettingsSection;
    readonly actions: SettingsActions;
    readonly storage: ComponentType<SettingsViewProps> | undefined;
    /**
     * Whether a section other than the first shown has been switched to, so the column cross
     * fades in (design 4.2.2).
     */
    readonly swap: boolean;
    /**
     * The sections' drawer in a narrow window: whether it is open and how the page's menu button
     * toggles it.
     */
    readonly menu: { readonly open: boolean; readonly toggle: () => void };
  },
): ReactNode {
  const { app, actions, storage: Storage } = props;
  const translate = useTranslate();
  const preferences = shownPreferences(app);
  // The Sections keep their own rhythm (section-padding above and below, 48 between two), so
  // the column adds no gap. A page's hidden heading sits outside it, so the first Section is
  // still the column's first child and starts with no padding above (#1178).
  const page = (
    title: MessageId,
    description: string,
    children: ReactNode,
    heading: MessageId | null = null,
  ) => (
    <Nui.Page
      variant="column"
      titleSize="title-lg"
      title={translate(title)}
      description={description}
      sidebarId="settings-sidebar"
      sidebarOpen={props.menu.open}
      onMenu={props.menu.toggle}
    >
      {heading === null ? null : <h2 className="sr-only">{translate(heading)}</h2>}
      <div
        key={props.section}
        data-settings-content=""
        {...(props.swap ? { "data-swap": "" } : {})}
      >
        {children}
      </div>
    </Nui.Page>
  );
  switch (props.section) {
    case "general":
      return page(
        "settings.section.general",
        translate("settings.page.generalDescription"),
        <General preferences={preferences} actions={actions} />,
      );
    case "appearance":
      return page(
        "settings.section.appearance",
        translate("settings.page.appearanceDescription"),
        <Appearance preferences={preferences} actions={actions} />,
      );
    case "numbers":
      return page(
        "settings.section.numbers",
        translate("settings.page.numbersDescription"),
        <Numbers
          preferences={preferences}
          status={app.exchangeRates ?? null}
          actions={actions}
        />,
      );
    case "keyboard":
      return page(
        "settings.section.keyboard",
        translate("settings.page.keyboardDescription"),
        <WithToolWords>
          <Keyboard preferences={preferences} actions={actions} />
        </WithToolWords>,
      );
    case "privacy":
      return page(
        "settings.section.privacy",
        translate("settings.page.privacyDescription"),
        <Privacy preferences={preferences} actions={actions} />,
      );
    case "agents":
      return page(
        "settings.section.agents",
        translate("settings.page.agentsDescription"),
        <Agents app={app} actions={actions} />,
        "settings.agents.heading",
      );
    case "vault":
      return page(
        "settings.section.vault",
        app.vault === null
          ? translate("settings.page.vaultNone")
          : translate("settings.page.vaultOpen", { name: app.vault.name }),
        <Vault app={app} actions={actions} />,
        app.vault === null ? null : "settings.vault.heading",
      );
    case "storage":
      return page(
        "settings.section.storage",
        app.vault === null
          ? translate("settings.page.storageNone")
          : translate("settings.page.storageDescription"),
        app.vault === null || Storage === undefined ? null : (
          <Storage
            app={app}
            {...(actions.commands === undefined ? {} : { commands: actions.commands })}
          />
        ),
      );
    case "labs":
      return page(
        "settings.section.labs",
        translate("settings.page.labsDescription"),
        <Labs plugins={app.plugins} setPlugin={actions.setPlugin ?? (() => {})} />,
        "settings.labs.heading",
      );
    default:
      return page(
        "settings.section.about",
        "",
        <About
          version={app.version ?? ""}
          update={app.update}
          onRetry={props.actions.retryUpdate ?? (() => {})}
          readNotices={props.actions.readNotices}
          openLink={props.actions.openLink}
          crashLog={props.actions.crashLog}
        />,
      );
  }
}

/**
 * The language choice from what the radio group reports: `auto`, or a language the app ships;
 * anything else is no choice (undefined), so the setting is left as it was.
 */
export function languageChoice(value: string): Preferences["language"] {
  const choice = PREFERENCE_CHOICES.language.find((candidate) => candidate === value);
  return choice;
}

/**
 * The Language setting (#1057): follow the system, or one of the languages the app ships, each
 * named in itself. Applies at once through `app.preference.set`.
 */
function LanguageField(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  const title = translate("settings.language.title");
  return (
    <Nui.Field
      label={title}
      description={translate("settings.language.description")}
      data-setting="language"
    >
      <Nui.RadioGroup
        label={title}
        value={props.preferences.language ?? "auto"}
        onValueChange={(value) => {
          const choice = languageChoice(value);
          if (choice !== undefined) props.actions.setPreference("language", choice);
        }}
        items={[
          {
            value: "auto",
            label: translate("settings.language.automatic"),
            description: translate("settings.language.automaticDescription"),
          },
          ...SHIPPED_LANGUAGES.map((entry) => ({ value: entry.code, label: entry.name })),
        ]}
      />
    </Nui.Field>
  );
}

function General(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Section collapsible={false} divider={false}>
      <Nui.Field label={translate("settings.launch.title")} data-setting="launch">
        <Nui.RadioGroup
          label={translate("settings.launch.title")}
          value={props.preferences.launch}
          onValueChange={(value) =>
            props.actions.setPreference("launch", value === "launcher" ? "launcher" : "last")}
          items={[
            {
              value: "last",
              label: translate("settings.launch.last"),
              description: translate("settings.launch.lastDescription"),
            },
            {
              value: "launcher",
              label: translate("settings.launch.launcher"),
              description: translate("settings.launch.launcherDescription"),
            },
          ]}
        />
      </Nui.Field>
      <Nui.Field label={translate("settings.close.title")} data-setting="close">
        <Nui.RadioGroup
          label={translate("settings.close.title")}
          value={props.preferences.close ?? "tray"}
          onValueChange={(value) =>
            props.actions.setPreference("close", value === "quit" ? "quit" : "tray")}
          items={[
            {
              value: "tray",
              label: translate("settings.close.tray"),
              description: translate("settings.close.trayDescription"),
            },
            {
              value: "quit",
              label: translate("settings.close.quit"),
              description: translate("settings.close.quitDescription"),
            },
          ]}
        />
      </Nui.Field>
      <LanguageField preferences={props.preferences} actions={props.actions} />
    </Nui.Section>
  );
}

/**
 * The Reduce motion setting's value from what the segmented control reports: anything that is
 * not On or Off follows the system.
 */
export function motionChoice(value: string): Preferences["motion"] {
  return value === "on" || value === "off" ? value : "system";
}

/**
 * The Reduce motion field (design specification 5.4, ADR-0412): System, On or Off, changed through
 * `app.preference.set` like every setting, and read by the page's motion policy.
 */
function ReduceMotionField(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Field
      label={translate("settings.motion.title")}
      description={translate("settings.motion.description")}
      data-setting="motion"
    >
      <Nui.SegmentedControl
        label={translate("settings.motion.title")}
        value={props.preferences.motion ?? "system"}
        onValueChange={(value) => props.actions.setPreference("motion", motionChoice(value))}
        items={[
          { value: "system", label: translate("settings.motion.system") },
          { value: "on", label: translate("settings.motion.on") },
          { value: "off", label: translate("settings.motion.off") },
        ]}
      />
    </Nui.Field>
  );
}

/**
 * The theme's value from what the option cards report.
 */
export function themeChoice(value: string): Preferences["theme"] {
  return value === "light" || value === "dark" ? value : "system";
}

function Appearance(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Section collapsible={false} divider={false}>
      <Nui.Field label={translate("settings.theme.title")} data-setting="theme">
        <Nui.OptionCardGroup
          label={translate("settings.theme.title")}
          columns={3}
          value={props.preferences.theme}
          onValueChange={(value) => props.actions.setPreference("theme", themeChoice(value))}
          items={[
            {
              value: "light",
              title: translate("settings.theme.light"),
              description: translate("settings.theme.lightDescription"),
              thumbnail: "sunrise",
            },
            {
              value: "dark",
              title: translate("settings.theme.dark"),
              description: translate("settings.theme.darkDescription"),
              thumbnail: "ink",
            },
            {
              value: "system",
              title: translate("settings.theme.system"),
              description: translate("settings.theme.systemDescription"),
              thumbnail: "dusk",
            },
          ]}
        />
      </Nui.Field>
      <ReduceMotionField preferences={props.preferences} actions={props.actions} />
      <OnOffSwitch name="contrast" words="settings.contrast" {...props} />
      <OnOffSwitch name="precise" words="settings.precise" {...props} />
    </Nui.Section>
  );
}

/**
 * The shortcut groups with only the rows whose name or keys hold `query`, ignoring case.
 */
export function matchingShortcuts(
  query: string,
  all: readonly ShortcutGroup[] = shortcutGroups(),
): readonly ShortcutGroup[] {
  const wanted = query.trim().toLocaleLowerCase();
  if (wanted === "") return all;
  return all.map((group) => ({
    ...group,
    rows: group.rows.filter((row) =>
      `${row.title} ${row.keys}`.toLocaleLowerCase().includes(wanted)
    ),
  })).filter((group) => group.rows.length > 0);
}

/**
 * The longest reason for a failed rates download that Settings shows.
 */
const MAX_RATES_PROBLEM = 200;

/**
 * What Settings says about the exchange rates the core keeps, one line each: the day they
 * describe, when they were fetched, and why the last download failed. A part the core does not
 * send, or sends in a form that cannot be read, is left out.
 */
export function exchangeRateLines(
  status: ExchangeRatesStatusView | null,
  say: Translate = (id, values) => appTranslator.translate(id, values),
  formats: Formats = createFormats(appTranslator.current.language),
): { readonly label: string; readonly value: string }[] {
  if (status === null) return [];
  const lines: { label: string; value: string }[] = [];
  const day = status.day === null ? Number.NaN : Date.parse(`${status.day}T00:00:00Z`);
  if (!Number.isNaN(day)) {
    // The day is a calendar day, so it is written in UTC and never slips into the day before.
    const calendar = createFormats(formats.language, { timeZone: "UTC" });
    lines.push({ label: say("settings.rates.day"), value: calendar.date(day, "long") });
  }
  const checked = status.checked === null ? Number.NaN : Date.parse(status.checked);
  if (!Number.isNaN(checked)) {
    lines.push({ label: say("settings.rates.checked"), value: formats.dateTime(checked) });
  }
  const problem = status.problem?.trim() ?? "";
  if (problem !== "") {
    const cut = problem.length > MAX_RATES_PROBLEM
      ? `${problem.slice(0, MAX_RATES_PROBLEM - 1)}…`
      : problem;
    lines.push({ label: say("settings.rates.problem"), value: cut });
  }
  return lines;
}

function Numbers(
  props: {
    readonly preferences: Preferences;
    readonly status: ExchangeRatesStatusView | null;
    readonly actions: SettingsActions;
  },
): ReactNode {
  const translate = useTranslate();
  const formats = useFormats();
  return (
    <Nui.Section collapsible={false} divider={false}>
      <OnOffSwitch name="exchangeRates" words="settings.rates" {...props} />
      {exchangeRateLines(props.status, translate, formats).map((line) => (
        <Nui.PropertyRow key={line.label} label={line.label} value={line.value} />
      ))}
    </Nui.Section>
  );
}

/**
 * A setting that is on or off, as a switch: Exchange rates (ADR-0073), Link previews (#182,
 * ADR-0268), Check for updates (#1203, ADR-0313) or Check spelling (#212). Its description says
 * what on or off does; a preference an older core leaves out reads as its default, the first
 * choice.
 */
function OnOffSwitch(
  props: {
    readonly name:
      | "exchangeRates"
      | "linkPreviews"
      | "updates"
      | "spelling"
      | "contrast"
      | "precise";
    readonly words:
      | "settings.rates"
      | "settings.previews"
      | "settings.updates"
      | "settings.spelling"
      | "settings.contrast"
      | "settings.precise";
    readonly preferences: Preferences;
    readonly actions: SettingsActions;
  },
): ReactNode {
  const translate = useTranslate();
  const name = props.name;
  const on = (props.preferences[name] ?? PREFERENCE_CHOICES[name][0]) === "on";
  const title = translate(`${props.words}.title`);
  return (
    <Nui.Field
      label={title}
      orientation="horizontal"
      description={translate(`${props.words}.${on ? "on" : "off"}Description`)}
      data-setting={props.words.slice("settings.".length)}
    >
      <Nui.Switch
        checked={on}
        onCheckedChange={(checked) => props.actions.setPreference(name, checked ? "on" : "off")}
      >
        {title}
      </Nui.Switch>
    </Nui.Field>
  );
}

/**
 * The Privacy section: whether Notorious fetches the title and thumbnail of a YouTube, Vimeo or
 * Loom link from the provider, and whether it asks GitHub for a newer version.
 */
function Privacy(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  return (
    <Nui.Section collapsible={false} divider={false}>
      <OnOffSwitch name="linkPreviews" words="settings.previews" {...props} />
      <ClearLinkPreviews commands={props.actions.commands} />
      <OnOffSwitch name="updates" words="settings.updates" {...props} />
    </Nui.Section>
  );
}

/**
 * Clear link previews (ADR-0433): lets go of every page preview this device keeps, each fetched
 * again only as the Link previews rules allow. Beside the switch it governs, since Settings,
 * Storage is the sync plugin's and absent while it is off.
 */
function ClearLinkPreviews(props: { readonly commands: AppCommandPort | undefined }): ReactNode {
  const translate = useTranslate();
  const { commands } = props;
  if (commands === undefined) return null;
  return (
    <Nui.Field
      label={translate("settings.previews.clearTitle")}
      description={translate("settings.previews.clearDescription")}
    >
      <Nui.Button
        variant="secondary"
        size="sm"
        onClick={() => void commands.run("app.link.preview.clear", {})}
      >
        {translate("settings.previews.clear")}
      </Nui.Button>
    </Nui.Field>
  );
}

/**
 * The Scroll wheel setting's value from what the radio group reports: Zooms, or anything else as
 * Pans (#2664).
 */
export function wheelChoice(value: string): "pans" | "zooms" {
  return value === "zooms" ? "zooms" : "pans";
}

/**
 * The single-key shortcuts setting's value from what the radio group reports.
 */
export function singleKeysChoice(value: string): "on" | "off" {
  return value === "off" ? "off" : "on";
}

/**
 * Whether a press in the shortcut search empties it: Escape, outside an input method's
 * composition, while the search holds something.
 */
export function clearsSearch(key: string, query: string, composing: boolean): boolean {
  return (key === "Escape" || key === "Esc") && !composing && query !== "";
}

/**
 * The Scroll wheel setting (#2664): the segmented control whose thumb slides between Pans the board
 * and Zooms the board, the demo of the chosen one and its sentence under it (`wheelChoicePicker.tsx`).
 * A choice is kept as it is made, through the same command the banner and the zoom menu run.
 */
function ScrollWheelSetting(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  const words: WheelWords = {
    group: translate("settings.wheel.title"),
    pans: {
      label: translate("settings.wheel.pans"),
      sentence: translate("settings.wheel.pansDescription"),
    },
    zooms: {
      label: translate("settings.wheel.zooms"),
      sentence: translate("settings.wheel.zoomsDescription"),
    },
  };
  return (
    <Nui.Field label={translate("settings.wheel.title")} data-setting="wheel">
      <WheelChoiceSettings
        words={words}
        value={props.preferences.wheel ?? "pans"}
        onChange={(side) => props.actions.setPreference("wheel", wheelChoice(side))}
      />
    </Nui.Field>
  );
}

function Keyboard(
  props: { readonly preferences: Preferences; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  const [query, setQuery] = useState("");
  const all = useShortcutGroups();
  const groups = matchingShortcuts(query, all);
  return (
    <>
      <Nui.Section collapsible={false} divider={false}>
        <OnOffSwitch name="spelling" words="settings.spelling" {...props} />
        <Nui.Field label={translate("settings.singleKeys.title")} data-setting="singleKeys">
          <Nui.RadioGroup
            label={translate("settings.singleKeys.title")}
            value={props.preferences.singleKeys ?? "on"}
            onValueChange={(value) =>
              props.actions.setPreference("singleKeys", singleKeysChoice(value))}
            items={[
              {
                value: "on",
                label: translate("settings.singleKeys.on"),
                description: translate("settings.singleKeys.onDescription"),
              },
              {
                value: "off",
                label: translate("settings.singleKeys.off"),
                description: translate("settings.singleKeys.offDescription"),
              },
            ]}
          />
        </Nui.Field>
        <ScrollWheelSetting {...props} />
      </Nui.Section>
      <Nui.Section collapsible={false} divider={false}>
        {/* Headings step down one level at a time: the page's, this, then each group's. */}
        <h2 className="sr-only">{translate("settings.shortcuts.heading")}</h2>
        <Nui.Input
          type="search"
          icon="search"
          placeholder={translate("settings.shortcuts.search")}
          aria-label={translate("settings.shortcuts.search")}
          className="w-[var(--menu-width)]"
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Escape empties a search first; in an empty one it leaves Settings.
            if (!clearsSearch(event.key, query, event.nativeEvent.isComposing)) return;
            event.preventDefault();
            setQuery("");
          }}
        />
        {groups.length === 0
          ? (
            <p className="text-small m-0 text-muted-foreground">
              {translate("settings.shortcuts.noMatch")}
            </p>
          )
          : null}
      </Nui.Section>
      {groups.map((group) => (
        <Nui.Section key={group.title} title={group.title} collapsible={false} divider={false}>
          <Nui.List label={group.title} flush>
            {group.rows.map((row) => (
              <Nui.ListRow key={row.title} size="sm" title={row.title} kbd={row.keys} />
            ))}
          </Nui.List>
        </Nui.Section>
      ))}
    </>
  );
}

function Agents(
  props: { readonly app: AppSnapshot; readonly actions: SettingsActions },
): ReactNode {
  const translate = useTranslate();
  const vault = props.app.vault;
  // The models section at the top is the AI agent plugin's, drawn only while it is on (ADR-0382).
  const Models = useSettingsView("agents");
  const { commands } = props.actions;
  return (
    <>
      {Models === undefined
        ? null
        : <Models app={props.app} {...(commands === undefined ? {} : { commands })} />}
      <Nui.Section
        title={translate("settings.section.agents")}
        collapsible={false}
        divider={false}
      >
        {vault === null
          ? (
            <p className="text-small m-0 text-muted-foreground">
              {translate("settings.agents.openVault")}
            </p>
          )
          : (
            <AgentKeys
              vaultName={vault.name}
              entries={props.app.entries ?? []}
              actions={props.actions.agentKeys}
            />
          )}
        <AgentAddress endpoint={props.app.agentEndpoint ?? null} inSettings />
      </Nui.Section>
    </>
  );
}

function Vault(
  props: { readonly app: AppSnapshot; readonly actions: SettingsActions },
): ReactNode {
  const vault = props.app.vault;
  const translate = useTranslate();
  const explorer = useExplorer();
  // Remove from this device's list asks first (#464).
  const [forgetting, setForgetting] = useState(false);
  // Encryption is the encryption plugin's, drawn only while it is on (ADR-0398), which it always
  // is while an encrypted vault is open (ADR-0362).
  const Encryption = useSettingsView("encryption");
  const { commands } = props.actions;
  if (vault === null) {
    return (
      <p className="text-small m-0 text-muted-foreground">
        {translate("settings.page.vaultNone")}
      </p>
    );
  }
  return (
    <>
      <Nui.Section collapsible={false} divider={false}>
        {/* Name stacks its label over its value, as Location below it does (#1188). */}
        <Nui.Field label={translate("settings.vault.name")}>
          <span className="text-body [overflow-wrap:anywhere]">{vault.name}</span>
        </Nui.Field>
        <Nui.Field
          label={translate("settings.vault.location")}
          description={translate("settings.vault.locationDescription")}
        >
          <div className="flex flex-wrap items-center gap-[var(--space-2)]">
            <Nui.PathText path={vault.path} variant="small" muted={false} />
            {explorer === null
              ? null
              : (
                <Nui.Button variant="outline" size="sm" onClick={() => explorer(vault.path)}>
                  {SHOW_IN_EXPLORER}
                </Nui.Button>
              )}
          </div>
        </Nui.Field>
      </Nui.Section>
      <Nui.Section collapsible={false} divider={false}>
        <HistoryKept
          key={vault.id}
          retention={shownRetention(vault)}
          setRetention={props.actions.setRetention}
        />
      </Nui.Section>
      {Encryption === undefined
        ? null
        : <Encryption app={props.app} {...(commands === undefined ? {} : { commands })} />}
      <HealthList health={props.app.health} vault={vault.name} path={vault.path} />
      <Nui.Section collapsible={false} divider={false}>
        <div className="flex flex-wrap items-center gap-[var(--space-2)]">
          <Nui.Button variant="outline" onClick={() => setForgetting(true)}>
            {translate("settings.vault.forget")}
          </Nui.Button>
        </div>
      </Nui.Section>
      {forgetting
        ? (
          <ForgetVaultConfirm
            name={vault.name}
            open
            onRemove={() => {
              setForgetting(false);
              props.actions.forgetVault();
            }}
            onCancel={() => setForgetting(false)}
          />
        )
        : null}
    </>
  );
}

function About(
  props: {
    readonly version: string;
    readonly update?: UpdateStatus | undefined;
    readonly onRetry: () => void;
    readonly readNotices?: (() => Promise<OpenSourceNoticesView>) | undefined;
    readonly openLink?: ((address: string) => Promise<boolean>) | undefined;
    readonly crashLog?: CrashLogSource | undefined;
  },
): ReactNode {
  const translate = useTranslate();
  const parts = useScreenParts();
  const words = useCrashWords();
  return (
    <Nui.Section collapsible={false} divider={false}>
      <UpdateFailed update={props.update} onRetry={props.onRetry} />
      <div className="flex items-center gap-[var(--space-5)]">
        <Nui.Logo variant="app-icon" size={64} platform="windows" label="" />
        <div className="flex min-w-0 flex-col gap-[var(--space-1)]">
          <span className="text-heading">Notorious</span>
          <span className="text-small text-muted-foreground">
            {translate("settings.about.license")}
          </span>
        </div>
      </div>
      <Nui.PropertyRow label={translate("settings.about.version")} value={props.version} mono />
      {props.crashLog === undefined || !parts
        ? null
        : <parts.CrashReports log={props.crashLog} words={words} />}
      <OpenSourceLicenses
        version={props.version}
        readNotices={props.readNotices}
        openLink={props.openLink}
      />
    </Nui.Section>
  );
}
