/**
 * The diagnostic swap run's profile file (paintDiagnostics.ts): named by the environment, none when
 * the variable is missing or empty, and read as text whatever it holds.
 */
import { assertEquals } from "@std/assert";
import { profileFile } from "../../smoke/paintDiagnostics.ts";

const NAME = "NOTORIOUS_SMOKE_PROFILE";

/**
 * Runs `check` with the variable set to `value` (or removed with undefined), then puts it back.
 */
function withProfileVariable(value: string | undefined, check: () => void): void {
  const kept = Deno.env.get(NAME);
  try {
    if (value === undefined) Deno.env.delete(NAME);
    else Deno.env.set(NAME, value);
    check();
  } finally {
    if (kept === undefined) Deno.env.delete(NAME);
    else Deno.env.set(NAME, kept);
  }
}

Deno.test("paint diagnostics: no profile file without the variable", () => {
  withProfileVariable(undefined, () => assertEquals(profileFile(), null));
});

Deno.test("paint diagnostics: an empty variable is no profile file", () => {
  withProfileVariable("", () => assertEquals(profileFile(), null));
});

Deno.test("paint diagnostics: the variable names the profile file", () => {
  withProfileVariable("C:/scratch/swap.cpuprofile.json", () => {
    assertEquals(profileFile(), "C:/scratch/swap.cpuprofile.json");
  });
});

Deno.test("paint diagnostics: hostile: a script-shaped or oversized name is passed as text", () => {
  const hostile = "$(rm -rf /); <script>alert(1)</script>";
  withProfileVariable(hostile, () => assertEquals(profileFile(), hostile));
  const long = "a".repeat(10_000);
  withProfileVariable(long, () => assertEquals(profileFile(), long));
});
