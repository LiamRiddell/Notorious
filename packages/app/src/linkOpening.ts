/**
 * @module
 * Opening a web page or an email address in the person's own program, and what is said when that
 * cannot be done (ADR-0119, ADR-0676). The page never navigates: it asks the core
 * (`app.link.open`), which opens the address through the system's own library. The system may
 * decline (no browser is set), and the core refuses by name where it has no library to ask; either
 * way the press must not end in silence, so a caller that gets `false` from `openAddress` tells
 * the person in plain words and offers the address to copy.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["a press on a link"] --> ASK["openAddress: app.link.open"]
 *   ASK -->|"opened"| DONE["nothing to say"]
 *   ASK -->|"declined, or refused by the core"| SAY["unopenedWords + Copy address"]
 *   SAY -->|"pressed"| COPY["copyAddress: the clipboard"]
 *   COPY --> TOLD["Address copied, or the address itself when the clipboard refused"]
 * ```
 */
import { LINK_OPENED } from "@notorious/protocol";
import { type Bridge, BridgeError, unlessCoreFailed } from "./bridge.ts";
import { type ClipboardWriter, copyText, pageClipboard } from "./clipboardText.ts";
import { translate } from "./language.ts";
import { type NoticeAction, useNavStore } from "./navStore.ts";
import { sayRefusal } from "./navigation.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * The most characters of an address a notice spells out when it could not be copied; a longer
 * address is cut with an ellipsis.
 */
export const MAX_SPELLED_ADDRESS = 120;

/**
 * Asks the core to open `address` in the person's own program (`app.link.open`). Answers true when
 * it was opened, and false when the system declined or the core refused or did not answer; a failure
 * of the page's own is thrown on, to its watchdog.
 */
export async function openAddress(
  bridge: Pick<Bridge, "command">,
  address: string,
): Promise<boolean> {
  try {
    return (await bridge.command("app.link.open", { href: address }, LINK_OPENED)).shown;
  } catch (error) {
    return unlessCoreFailed(error, false);
  }
}

/**
 * The address as a notice may spell it: whole when short, else cut with an ellipsis.
 */
export function spelledAddress(address: string): string {
  const characters = [...address];
  return characters.length <= MAX_SPELLED_ADDRESS
    ? address
    : `${characters.slice(0, MAX_SPELLED_ADDRESS).join("")}\u2026`;
}

/**
 * The plain words for a link that could not be opened.
 */
export function unopenedWords(): string {
  return translate("link.unopened");
}

/**
 * Copies `address` to the clipboard and answers what to tell the person: that it was copied, or,
 * when the clipboard refused, the address itself so it can still be selected and used.
 */
export async function copyAddress(
  address: string,
  clipboard: ClipboardWriter | undefined = pageClipboard(),
): Promise<string> {
  const outcome = await copyText(clipboard, address);
  return outcome === "copied"
    ? translate("link.addressCopied")
    : translate("link.addressNotCopied", { address: spelledAddress(address) });
}

/**
 * The action that copies `address` and says, through `said`, how it went.
 */
export function copyAddressAction(address: string, said: (words: string) => void): NoticeAction {
  return {
    label: translate("link.copyAddress"),
    run: () => void copyAddress(address).then(said),
  };
}

/**
 * Tells the person, over whatever screen is on, that the link at `address` could not be opened,
 * with Copy address beside the words.
 */
export function sayUnopenedLink(address: string): void {
  const say = (words: string) => useNavStore.getState().setNotice(words);
  useNavStore.getState().setNotice(unopenedWords(), copyAddressAction(address, say));
}

/**
 * The address of the release page of the update on offer, when the app state holds one.
 */
function knownUpdatePage(): string | undefined {
  const update = useAppStore.getState().app?.update;
  return update !== undefined && "page" in update ? update.page : undefined;
}

/**
 * Says what went wrong when getting an update failed. Getting the update opens its release page
 * in the browser, so when the core answered with a refusal and the page's address is known, the
 * person is told the link could not be opened and can copy the address; any other failure is the
 * refusal's own words (`sayRefusal`).
 */
export function sayUpdateRefusal(
  error: unknown,
  page: string | undefined = knownUpdatePage(),
): void {
  if (error instanceof BridgeError && error.reached && typeof page === "string" && page !== "") {
    sayUnopenedLink(page);
    return;
  }
  sayRefusal(error);
}
