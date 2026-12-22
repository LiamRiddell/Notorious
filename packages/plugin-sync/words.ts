/**
 * @module
 * The sync plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The sync plugin's English, by id.
 */
export const SYNC_WORDS = {
  plugin: "sync",
  english: {
    "storage.kindLabel":
      "{kind, select, s3 {S3-compatible bucket} webdav {WebDAV folder} other {{kind}}}",
    "storage.description": "{kind}, {place}",
    "storage.kept":
      "Credentials and the vault's sync key are kept in Windows Credential Manager, never in the vault.",
    "storage.unavailable":
      "Storage backends keep their credentials in Windows Credential Manager, which this computer can't reach, so none can be added here.",
    "storage.actionFailed": "Notorious could not change the backend.",
    "storage.actionRefused": "Notorious could not change the backend: {reason}",
    "storage.title": "Storage backends",
    "storage.intro":
      "Your vault stays on this computer and is copied, encrypted, to each backend you add. Syncing to storage you bring is free.",
    "storage.showKey": "Show sync key",
    "storage.add": "Add backend",
    "storage.test": "Test",
    "storage.remove": "Remove",
    "storage.empty":
      "No backend yet. Add a bucket or a WebDAV folder to keep a copy of this vault.",
    "storage.resume": "Carry on",
    "storage.pause": "Pause",
    "storage.cancel": "Cancel",
    "storage.removeTitle": "Remove {name}?",
    "storage.removeDescription":
      "Notorious stops syncing to it and deletes its credentials from this computer. The files already there stay.",
    "storage.copy": "Copy",
    "storage.close": "Close",
    "storage.keyTitle": "Sync key for {vault}",
    "storage.keyDescription":
      "Enter it when you add the same backend on another device, so both can open the vault's files. Keep it private: with it and the backend's credentials, anyone can read the vault.",
    "storage.keyLabel": "Sync key",
    "storage.copied": "Copied to the clipboard.",
    "storage.addRefused": "Notorious could not add the backend.",
    "storage.dialogTitle": "Add a storage backend",
    "storage.dialogDescription":
      "Files are encrypted on this computer before they leave it, so the backend only ever holds encrypted files.",
    "storage.kind": "Kind",
    "storage.kindHint":
      "{kind, select, s3 {AWS S3, Cloudflare R2, Backblaze B2 or MinIO. Use a key that can reach this bucket only.} webdav {Nextcloud or another WebDAV server. Use an app password.} other {{kind}}}",
    "storage.syncKey": "Sync key (optional)",
    "storage.syncKeyDescription":
      "From another device that already syncs this vault. Leave it empty on the first device.",
    "storage.endpoint": "Endpoint",
    "storage.folderAddress": "Folder address",
    "storage.endpointDescription":
      "The provider's address, a host alone, such as https://s3.eu-west-1.amazonaws.com.",
    "storage.folderAddressDescription": "The WebDAV address of the folder the vault goes in.",
    "storage.region": "Region",
    "storage.regionDescription": "Such as us-east-1, or auto for Cloudflare R2.",
    "storage.bucket": "Bucket",
    "storage.accessKey": "Access key ID",
    "storage.userName": "User name",
    "storage.secretKey": "Secret access key",
    "storage.password": "Password",
    "storage.secretDescription": "Kept in Windows Credential Manager. Never shown again.",
    "vaultHome.storage": "Storage",
    "storageStatus.summary": "Storage: {state}",
    "storageStatus.waitingLine": "Added. Not synced from this device yet.",
    "storageStatus.reachedLine": "Reached. It refuses to overwrite a file, as the vault needs.",
    "storageStatus.syncingLine": "Copying the files each side lacks.",
    "storageStatus.syncedLine": "Both sides hold the same files.",
    "storageStatus.offlineLine": "It can't be reached. Notorious tries again on its own.",
    "storageStatus.refusedLine": "It refused. Check its settings and test it again.",
    "storageStatus.pausedLine": "Paused. Nothing is sent to it or read from it.",
    "storageStatus.state":
      "{state, select, waiting {Not synced yet} reached {Reached} syncing {Syncing} synced {Synced} offline {Offline} refused {Refused} paused {Paused} other {{state}}}",
  },
} as const satisfies PluginWordsSlice;
