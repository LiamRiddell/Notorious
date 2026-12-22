/**
 * Which vault New window shows (#1380, ADR-0271): the newest vault on the recent list that no
 * window shows and whose folder can open, never the vault on screen here; and why not, where no
 * window can open or every vault is open. Then New window through the navigation actions: it asks
 * the host for that vault, closes the Go to panel, and leaves a sentence for a refusal. Hostile: a
 * core that says nothing about windows, ids that are prototype words or look like a vault's, a
 * vault removed between the menu opening and the choice, a host that rejects.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  NEW_WINDOW_ROWS,
  newWindowChoice,
  newWindowReason,
  type NewWindowState,
  newWindowTarget,
} from "../src/newWindow.ts";
import { navActions, setNavHost } from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { VaultRecord } from "../src/types.ts";

const HERE = "01J0000000000000000000000A";
const PERSONAL = "01J0000000000000000000000B";
const ARCHIVE = "01J0000000000000000000000C";
const GONE = "01J0000000000000000000000D";

/**
 * A vault on the recent list.
 */
function listed(id: string, name: string, status: VaultRecord["status"] = null): VaultRecord {
  return { id, name, path: `C:\\Vaults\\${name}`, lastOpened: "2026-11-01T09:00:00.000Z", status };
}

const RECENT = [
  listed(HERE, "Research"),
  listed(PERSONAL, "Personal"),
  listed(GONE, "Gone", "missing"),
  listed(ARCHIVE, "Archive 2025"),
];

/**
 * The app showing Research, with the host's window state.
 */
function app(
  windows: NewWindowState["windows"],
  recent: readonly VaultRecord[] = RECENT,
): NewWindowState {
  return {
    vault: { id: HERE, name: "Research", path: "C:\\Vaults\\Research" },
    recent,
    ...(windows === undefined ? {} : { windows }),
  };
}

const OPEN = { canOpen: true, elsewhere: [] };

Deno.test("new window: the vaults it can show, newest first, never the one here", () => {
  const choice = newWindowChoice(app(OPEN));
  assertEquals(choice.ready, true);
  if (!choice.ready) return;
  // Gone's folder is missing, so it cannot open in any window.
  assertEquals(choice.vaults.map((vault) => vault.name), ["Personal", "Archive 2025"]);
  assertEquals(newWindowTarget(app(OPEN), undefined), RECENT[1]);
  assertEquals(newWindowTarget(app(OPEN), ARCHIVE), RECENT[3]);
});

Deno.test("new window: a vault another window shows is skipped, and with none left it says so", () => {
  const elsewhere = { canOpen: true, elsewhere: [PERSONAL] };
  assertEquals(newWindowTarget(app(elsewhere), undefined), RECENT[3]);
  const all = { canOpen: true, elsewhere: [PERSONAL, ARCHIVE, GONE] };
  assertEquals(newWindowChoice(app(all)), { ready: false, reason: "all-open" });
  assertEquals(newWindowTarget(app(all), undefined), "Every vault on your list is already open.");
  // One vault, shown here: nothing else to show.
  assertEquals(newWindowChoice(app(OPEN, [listed(HERE, "Research")])), {
    ready: false,
    reason: "all-open",
  });
  // With no vault on screen, the newest on the list opens.
  const launcher = { ...app(OPEN), vault: null };
  assertEquals(newWindowTarget(launcher, undefined), RECENT[0]);
});

Deno.test("new window: no room for a window, or a core that says nothing about windows, is unavailable", () => {
  for (const windows of [undefined, { canOpen: false, elsewhere: [] }]) {
    assertEquals(newWindowChoice(app(windows)), { ready: false, reason: "unavailable" });
    assertEquals(newWindowTarget(app(windows), PERSONAL), "Another window can't open right now.");
  }
  assertEquals(newWindowChoice(null), { ready: false, reason: "unavailable" });
  assertEquals(newWindowReason("unavailable"), "Another window can't open right now.");
  assertEquals(newWindowReason("all-open"), "Every vault on your list is already open.");
  assertEquals(
    newWindowReason("unreachable"),
    "The other vaults on your list can't be opened right now.",
  );
});

Deno.test("new window: vaults no window shows that cannot open are said apart from all open", () => {
  // Personal is in another window, Archive and Gone cannot be opened.
  const recent = [listed(HERE, "Research"), listed(PERSONAL, "Personal"), RECENT[2], {
    ...listed(ARCHIVE, "Archive 2025"),
    status: "newer" as const,
  }].filter((vault) => vault !== undefined);
  const elsewhere = { canOpen: true, elsewhere: [PERSONAL] };
  assertEquals(newWindowChoice(app(elsewhere, recent)), { ready: false, reason: "unreachable" });
  assertEquals(
    newWindowTarget(app(elsewhere, recent), undefined),
    "The other vaults on your list can't be opened right now.",
  );
});

Deno.test("new window: a vault named that it cannot show says which way it cannot", () => {
  const elsewhere = { canOpen: true, elsewhere: [ARCHIVE] };
  assertEquals(newWindowTarget(app(elsewhere), HERE), "Research is already open in this window.");
  assertEquals(newWindowTarget(app(elsewhere), ARCHIVE), "Archive 2025 is open in another window.");
  assertEquals(newWindowTarget(app(elsewhere), GONE), "Gone cannot be opened from here.");
  assertEquals(
    newWindowTarget(app(elsewhere), "01J0000000000000000000000Z"),
    "That vault is not in the list.",
  );
});

Deno.test("new window: hostile ids name nothing, and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    const look = "01J000000000000000000000\u041E" + "A";
    for (const id of [...PROTOTYPE_WORDS, "", look, ` ${PERSONAL}`, PERSONAL.toLowerCase()]) {
      assertEquals(newWindowTarget(app(OPEN), id), "That vault is not in the list.", id);
    }
    // A list whose names are prototype words is read as names.
    const odd = PROTOTYPE_WORDS.map((word, index) =>
      listed(`01J00000000000000000000${String(index).padStart(3, "0")}`, word)
    );
    const choice = newWindowChoice(app(OPEN, odd));
    assertEquals(choice.ready && choice.vaults.map((vault) => vault.name), [...PROTOTYPE_WORDS]);
  });
  assertEquals(NEW_WINDOW_ROWS, 8);
});

/**
 * Starts from the app showing Research with the window state given, no notice, and a host that
 * records what it is asked to show.
 */
function start(windows: NewWindowState["windows"], open?: (vault: string) => Promise<void>) {
  const asked: string[] = [];
  const shown = { ...app(windows), entries: [], defaultLocation: "C:\\Vaults", person: "Sam" };
  useAppStore.getState().setApp(shown);
  useNavStore.setState({ panel: { column: null, query: "" }, notice: null, vaultDialog: null });
  setNavHost({
    openVault: () => Promise.resolve(),
    chooseVault: () => {},
    newBoard: () => Promise.resolve(),
    openInWindow: open ?? ((vault) => {
      asked.push(vault);
      return Promise.resolve();
    }),
  });
  return asked;
}

Deno.test("nav: New window asks the host for the newest vault, or the one named, and closes the panel", async () => {
  const asked = start(OPEN);
  await navActions.newWindow();
  assertEquals(asked, [PERSONAL]);
  assertEquals(useNavStore.getState().panel, null);
  await navActions.newWindow(ARCHIVE);
  assertEquals(asked, [PERSONAL, ARCHIVE]);
  assertEquals(useNavStore.getState().notice, null);
  setNavHost(null);
});

Deno.test("nav: New window that cannot run leaves the reason and asks the host for nothing", async () => {
  const asked = start({ canOpen: false, elsewhere: [] });
  await navActions.newWindow();
  assertEquals(useNavStore.getState().notice, "Another window can't open right now.");
  start({ canOpen: true, elsewhere: [PERSONAL, ARCHIVE, GONE] });
  await navActions.newWindow();
  assertEquals(useNavStore.getState().notice, "Every vault on your list is already open.");
  start(OPEN);
  await navActions.newWindow(HERE);
  assertEquals(useNavStore.getState().notice, "Research is already open in this window.");
  assertEquals(asked, []);
  // No host yet (the app not wired): said by name, never thrown.
  start(OPEN);
  setNavHost(null);
  await navActions.newWindow();
  assertEquals(useNavStore.getState().notice, "Personal cannot be opened from here.");
});

Deno.test("nav: a host that refuses New window leaves the core's sentence, and the screen as it was", async () => {
  start(
    OPEN,
    () => Promise.reject(new Error("Sixteen windows are open; close one to open another")),
  );
  await navActions.newWindow();
  assertEquals(
    useNavStore.getState().notice,
    "Sixteen windows are open; close one to open another",
  );
  assertEquals(useAppStore.getState().app?.vault?.id, HERE);
  setNavHost(null);
});

Deno.test("nav: New vault and Open vault open their dialog over whatever is shown", () => {
  start(OPEN);
  navActions.newVault();
  assertEquals(useNavStore.getState().vaultDialog, "create");
  assertEquals(useNavStore.getState().panel, null, "the Go to panel closes");
  navActions.openVault();
  assertEquals(useNavStore.getState().vaultDialog, "open");
  useNavStore.getState().setVaultDialog(null);
  setNavHost(null);
});
