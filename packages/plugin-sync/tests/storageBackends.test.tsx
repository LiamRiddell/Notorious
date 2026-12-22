/**
 * @module
 * Storage in Settings and on the vault's sidebar (#1424, ADR-0333): the form's checks, the list's
 * words and status lines, the dialog in both themes, the summary the sidebar shows, and that the
 * page holds a credential nowhere beyond the form. A backend's reason is drawn as text, never as
 * markup.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { StorageBackendView, StorageView } from "@notorious/protocol";
import {
  AddBackendDialog,
  backendDescription,
  backendFormProblem,
  backendFormReady,
  backendInput,
  backendTitle,
  emptyBackendForm,
  RemoveBackendConfirm,
  StorageBackends,
  storageRefusal,
  SyncKeyShown,
} from "../src/storageBackends.tsx";
import { STATE_ORDER, statusWords, storageSummary } from "../src/storageStatus.ts";
import { StorageSidebarItem } from "../src/storageSidebar.tsx";

const SECRET = "SECRETKEY-0123456789";
const BUCKET: StorageBackendView = {
  id: "01JB8Q00000000000000000ST1",
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  paused: false,
  status: { state: "synced", reason: null, at: "2026-11-03T10:00:00.000Z" },
};
const FOLDER: StorageBackendView = {
  id: "01JB8Q00000000000000000ST2",
  kind: "webdav",
  endpoint: "https://cloud.example.com/remote.php/dav/files/alex/Notorious/",
  region: null,
  bucket: null,
  paused: false,
  status: { state: "refused", reason: "The server refused the user name or password.", at: null },
};
const STORAGE: StorageView = { available: true, keyKept: true, backends: [BUCKET, FOLDER] };
const ACTIONS = {
  addBackend: () => Promise.resolve(),
  testBackend: () => Promise.resolve(),
  pauseBackend: () => Promise.resolve(),
  removeBackend: () => Promise.resolve(),
  showSyncKey: () => Promise.resolve("A".repeat(43)),
};
const FILLED = {
  kind: "s3",
  endpoint: " https://s3.eu-west-1.amazonaws.com ",
  region: " eu-west-1 ",
  bucket: "team-notes",
  user: " AKIAEXAMPLE ",
  secret: `${SECRET}\n`,
  syncKey: "",
} as const;

Deno.test("backendInput: trims each field, keeps region and bucket for a bucket only, and no empty key", () => {
  assertEquals(backendInput(FILLED), {
    kind: "s3",
    endpoint: "https://s3.eu-west-1.amazonaws.com",
    region: "eu-west-1",
    bucket: "team-notes",
    user: "AKIAEXAMPLE",
    secret: SECRET,
  });
  const dav = backendInput({ ...FILLED, kind: "webdav", secret: "  spaced password \r\n" });
  assertFalse("region" in dav);
  assertEquals(dav.secret, "  spaced password ", "a password keeps its own spaces");
  assertEquals(backendInput({ ...FILLED, syncKey: " k " }).syncKey, "k");
});

Deno.test("backendFormReady: every field the kind needs, and nothing refused", () => {
  assert(backendFormReady(FILLED));
  assertFalse(backendFormReady(emptyBackendForm()));
  assertFalse(backendFormReady({ ...FILLED, region: "" }));
  assertFalse(backendFormReady({ ...FILLED, secret: "" }));
  assertFalse(backendFormReady({ ...FILLED, endpoint: "https://s3.\u0430mazonaws.com" }));
  assertFalse(backendFormReady({ ...FILLED, endpoint: "https://AKIA:x@s3.amazonaws.com" }));
  assertFalse(backendFormReady({ ...FILLED, syncKey: "short" }));
  const dav = { ...emptyBackendForm("webdav"), endpoint: FOLDER.endpoint, user: "a", secret: "p" };
  assert(backendFormReady(dav), "a folder needs no region or bucket");
  assertFalse(backendFormReady({ ...dav, endpoint: "http://cloud.example.com/" }));
});

Deno.test("backendFormProblem: says nothing while fields are empty, and why once the address is refused", () => {
  assertEquals(backendFormProblem(emptyBackendForm()), null);
  const early = backendFormProblem({ ...emptyBackendForm(), endpoint: "http://s3.example.com" });
  assert(early?.includes("https"), early ?? "");
  const lookalike = backendFormProblem({ ...FILLED, endpoint: "https://s3-amazonaws.com" });
  assert(lookalike !== null && !lookalike.includes(SECRET));
  const inAddress = backendFormProblem({ ...FILLED, endpoint: `https://u:${SECRET}@a.example` });
  assert(inAddress !== null && !inAddress.includes(SECRET), "never repeats the address");
});

Deno.test("backendTitle and backendDescription: the bucket or folder, the kind and the host, never a credential", () => {
  assertEquals(backendTitle(BUCKET), "team-notes");
  assertEquals(backendTitle(FOLDER), "cloud.example.com/remote.php/dav/files/alex/Notorious");
  assertEquals(backendDescription(BUCKET), "S3-compatible bucket, s3.eu-west-1.amazonaws.com");
  assertEquals(backendDescription(FOLDER), "WebDAV folder, cloud.example.com");
  assertEquals(backendTitle({ ...FOLDER, endpoint: "nonsense" }), "nonsense");
});

Deno.test("storageRefusal: the core's reason cut to a line, or the fallback", () => {
  assertEquals(
    storageRefusal(new Error("That backend is already added."), "x"),
    "That backend is already added.",
  );
  assertEquals(storageRefusal("odd", "fallback"), "fallback");
  for (const edge of TEXT_EDGES) assert(storageRefusal(new Error(edge), "f").length <= 200);
});

Deno.test("statusWords: a word, a tone, and the backend's reason or our line", () => {
  assertEquals(statusWords(FOLDER.status), {
    word: "Refused",
    tone: "danger",
    sentence: "The server refused the user name or password.",
  });
  assertEquals(statusWords(BUCKET.status).tone, "success");
  for (const state of STATE_ORDER) {
    const words = statusWords({ state, reason: null, at: null });
    assert(words.word.length > 0 && words.sentence.endsWith("."), state);
  }
  assertEquals(
    statusWords({ state: "offline", reason: "  ", at: null }).sentence,
    "It can't be reached. Notorious tries again on its own.",
  );
});

Deno.test("storageSummary: the most pressing state across the backends, none without one", () => {
  assertEquals(storageSummary(STORAGE)?.state, "refused");
  assertEquals(storageSummary({ ...STORAGE, backends: [BUCKET] })?.state, "synced");
  const offline = { ...BUCKET, status: { state: "offline" as const, reason: null, at: null } };
  const paused = {
    ...BUCKET,
    paused: true,
    status: { state: "paused" as const, reason: null, at: null },
  };
  assertEquals(
    storageSummary({ ...STORAGE, backends: [paused, BUCKET, offline] })?.state,
    "offline",
  );
  assertEquals(storageSummary({ ...STORAGE, backends: [] }), null);
  assertEquals(storageSummary(null), null);
  assertEquals(storageSummary(undefined), null);
});

Deno.test("storage: the list, the dialogs and the sidebar row render in both themes, with no credential", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <StorageBackends storage={STORAGE} vault="My vault" actions={ACTIONS} />
        <AddBackendDialog keyKept={false} onClose={() => {}} onAdd={() => Promise.resolve()} />
        <RemoveBackendConfirm name="team-notes" onRemove={() => {}} onCancel={() => {}} />
        <SyncKeyShown vault="My vault" syncKey={"A".repeat(43)} onClose={() => {}} />
        <StorageSidebarItem storage={STORAGE} />
      </div>,
    );
    for (
      const text of [
        "team-notes",
        "Refused",
        "The server refused the user name or password.",
        "Add backend",
        "Show sync key",
        "Secret access key",
        "Sync key (optional)",
        "Windows Credential Manager",
        "Storage",
      ]
    ) assertStringIncludes(html, text);
    assertStringIncludes(html, 'type="password"');
    assertFalse(html.includes(SECRET));
  }
});

Deno.test("storage: without Credential Manager Add backend is off and the line says why", () => {
  const html = renderToStaticMarkup(
    <StorageBackends
      storage={{ available: false, keyKept: false, backends: [] }}
      vault="My vault"
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(html, "can&#x27;t reach");
  assertStringIncludes(html, "disabled");
  assertStringIncludes(html, "No backend yet");
  assertFalse(html.includes("Show sync key"), "no key, nothing to show");
});

Deno.test("storage: hostile: a reason or address shaped like markup is drawn as text", () => {
  const hostile: StorageBackendView = {
    ...FOLDER,
    endpoint: "https://cloud.example.com/<script>alert(1)</script>/",
    status: { state: "refused", reason: "<img src=x onerror=alert(1)>", at: null },
  };
  const html = renderToStaticMarkup(
    <>
      <StorageBackends storage={{ ...STORAGE, backends: [hostile] }} vault="v" actions={ACTIONS} />
      <StorageSidebarItem storage={{ ...STORAGE, backends: [hostile] }} />
    </>,
  );
  assertFalse(html.includes("<script>alert"));
  assertFalse(html.includes("<img src=x"));
  for (const word of PROTOTYPE_WORDS) {
    const odd = { ...BUCKET, bucket: word, endpoint: word };
    assert(
      renderToStaticMarkup(
        <StorageBackends storage={{ ...STORAGE, backends: [odd] }} vault="v" actions={ACTIONS} />,
      ).length > 0,
    );
  }
});

Deno.test("storage: with no actions the backends are listed with no buttons", () => {
  const html = renderToStaticMarkup(<StorageBackends storage={STORAGE} vault="v" />);
  assertStringIncludes(html, "team-notes");
  assertFalse(html.includes("Add backend"));
});
