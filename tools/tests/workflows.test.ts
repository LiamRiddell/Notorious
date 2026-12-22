/**
 * @module
 * The workflows that build and publish the downloads (.github/workflows, ADR-0651). GitHub Actions
 * cannot run for the private repository, so a workflow is checked here as text before it ever runs
 * on GitHub: every action is pinned to a full commit and is one of a short list, the permissions
 * are the least a job needs and only the release job can write, the release runs on a version tag
 * and builds each platform with the task that names the file the release attaches, no secret other
 * than the job's own token is read, and the pull request check builds Linux and macOS. The files
 * are read as lines, since the repository holds no YAML parser; the YAML itself was parsed once
 * with PyYAML when the workflows were written.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { PIXEL_RATIOS } from "../../storybook/scripts/interactionTests.ts";
import { inChunk } from "../../storybook/scripts/pictureChunks.ts";
import { filesInShard, storyFilePaths } from "../../storybook/scripts/storyShards.ts";
import { appImageName, APPIMAGETOOL_SHA256, APPIMAGETOOL_URL, debName } from "../installerLinux.ts";
import { macDiskImageName } from "../installerMac.ts";
import { windowsSetupName } from "../installerWindows.ts";
import { linuxPackageName } from "../packageLinux.ts";
import { macPackageName } from "../packageMac.ts";
import { packageName } from "../packageWindows.ts";

const ROOT = new URL("../../", import.meta.url);

/**
 * The actions a workflow may use. A new one is added here on purpose, with its commit pinned.
 */
const ALLOWED_ACTIONS: readonly string[] = [
  "actions/checkout",
  "actions/configure-pages",
  "actions/deploy-pages",
  "actions/download-artifact",
  "actions/upload-artifact",
  "actions/upload-pages-artifact",
  "denoland/setup-deno",
];

/**
 * The write permissions each workflow holds: the release job's `contents: write`, and the Pages
 * deploy's `pages: write` and `id-token: write`. Every other workflow holds none.
 */
const WRITE_PERMISSIONS: Readonly<Record<string, number>> = { "release.yml": 1, "pages.yml": 2 };

/**
 * One workflow file, read as lines with its job names found.
 */
interface Workflow {
  readonly name: string;
  readonly lines: readonly string[];
  readonly text: string;
}

/**
 * Reads every workflow in `.github/workflows`, sorted by name.
 */
async function workflows(): Promise<Workflow[]> {
  const found: Workflow[] = [];
  for await (const entry of Deno.readDir(new URL(".github/workflows/", ROOT))) {
    if (!entry.isFile || !entry.name.endsWith(".yml")) continue;
    const text = await Deno.readTextFile(new URL(`.github/workflows/${entry.name}`, ROOT));
    found.push({ name: entry.name, lines: text.split("\n"), text });
  }
  return found.sort((left, right) => (left.name < right.name ? -1 : 1));
}

/**
 * Reads one workflow by file name.
 */
async function workflow(name: string): Promise<Workflow> {
  const found = (await workflows()).find((candidate) => candidate.name === name);
  assert(found !== undefined, `${name} exists`);
  return found;
}

/**
 * The lines of one job: from `  <job>:` to the next line indented as little as it is.
 */
function jobLines(source: Workflow, job: string): string[] {
  const start = source.lines.findIndex((line) => line === `  ${job}:`);
  assert(start >= 0, `${source.name} has a job named ${job}`);
  const lines: string[] = [];
  for (const line of source.lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    lines.push(line);
  }
  return lines;
}

/**
 * The top-level lines of the file before `jobs:`.
 */
function header(source: Workflow): string[] {
  const end = source.lines.findIndex((line) => line === "jobs:");
  assert(end >= 0, `${source.name} has jobs`);
  return source.lines.slice(0, end);
}

/**
 * One `include:` entry of a job's matrix, each key an empty string when the entry leaves it out.
 */
interface MatrixEntry {
  readonly name: string;
  readonly os: string;
  readonly task: string;
  readonly arguments: string;
  readonly suffix: string;
}

/**
 * Every `include:` entry of a job's matrix, read from `- key: value` and the lines indented
 * under it.
 */
function matrixEntries(lines: readonly string[]): MatrixEntry[] {
  const start = lines.findIndex((line) => line.trim() === "include:");
  assert(start >= 0, "the job has a matrix with include entries");
  const raw: Array<Map<string, string>> = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {10}- (\w+): "?(.*?)"?$/.exec(line);
    const key = /^ {12}(\w+): "?(.*?)"?$/.exec(line);
    if (item !== null) raw.push(new Map([[item[1] ?? "", item[2] ?? ""]]));
    else if (key !== null) raw.at(-1)?.set(key[1] ?? "", key[2] ?? "");
    else if (!/^ {10,}\S/.test(line)) break;
  }
  return raw.map((entry) => ({
    name: entry.get("name") ?? "",
    os: entry.get("os") ?? "",
    task: entry.get("task") ?? "",
    arguments: entry.get("arguments") ?? "",
    suffix: entry.get("suffix") ?? "",
  }));
}

/**
 * The tasks in the root deno.json.
 */
async function tasks(): Promise<Record<string, string>> {
  const config: { tasks: Record<string, string> } = JSON.parse(
    await Deno.readTextFile(new URL("deno.json", ROOT)),
  );
  return config.tasks;
}

Deno.test("every action in every workflow is on the short list and pinned to a full commit", async () => {
  for (const source of await workflows()) {
    const uses = source.lines.filter((line) => /^\s*(- )?uses:/.test(line));
    assert(uses.length > 0, `${source.name} uses actions`);
    for (const line of uses) {
      const match = /uses: ([\w./-]+)@([0-9a-f]{40}) # v\d+(\.\d+){0,2}$/.exec(line);
      assert(match !== null, `${source.name}: ${line.trim()} is pinned to a full commit`);
      assert(ALLOWED_ACTIONS.includes(match[1] ?? ""), `${source.name}: ${match[1]} is allowed`);
    }
    // A tag or branch reference slipping in beside the pinned ones.
    assertEquals(/uses: [^\n]*@(v\d|main|master|latest)/.test(source.text), false, source.name);
  }
});

Deno.test("every workflow reads only, and only the release job and the Pages deploy can write", async () => {
  for (const source of await workflows()) {
    assertEquals(
      header(source).filter((line) => /^permissions:|^ {2}contents:/.test(line)),
      ["permissions:", "  contents: read"],
      `${source.name} sets contents: read for every job`,
    );
    const writers = source.lines.filter((line) => /^\s+[\w-]+: (write|admin)$/.test(line));
    assertEquals(
      writers.length,
      WRITE_PERMISSIONS[source.name] ?? 0,
      `${source.name} has ${writers.length} write permissions`,
    );
  }
  const release = await workflow("release.yml");
  assertEquals(
    jobLines(release, "release").filter((line) => /^ {4}permissions:/.test(line)).length,
    1,
  );
  assert(jobLines(release, "release").includes("      contents: write"));
  for (const job of ["notes", "build"]) {
    assertEquals(jobLines(release, job).some((line) => /permissions:/.test(line)), false, job);
  }
});

Deno.test("the Pages workflow deploys the committed site folder on every push to main, or by hand, and nothing else", async () => {
  const pages = await workflow("pages.yml");
  const triggers = header(pages).join("\n");
  assertMatch(triggers, /push:\n(\s+#.*\n)*\s+branches: \[main\]/);
  // A path filter is skipped when the one public commit is replaced, so an old site would stay live.
  assertEquals(/paths/.test(triggers.replaceAll(/#.*/g, "")), false);
  assert(triggers.includes("workflow_dispatch:"));
  assertEquals(/pull_request|schedule:|tags:/.test(triggers), false);
  // One deploy at a time, in the group the host's own guidance names.
  assertMatch(triggers, /group: pages\n\s+cancel-in-progress: false/);
  // Only the deploy job writes, and only the two permissions Pages needs.
  const job = jobLines(pages, "deploy");
  assertEquals(job.filter((line) => /^ {6}[\w-]+: (write|admin)$/.test(line)), [
    "      pages: write",
    "      id-token: write",
  ]);
  assertEquals(job.some((line) => /contents:/.test(line)), false);
  // The four actions, each pinned to a full commit, in the order a deploy needs them.
  const used = job.map((line) => /uses: ([\w./-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/.exec(line))
    .filter((match) => match !== null)
    .map((match) => [match[1], match[3]]);
  assertEquals(used, [
    ["actions/checkout", "v5.1.0"],
    ["actions/configure-pages", "v6.0.0"],
    ["actions/upload-pages-artifact", "v5.0.1"],
    ["actions/deploy-pages", "v5.0.1"],
  ]);
  // The checkout is the one release.yml uses, and the folder uploaded leaves out the sources.
  const checkout = /actions\/checkout@([0-9a-f]{40})/;
  assertEquals(
    checkout.exec(pages.text)?.[1],
    checkout.exec((await workflow("release.yml")).text)?.[1],
  );
  assert(job.includes("          rm -rf staged/source"));
  assert(job.includes("          path: staged"));
  // It runs no model, build or secret: the pages are built and committed beforehand.
  assertEquals(/deno |secrets\./.test(pages.text.replace(/^#.*$/gm, "")), false);
});

Deno.test("the release job runs no repository code: it never checks the repository out", async () => {
  const release = await workflow("release.yml");
  const writer = jobLines(release, "release").join("\n");
  assertEquals(writer.includes("actions/checkout"), false);
  assertEquals(writer.includes("deno "), false);
  assertEquals(writer.includes("setup-deno"), false);
});

Deno.test("no workflow reads a secret, and the release signs nothing", async () => {
  for (const source of await workflows()) {
    assertEquals(/secrets\./.test(source.text), false, `${source.name} reads no secret`);
    assertEquals(/secrets:\s*inherit/.test(source.text), false, source.name);
  }
  const release = (await workflow("release.yml")).text;
  for (const word of ["WINDOWS_CERTIFICATE", "SIGNPATH", "WINDOWS_SIGNING_PROVIDER", "APPLE"]) {
    assertEquals(release.includes(word), false, `release.yml names no ${word}`);
  }
  // The only credential is the job's own token.
  assertEquals(
    [...release.matchAll(/\$\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1]).filter((name) =>
      /token/i.test(name ?? "")
    ),
    ["github.token"],
  );
});

Deno.test("the workflow runs on a version tag, a push to main and a manual run, and only a tag publishes, one run at a time", async () => {
  const release = await workflow("release.yml");
  assertEquals(
    header(release).filter((line) => /^on:|^ {2}\w+:|^ {4}\w+:/.test(line)).slice(0, 5),
    [
      "on:",
      "  push:",
      '    tags: ["v*"]',
      "    branches: [main]",
      "  workflow_dispatch:",
    ],
  );
  const triggers = header(release).join("\n");
  assertEquals(/pull_request|schedule:/.test(triggers), false);
  // The release job is skipped on a branch or a manual run; the build jobs still run.
  assert(jobLines(release, "release").includes("    if: github.ref_type == 'tag'"));
  for (const job of ["notes", "build"]) {
    assertEquals(jobLines(release, job).some((line) => /^ {4}if:/.test(line)), false, job);
  }
  assertMatch(triggers, /group: release-\$\{\{ github\.ref_name \}\}/);
  assertMatch(triggers, /cancel-in-progress: false/);
});

Deno.test("the release builds Windows, Linux and both macOS downloads, each with the task that names its file", async () => {
  const release = await workflow("release.yml");
  const entries = matrixEntries(jobLines(release, "build"));
  assertEquals(entries.map((entry) => [entry.name, entry.os, entry.task, entry.arguments]), [
    ["windows-x64", "windows-latest", "package:windows", ""],
    ["linux-x64", "ubuntu-latest", "package:linux", ""],
    ["macos-arm64", "macos-latest", "package:mac", "--arch arm64"],
    ["macos-x64", "macos-latest", "package:mac", "--arch x64"],
  ]);
  // Each suffix completes `notorious-<version>-` into the name its package function writes.
  const version = "1.2.3";
  const written: Record<string, string> = {
    "windows-x64": packageName(version),
    "linux-x64": linuxPackageName(version),
    "macos-arm64": macPackageName(version, "arm64"),
    "macos-x64": macPackageName(version, "x64"),
  };
  for (const entry of entries) {
    assertEquals(`notorious-${version}-${entry.suffix}`, written[entry.name], entry.name);
  }
  const configured = await tasks();
  for (const entry of entries) assert(entry.task in configured, entry.task);
  // The release job checks the same four files before it attaches them.
  const check = jobLines(release, "release").join("\n");
  for (const entry of entries) {
    assert(check.includes(entry.suffix), entry.suffix);
  }
  assertEquals(entries.length, 4);
});

Deno.test("each build makes its installers with the task that names them, and the release checks and attaches them", async () => {
  const release = await workflow("release.yml");
  const build = jobLines(release, "build").join("\n");
  const version = "1.2.3";
  const configured = await tasks();
  const expected: Record<string, string[]> = {
    "windows-x64": [windowsSetupName(version)],
    "linux-x64": [debName(version), appImageName(version)],
    "macos-arm64": [macDiskImageName(version, "arm64")],
    "macos-x64": [macDiskImageName(version, "x64")],
  };
  const installerTasks = new Map<string, string>();
  for (const [index, line] of jobLines(release, "build").entries()) {
    const name = /^ {10}- name: (\S+)$/.exec(line)?.[1];
    const task = /^ {12}installer_task: (\S+)$/.exec(jobLines(release, "build")[index + 5] ?? "")
      ?.[1];
    if (name !== undefined && task !== undefined) installerTasks.set(name, task);
  }
  assertEquals([...installerTasks.entries()], [
    ["windows-x64", "installer:windows"],
    ["linux-x64", "installer:linux"],
    ["macos-arm64", "installer:mac"],
    ["macos-x64", "installer:mac"],
  ]);
  for (const task of installerTasks.values()) assert(task in configured, task);
  // Every file of a platform is named notorious-<version>-<platform>..., which the upload takes whole.
  assert(
    build.includes("path: dist/notorious-${{ needs.notes.outputs.version }}-${{ matrix.name }}*"),
  );
  const check = jobLines(release, "release").join("\n");
  for (const [platform, names] of Object.entries(expected)) {
    for (const name of names) {
      const suffix = name.slice(`notorious-${version}-`.length);
      assert(suffix.startsWith(platform), `${name} belongs to ${platform}`);
      assert(check.includes(suffix), `the release checks ${suffix}`);
    }
  }
  // Windows has Inno Setup, Linux has the pinned appimagetool, and both are set up before use.
  assert(build.includes("choco install innosetup"));
  assert(build.includes("--appimagetool"));
  // Tasks the workflow runs take --version and, on Linux, the tool's path.
  assert(configured["installer:linux"]?.endsWith("tools/installerLinux.ts"));
  // Deno refuses `Deno.symlink` under a path-scoped write grant (the .deb and the AppDir hold
  // links), so this task takes unscoped read and write; the tool itself writes only under dist/.
  const linuxTask = configured["installer:linux"] ?? "";
  assert(linuxTask.includes("--allow-read ") && linuxTask.includes("--allow-write "));
  assert(!linuxTask.includes("--allow-write="), "a scoped write grant cannot make symlinks");
  assert(configured["installer:mac"]?.endsWith("tools/installerMac.ts"));
  assert(configured["installer:windows"]?.endsWith("tools/installerWindows.ts"));
});

Deno.test("the appimagetool the workflow fetches is the release and checksum the installer pins", async () => {
  const release = (await workflow("release.yml")).text;
  assert(release.includes(`APPIMAGETOOL_URL: ${APPIMAGETOOL_URL}`));
  assert(release.includes(`APPIMAGETOOL_SHA256: ${APPIMAGETOOL_SHA256}`));
  assert(release.includes("sha256sum --check"));
});

Deno.test("the release job publishes GitHub's latest release and takes notes from the launch folder or the changelog", async () => {
  const release = (await workflow("release.yml")).text;
  // The app's update check and the download links read GitHub's latest release, which leaves a
  // prerelease out, so a release made either way is the latest one (ADR-0669).
  assertMatch(release, /gh release edit [^#]*--prerelease=false --latest\n/);
  assertMatch(release, /gh release create [^#]*--notes-file notes\/notes\.md --latest\n/);
  assert(!/--prerelease(?!=false)/.test(release));
  assert(release.includes("docs/launch/release-notes-${version}.md"));
  assert(release.includes("tools/release.ts --notes"));
  // A tag that is not v and three numbers, or that is not the app's version, stops before a build.
  assert(release.includes("^v[0-9]+\\.[0-9]+\\.[0-9]+$"));
  assert(release.includes("jq -r .version apps/desktop/deno.json"));
  // Every build waits for that check, and the release waits for every build.
  assert(jobLines(await workflow("release.yml"), "build").includes("    needs: notes"));
  assert(jobLines(await workflow("release.yml"), "release").includes("    needs: [notes, build]"));
});

Deno.test("the pull request check builds the Linux and macOS packages on every pull request and push to main, and releases nothing", async () => {
  const ci = await workflow("ci.yml");
  const lines = jobLines(ci, "packages");
  assert(
    lines.includes(
      "    if: github.event_name == 'pull_request' || github.ref == 'refs/heads/main'",
    ),
  );
  const entries = matrixEntries(lines);
  assertEquals(entries.map((entry) => [entry.os, entry.task, entry.arguments]), [
    ["ubuntu-latest", "package:linux", ""],
    ["macos-latest", "package:mac", "--arch arm64"],
  ]);
  const text = lines.join("\n");
  assertEquals(/gh release|upload-artifact|contents: write/.test(text), false);
  // Caching deno's downloads, runtime and npm packages alike, is setup-deno's own.
  assert(text.includes("cache: true"));
  assert(lines.includes("    timeout-minutes: 45"));
  const triggers = header(ci).join("\n");
  assertMatch(triggers, /push:\s+branches: \[main\]/);
  assert(triggers.includes("pull_request:"));
  // A newer push to a pull request replaces the run still going; a branch push always finishes.
  assert(triggers.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
});

Deno.test("every task a workflow runs exists, and package:linux and package:mac pass --version through", async () => {
  const configured = await tasks();
  for (const source of await workflows()) {
    for (const match of source.text.matchAll(/deno task ([\w:-]+)/g)) {
      assert(match[1] !== undefined && match[1] in configured, `${source.name}: ${match[1]}`);
    }
  }
  // The task's arguments are appended to its last command, which is the packer in each case.
  assert(configured["build:linux"]?.endsWith("tools/packageLinux.ts"));
  assertEquals(configured["package:linux"], "deno task build:linux");
  assert(configured["package:mac"]?.endsWith("tools/packageMac.ts"));
  assertEquals(configured["package:mac"]?.includes("--allow-net"), false);
});

/**
 * The lines of a workflow's own top-level `env:` block, before its jobs: each `  NAME: value`.
 */
function topLevelEnvironment(source: Workflow): Record<string, string> {
  const start = source.lines.findIndex((line) => line === "env:");
  const found: Record<string, string> = {};
  if (start < 0) return found;
  for (const line of source.lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const pair = /^ {2}([A-Z_]+): "?([^"#]*)"?\s*$/.exec(line);
    if (pair?.[1] !== undefined && pair[2] !== undefined) found[pair[1]] = pair[2];
  }
  return found;
}

Deno.test("the checks that run on GitHub hosted runners say so, and the release workflows do not (ADR-0658)", async () => {
  for (const name of ["ci.yml", "desktop.yml", "nightly.yml", "storybook.yml"]) {
    const source = await workflow(name);
    assertEquals(topLevelEnvironment(source)["NOTORIOUS_HOSTED_RUNNER"], "1", name);
  }
  // The release and Pages workflows run no timing check, and an explicit "0" or any other
  // value would only hide a gate, so neither names the variable.
  for (const name of ["release.yml", "pages.yml"]) {
    assertEquals((await workflow(name)).text.includes("NOTORIOUS_HOSTED_RUNNER"), false, name);
  }
});

Deno.test("no workflow turns the hosted runner setting on for one job, step or self-hosted machine only", async () => {
  for (const source of await workflows()) {
    const mentions = source.lines.filter((line) =>
      line.includes("NOTORIOUS_HOSTED_RUNNER") && !line.trimStart().startsWith("#")
    );
    // The one top-level line, or none; a job or step that sets it too would be a second line.
    assert(mentions.length <= 1, `${source.name}: ${mentions.length} settings`);
    assertEquals(source.text.includes("self-hosted"), false, `${source.name} runs on self-hosted`);
  }
});

Deno.test("every benchmark task may read the hosted runner setting and the job summary path, and a scoped grant names no more than it needs", async () => {
  const configured = await tasks();
  for (const [name, command] of Object.entries(configured)) {
    if (!name.startsWith("benchmark:") || !command.includes("deno run")) continue;
    const grant = /--allow-env(?:=(\S+))?/.exec(command);
    assert(grant !== null, `${name} may read the environment`);
    // A bare --allow-env is the older grant some benchmarks keep; a scoped one names both.
    if (grant[1] !== undefined) {
      const names = grant[1].split(",");
      assert(names.includes("NOTORIOUS_HOSTED_RUNNER"), `${name} reads the setting`);
      assert(names.includes("GITHUB_STEP_SUMMARY"), `${name} reads the summary path`);
    }
  }
});

/**
 * The values of a flow list a job's matrix names, such as `shard: [1, 2, 3]`, as text.
 */
function matrixList(lines: readonly string[], key: string): string[] {
  const start = lines.findIndex((candidate) => new RegExp(`^ {8}${key}: \\[`).test(candidate));
  assert(start !== -1, `the matrix lists ${key}`);
  // `deno fmt` writes a long list one value to a line, so the list is read up to its closing bracket.
  let text = "";
  for (const line of lines.slice(start)) {
    text += line;
    if (line.includes("]")) break;
  }
  const inside = text.slice(text.indexOf("[") + 1, text.lastIndexOf("]"));
  return inside.split(",").map((value) => value.trim()).filter((value) => value !== "");
}

/**
 * The Storybook jobs each workflow holds, which make up its one `storybook` result (ADR-0663): the
 * tests on every push, the long checks weekly and on request (ADR-0668).
 */
const STORYBOOK_PARTS: Readonly<Record<"ci.yml" | "storybook.yml", readonly string[]>> = {
  "ci.yml": ["storybook-test", "storybook-ratios"],
  "storybook.yml": [
    "storybook-pictures",
    "storybook-keyboard",
    "storybook-regions",
    "storybook-tokens",
  ],
};

/**
 * The jobs a `storybook` result job names as the ones it waits for.
 */
function neededBy(gate: readonly string[]): string[] {
  const start = gate.indexOf("    needs:");
  assert(start >= 0, "the result names the parts it waits for");
  const needs: string[] = [];
  for (const line of gate.slice(start + 1)) {
    const item = /^ {6}- (\S+)$/.exec(line);
    if (item === null) break;
    needs.push(item[1] ?? "");
  }
  return needs;
}

Deno.test("every Storybook job ends by itself within 45 minutes, and each storybook result needs every part of its workflow (ADR-0663)", async () => {
  for (const [file, parts] of Object.entries(STORYBOOK_PARTS)) {
    const read = await workflow(file);
    for (const part of parts) {
      const lines = jobLines(read, part);
      const limits = lines.filter((line) => /^ {4}timeout-minutes: \d+$/.test(line));
      assertEquals(limits.length, 1, `${part} has one timeout-minutes`);
      assert(Number(limits[0]?.split(": ")[1]) <= 45, `${part} ends within 45 minutes`);
      assert(lines.includes("    runs-on: windows-latest"), `${part} runs on windows-latest`);
    }
    const gate = jobLines(read, "storybook");
    assert(gate.includes("    if: always()"), "the result runs even when a part failed");
    assertEquals(neededBy(gate), [...parts]);
    // Every job named storybook-... other than the performance probe is one of the parts.
    const named = read.lines.flatMap((line) => /^ {2}(storybook-[a-z]+):$/.exec(line)?.[1] ?? []);
    assertEquals(
      named.filter((name) => name !== "storybook-performance").sort(),
      [...parts].sort(),
    );
    // Every part's result is read, so a failed, skipped or canceled part fails the result.
    assert(gate.join("\n").includes("RESULTS: ${{ join(needs.*.result, ' ') }}"));
    assert(gate.join("\n").includes('if [ "$result" != "success" ]; then'));
  }
});

Deno.test("the long Storybook checks run weekly and on request, never on a push (ADR-0668)", async () => {
  const { lines } = await workflow("storybook.yml");
  const start = lines.indexOf("on:");
  const triggers = lines.slice(start + 1, lines.indexOf("permissions:"));
  assertEquals(triggers.filter((line) => /^ {2}\S/.test(line)), [
    "  schedule:",
    "  workflow_dispatch:",
  ]);
  assert(triggers.some((line) => /^ {4}- cron: "\d+ \d+ \* \* \d"$/.test(line)), "once a week");
});

Deno.test("the test shards count what the command asks for, and every story file is in exactly one shard of them", async () => {
  const lines = jobLines(await workflow("ci.yml"), "storybook-test");
  const shards = matrixList(lines, "shard");
  const count = shards.length;
  assertEquals(shards, [...Array(count)].map((_, index) => String(index + 1)));
  assertEquals(matrixList(lines, "theme"), ["light", "dark"]);
  const command = lines.find((line) => line.includes("run: deno task storybook:test"));
  assert(
    command?.includes(
      `--\${{ matrix.theme }} --skip-pixel-ratios --shard=\${{ matrix.shard }}/${count}`,
    ),
    "the command takes the theme, no ratios and the shard of the same count",
  );
  const files = await storyFilePaths(ROOT);
  assert(files.length > 200);
  const seen = new Map<string, number>();
  for (const shard of shards) {
    for (const file of filesInShard(files, { index: Number(shard), count })) {
      seen.set(file, (seen.get(file) ?? 0) + 1);
    }
  }
  assertEquals(seen.size, files.length, "every story file is in a shard");
  assert([...seen.values()].every((times) => times === 1), "no story file is in two shards");
  // A shard is a share of the work, never most of it: none holds more than a third of the files.
  for (const shard of shards) {
    assert(filesInShard(files, { index: Number(shard), count }).length < files.length / 3);
  }
});

Deno.test("the ratio jobs run exactly the pixel ratios the story run knows, in each theme", async () => {
  const lines = jobLines(await workflow("ci.yml"), "storybook-ratios");
  assertEquals(matrixList(lines, "theme"), ["light", "dark"]);
  assertEquals(matrixList(lines, "ratio").map(Number), [...PIXEL_RATIOS]);
  assert(
    lines.some((line) =>
      line.endsWith(
        "deno task storybook:test --${{ matrix.theme }} --pixel-ratio=${{ matrix.ratio }}",
      )
    ),
  );
});

/**
 * The story id of a picture file name (`<id>.<theme>.png`, or `.forced.png`), or undefined.
 */
function storyIdOfPicture(name: string): string | undefined {
  return /^(.+?)\.(?:light|dark)(?:\.forced)?\.png$/.exec(name)?.[1];
}

Deno.test("the picture chunks count what the command asks for, and every story is in exactly one chunk, with a time limit under the job's", async () => {
  const lines = jobLines(await workflow("storybook.yml"), "storybook-pictures");
  const chunks = matrixList(lines, "chunk");
  const count = chunks.length;
  assertEquals(chunks, [...Array(count)].map((_, index) => String(index + 1)));
  const command = lines.find((line) => line.includes("run: deno task storybook:compare"));
  const limit = /--chunk=\$\{\{ matrix\.chunk \}\}\/(\d+) --time-limit=(\d+)$/.exec(command ?? "");
  assert(limit !== null, "the command takes a chunk and a time limit");
  assertEquals(Number(limit[1]), count);
  // The limit leaves the job room for its install and build, and a canceled job still uploads.
  assert(Number(limit[2]) <= 1800 && Number(limit[2]) >= 600);
  assert(lines.includes("        if: always()"), "the pictures are uploaded whatever the result");
  const ids = new Set<string>();
  for await (const entry of Deno.readDir(new URL("storybook/baselines/", ROOT))) {
    const id = storyIdOfPicture(entry.name);
    if (id !== undefined) ids.add(id);
  }
  assert(ids.size > 1000, `${ids.size} stories have a baseline`);
  const seen = new Map<string, number>();
  for (const chunk of chunks) {
    for (const id of inChunk([...ids], { index: Number(chunk), count })) {
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  }
  assertEquals(seen.size, ids.size, "every story is in a chunk");
  assert([...seen.values()].every((times) => times === 1), "no story is in two chunks");
});

Deno.test("regions and tokens each run their own task alone, and every Storybook task the jobs name exists", async () => {
  const long = await workflow("storybook.yml");
  const configured = await tasks();
  for (const name of ["regions", "tokens"]) {
    const lines = jobLines(long, `storybook-${name}`);
    assertEquals(lines.filter((line) => line.includes("run: deno task storybook:")).length, 1);
    assert(lines.includes(`        run: deno task storybook:${name}`));
    assert(`storybook:${name}` in configured);
  }
  assert("storybook:keyboard" in configured);
  assert("storybook:compare" in configured && "storybook:test" in configured);
});

Deno.test("the keyboard chunks count what the command asks for, and every story with a menu is in exactly one chunk", async () => {
  const lines = jobLines(await workflow("storybook.yml"), "storybook-keyboard");
  const chunks = matrixList(lines, "chunk");
  const count = chunks.length;
  assertEquals(chunks, [...Array(count)].map((_, index) => String(index + 1)));
  const command = lines.filter((line) => line.includes("run: deno task storybook:"));
  assertEquals(command.length, 1, "the job runs one task");
  assert(
    command[0]?.endsWith(`storybook:keyboard --chunk=\${{ matrix.chunk }}/${count}`),
    "the command takes its chunk of the count the matrix lists",
  );
  // The stories the keyboard walk drives are not known without the build; the stories with a
  // baseline are the same set the build lists, so the split is proved over them.
  const ids = new Set<string>();
  for await (const entry of Deno.readDir(new URL("storybook/baselines/", ROOT))) {
    const id = storyIdOfPicture(entry.name);
    if (id !== undefined) ids.add(id);
  }
  const seen = new Map<string, number>();
  for (const chunk of chunks) {
    for (const id of inChunk([...ids], { index: Number(chunk), count })) {
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  }
  assertEquals(seen.size, ids.size, "every story is in a chunk");
  assert([...seen.values()].every((times) => times === 1), "no story is in two chunks");
  // A chunk that drives nothing fails the run, so no chunk may be empty.
  assert(chunks.every((chunk) => inChunk([...ids], { index: Number(chunk), count }).length > 0));
});

Deno.test("the old single Storybook job's steps are gone: no job runs the tests, pictures, keyboard, regions and tokens one after another", async () => {
  for (const [file, parts] of Object.entries(STORYBOOK_PARTS)) {
    const read = await workflow(file);
    for (const part of parts) {
      const tasksRun = jobLines(read, part).filter((line) =>
        /run: deno task storybook:/.test(line)
      );
      assertEquals(tasksRun.length, 1, `${part} runs one Storybook task`);
    }
    assertEquals(read.text.includes("deno task storybook:screenshots"), false);
  }
});
