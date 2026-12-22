/**
 * @module
 * Tests for the SignPath adapter's settings (tools/signPathSettings.ts, ADR-0346): nothing set
 * means the provider is not configured, some set means the missing ones are named, every value is
 * checked, and no error ever prints a value, since a token pasted into the wrong variable must
 * not reach a log.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  MIN_TIMEOUT_SECONDS,
  readSignPathSettings,
  SIGNPATH_CONFIGURATION_VARIABLE,
  SIGNPATH_ORGANIZATION_VARIABLE,
  SIGNPATH_POLICY_VARIABLE,
  SIGNPATH_PROJECT_VARIABLE,
  SIGNPATH_TIMEOUT_VARIABLE,
  SIGNPATH_TOKEN_VARIABLE,
  SIGNPATH_VARIABLES,
} from "../signPathSettings.ts";
import { FAKE_ORGANIZATION, FAKE_TOKEN } from "./fakeSignPath.ts";

/**
 * A variable reader over a record.
 */
function variables(values: Record<string, string>): (name: string) => string | undefined {
  const map = new Map(Object.entries(values));
  return (name) => map.get(name);
}

/**
 * A complete, valid set of values, with any given ones replaced.
 */
function complete(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [SIGNPATH_TOKEN_VARIABLE]: FAKE_TOKEN,
    [SIGNPATH_ORGANIZATION_VARIABLE]: FAKE_ORGANIZATION,
    [SIGNPATH_PROJECT_VARIABLE]: "notorious",
    [SIGNPATH_POLICY_VARIABLE]: "release-signing",
    ...extra,
  };
}

Deno.test("readSignPathSettings: nothing set, or only blanks a workflow could not fill, mean not configured", () => {
  assertEquals(readSignPathSettings(variables({})), undefined);
  const blanks = Object.fromEntries(SIGNPATH_VARIABLES.map((name) => [name, " \n\t"]));
  assertEquals(readSignPathSettings(variables(blanks)), undefined);
  assertEquals(readSignPathSettings(variables({ [SIGNPATH_TOKEN_VARIABLE]: "" })), undefined);
});

Deno.test("readSignPathSettings: four required values and the defaults make the settings", () => {
  const read = readSignPathSettings(variables(complete()));
  assertEquals(read, {
    apiToken: FAKE_TOKEN,
    organizationId: FAKE_ORGANIZATION,
    projectSlug: "notorious",
    signingPolicySlug: "release-signing",
    timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  });
});

Deno.test("readSignPathSettings: an artifact configuration, a timeout and an upper-case id are read", () => {
  const read = readSignPathSettings(variables(complete({
    [SIGNPATH_CONFIGURATION_VARIABLE]: " windows-zip ",
    [SIGNPATH_TIMEOUT_VARIABLE]: "600",
    [SIGNPATH_ORGANIZATION_VARIABLE]: ` ${FAKE_ORGANIZATION.toUpperCase()}\n`,
  })));
  assertEquals(read?.artifactConfigurationSlug, "windows-zip");
  assertEquals(read?.timeoutSeconds, 600);
  assertEquals(read?.organizationId, FAKE_ORGANIZATION);
});

Deno.test("readSignPathSettings: some values without the rest are refused, naming each missing variable", () => {
  for (
    const missing of [
      SIGNPATH_TOKEN_VARIABLE,
      SIGNPATH_ORGANIZATION_VARIABLE,
      SIGNPATH_PROJECT_VARIABLE,
      SIGNPATH_POLICY_VARIABLE,
    ]
  ) {
    const values = complete();
    delete values[missing];
    const error = assertThrows(() => readSignPathSettings(variables(values)), ArgumentError);
    assertStringIncludes(error.message, missing);
    assertStringIncludes(error.message, "or none to leave the build unsigned");
  }
  const onlyToken = assertThrows(
    () => readSignPathSettings(variables({ [SIGNPATH_TOKEN_VARIABLE]: FAKE_TOKEN })),
    ArgumentError,
  );
  for (
    const name of [
      SIGNPATH_ORGANIZATION_VARIABLE,
      SIGNPATH_PROJECT_VARIABLE,
      SIGNPATH_POLICY_VARIABLE,
    ]
  ) {
    assertStringIncludes(onlyToken.message, name);
  }
  // An optional value alone is also a half-set provider.
  assertThrows(
    () => readSignPathSettings(variables({ [SIGNPATH_TIMEOUT_VARIABLE]: "600" })),
    ArgumentError,
    SIGNPATH_TOKEN_VARIABLE,
  );
});

Deno.test("readSignPathSettings: an organization id that is not a GUID is refused without printing it", () => {
  const bad = [
    "not-a-guid",
    FAKE_ORGANIZATION.replace(/-/g, ""),
    `${FAKE_ORGANIZATION}/../x`,
    `${FAKE_ORGANIZATION}?a=b`,
    FAKE_ORGANIZATION.replace("a", "а"),
    FAKE_ORGANIZATION.slice(0, 35),
    `${FAKE_ORGANIZATION}\n`.repeat(2),
  ];
  for (const id of bad) {
    const error = assertThrows(
      () => readSignPathSettings(variables(complete({ [SIGNPATH_ORGANIZATION_VARIABLE]: id }))),
      ArgumentError,
    );
    assertStringIncludes(error.message, SIGNPATH_ORGANIZATION_VARIABLE);
    assert(!error.message.includes(id.trim()), "the value is not in the message");
  }
});

Deno.test("readSignPathSettings: a slug that could add a path part, a query or a look-alike is refused", () => {
  // The bad slugs, tried in each of the three variables that hold a slug.
  const bad = [
    "a/b",
    "a b",
    "../x",
    "x?y=1",
    "x#y",
    "x%2fy",
    "-leading-dash",
    ".hidden",
    "рroject",
    "x".repeat(101),
    "tab\tbed",
    "new\nline",
    "café",
  ];
  for (
    const variable of [
      SIGNPATH_PROJECT_VARIABLE,
      SIGNPATH_POLICY_VARIABLE,
      SIGNPATH_CONFIGURATION_VARIABLE,
    ]
  ) {
    for (const slug of bad) {
      const error = assertThrows(
        () => readSignPathSettings(variables(complete({ [variable]: slug }))),
        ArgumentError,
      );
      assertStringIncludes(error.message, variable);
    }
  }
  for (
    const slug of [
      "a",
      "Release.Signing_1-x",
      "x".repeat(100),
      ...PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9]/.test(word)),
    ]
  ) {
    assertEquals(
      readSignPathSettings(variables(complete({ [SIGNPATH_PROJECT_VARIABLE]: slug })))?.projectSlug,
      slug,
    );
  }
});

Deno.test("readSignPathSettings: a token that cannot be a header value, or is too short or long, is refused without printing it", () => {
  // Each bad token is refused naming the variable, and the token itself is never printed.
  const bad = [
    "short",
    `${FAKE_TOKEN} with spaces`,
    `${FAKE_TOKEN}\r\nX-Evil: 1`,
    `${FAKE_TOKEN}\u0000`,
    `${FAKE_TOKEN}é`,
    "x".repeat(1025),
  ];
  for (const token of bad) {
    const error = assertThrows(
      () => readSignPathSettings(variables(complete({ [SIGNPATH_TOKEN_VARIABLE]: token }))),
      ArgumentError,
    );
    assertStringIncludes(error.message, SIGNPATH_TOKEN_VARIABLE);
    assert(
      !error.message.includes(token.trim()) || token.trim() === "",
      "the token is not printed",
    );
    assert(!error.message.includes("X-Evil"));
  }
  assertEquals(
    readSignPathSettings(variables(complete({ [SIGNPATH_TOKEN_VARIABLE]: "x".repeat(1024) })))
      ?.apiToken.length,
    1024,
  );
});

Deno.test("readSignPathSettings: the timeout is a whole number of seconds within its bounds", () => {
  // The edges of the range are read; everything just outside, or not a plain number, is refused.
  for (const seconds of [MIN_TIMEOUT_SECONDS, 90, MAX_TIMEOUT_SECONDS]) {
    assertEquals(
      readSignPathSettings(variables(complete({ [SIGNPATH_TIMEOUT_VARIABLE]: String(seconds) })))
        ?.timeoutSeconds,
      seconds,
    );
  }
  for (
    const bad of [
      "0",
      "-5",
      "29",
      "86401",
      "1.5",
      "1e3",
      "abc",
      "0x10",
      "99999999",
      "NaN",
      "Infinity",
      "10 20",
    ]
  ) {
    const error = assertThrows(
      () => readSignPathSettings(variables(complete({ [SIGNPATH_TIMEOUT_VARIABLE]: bad }))),
      ArgumentError,
    );
    assertStringIncludes(error.message, SIGNPATH_TIMEOUT_VARIABLE);
  }
});

Deno.test("readSignPathSettings: hostile text in every variable is an ArgumentError, never another error", () => {
  for (const name of SIGNPATH_VARIABLES) {
    for (const edge of TEXT_EDGES) {
      if (edge.trim() === "") continue;
      try {
        readSignPathSettings(variables(complete({ [name]: edge })));
      } catch (error) {
        assert(error instanceof ArgumentError, `${name} with ${JSON.stringify(edge.slice(0, 20))}`);
        assert(!error.message.includes(edge) || edge.length < 4);
      }
    }
  }
});
