/**
 * The credential worker's messages (#1439): each request is read before Credential Manager is
 * asked, a name that is not one of Notorious's and a secret that cannot be kept never reach it,
 * and no refusal or failure repeats a secret. Credential Manager is a stand-in here.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { MAX_SECRET_LENGTH } from "@notorious/protocol";
import {
  CREDENTIAL_FAILED,
  CREDENTIAL_REPLY,
  CREDENTIAL_STORE_FAILED,
  type CredentialCalls,
  type CredentialPost,
  CREDENTIALS_UNAVAILABLE,
  handleCredentialMessage,
  NOT_A_SECRET,
  NOT_A_TARGET,
} from "../module.ts";

const TARGET = "Notorious/model/01JB8Q00000000000000000MD1";
const SECRET = "sk-SECRET-0123456789";

/**
 * A stand-in Credential Manager over a map, recording each call; `fail` makes every call throw.
 */
function standIn(fail?: () => never) {
  const kept = new Map<string, string>();
  const asked: string[] = [];
  const calls: CredentialCalls = {
    write: (target, secret) => {
      asked.push(`write ${target}`);
      fail?.();
      kept.set(target, secret);
    },
    read: (target) => {
      asked.push(`read ${target}`);
      fail?.();
      return kept.get(target) ?? null;
    },
    remove: (target) => {
      asked.push(`remove ${target}`);
      fail?.();
      kept.delete(target);
    },
  };
  return { calls, kept, asked };
}

/**
 * What the handler posts for one message.
 */
function posted(data: unknown, calls: CredentialCalls | null): CredentialPost[] {
  const posts: CredentialPost[] = [];
  handleCredentialMessage(data, (reply) => posts.push(reply), calls);
  return posts;
}

Deno.test("credential messages: write, read and remove answer done, the secret and done", () => {
  const store = standIn();
  const write = posted(
    { type: "credential.write", id: 1, target: TARGET, secret: SECRET },
    store.calls,
  );
  assertEquals(write, [{ type: "credential.reply", id: 1, value: { done: true } }]);
  const read = posted({ type: "credential.read", id: 2, target: TARGET }, store.calls);
  assertEquals(read, [{ type: "credential.reply", id: 2, value: { secret: SECRET } }]);
  assert(check(CREDENTIAL_REPLY, read[0]).ok, "the reply reads through its schema");
  const remove = posted({ type: "credential.remove", id: 3, target: TARGET }, store.calls);
  assertEquals(remove, [{ type: "credential.reply", id: 3, value: { done: true } }]);
  const gone = posted({ type: "credential.read", id: 4, target: TARGET }, store.calls);
  assertEquals(gone, [{ type: "credential.reply", id: 4, value: { secret: null } }]);
  assertEquals(store.asked, [
    `write ${TARGET}`,
    `read ${TARGET}`,
    `remove ${TARGET}`,
    `read ${TARGET}`,
  ]);
});

Deno.test("credential messages: other messages are left to the protocol's own handling", () => {
  const store = standIn();
  for (
    const type of ["ping", "dialog.folder", "credential", "credential.list", ...PROTOTYPE_WORDS]
  ) {
    const posts: CredentialPost[] = [];
    assertEquals(
      handleCredentialMessage({ type, id: 1 }, (reply) => posts.push(reply), store.calls),
      false,
    );
    assertEquals(posts, []);
  }
  for (const value of VALUE_EDGES) {
    assertEquals(handleCredentialMessage(value, () => {}, store.calls), false);
  }
  assertEquals(store.asked, []);
});

Deno.test("credential messages: hostile: a request without an id, or not of Notorious's names, never reaches Windows", async () => {
  const store = standIn();
  const noId = posted({ type: "credential.read", target: TARGET }, store.calls);
  assertEquals(noId[0]?.type, "error");
  await expectPrototypeUntouched(() => {
    // Every kind of request is refused for each name that is not one, by the same words.
    const targets = [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      `Other/model/01JB8Q00000000000000000MD1`,
      `Notorious/model/../../x`,
      `Notorious/model/аJB8Q00000000000000000MD1`,
      `Notorious/model/${"A".repeat(65)}`,
      3,
      null,
      { toString: () => TARGET },
    ];
    for (const target of targets) {
      for (const type of ["credential.write", "credential.read", "credential.remove"]) {
        const reply = posted({ type, id: 5, target, secret: SECRET }, store.calls);
        assertEquals(reply.length, 1);
        const only = reply[0];
        assert(only?.type === "error" && only.code === "invalid_message", JSON.stringify(target));
        assertEquals(only.message, NOT_A_TARGET);
      }
    }
    const polluted = JSON.parse(
      `{"type":"credential.read","id":6,"__proto__":{"target":"${TARGET}"}}`,
    );
    assertEquals(posted(polluted, store.calls)[0]?.type, "error");
  });
  assertEquals(store.asked, []);
});

Deno.test("credential messages: hostile: a secret that cannot be kept is refused without repeating it", () => {
  const store = standIn();
  const secrets = [
    "",
    `${SECRET}${"x".repeat(MAX_SECRET_LENGTH)}`,
    `${SECRET}\uD800`,
    3,
    null,
    undefined,
    [SECRET],
  ];
  for (const secret of secrets) {
    const reply = posted({ type: "credential.write", id: 7, target: TARGET, secret }, store.calls);
    const only = reply[0];
    assert(only?.type === "error" && only.code === "invalid_message");
    assertEquals(only.message, NOT_A_SECRET);
    assert(!JSON.stringify(reply).includes(SECRET), "the refusal never holds the secret");
  }
  assertEquals(store.asked, []);
});

Deno.test("credential messages: a failure is a fixed sentence, never the system's words", () => {
  const ours = standIn(() => {
    throw new IOError({ message: CREDENTIAL_FAILED, part: "shell", context: { error: 5 } });
  });
  const failed = posted(
    { type: "credential.write", id: 8, target: TARGET, secret: SECRET },
    ours.calls,
  );
  assert(failed[0]?.type === "error" && failed[0].code === "handler_failed");
  assertEquals(failed[0].message, CREDENTIAL_FAILED);
  // Something else thrown, holding the secret in its words, is answered with the fixed sentence.
  const leaky = standIn(() => {
    throw new RangeError(`could not keep ${SECRET} at ${TARGET}`);
  });
  for (const type of ["credential.write", "credential.read", "credential.remove"]) {
    const reply = posted({ type, id: 9, target: TARGET, secret: SECRET }, leaky.calls);
    assert(reply[0]?.type === "error" && reply[0].code === "handler_failed");
    assertEquals(reply[0].message, CREDENTIAL_STORE_FAILED);
    assert(!JSON.stringify(reply).includes(SECRET));
  }
});

Deno.test("credential messages: where Credential Manager cannot be reached, every request is refused by name", () => {
  for (const type of ["credential.write", "credential.read", "credential.remove"]) {
    const reply = posted({ type, id: 10, target: TARGET, secret: SECRET }, null);
    assert(reply[0]?.type === "error" && reply[0].code === "handler_failed");
    assertEquals(reply[0].message, CREDENTIALS_UNAVAILABLE);
  }
});

Deno.test("credential messages: a store that answers later (a program) is answered when it does, once", async () => {
  // A store that answers in a later turn, as a program does.
  const kept = new Map<string, string>();
  const slow: CredentialCalls = {
    write: async (target, secret) => {
      await Promise.resolve();
      kept.set(target, secret);
    },
    read: async (target) => {
      await Promise.resolve();
      return kept.get(target) ?? null;
    },
    remove: async (target) => {
      await Promise.resolve();
      kept.delete(target);
    },
  };
  const posts: CredentialPost[] = [];
  const handle = (data: unknown) =>
    handleCredentialMessage(data, (reply) => posts.push(reply), slow);
  assert(handle({ type: "credential.write", id: 1, target: TARGET, secret: SECRET }));
  assertEquals(posts, [], "nothing is posted before the store answers");
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert(handle({ type: "credential.read", id: 2, target: TARGET }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert(handle({ type: "credential.remove", id: 3, target: TARGET }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(posts, [
    { type: "credential.reply", id: 1, value: { done: true } },
    { type: "credential.reply", id: 2, value: { secret: SECRET } },
    { type: "credential.reply", id: 3, value: { done: true } },
  ]);
});

Deno.test("credential messages: a store that fails later is answered with its fixed sentence, and never the secret", async () => {
  // Each call fails later, one in a way the store worded itself and two in words that hold the secret.
  const failing: CredentialCalls = {
    write: () => Promise.reject(new RangeError(`could not keep ${SECRET} at ${TARGET}`)),
    read: () => Promise.reject(new IOError({ message: CREDENTIAL_FAILED, part: "shell" })),
    remove: () => Promise.reject(new RangeError("nothing")),
  };
  const posts: CredentialPost[] = [];
  for (
    const [id, type] of [[1, "credential.write"], [2, "credential.read"], [
      3,
      "credential.remove",
    ]] as const
  ) {
    handleCredentialMessage(
      { type, id, target: TARGET, secret: SECRET },
      (reply) => posts.push(reply),
      failing,
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(posts.length, 3);
  const messages = posts.map((post) => (post.type === "error" ? post.message : ""));
  assertEquals(
    messages.sort(),
    [CREDENTIAL_FAILED, CREDENTIAL_STORE_FAILED, CREDENTIAL_STORE_FAILED].sort(),
  );
  assert(!JSON.stringify(posts).includes(SECRET));
});
