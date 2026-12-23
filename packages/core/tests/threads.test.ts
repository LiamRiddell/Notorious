import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { isAbsolute, join } from "@std/path";
import { NotFoundError, UnexpectedError } from "@notorious/validation/errors";
import { BOARD_WORKER_URL } from "@notorious/collaboration-server";
import {
  DEFAULT_TIMEOUT_MS,
  type PongReply,
  ProtocolError,
  WorkerChannel,
} from "@notorious/protocol";
import {
  allowSourceTreeReads,
  checkPong,
  type CorePaths,
  EXPORT_THREAD,
  FenceError,
  SOLVE_ENVIRONMENT,
  startThread,
  startThreads,
  THREAD_SPECIFICATIONS,
  THREAD_START_TIMEOUT_MS,
  threadPermissions,
  type ThreadSpecification,
} from "../src/threads.ts";
import { removeWithRetry } from "#test-kit";

const RESTRICTED = {
  read: "restricted",
  write: "restricted",
  net: "restricted",
  env: "restricted",
  run: "restricted",
  ffi: "restricted",
  sys: "restricted",
} as const;

/**
 * The grant a fenced worker gets for a folder: the folder as named and, when the machine reaches
 * it by another path (a short Windows name, a symbolic link), the real path too.
 */
function grantedFor(folder: string): string[] {
  const real = Deno.realPathSync(folder);
  return real === folder ? [folder] : [folder, real];
}

async function withPaths(run: (paths: CorePaths) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-test-" });
  const paths = { vault: join(root, "vault"), searchIndex: join(root, "search") };
  await Deno.mkdir(paths.vault);
  await Deno.mkdir(paths.searchIndex);
  try {
    await run(paths);
  } finally {
    await removeWithRetry(root);
  }
}

function specification(role: ThreadSpecification["role"]): ThreadSpecification {
  const found = THREAD_SPECIFICATIONS.find((thread) => thread.role === role);
  if (found === undefined) throw new NotFoundError({ message: `no spec for ${role}` });
  return found;
}

Deno.test("every thread in the layout starts, answers as its role and holds nothing in full", async () => {
  await withPaths(async (paths) => {
    const core = await startThreads(paths);
    try {
      assertEquals(core.threads.map((thread) => thread.specification.role), [
        "board",
        "vault-io",
        "solve",
        "search",
      ]);
    } finally {
      core.close();
    }
  });
});

Deno.test("only the vault I/O worker may write to the vault, and only the search worker to its index", async () => {
  await withPaths((paths) => {
    for (const thread of THREAD_SPECIFICATIONS) {
      const permissions = threadPermissions(thread, paths);
      const write = permissions.write;
      if (thread.role === "vault-io") assertEquals(write, grantedFor(paths.vault));
      else if (thread.role === "search") assertEquals(write, grantedFor(paths.searchIndex));
      else assertEquals(write, false);
      for (const name of ["net", "run", "ffi", "sys", "import"] as const) {
        assertEquals(permissions[name], false, `${thread.role} ${name}`);
      }
      // Only a Solve worker reads the environment, and only the two variables its engine needs.
      assertEquals(
        permissions.env,
        thread.role === "solve" ? [...SOLVE_ENVIRONMENT] : false,
        thread.role,
      );
    }
    return Promise.resolve();
  });
});

Deno.test("checkPong refuses a wrong role, another protocol and any full permission", () => {
  const board = specification("board");
  const good: PongReply = {
    type: "pong",
    id: 1,
    role: "board",
    protocol: 1,
    permissions: RESTRICTED,
  };
  checkPong(board, good);
  assertThrows(
    () => checkPong(board, { ...good, role: "search" }),
    FenceError,
    "answered as search",
  );
  assertThrows(() => checkPong(board, { ...good, protocol: 2 }), FenceError, "protocol 2");
  for (const name of ["read", "write", "net", "env", "run", "ffi", "sys"] as const) {
    const leaky = { ...good, permissions: { ...RESTRICTED, [name]: "full" } };
    assertThrows(() => checkPong(board, leaky), FenceError, `full ${name}`);
  }
});

Deno.test("a worker started with full read access is refused by the fence check", async () => {
  const worker = new Worker(BOARD_WORKER_URL, {
    type: "module",
    deno: { permissions: { read: true } },
  });
  const channel = new WorkerChannel(worker);
  try {
    // The first pong waits for the board worker's code to load, as `startThread`'s does, so it
    // gets the same start budget rather than the 5 s a later request has (#1260).
    const pong = await channel.ping(THREAD_START_TIMEOUT_MS);
    assertThrows(() => checkPong(specification("board"), pong), FenceError, "full read");
  } finally {
    channel.close();
  }
});

Deno.test("a worker that answers as the wrong role is refused and stopped", async () => {
  await withPaths(async (paths) => {
    const impostor: ThreadSpecification = {
      role: "board",
      module: new URL("./fixtures/wrongRoleWorker.ts", import.meta.url),
      access: () => ({ read: [], write: [] }),
    };
    await assertRejects(() => startThread(impostor, paths), FenceError, "answered as search");
  });
});

Deno.test("a worker that never answers times out rather than hanging the core", async () => {
  await withPaths(async (paths) => {
    const silent: ThreadSpecification = {
      role: "solve",
      module: new URL("./fixtures/silentWorker.ts", import.meta.url),
      access: () => ({ read: [], write: [] }),
    };
    const error = await assertRejects(() => startThread(silent, paths, 100), ProtocolError);
    assertEquals(error.reason, "timeout");
  });
});

Deno.test("a thread's first answer has a start-up budget well beyond the request timeout", () => {
  // Loading a thread's code counts against its first ping; on a cold CI runner starting
  // four threads at once that has taken over 5 s, so the budgets must stay apart.
  assertEquals(THREAD_START_TIMEOUT_MS >= 5 * DEFAULT_TIMEOUT_MS, true);
});

Deno.test("a thread slow to load still starts, and its load time counts against the start budget", async () => {
  await withPaths(async (paths) => {
    const slow: ThreadSpecification = {
      role: "solve",
      module: new URL("./fixtures/slowStartWorker.ts", import.meta.url),
      access: () => ({ read: [], write: [] }),
    };
    const started = await startThread(slow, paths);
    started.channel.close();
    const error = await assertRejects(() => startThread(slow, paths, 50), ProtocolError);
    assertEquals(error.reason, "timeout");
  });
});

Deno.test("every thread's read paths are real paths on this platform, not URL paths", async () => {
  await withPaths(async (paths) => {
    for (const specification of THREAD_SPECIFICATIONS) {
      const read = threadPermissions(specification, paths).read;
      if (!Array.isArray(read)) {
        throw new UnexpectedError({ message: `${specification.role} has no read list` });
      }
      for (const path of read) {
        const where = String(path);
        assertEquals(isAbsolute(where), true, `${specification.role}: ${where} is absolute`);
        assertEquals(
          /^\/[A-Za-z]:/.test(where),
          false,
          `${specification.role}: ${where} is not a URL path`,
        );
        assertEquals(where.includes("%20"), false, `${specification.role}: ${where} is decoded`);
      }
    }
    await Promise.resolve();
  });
});

Deno.test("no thread holds a system reading unless its specification lists it, and a listed one holds that alone (ADR-0532)", async () => {
  await withPaths((paths) => {
    for (const specification of [...THREAD_SPECIFICATIONS, EXPORT_THREAD]) {
      assertEquals(threadPermissions(specification, paths).sys, false, specification.role);
    }
    const streaming: ThreadSpecification = {
      ...specification("board"),
      access: () => ({ read: [], write: [], net: ["127.0.0.1:11434"], sys: ["hostname"] }),
    };
    const granted = threadPermissions(streaming, paths);
    assertEquals(granted.sys, ["hostname"]);
    assertEquals(granted.net, ["127.0.0.1:11434"]);
    assertEquals(granted.env, false);
    assertEquals(granted.run, false);
    assertEquals(granted.write, false);
    return Promise.resolve();
  });
});

Deno.test("a run from source lets a thread read the checkout, and withdrawing it restores the fence", async () => {
  await withPaths((paths) => {
    const board = THREAD_SPECIFICATIONS.find((specification) => specification.role === "board");
    if (board === undefined) throw new UnexpectedError({ message: "there is no board thread" });
    const before = threadPermissions(board, paths).read;
    allowSourceTreeReads(join("D:", "checkout"));
    try {
      const during = threadPermissions(board, paths).read;
      assertEquals(
        Array.isArray(during) && during.includes(join("D:", "checkout", "packages")),
        true,
      );
      assertEquals(
        Array.isArray(during) && during.includes(join("D:", "checkout", "node_modules")),
        true,
      );
    } finally {
      allowSourceTreeReads(null);
    }
    assertEquals(threadPermissions(board, paths).read, before);
    return Promise.resolve();
  });
});

Deno.test("fence: a vault folder reached through a link or a short name is granted by its canonical path too, and nothing wider", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-fence-" });
  try {
    const real = await Deno.realPath(root);
    const vault = join(real, "Vault");
    await Deno.mkdir(vault);
    // A second spelling of the same folder: a link where links can be made, and a differently
    // cased path on Windows, which Deno resolves back to the canonical casing.
    const spelling = Deno.build.os === "windows" ? vault.toLowerCase() : await (async () => {
      const link = join(real, "link");
      await Deno.symlink(vault, link);
      return link;
    })();
    const paths = { vault: spelling, searchIndex: join(real, "search") };
    const permissions = threadPermissions(THREAD_SPECIFICATIONS[1] ?? EXPORT_THREAD, paths);
    assertEquals(permissions.write, [spelling, vault]);
    assertEquals(
      (Array.isArray(permissions.read) ? permissions.read : []).slice(-2),
      [spelling, vault],
    );
    // A folder that is not there yet is granted as given, never guessed at.
    const missing = threadPermissions(THREAD_SPECIFICATIONS[1] ?? EXPORT_THREAD, {
      vault: join(real, "absent"),
      searchIndex: paths.searchIndex,
    });
    assertEquals(missing.write, [join(real, "absent")]);
  } finally {
    await removeWithRetry(root);
  }
});
