/**
 * @module
 * The English messages of Settings, a screen that is rarely open, so its words are in the second
 * script and arrive when Settings opens (ADR-0275). The ids and syntax are those of every message
 * (ADR-0272).
 */
import { LABS_MESSAGES } from "./labs.ts";

/**
 * Every English message of Settings, by id.
 */

export const SETTINGS_MESSAGES = {
  ...LABS_MESSAGES,
  "settings.title": "Settings",
  "settings.back": "Back",
  "settings.find.label": "Find a setting",
  "settings.find.none": "No setting matches that.",
  "settings.section.general": "General",
  "settings.section.appearance": "Appearance",
  "settings.section.numbers": "Notes and numbers",
  "settings.section.keyboard": "Keyboard",
  "settings.section.privacy": "Privacy",
  "settings.section.agents": "Agents",
  "settings.section.vault": "Vault",
  "settings.section.storage": "Storage",
  "settings.section.about": "About",
  "settings.page.generalDescription": "Starting Notorious.",
  "settings.page.appearanceDescription": "How Notorious looks on this device.",
  "settings.page.numbersDescription": "How notes work out numbers on this device.",
  "settings.page.keyboardDescription":
    "Typing, and every shortcut by where it works. Shortcuts can't be changed yet.",
  "settings.page.privacyDescription":
    "What Notorious may go online for on this device. Link previews stay off until you turn them on.",
  "settings.page.agentsDescription":
    "The models agents answer with, and the agents you add to your vault.",
  "settings.page.vaultNone": "No vault is open.",
  "settings.page.storageDescription":
    "Where the open vault is copied besides this computer: buckets and WebDAV folders you bring.",
  "settings.page.storageNone": "Open a vault to copy it to storage you bring.",
  // Settings, Storage (#1424): the backends the open vault syncs to on this device.
  "settings.page.vaultOpen": "{name}, the vault open in this window.",
  "settings.language.title": "Language",
  "settings.language.automatic": "Match system",
  "settings.language.automaticDescription":
    "Uses the first of your system's languages that Notorious has, otherwise English.",
  "settings.language.description":
    "The language of Notorious's words, dates and numbers on this device. Exports are the same in every language.",
  "settings.launch.title": "On launch",
  "settings.launch.last": "Reopen my last vault",
  "settings.launch.lastDescription": "The vault that was open, where you left it.",
  "settings.launch.launcher": "Show the vault launcher",
  "settings.launch.launcherDescription": "Choose a vault each time.",
  "settings.close.title": "Close the last window",
  "settings.close.tray": "Keep running in the tray",
  "settings.close.trayDescription": "Agents keep working. Quit from the tray's menu.",
  "settings.close.quit": "Quit Notorious",
  "settings.close.quitDescription": "Agents stop until you open Notorious again.",
  "settings.theme.title": "Theme",
  "settings.theme.light": "Light",
  "settings.theme.lightDescription": "Paper on gray",
  "settings.theme.dark": "Dark",
  "settings.theme.darkDescription": "Ink on black",
  "settings.theme.system": "Match system",
  "settings.theme.systemDescription": "Follows Windows",
  "settings.motion.title": "Reduce motion",
  "settings.motion.description":
    "Menus, panels and the board move less: things fade or appear in place instead of sliding.",
  "settings.motion.system": "Match system",
  "settings.motion.on": "On",
  "settings.motion.off": "Off",
  "settings.contrast.title": "More contrast",
  "settings.contrast.onDescription":
    "Borders, secondary text and focus rings are stronger in light and dark, whatever Windows says.",
  "settings.contrast.offDescription":
    "Off: Notorious follows Windows's contrast setting, and draws its usual colors without it.",
  "settings.precise.title": "Precise selection",
  "settings.precise.onDescription":
    "A marquee takes a block only when at least 90 percent of it is inside, so a large block under small ones is left alone.",
  "settings.precise.offDescription":
    "Off: a marquee takes every block it touches; a long press before dragging takes only what it covers.",
  "settings.rates.title": "Exchange rates",
  "settings.rates.onDescription":
    "Notorious downloads the day's reference rates, so a line such as $100 in GBP converts, offline too.",
  "settings.rates.offDescription":
    "Off: Notorious never goes online for rates. Rates downloaded before still convert.",
  "settings.rates.day": "Rates for",
  "settings.rates.checked": "Last checked",
  "settings.rates.problem": "Last download failed",
  "settings.previews.title": "Link previews",
  "settings.previews.onDescription":
    "Notorious fetches a link's title, description and picture once and keeps them on this device. It fetches automatically only for links you added; for links someone else or an agent added, press Load preview. The site, and the site holding its picture, see your network address when it asks. No cookie or account goes with it.",
  "settings.previews.clearTitle": "Saved link previews",
  "settings.previews.clearDescription":
    "Previews are kept on this device, up to 200 MB, so links show their preview offline.",
  "settings.previews.clear": "Clear link previews",
  "settings.previews.offDescription":
    "Off: Notorious never goes online for a link's title or thumbnail. Links still open and play when you choose.",
  "settings.updates.title": "Check for updates",
  "settings.updates.onDescription":
    "Once a day at most, Notorious asks GitHub which version was published last and tells you when it is newer. GitHub sees your network address when it asks. Nothing about you or your vaults is sent.",
  "settings.updates.offDescription":
    "Off: Notorious never asks whether a newer version exists. Download new versions yourself from its releases page.",
  "settings.spelling.title": "Check spelling",
  "settings.spelling.onDescription":
    "Underlines misspelled words in stickies, notes, text, shapes and frame names while you type. Calculations in notes are never checked.",
  "settings.spelling.offDescription": "Off: no word is underlined while you type.",
  "settings.singleKeys.title": "Single-key shortcuts",
  "settings.singleKeys.on": "On",
  "settings.singleKeys.onDescription": "Letters and digits such as V, N and G run board shortcuts.",
  "settings.singleKeys.off": "Off",
  "settings.singleKeys.offDescription":
    "Letters and digits run nothing on their own, for screen readers.",
  "settings.wheel.title": "Scroll wheel",
  "settings.wheel.pans": "Pans the board",
  "settings.wheel.pansDescription":
    "The wheel scrolls the board, as a touchpad's two fingers do. Ctrl and the wheel zooms.",
  "settings.wheel.zooms": "Zooms the board",
  "settings.wheel.zoomsDescription":
    "A mouse wheel zooms at the pointer, and Shift with the wheel pans sideways. A touchpad still pans.",
  "settings.shortcuts.heading": "Shortcuts by where they work",
  "settings.shortcuts.search": "Search shortcuts",
  "settings.shortcuts.noMatch": "No shortcut matches that.",
  "settings.shortcuts.general": "General",
  "settings.shortcuts.tools": "Tools",
  "settings.shortcuts.onBoard": "On a board",
  "settings.shortcuts.whileEditing": "While editing",
  "settings.agents.heading": "Your agents",
  "settings.agents.openVault": "Open a vault to see its agents.",

  "settings.vault.heading": "The open vault",
  "settings.vault.name": "Name",
  "settings.vault.location": "Location",
  "settings.vault.locationDescription":
    "To move it, move the folder in File Explorer, then locate it when Notorious asks.",
  "settings.vault.forget": "Remove from this device's list",
  "settings.history.title": "Keep every change for",
  "settings.history.description":
    "Older history is thinned to checkpoints, never thrown away. This is the vault's setting, so every device uses it, and agents cannot change it.",
  // Settings, Vault, Encryption (#1484): the open vault's files plain, being sealed or sealed.
  "settings.about.license": "Free software under the GNU Affero General Public License, version 3.",
  "settings.about.version": "Version",
  "settings.about.licenses": "Open source licenses",
  "settings.about.source": "Source code",
  "settings.about.sourceOpen": "Open the source code",
  "settings.about.sourceUnopened":
    "Couldn't open the browser. The source code is at the address above.",
  "settings.about.licensesDescription":
    "The license Notorious is under, and the license and copyright of every package and typeface it is built from.",
  "settings.about.licensesDone": "Done",
  "settings.about.licensesFailed": "Couldn't read the licenses",
  "settings.about.licensesMissing": "This build does not carry this file.",
  "settings.about.licenseHeading": "Notorious",
  "settings.about.noticesHeading": "Third-party notices",
} as const;
