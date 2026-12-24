/**
 * @module
 * Nothing that can wait opens over the first setup (#4212): when the setup counts as showing, and
 * that toasts, the refusal notice, the recovered banner and What's new wait for its end.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { approvalReply, sendAnswer } from "../src/agentApproval.tsx";
import { Bridge } from "../src/bridge.ts";
import { CrashNotice } from "../src/crashNotice.tsx";
import { useNavStore } from "../src/navStore.ts";
import { NavNotice } from "../src/navWiring.tsx";
import { RECOVERED } from "../src/pageWatchPart.ts";
import { RecoveredNotice } from "../src/regionBoundary.tsx";
import { setupShowing } from "../src/setupShowing.ts";
import { notesOpenThemselves, UpdateToast } from "../src/whatsNew.tsx";
import { fakeCore } from "./fakeCore.ts";
import { atMoment, DURING_SETUP, NEW_COMPUTER, SET_UP, WITH_VAULT } from "./setupStore.ts";

/**
 * Asserts that `part` draws nothing at any moment of the setup, and `words` once it is done.
 */
function waitsForTheSetup(part: ReactNode, words: string): void {
  for (const moment of DURING_SETUP) {
    const step = `step ${moment.onboarding?.step ?? "none"}`;
    assertEquals(atMoment(moment, () => renderToStaticMarkup(part)), "", step);
  }
  assertStringIncludes(atMoment(SET_UP, () => renderToStaticMarkup(part)), words);
}

Deno.test("first setup: it shows on every step, and with no vault at all", () => {
  for (const moment of DURING_SETUP) assertEquals(setupShowing(moment), true);
  assertEquals(setupShowing(SET_UP), false);
});

Deno.test("first setup: it does not show before the app has loaded, nor over a list of vaults", () => {
  assertEquals(setupShowing({ app: null, onboarding: null }), false);
  const known = { id: "v", name: "My vault", path: "C:\\v", lastOpened: "" };
  assertEquals(
    setupShowing({ app: { ...NEW_COMPUTER, recent: [known] }, onboarding: null }),
    false,
  );
});

Deno.test("first setup: the update notice waits for its end, and shows at once after it", () => {
  waitsForTheSetup(
    <UpdateToast update={{ state: "ready", version: "0.36.0" }} onRestart={() => {}} />,
    "Notorious 0.36.0 is ready",
  );
});

Deno.test("first setup: the crash notice waits for its end", () => {
  waitsForTheSetup(
    <CrashNotice crash={{ startedAt: "2026-10-06T09:00:00.000Z" }} version="0.3.0" />,
    "Notorious closed unexpectedly.",
  );
});

Deno.test("first setup: the recovered banner waits for its end", () => {
  RECOVERED.set(true);
  try {
    waitsForTheSetup(<RecoveredNotice />, "Notorious recovered. Your work is safe.");
  } finally {
    RECOVERED.set(false);
  }
});

Deno.test("first setup: an agent's answer refused on the last step is said after it", async () => {
  const words = "This request is no longer waiting";
  const { bindings } = fakeCore({ answer: () => Promise.reject(new Error(words)) });
  const reply = approvalReply(
    { vault: "My vault", board: null, project: null },
    "read",
    true,
    true,
  );
  await sendAnswer(new Bridge(bindings), "r1", reply);
  assertEquals(useNavStore.getState().notice, words);
  // A static drawing reads the store as first made, as `atMoment` says.
  const first = useNavStore.getInitialState();
  Object.assign(first, { notice: words });
  try {
    waitsForTheSetup(<NavNotice />, words);
  } finally {
    Object.assign(first, { notice: null });
    useNavStore.getState().setNotice(null);
  }
});

Deno.test("first setup: unseen notes wait for it and for Settings, then open by themselves", () => {
  const whatsNew = { version: "0.36.0", sections: [], unseen: true };
  const app = { ...WITH_VAULT, whatsNew };
  for (const step of [3, 4] as const) {
    const onboarding = { step, board: null };
    assertEquals(notesOpenThemselves({ app, onboarding, settings: null }), false, `step ${step}`);
  }
  assertEquals(notesOpenThemselves({ app, onboarding: null, settings: "agents" }), false);
  assertEquals(notesOpenThemselves({ app, onboarding: null, settings: null }), true);
});

Deno.test("first setup: notes already seen, missing, or with no vault open never open by themselves", () => {
  const whatsNew = { version: "0.36.0", sections: [], unseen: false };
  const still = { onboarding: null, settings: null };
  assertEquals(notesOpenThemselves({ ...still, app: null }), false);
  assertEquals(notesOpenThemselves({ ...still, app: WITH_VAULT }), false);
  assertEquals(notesOpenThemselves({ ...still, app: { ...WITH_VAULT, whatsNew } }), false);
  const unseen = { ...whatsNew, unseen: true };
  assertEquals(
    notesOpenThemselves({ ...still, app: { ...NEW_COMPUTER, whatsNew: unseen } }),
    false,
  );
});
