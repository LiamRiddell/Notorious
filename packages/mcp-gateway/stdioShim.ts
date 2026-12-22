/**
 * @module
 * The stdio shim as a program: `deno task mcp:stdio`. An MCP client that only speaks stdio
 * starts this, and it connects to the gateway at 127.0.0.1 on NOTORIOUS_MCP_PORT (47321
 * unless set), with NOTORIOUS_MCP_TOKEN as its access token when set. It needs only those
 * two variables and the network on 127.0.0.1.
 */
import { DEFAULT_MCP_PORT, MCP_PATH } from "./src/http.ts";
import { runShim } from "./src/stdio.ts";

if (import.meta.main) {
  const port = Number(Deno.env.get("NOTORIOUS_MCP_PORT") ?? DEFAULT_MCP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    Deno.stderr.writeSync(new TextEncoder().encode("NOTORIOUS_MCP_PORT must be a port number\n"));
    Deno.exit(2);
  }
  await runShim({
    url: `http://127.0.0.1:${port}${MCP_PATH}`,
    token: Deno.env.get("NOTORIOUS_MCP_TOKEN") ?? null,
    input: Deno.stdin.readable,
    output: Deno.stdout.writable,
  });
}
