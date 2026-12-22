/**
 * A stand-in for the semantic checker child that misbehaves on purpose (ADR-0626): the first
 * argument says how. It says it is ready, then, on its first request line, goes silent (`silent`), spins without allocating (`spin`),
 * answers another request's id (`wrongId`), answers text that is not an answer (`junk`), exits
 * (`exit`), says ready holding a permission (`granted`), exits before it is ready (`earlyExit`) or grows its heap until the cap ends it (`grow`).
 */
const mode = Deno.args[0] ?? "silent";
const encoder = new TextEncoder();
const write = (text: string): void => {
  Deno.stdout.writeSync(encoder.encode(`${text}\n`));
};
const NAMES = ["read", "write", "net", "env", "run", "ffi", "sys", "import"];
if (mode === "earlyExit") Deno.exit(4);
const states = Object.fromEntries(
  NAMES.map((name) => [name, mode === "granted" && name === "read" ? "granted" : "denied"]),
);
write(JSON.stringify({ type: "ready", permissions: states }));
const decoder = new TextDecoder();
let requests = 0;
for await (const chunk of Deno.stdin.readable) {
  requests += 1;
  const text = decoder.decode(chunk);
  if (mode === "silent") {
    // A timer keeps the process alive: a promise nothing settles would end it as an unsettled await.
    setInterval(() => {}, 1_000);
  } else if (mode === "spin") {
    // Answers its first request, so its start is behind it, then loops without allocating on the
    // next: no heap cap can end that, only a kill can.
    if (requests > 1) { for (;;); }
    write(JSON.stringify({ id: JSON.parse(text).id, errors: [] }));
  } else if (mode === "wrongId") {
    write(JSON.stringify({ id: 999999, errors: [] }));
  } else if (mode === "junk") {
    write("this is not json");
  } else if (mode === "exit") {
    Deno.exit(3);
  } else if (mode === "grow") {
    const held: string[][] = [];
    for (;;) held.push(new Array<string>(1_000_000).fill(text));
  }
}
