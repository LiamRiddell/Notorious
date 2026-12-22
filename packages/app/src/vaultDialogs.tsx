/**
 * @module
 * The vault dialogs the main menu's File, New vault and Open vault open over any screen (#1380),
 * the same dialogs the launcher opens: New vault asks the name and the folder and makes the vault
 * with `app.vault.create`; Open vault asks for a folder and opens it with `app.vault.open`, offering
 * to make a vault in a folder that holds none. A dialog closes once its command has answered, and a
 * refusal stays in the dialog beside the field it is about, so nothing typed is lost.
 *
 * ```mermaid
 * flowchart LR
 *   MENU["File, New vault or Open vault"] --> STORE["nav store: vaultDialog"]
 *   STORE --> DIALOG["NewVault or OpenVault"]
 *   DIALOG -->|"name and folder"| CREATE["app.vault.create"]
 *   DIALOG -->|"folder"| OPEN["app.vault.open"]
 *   CREATE --> SHOWN["The vault, shown in this window"]
 *   OPEN --> SHOWN
 * ```
 */
import type { ReactNode } from "react";
import { useNavStore } from "./navStore.ts";
import { NewVault, OpenVault, splitFolder } from "./welcome.tsx";

/**
 * What the vault dialogs ask the app to do. Each rejects with the core's refusal, which the dialog
 * shows; each resolves once the vault is shown.
 */
export interface VaultDialogActions {
  createVault(name: string, location: string, encrypted?: boolean): Promise<void>;
  openVault(path: string): Promise<void>;
}

/**
 * The vault dialog the nav store says is open, or nothing.
 */
export function VaultDialogs(
  props: { readonly defaultLocation: string; readonly actions: VaultDialogActions },
): ReactNode {
  const dialog = useNavStore((state) => state.vaultDialog);
  const close = () => useNavStore.getState().setVaultDialog(null);
  const { createVault, openVault } = props.actions;
  // The dialog closes only once its command answers: a refusal keeps it open with the reason.
  const create = async (name: string, location: string, encrypted?: boolean) => {
    await createVault(name, location, encrypted);
    close();
  };
  if (dialog === "create") {
    return <NewVault location={props.defaultLocation} onCreate={create} onClose={close} />;
  }
  if (dialog === "open") {
    return (
      <OpenVault
        onOpen={async (path) => {
          await openVault(path);
          close();
        }}
        onCreateHere={(path) => {
          const { location, name } = splitFolder(path);
          return create(name, location);
        }}
        onClose={close}
      />
    );
  }
  return null;
}
