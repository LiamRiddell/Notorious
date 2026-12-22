/**
 * The window host's sessions over the core host (#246, ADR-0271), on a stand-in core worker: what
 * is sent for a window carries its name, the core's word is read before it is believed, a name
 * the core would not read is refused here and never waited on, and a core that fails or answers
 * nonsense is a failed open.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, TEXT_EDGES } from "#test-kit";
import { type HostMessage, NO_EXCHANGE_RATES_SOURCE, NO_FOLDER_DIALOG } from "@notorious/core";
import { recordOf } from "@notorious/core/testing";
import { CoreHost } from "../coreHost.ts";
import { type CoreWorkerLike } from "../coreHostTypes.ts";
import { CoreWindowSessions } from "../coreSessions.ts";
import { readyOnStart } from "./readyOnStart.ts";

const VAULT = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/**
 * A host on a stand-in worker that has said it is ready; `answer` replies to what it is sent.
 */
async function hostOn(answer: (message: HostMessage) => unknown) {
  const sent: HostMessage[] = [];
  const worker: CoreWorkerLike = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: (message) => {
      sent.push(message);
      if ("id" in message && message.type !== "reply") {
        const value = answer(message);
        // A message the stand-in does not answer is left waiting, as a dropped one is.
        if (value !== undefined) {
          queueMicrotask(() =>
            worker.onmessage?.(
              new MessageEvent("message", {
                data: { type: "reply", id: message.id, ok: true, value, message: "" },
              }),
            )
          );
        }
      }
    },
    terminate: () => {},
  };
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "b",
    agentPort: null,
    dialog: NO_FOLDER_DIALOG,
    rates: NO_EXCHANGE_RATES_SOURCE,
    worker: () => worker,
  });
  await readyOnStart(sent, (data) => worker.onmessage?.(new MessageEvent("message", { data })));
  return { host: await starting, sent };
}

Deno.test("core sessions: attaching sends the window's name and its page end carries it on every call", async () => {
  const { host, sent } = await hostOn((message) =>
    message.type === "window.attach" ? { ok: true } : { echoed: message.type }
  );
  const sessions = new CoreWindowSessions(host);
  assertEquals(sessions.available, true);
  const attached = await sessions.attach("window-2", { id: VAULT, path: "/vaults/one" });
  assert(attached.ok);
  assertEquals(sent.find((message) => message.type === "window.attach"), {
    type: "window.attach",
    id: 1,
    window: "window-2",
    vault: VAULT,
    path: "/vaults/one",
  });
  await attached.end.receive({ type: "request", id: 1, method: "app.state", params: {} });
  await attached.end.next(5);
  const request = sent.find((message) => message.type === "page.request");
  const next = sent.find((message) => message.type === "page.next");
  assertEquals(request?.type === "page.request" && request.window, "window-2");
  assertEquals(next?.type === "page.next" && next.window, "window-2");
  // The core announces a build to every window's bridge itself: this end tells it nothing.
  attached.end.announceBuild("b2");
  assertEquals(sent.some((message) => message.type === "page.build"), false);
  await sessions.detach("window-2");
  assertEquals(sent.at(-1)?.type, "window.detach");
});

Deno.test("core sessions: the first window's calls carry no name", async () => {
  const { host, sent } = await hostOn(() => ({ ok: true }));
  await host.receive({ type: "request", id: 1, method: "app.state", params: {} });
  const request = sent.find((message) => message.type === "page.request");
  assertEquals(request !== undefined && "window" in request, false);
});

Deno.test("core sessions: the core's refusal is read, and only two reasons are told apart", async () => {
  for (
    const [reason, told] of [["vault_moved", "vault_moved"], ["vault_elsewhere", "open_failed"], [
      "<script>alert(1)</script>",
      "open_failed",
    ]] as const
  ) {
    const { host } = await hostOn(() => ({ ok: false, reason }));
    const result = await new CoreWindowSessions(host).attach("window-2", {
      id: VAULT,
      path: "/vaults/one",
    });
    assertEquals(result, { ok: false, reason: told });
  }
});

Deno.test("core sessions: an answer that is not the core's word, and a core that fails, are a failed open", async () => {
  for (const answer of ["ok", 7, [], { ok: "yes" }, { reason: "vault_moved" }]) {
    const { host } = await hostOn(() => answer);
    const result = await new CoreWindowSessions(host).attach("window-2", {
      id: VAULT,
      path: "/vaults/one",
    });
    assertEquals(result, { ok: false, reason: "open_failed" }, JSON.stringify(answer));
  }
  const { host } = await hostOn(() => ({ ok: true }));
  await host.close();
  const result = await new CoreWindowSessions(host).attach("window-2", {
    id: VAULT,
    path: "/vaults/one",
  });
  assertEquals(result, { ok: false, reason: "open_failed" });
  await assertRejects(() => new CoreWindowSessions(host).detach("window-2"));
});

Deno.test("core sessions: hostile: a name the core would not read is refused here and never sent", async () => {
  const { host, sent } = await hostOn(() => ({ ok: true }));
  const sessions = new CoreWindowSessions(host);
  const before = sent.length;
  await expectPrototypeUntouched(async () => {
    for (
      const name of ["__proto__", "toString", "Window-2", "a".repeat(41), "../x", ...TEXT_EDGES]
    ) {
      const attached = await sessions.attach(name, { id: VAULT, path: "/vaults/one" });
      assertEquals(
        attached,
        { ok: false, reason: "open_failed" },
        JSON.stringify(name).slice(0, 30),
      );
      await assertRejects(() => sessions.detach(name));
      const reply = recordOf(await host.receive({ type: "request", id: 9, method: "x" }, name));
      assertEquals(reply["ok"], false);
      await assertRejects(() => Promise.resolve(host.next(1, name)));
    }
  });
  assertEquals(sent.length, before, "nothing was sent for them");
  // A vault id or folder the core would not read is refused here as well.
  for (const vault of ["", "x".repeat(27)]) {
    assertEquals(
      await sessions.attach("window-2", { id: vault, path: "/vaults/one" }),
      { ok: false, reason: "open_failed" },
    );
  }
  assertEquals(
    await sessions.attach("window-2", { id: VAULT, path: "x".repeat(4_097) }),
    { ok: false, reason: "open_failed" },
  );
  assertEquals(sent.length, before);
});
