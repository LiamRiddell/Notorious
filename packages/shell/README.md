# @notorious/shell

The shell interface and its deno desktop adapter, including the custom window frame on Windows
(`src/win32Frame.ts`), the action contract for the page's title bar (`src/windowFrame.ts`) and the
localhost server that serves pages to windows (`src/pageServer.ts`). See ADR-0009. It also holds the
workers the shell host starts for one request each: the dialog worker (`src/dialogWorker.ts`,
Windows' folder and save dialogs) and the credential worker (`src/credentialWorker.ts`, a secret
kept, read or deleted in Windows Credential Manager through `src/win32Credentials.ts`, see the
ADR-0207 addendum).

May depend on: `@notorious/protocol` (see engineering.md).
