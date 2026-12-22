# Encrypted vaults

An encrypted vault is a vault whose files are scrambled on your disk. Anyone who copies the vault's
folder, from a backup, a lost drive or a shared computer, sees file names that are already ids and
how big each file is, and nothing else: no board name, no text, no picture. This page says what that
protects, how to make one, how to encrypt a vault you already have, and what to do when a device does
not have the key. The decisions are in ADR-0339
and ADR-0340,
the file format in vault-format.md.

## What it protects, and what it does not

- **It protects the files on this disk.** A copy of the folder cannot be read without the key.
- **It does not protect a running Notorious.** While a vault is open, Notorious reads it, and
  anything that can see your screen or your session can too. Agents you let into a vault see what
  you let them see.
- **It does not protect the device caches yet.** The search index and the crash journal, which live
  in Notorious's own folder and not in the vault, are still plain. They are sealed in a later change.
- **The key is the one way in.** If every device that holds the key is lost and you have not copied it
  somewhere safe, nobody can read the vault, you included. Export is always free: Markdown, CSV and
  JSON Canvas keep your work readable anywhere.

## Making an encrypted vault

In **Create a vault**, tick **Encrypt this vault**. It is off until you choose it. Notorious makes the
vault's key and keeps it in Windows Credential Manager on this computer, before it writes the vault's
first file. If Credential Manager cannot keep it, no vault is made and the dialog says why.

## Encrypting a vault you have

Open **Settings, Vault** and press **Encrypt this vault**. Notorious asks first, and says first that
your work is safe. Then:

- You keep working. Each file is sealed beside its plain copy, checked by reading it back, and only
  then is the plain copy removed, so the vault is readable the whole time.
- A progress bar shows the files done of all of them.
- If Notorious closes, your computer restarts or the disk is full partway, nothing is lost. The vault
  opens as it is, and Notorious carries on by itself. If it stopped for a reason it could not get past,
  Settings says "Encrypting stopped. Your work is safe", and **Carry on** starts it again.
- Until it finishes, do not open the vault with an older Notorious: it would see the sealed files as
  damaged. This version opens it.

The key is the one already kept for the vault (its sync key) or a new one made first. If Notorious
cannot keep it, nothing is changed.

**A vault that syncs to a storage backend** is not encrypted in place yet. The backend holds files
sealed for the backend around plain ones, and they cannot be matched to the encrypted ones. In
**Settings, Storage** remove the backend (the files there stay where they are), encrypt the vault,
then add the backend again to an empty folder.

## The key

In **Settings, Vault**, an encrypted vault offers **Show the key**. It opens a dialog with the key in a
field you can copy. The key is 43 letters, digits, `-` and `_`. Keep it somewhere safe, such as a
password manager, and do not share it: with it and a copy of the folder, anyone can read the vault. It
is shown only when you press the button, only to your window, and agents are never offered it.

## A locked vault

On another device, or after the key was lost from this one, an encrypted vault shows **Locked** in the
vault list, with the words "Your files are safe and unchanged", and **Unlock with a key**. Paste the key
copied from a device that opens the vault. Notorious tries the key on the vault first. A key that is
not its key is refused by name and nothing is kept; a key that opens it is kept in Windows Credential
Manager and the vault opens. A locked vault is never opened as empty and never changed.

## Turning it back

Turning an encrypted vault back to plain is not offered. Export the vault, or copy the boards you want
into a new vault.

## For agents

None of this is available to agents. Creating an encrypted vault, encrypting a vault, unlocking one and
showing its key are commands that only you can run (`app.vault.create` with `encrypted`,
`app.vault.encrypt`, `app.vault.unlock`, `app.vault.key.show`), and none is an MCP tool: an agent that
could call them could lock you out of your own vault.
