/**
 * Settings, About's open source part (#1201): the source of the running version is the
 * repository at its tag, written out and offered as a button; "Open source licenses" opens a
 * sheet with the license and the notices as plain text. Hostile: a version shaped like a path or
 * a script, prototype words, and notices holding markup, which are drawn as characters.
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { OpenSourceLicenses, SOURCE_REPOSITORY, sourceAddress } from "../src/openSourceNotices.tsx";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import type { AppSnapshot } from "../src/types.ts";

const NOTICES = {
  license: "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007",
  notices: "# Third-party notices\n\n### npm:react@19.2.0\n\n- License: MIT",
};

Deno.test("sourceAddress: a released version's tag, or the repository", () => {
  assertEquals(sourceAddress("0.6.0"), `${SOURCE_REPOSITORY}/tree/v0.6.0`);
  assertEquals(sourceAddress("12.0.3"), `${SOURCE_REPOSITORY}/tree/v12.0.3`);
  // A development build and an empty version have no tag.
  assertEquals(sourceAddress("0.0.0"), SOURCE_REPOSITORY);
  assertEquals(sourceAddress(""), SOURCE_REPOSITORY);
});

Deno.test("sourceAddress: hostile: a version that is no version never reaches the address", () => {
  for (
    const version of [
      "../../evil",
      "0.6.0/../../x",
      "<script>alert(1)</script>",
      "0.6.0?x=1",
      " 0.6.0",
      "0.6.0\n",
      "\u0660.6.0",
      "99999.0.0",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(sourceAddress(version), SOURCE_REPOSITORY, version);
  }
});

Deno.test("open source part: the source address always shows; buttons only with a core", () => {
  const bare = renderToStaticMarkup(<OpenSourceLicenses version="0.6.0" />);
  assertStringIncludes(bare, `${SOURCE_REPOSITORY}/tree/v0.6.0`);
  assertFalse(bare.includes("Open source licenses"));
  const wired = renderToStaticMarkup(
    <OpenSourceLicenses
      version="0.6.0"
      readNotices={() => Promise.resolve(NOTICES)}
      openLink={() => Promise.resolve(true)}
    />,
  );
  assertStringIncludes(wired, "Open source licenses");
  assertStringIncludes(wired, "Open the source code");
});

Deno.test("licenses sheet: the license and the notices as text, each under its heading", () => {
  const html = renderToStaticMarkup(
    <OpenSourceLicenses version="0.6.0" initial={{ notices: NOTICES }} />,
  );
  assertStringIncludes(html, "Third-party notices");
  assertStringIncludes(html, "GNU AFFERO GENERAL PUBLIC LICENSE");
  assertStringIncludes(html, "### npm:react@19.2.0");
  assertStringIncludes(html, "Done");
});

Deno.test("licenses sheet: a refusal and a build without the files", () => {
  const failed = renderToStaticMarkup(
    <OpenSourceLicenses
      version="0.6.0"
      initial={{ reason: "the core is busy" }}
    />,
  );
  assertStringIncludes(failed, "Couldn&#x27;t read the licenses");
  assertStringIncludes(failed, "the core is busy");
  const missing = renderToStaticMarkup(
    <OpenSourceLicenses
      version="0.6.0"
      initial={{ notices: { license: null, notices: null } }}
    />,
  );
  assertEquals(missing.split("This build does not carry this file.").length - 1, 2);
});

Deno.test("licenses sheet: hostile: markup in the notices is drawn as characters", () => {
  const html = renderToStaticMarkup(
    <OpenSourceLicenses
      version="0.6.0"
      initial={{
        notices: { license: "<img src=x onerror=alert(1)>", notices: "<script>alert(1)</script>" },
      }}
    />,
  );
  assertFalse(html.includes("<script>"));
  assertFalse(html.includes("<img"));
  assertStringIncludes(html, "&lt;script&gt;");
});

Deno.test("settings, About: the source and the licenses beside the version, in both themes", () => {
  const app: AppSnapshot = {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    preferences: { launch: "launcher", theme: "dark" },
    agentEndpoint: null,
    version: "0.6.0",
  };
  const actions = {
    setPreference: () => {},
    agentKeys: NO_AGENT_KEYS,
    forgetVault: () => {},
    setRetention: () => Promise.resolve(),
    choose: () => {},
    back: () => {},
    readNotices: () => Promise.resolve(NOTICES),
    openLink: () => Promise.resolve(true),
  };
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <SettingsScreen app={app} section="about" actions={actions} />
      </div>,
    );
    assertStringIncludes(html, "0.6.0");
    assertStringIncludes(html, `${SOURCE_REPOSITORY}/tree/v0.6.0`);
    assertStringIncludes(html, "Open source licenses");
    assert(html.includes("Source code"));
  }
});
