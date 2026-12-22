/**
 * @module
 * The package-boundary check. Every import in `packages/` and `apps/` is read with Deno's
 * own module parser (so imports inside comments and strings are never mistaken for real
 * ones) and checked against three rules from docs/architecture/engineering.md:
 *
 * 1. A package imports only the `@notorious/` packages it may depend on, or only one entry
 *    point of a package where the table names a subpath (`model/blocks`).
 * 2. A third-party library is imported only by its adapter package, so every core
 *    capability stays behind an interface we own (AGENTS.md, Structure).
 * 3. Some folders are held to a narrower rule than their package: a block kind's module
 *    imports only its own folder and the few packages its layer allows
 *    (docs/architecture/block-modules.md).
 * 4. Some files never reach the disk themselves: the vault worker reads and writes a vault's
 *    files only through the storage interface (`@notorious/storage`), so a file it covers names
 *    no `Deno` API at all, and the local folder adapter (`@notorious/storage-local`) is the one
 *    place the vault's files meet the disk (#1422, ADR-0333). The remote adapters
 *    (`@notorious/storage-s3`, `@notorious/storage-webdav`) reach the network only through the
 *    `fetch` they are given and never the disk (#1447); only the sync worker's two openers import
 *    them, and every other file of the sync worker names no `Deno` API (#1423).
 * 5. The shared helpers (`@notorious/common`) are pure: every package may import them, and they
 *    import no package of ours, no library (the standard library too) and name no `Deno` API, so
 *    the page, the workers and the core can all load them (ADR-0360).
 * 6. A plugin package (`packages/plugin-*`, ADR-0364) holds one plugin's code: it may import the
 *    interfaces the core owns and the libraries its views need, and another plugin package only
 *    when its manifest in `@notorious/plugins` names that plugin in `dependsOn`; no other package
 *    imports one, since the app composes them (`apps/desktop/plugins/`), and every plugin package
 *    is named as a manifest's `codePackage`.
 * 7. A plugin's block module (a kind's view, drawing or card) handles no press, double click, key
 *    or context menu itself; the one interaction model does (`blockInput.ts`, ADR-0417).
 * 8. The sync worker reads no vault content (ADR-0444): the package table keeps Loro and the
 *    vault's code out of its reach, and its source holds none of the vault key's content purposes
 *    (`"files"`, `"names"`, `"manifest"`) as a string, so it derives no key that opens a file.
 */
import { parseModule } from "@deno/graph";
import { dirname, fromFileUrl, join, relative, SEPARATOR, toFileUrl } from "@std/path";
import { ownField } from "@notorious/validation";
import { pluginOfPackage } from "@notorious/plugins";
import { findKindNames, inKindNameScope } from "./kindNames.ts";
import { findBlockInput } from "./blockInput.ts";
import {
  type ContentBlindRule,
  contentBlindViolations,
  type StorageOnlyRule,
  storageOnlyViolations,
  type Violation,
} from "./sourceRules.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * Which packages each package may import, and which package owns each library.
 */
export interface BoundaryRules {
  /**
   * Package folder name to the package folder names it may import.
   */
  readonly packages: Readonly<Record<string, readonly string[]>>;
  /**
   * App folder names; an app may import every package.
   */
  readonly apps: readonly string[];
  /**
   * Library name (or a `scope/*` pattern) to the package folders allowed to import it.
   */
  readonly libraries: Readonly<Record<string, readonly string[]>>;
  /**
   * Libraries any package may import (the standard library).
   */
  readonly everywhere: readonly string[];
  /**
   * The one place outside its package a story may import from: the story harness, a folder
   * under the repository root. A story is a file in a package's `stories/` folder, and it
   * reaches the harness by a relative path (ADR-0020). Without it, stories get no exception.
   */
  readonly storyHarness?: string;
  /**
   * Folders held to a narrower rule than their package, such as a kind's module folder.
   */
  readonly folders?: readonly FolderRule[];
  /**
   * Files that reach no disk themselves, only the storage interface.
   */
  readonly storageOnly?: readonly StorageOnlyRule[];
  /**
   * Files that never read a vault's content, so their code names none of its keys' purposes.
   */
  readonly contentBlind?: readonly ContentBlindRule[];
  /**
   * What a plugin package may import, and which plugin each one holds (ADR-0364).
   */
  readonly plugins?: PluginPackageRule;
}

/**
 * The rule for plugin packages: their folder names start with `prefix`, each holds the plugin
 * whose manifest names it, and each may import `packages` (subpaths allowed), `libraries`, and
 * the packages of the plugins its manifest depends on.
 */
export interface PluginPackageRule {
  /**
   * The start of every plugin package's folder name: `plugin-`.
   */
  readonly prefix: string;
  /**
   * The interfaces of the core a plugin package may import.
   */
  readonly packages: readonly string[];
  /**
   * The libraries (or `scope/*` patterns) a plugin package may import.
   */
  readonly libraries: readonly string[];
  /**
   * The plugin a package holds, by its `@notorious/` name: its id and the ids it depends on.
   */
  readonly manifestOf: (packageName: string) => PluginPackageManifest | undefined;
}

/**
 * What the boundary check reads of a plugin package's manifest.
 */
export interface PluginPackageManifest {
  readonly id: string;
  readonly dependsOn: readonly string[];
}

/**
 * A narrower rule for some files of a package: where their relative imports may reach, and
 * which packages and libraries they may import. Paths are relative to the workspace root, with
 * forward slashes; one ending in `/` is a folder and holds everything inside it.
 */
export interface FolderRule {
  /**
   * What the files are, for the message: "a block definition".
   */
  readonly name: string;
  /**
   * The files the rule covers.
   */
  readonly files: readonly string[];
  /**
   * Files the rule leaves out although `files` holds them.
   */
  readonly except?: readonly string[];
  /**
   * Where a relative import from a covered file may land.
   */
  readonly relative: readonly string[];
  /**
   * Whether a relative import may also land in the importing file's own folder: a kind's
   * folder, whichever kind it is.
   */
  readonly ownFolder?: boolean;
  /**
   * The `@notorious/` packages, or subpaths such as `model/blocks`, a covered file may import.
   */
  readonly packages: readonly string[];
  /**
   * The packages a covered file may import with `import type` only.
   */
  readonly typePackages?: readonly string[];
  /**
   * The libraries (or `scope/*` patterns) a covered file may import.
   */
  readonly libraries: readonly string[];
}

/**
 * The rules, kept in step with the table in docs/architecture/engineering.md.
 */
export const RULES: BoundaryRules = {
  packages: {
    // The shared helpers sit under everything (ADR-0360): every package may import them, and they
    // import nothing of ours.
    "common": [],
    "validation": ["common"],
    "protocol": ["common", "validation"],
    "model": ["common", "validation", "protocol", "plugins"],
    "storage": ["common", "validation", "protocol"],
    "storage-local": ["common", "validation", "storage"],
    // The remote adapters (#1447). Only the sync worker lists them, and only two of its files
    // name them (the folder rule below); the rest reaches a backend through the interface.
    "storage-s3": ["common", "validation", "storage"],
    "storage-webdav": ["common", "validation", "storage"],
    "sync": [
      "common",
      "validation",
      "protocol",
      "storage",
      "storage-local",
      "storage-s3",
      "storage-webdav",
    ],
    "vault": ["common", "validation", "protocol", "model", "storage", "storage-local"],
    "plugins": ["common", "validation"],
    "commands": ["common", "validation", "protocol", "model", "plugins"],
    "collaboration-server": ["common", "validation", "protocol", "model", "vault", "commands"],
    // Code Mode (ADR-0413) ranks its API with the search index alone, never the search worker.
    "mcp-code-mode": ["common", "validation", "protocol", "commands", "plugins", "search/index"],
    "mcp-gateway": ["common", "validation", "protocol", "commands", "plugins", "mcp-code-mode"],
    "search": ["common", "validation", "protocol", "model", "storage"],
    "i18n": ["common", "validation"],
    "solve-engine": ["common", "validation", "protocol", "model"],
    "canvas": ["common", "validation", "model/blocks", "model/plugin", "ui/motion", "ui/skeleton"],
    "diagrams": ["common", "validation"],
    "ui": ["common", "validation"],
    "app": [
      "common",
      "validation",
      "protocol",
      "model/blocks",
      "model/import",
      "model/fragment",
      "model/plugin",
      "commands",
      "canvas",
      "diagrams",
      "ui",
      "i18n",
      "plugins",
    ],
    "shell": ["common", "validation", "protocol"],
    // The AI provider interface and its one SDK adapter (ADR-0530): the model worker and the core
    // import the interface, never the library.
    "ai-providers": ["common", "validation", "protocol"],
    "core": [
      "common",
      "validation",
      "protocol",
      "model",
      "vault",
      "commands",
      "collaboration-server",
      "mcp-gateway",
      "mcp-code-mode",
      "search",
      "solve-engine",
      "diagrams",
      "plugins",
      "ai-providers",
    ],
  },
  apps: ["desktop"],
  plugins: {
    prefix: "plugin-",
    // The interfaces a plugin builds on: the page's side of the plugin interface and the page's
    // start (`app/plugin`, `app/page`), the note editor's drawing (`app/noteEditor`) and the text
    // field a lazily loaded editor draws (`app/fieldEditor`), never the whole app; the canvas's side of a block kind
    // (`canvas/plugin`, a kind's drawing and the types it is handed), never the scene; the
    // commands (whose `PlanBoard` is the board an edit plans against), the protocol's shapes, the
    // block kinds and the fragment ids a new item takes (`model/fragment`), the model's side of the
    // plugin interface (`model/plugin`, a kind's model part, ADR-0368), the manifests, the kit and
    // the catalog's engine.
    packages: [
      "common",
      "validation",
      "protocol",
      "plugins",
      "commands",
      "model/blocks",
      "model/fragment",
      "model/plugin",
      "ui",
      "i18n",
      "app/plugin",
      "app/page",
      "app/noteEditor",
      "app/fieldEditor",
      "canvas/plugin",
    ],
    libraries: ["react", "react-dom"],
    manifestOf: (packageName) => {
      const plugin = pluginOfPackage(packageName);
      return plugin === undefined ? undefined : { id: plugin.id, dependsOn: plugin.dependsOn };
    },
  },
  libraries: {
    "valibot": ["validation"],
    "@valibot/*": ["validation"],
    "loro-crdt": ["model"],
    "pixi.js": ["canvas"],
    "perfect-freehand": ["canvas"],
    "mermaid": ["diagrams"],
    "solve-engine": ["solve-engine"],
    "react": ["ui", "app"],
    "react-dom": ["ui", "app"],
    "@radix-ui/*": ["ui"],
    "radix-ui": ["ui"],
    "class-variance-authority": ["ui"],
    "clsx": ["ui"],
    "tailwind-merge": ["ui"],
    "zustand": ["app"],
    "@codemirror/*": ["app"],
    // Code Mode's engine and type stripper (ADR-0413), held to its isolate and checker folders below.
    "quickjs-emscripten-core": ["mcp-code-mode"],
    "@jitl/*": ["mcp-code-mode"],
    "ts-blank-space": ["mcp-code-mode"],
    "typescript": ["mcp-code-mode"],
    // The AI SDK (ADR-0530, ADR-0532): its provider packages and `ai`, held by the folder rule below.
    "@ai-sdk/*": ["ai-providers"],
    "ai": ["ai-providers"],
  },
  everywhere: ["@std/*"],
  storyHarness: "storybook/harness",
  folders: [
    {
      name: "a block definition",
      files: ["packages/model/src/blocks/", "packages/model/blocks.ts"],
      // The palette is data both read (ADR-0055) and a style is read by schema (ADR-0054): no CRDT.
      relative: ["packages/model/src/blocks/", "packages/model/src/palette.ts"],
      packages: ["common", "protocol", "validation"],
      libraries: [],
    },
    {
      name: "a kind's drawing",
      files: ["packages/canvas/src/blocks/"],
      except: [
        "packages/canvas/src/blocks/drawing.ts",
        "packages/canvas/src/blocks/registry.ts",
        "packages/canvas/src/blocks/rules.ts",
      ],
      relative: [
        "packages/canvas/src/blocks/drawing.ts",
        "packages/canvas/src/sceneTheme.ts",
        "packages/canvas/src/camera.ts",
        "packages/canvas/src/fitLine.ts",
        "packages/canvas/src/lineBox.ts",
        "packages/canvas/src/overlayGlyphs.ts",
        "packages/canvas/src/textLayout.ts",
      ],
      packages: ["common", "model/blocks", "validation/errors"],
      libraries: ["pixi.js"],
    },
    {
      name: "a kind's view",
      files: ["packages/app/src/blocks/"],
      except: [
        "packages/app/src/blocks/shared/",
        "packages/app/src/blocks/registry.ts",
        "packages/app/src/blocks/kindInstances.ts",
        // Reads the page's plugin host for the composers, as the kind instances do (#1560).
        "packages/app/src/blocks/pluginRows.ts",
        // Draws a card again when a plugin changes, so a placeholder gives way (#1561).
        "packages/app/src/blocks/viewLookup.ts",
        "packages/app/src/blocks/selectionMenu.ts",
        "packages/app/src/blocks/selectionFilter.ts",
        "packages/app/src/blocks/askAgentSection.ts",
        "packages/app/src/blocks/fallbackCard.tsx",
        "packages/app/src/blocks/blockBoundary.tsx",
      ],
      ownFolder: true,
      relative: ["packages/app/src/blocks/shared/"],
      // The slim errors entry is the base every layer may use (ADR-0321, ADR-0326): a kind's
      // view throws the standard classes like every other file. The heavy entry is not listed.
      packages: ["common", "model/blocks", "ui", "validation/errors"],
      // A kind's view names the scene's types; the diagram interface reaches the Mermaid diagram's
      // view only through `@notorious/app/plugin` (the diagrams plugin, ADR-0391).
      typePackages: ["canvas"],
      libraries: ["react", "@codemirror/*"],
    },
    {
      // Only the isolate imports QuickJS and only the checker imports TypeScript (ADR-0413); the
      // rest of Code Mode reaches them through ScriptEngine and TypeStripper.
      name: "a Code Mode file outside its isolate and checker",
      files: ["packages/mcp-code-mode/"],
      except: [
        "packages/mcp-code-mode/src/isolate/",
        "packages/mcp-code-mode/src/checker/",
        "packages/mcp-code-mode/tests/",
      ],
      relative: ["packages/mcp-code-mode/"],
      packages: ["common", "validation", "protocol", "commands", "plugins", "search/index"],
      libraries: ["@std/*"],
    },
    {
      // Only the adapter and the turn runner import the SDK (ADR-0530, ADR-0532); everything else
      // in the package, and every package after it, reaches a model through the turn events.
      name: "an AI provider file outside the SDK adapter",
      files: ["packages/ai-providers/"],
      except: [
        "packages/ai-providers/src/sdkAdapter.ts",
        "packages/ai-providers/src/turnRunner.ts",
        "packages/ai-providers/tests/",
      ],
      relative: ["packages/ai-providers/"],
      packages: ["common", "validation", "protocol"],
      libraries: [],
    },
    {
      name: "a vault worker file",
      files: ["packages/vault/src/"],
      // Opening a vault folder is the one place that names the local folder adapter (#1422).
      except: ["packages/vault/src/vault.ts"],
      relative: ["packages/vault/src/"],
      packages: ["common", "validation", "protocol", "model", "storage"],
      libraries: ["@std/*"],
    },
    {
      name: "a sync worker file",
      files: ["packages/sync/src/"],
      // Opening a backend and the local folders is the one place that names an adapter (#1423).
      except: ["packages/sync/src/backends.ts", "packages/sync/src/workerOpeners.ts"],
      relative: ["packages/sync/src/"],
      packages: ["common", "validation", "protocol", "storage"],
      libraries: ["@std/*"],
    },
    {
      name: "a shared helper",
      files: ["packages/common/"],
      // Its tests import the standard library's assertions and the test kit like every package's.
      except: ["packages/common/tests/"],
      relative: ["packages/common/"],
      // Pure, so the page, the workers and the core can all load it (ADR-0360): no package of
      // ours, no library, not even the standard library.
      packages: [],
      libraries: [],
    },
  ],
  storageOnly: [
    {
      name: "a vault worker file",
      files: ["packages/vault/src/", "packages/storage/"],
      // The crash journals, the list of held chunks and the app state live in the app data
      // folder, never in a vault (journal.ts, threadJournal.ts, heldFile.ts, snapshotVerdictFile.ts, appState.ts); an
      // export writes into the folder the person chose, fenced to it (exportWriter.ts,
      // ADR-0020); and the failures a save passes over
      // name the journals' own disk errors beside the storage's (fileFailures.ts). The storage
      // package's tests register with `Deno.test`.
      except: [
        "packages/vault/src/appState.ts",
        "packages/vault/src/journal.ts",
        "packages/vault/src/threadJournal.ts",
        "packages/vault/src/heldFile.ts",
        "packages/vault/src/snapshotVerdictFile.ts",
        "packages/vault/src/exportWriter.ts",
        "packages/vault/src/fileFailures.ts",
        "packages/storage/tests/",
      ],
    },
    {
      name: "a remote storage adapter file",
      files: ["packages/storage-s3/", "packages/storage-webdav/"],
      // Their tests start in-process fake servers with `Deno.serve`.
      except: ["packages/storage-s3/tests/", "packages/storage-webdav/tests/"],
      message: "reaches its backend only through the fetch it is given and never the disk; " +
        "Deno's API is the hosts' and the local adapter's",
    },
    {
      name: "a sync worker file",
      files: ["packages/sync/src/"],
      message: "reaches the vault folder, its record and its backend only through the storage " +
        "interface; Deno's API is the local adapter's (#1423)",
    },
    {
      name: "an AI provider file",
      files: ["packages/ai-providers/"],
      except: ["packages/ai-providers/tests/"],
      message: "reaches the network only through the fetch it is given and reads no environment " +
        "and no disk; Deno's API is the host's (ADR-0530)",
    },
    {
      name: "a shared helper",
      files: ["packages/common/"],
      except: ["packages/common/tests/"],
      message: "is pure: it names no Deno API, so the page, the workers and the core can all " +
        "load it (ADR-0360)",
    },
  ],
  contentBlind: [
    {
      // The sync worker parses no vault content: it seals and opens files under the sync
      // purpose alone and asks the vault worker what removals the vault's rules made (ADR-0444).
      // Loro and the vault's code are out of its reach by the package table already.
      name: "a sync worker file",
      files: ["packages/sync/src/"],
      words: ["files", "names", "manifest"],
      message: "reads no vault content, so it names none of the vault key's content purposes; " +
        "the vault worker answers for the vault's files (ADR-0444)",
    },
  ],
};

/**
 * The import map from the root deno.json: bare name to target.
 */
export type ImportMap = Readonly<Record<string, string>>;

/**
 * Where a file sits: which package or app it belongs to, and that folder's path.
 */
export interface Owner {
  readonly kind: "package" | "app";
  readonly name: string;
  readonly folder: string;
}

/**
 * Names the library behind a specifier: `npm:loro-crdt@1/x` is `loro-crdt`,
 * `jsr:@std/path@1` is `@std/path`. Returns undefined for anything else.
 */
export function libraryName(specifier: string): string | undefined {
  const match = /^(?:npm|jsr):\/?((?:@[^/@]+\/)?[^/@]+)/.exec(specifier);
  return match?.[1];
}

function matches(pattern: string, library: string): boolean {
  return pattern.endsWith("/*") ? library.startsWith(pattern.slice(0, -1)) : pattern === library;
}

/**
 * The packages allowed to import `library`, or undefined when it is not listed at all.
 */
export function libraryOwners(
  rules: BoundaryRules,
  library: string,
): readonly string[] | undefined {
  for (const [pattern, owners] of Object.entries(rules.libraries)) {
    if (matches(pattern, library)) return owners;
  }
  return undefined;
}

function isEverywhere(rules: BoundaryRules, library: string): boolean {
  return rules.everywhere.some((pattern) => matches(pattern, library));
}

/**
 * Finds the import map entry for a bare specifier, longest prefix first.
 */
export function resolveBare(map: ImportMap, specifier: string): string | undefined {
  if (Object.hasOwn(map, specifier)) return map[specifier];
  let best: string | undefined;
  for (const key of Object.keys(map)) {
    if (
      key.endsWith("/") && specifier.startsWith(key) &&
      (best === undefined || key.length > best.length)
    ) {
      best = key;
    }
  }
  return best === undefined ? undefined : map[best] + specifier.slice(best.length);
}

function isInside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith(SEPARATOR) &&
    !/^[a-zA-Z]:/.test(rel);
}

/**
 * Whether `file`, in a package's `stories/` folder, imports `target` from the story harness:
 * the one import outside its package a story may make (ADR-0020).
 */
export function isStoryHarnessImport(
  rules: BoundaryRules,
  owner: Owner,
  file: string,
  target: string,
): boolean {
  if (rules.storyHarness === undefined || owner.kind !== "package") return false;
  const inStories = relative(owner.folder, file).split(SEPARATOR)[0] === "stories";
  const harness = join(owner.folder, "..", "..", ...rules.storyHarness.split("/"));
  return inStories && isInside(harness, target);
}

/**
 * A workspace package named by an import: the package folder, and the name with its subpath
 * (`model/blocks` for `@notorious/model/blocks`).
 */
interface InternalImport {
  readonly target: string;
  readonly named: string;
}

/**
 * The workspace package an import names, or undefined for any other import.
 */
export function internalPackage(specifier: string): InternalImport | undefined {
  const match = /^@notorious\/([^/]+)(?:\/(.+))?$/.exec(specifier);
  if (match === null) return undefined;
  const target = match[1] ?? "";
  return { target, named: match[2] === undefined ? target : `${target}/${match[2]}` };
}

/**
 * Whether a list of allowed packages lets an import through: a package's name allows it and
 * every subpath of it, and a subpath (`model/blocks`) allows only that entry point.
 */
export function allowsPackage(allowed: readonly string[], internal: InternalImport): boolean {
  return allowed.some((entry) => entry === internal.target || entry === internal.named);
}

/**
 * Whether `name` is the folder of a plugin package the rules know: it starts with the plugin
 * prefix and a manifest names it as its code package.
 */
export function isPluginPackage(rules: BoundaryRules, name: string): boolean {
  const plugins = rules.plugins;
  return plugins !== undefined && name.startsWith(plugins.prefix) &&
    plugins.manifestOf(`@notorious/${name}`) !== undefined;
}

/**
 * Checks an import of a workspace package from a plugin package: its own, an interface the rule
 * lists, or the package of a plugin its manifest depends on. Returns a message, or undefined.
 */
function checkPluginImport(
  rules: BoundaryRules,
  owner: Owner,
  internal: InternalImport,
): string | undefined {
  const plugins = rules.plugins;
  if (plugins === undefined || internal.target === owner.name) return undefined;
  if (isPluginPackage(rules, internal.target)) {
    const own = plugins.manifestOf(`@notorious/${owner.name}`);
    const other = plugins.manifestOf(`@notorious/${internal.target}`);
    if (own !== undefined && other !== undefined && own.dependsOn.includes(other.id)) {
      return undefined;
    }
    return `@notorious/${owner.name} may not import @notorious/${internal.named}: a plugin ` +
      "imports another plugin only when its manifest names it in dependsOn";
  }
  if (!Object.hasOwn(rules.packages, internal.target)) {
    return `@notorious/${internal.target} is not a package`;
  }
  return allowsPackage(plugins.packages, internal)
    ? undefined
    : `@notorious/${owner.name} may not import @notorious/${internal.named} (a plugin package ` +
      `may import: ${plugins.packages.join(", ")})`;
}

/**
 * Checks one import of a workspace package from a file owned by `owner`. Returns a message, or
 * undefined when it is allowed.
 */
function checkInternal(
  rules: BoundaryRules,
  owner: Owner,
  internal: InternalImport,
): string | undefined {
  const { target, named } = internal;
  if (owner.kind === "app") {
    return Object.hasOwn(rules.packages, target) || isPluginPackage(rules, target)
      ? undefined
      : `@notorious/${target} is not a package`;
  }
  if (isPluginPackage(rules, owner.name)) return checkPluginImport(rules, owner, internal);
  if (target === owner.name) return undefined;
  if (isPluginPackage(rules, target)) {
    return `@notorious/${owner.name} may not import @notorious/${named}: no core package ` +
      "imports a plugin package; the app composes plugins in apps/desktop/plugins/ (ADR-0364)";
  }
  if (!Object.hasOwn(rules.packages, target)) return `@notorious/${target} is not a package`;
  const allowed = rules.packages[owner.name] ?? [];
  return allowsPackage(allowed, internal)
    ? undefined
    : `@notorious/${owner.name} may not import @notorious/${named} (allowed: ${
      allowed.join(", ") || "none"
    })`;
}

/**
 * Whether `owner` may import `library`: an app always, a package that owns it, and a plugin
 * package for the libraries the plugin rule lists.
 */
function mayImportLibrary(
  rules: BoundaryRules,
  owner: Owner,
  library: string,
  owners: readonly string[],
): boolean {
  if (owner.kind === "app" || owners.includes(owner.name)) return true;
  return isPluginPackage(rules, owner.name) &&
    (rules.plugins?.libraries ?? []).some((pattern) => matches(pattern, library));
}

/**
 * Checks one specifier from a file owned by `owner`. Returns a message, or undefined when it is allowed.
 */
export function checkSpecifier(
  rules: BoundaryRules,
  map: ImportMap,
  owner: Owner,
  file: string,
  specifier: string,
): string | undefined {
  // Relative imports, URLs, workspace packages and libraries each follow their own rule, in
  // that order; a library is allowed only in its adapter package, in apps or everywhere.
  if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("/")) {
    const target = fromFileUrl(new URL(specifier, toFileUrl(file)));
    if (!isInside(owner.folder, target) && target !== owner.folder) {
      if (isStoryHarnessImport(rules, owner, file, target)) return undefined;
      return `reaches outside ${owner.name}; import the package by its @notorious/ name instead`;
    }
    return undefined;
  }
  if (/^(?:https?|data|blob):/i.test(specifier)) {
    return "imports from a URL are not allowed; add the library to the import map";
  }
  const internal = internalPackage(specifier);
  if (internal !== undefined) return checkInternal(rules, owner, internal);
  let resolved = specifier;
  if (!/^(?:npm|jsr|node):/.test(specifier)) {
    const mapped = resolveBare(map, specifier);
    if (mapped === undefined) return "is not in the import map in deno.json";
    resolved = mapped;
  }
  if (resolved.startsWith("./tools/")) {
    const inTests = relative(owner.folder, file).split(SEPARATOR).includes("tests");
    return inTests
      ? undefined
      : `${specifier} is test tooling; import it only from a tests/ folder`;
  }
  if (resolved.startsWith("node:")) return "Node built-ins are not allowed; use Deno or web APIs";
  // A name the map points at a file of a package (`loro-crdt`, the adapter's own file, ADR-0493)
  // is that package's alone: it is the adapter, and the library behind it is checked in its file.
  if (resolved.startsWith("./packages/")) {
    return owner.kind === "app" || resolved.startsWith(`./packages/${owner.name}/`)
      ? undefined
      : `${specifier} is a file of another package; only its own package may import it`;
  }
  const library = libraryName(resolved);
  if (library === undefined) return "is not a library specifier the check understands";
  if (isEverywhere(rules, library)) return undefined;
  const owners = libraryOwners(rules, library);
  if (owners === undefined) {
    return `${library} is not listed in tools/boundaries.ts; add it with its adapter package through an ADR`;
  }
  if (mayImportLibrary(rules, owner, library, owners)) return undefined;
  return `only ${
    owners.map((name) => `@notorious/${name}`).join(", ")
  } may import ${library} (its adapter)`;
}

/**
 * Whether a workspace path (forward slashes) is one of `paths`, or inside one ending in `/`.
 */
export function coveredBy(paths: readonly string[], path: string): boolean {
  return paths.some((entry) => entry.endsWith("/") ? path.startsWith(entry) : path === entry);
}

/**
 * The folder rule that covers a file, by its workspace path, if one does.
 */
export function folderRuleFor(rules: BoundaryRules, path: string): FolderRule | undefined {
  return rules.folders?.find((rule) =>
    coveredBy(rule.files, path) && !coveredBy(rule.except ?? [], path)
  );
}

/**
 * Checks one import of a file a folder rule covers, after its package's rule allowed it.
 * `typeOnly` is true for an `import type`. Returns a message, or undefined when it is allowed.
 */
export function checkFolderRule(
  rule: FolderRule,
  map: ImportMap,
  root: string,
  file: string,
  specifier: string,
  typeOnly: boolean,
): string | undefined {
  // A relative import lands in the listed folders, or the file's own folder when allowed.
  if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("/")) {
    const target = fromFileUrl(new URL(specifier, toFileUrl(file)));
    const shown = relative(root, target).split(SEPARATOR).join("/");
    const own = `${relative(root, dirname(file)).split(SEPARATOR).join("/")}/`;
    const allowed = rule.ownFolder === true ? [...rule.relative, own] : rule.relative;
    return coveredBy(allowed, shown)
      ? undefined
      : `${rule.name} may reach only ${rule.relative.join(", ")} by a relative path`;
  }
  const internal = internalPackage(specifier);
  if (internal !== undefined) {
    if (allowsPackage(rule.packages, internal)) return undefined;
    const typed = allowsPackage(rule.typePackages ?? [], internal);
    if (typed && typeOnly) return undefined;
    return typed
      ? `${rule.name} may import @notorious/${internal.named} with import type only`
      : `${rule.name} may not import @notorious/${internal.named}`;
  }
  const resolved = /^(?:npm|jsr|node):/.test(specifier) ? specifier : resolveBare(map, specifier);
  const library = resolved === undefined ? undefined : libraryName(resolved);
  if (library === undefined || rule.libraries.some((pattern) => matches(pattern, library))) {
    return undefined;
  }
  return `${rule.name} may not import ${library}`;
}

/**
 * The storage-only rule that covers a file, by its workspace path, if one does.
 */
export function storageOnlyRuleFor(
  rules: BoundaryRules,
  path: string,
): StorageOnlyRule | undefined {
  return rules.storageOnly?.find((rule) =>
    coveredBy(rule.files, path) && !coveredBy(rule.except ?? [], path)
  );
}

/**
 * The content-blind rule that covers a file, by its workspace path, if one does.
 */
export function contentBlindRuleFor(
  rules: BoundaryRules,
  path: string,
): ContentBlindRule | undefined {
  return rules.contentBlind?.find((rule) => coveredBy(rule.files, path));
}

/**
 * Checks one file's source. `file` is an absolute path.
 */
export async function checkSource(
  rules: BoundaryRules,
  map: ImportMap,
  owner: Owner,
  root: string,
  file: string,
  source: string,
): Promise<Violation[]> {
  const parsed = await parseModule(toFileUrl(file).href, new TextEncoder().encode(source), {});
  const shown = relative(root, file).split(SEPARATOR).join("/");
  const folder = folderRuleFor(rules, shown);
  const storageOnly = storageOnlyRuleFor(rules, shown);
  const violations: Violation[] = storageOnly === undefined
    ? []
    : storageOnlyViolations(storageOnly, shown, source);
  const contentBlind = contentBlindRuleFor(rules, shown);
  if (contentBlind !== undefined) {
    violations.push(...contentBlindViolations(contentBlind, shown, source));
  }
  for (const dependency of parsed.dependencies ?? []) {
    const span = dependency.code?.span ?? dependency.type?.span;
    // The package's rule first; a file in a folder with a narrower rule must pass that too.
    const typeOnly = dependency.code === undefined;
    const message = checkSpecifier(rules, map, owner, file, dependency.specifier) ??
      (folder === undefined
        ? undefined
        : checkFolderRule(folder, map, root, file, dependency.specifier, typeOnly));
    if (message !== undefined) {
      violations.push({
        file: shown,
        line: (span?.start.line ?? 0) + 1,
        specifier: dependency.specifier,
        message,
      });
    }
  }
  return violations;
}

const SOURCE = /\.(?:ts|tsx|mts|js|jsx|mjs)$/;

async function* sourceFiles(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory && entry.name !== "node_modules" && !entry.name.startsWith(".")) {
      yield* sourceFiles(path);
    } else if (entry.isFile && SOURCE.test(entry.name)) {
      yield path;
    }
  }
}

async function folderNames(path: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(path)) if (entry.isDirectory) names.push(entry.name);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return names.sort();
}

/**
 * Reads the import map from a workspace's root deno.json.
 */
export async function readImportMap(root: string): Promise<ImportMap> {
  const config: unknown = JSON.parse(await Deno.readTextFile(join(root, "deno.json")));
  const imports = ownField(config, "imports");
  const map: Record<string, string> = {};
  if (typeof imports !== "object" || imports === null) return map;
  for (const [key, value] of Object.entries(imports)) {
    if (typeof value === "string") map[key] = value;
  }
  return map;
}

/**
 * The violation of a plugin package folder no manifest names.
 */
function unnamedPlugin(name: string): Violation {
  return {
    file: `packages/${name}`,
    line: 1,
    specifier: "",
    message: `packages/${name} is a plugin package no manifest in @notorious/plugins names as ` +
      "its codePackage",
  };
}

/**
 * Checks every package and app in the workspace at `root`.
 */
export async function checkWorkspace(
  root: string,
  rules: BoundaryRules = RULES,
): Promise<Violation[]> {
  const map = await readImportMap(root);
  const violations: Violation[] = [];
  const owners: Owner[] = [];
  // A package folder missing from the rules is itself a violation; apps may import any package.
  for (const name of await folderNames(join(root, "packages"))) {
    const folder = join(root, "packages", name);
    if (rules.plugins !== undefined && name.startsWith(rules.plugins.prefix)) {
      if (isPluginPackage(rules, name)) owners.push({ kind: "package", name, folder });
      else violations.push(unnamedPlugin(name));
      continue;
    }
    if (!Object.hasOwn(rules.packages, name)) {
      violations.push({
        file: `packages/${name}`,
        line: 1,
        specifier: "",
        message: `packages/${name} is not listed in tools/boundaries.ts or the engineering table`,
      });
      continue;
    }
    owners.push({ kind: "package", name, folder });
  }
  for (const name of await folderNames(join(root, "apps"))) {
    owners.push({ kind: "app", name, folder: join(root, "apps", name) });
  }
  for (const owner of owners) {
    for await (const file of sourceFiles(owner.folder)) {
      const source = await Deno.readTextFile(file);
      violations.push(...await checkSource(rules, map, owner, root, file, source));
      // A plugin's block module handles no press, double click, key or menu (ADR-0417).
      const shown = relative(root, file).split(SEPARATOR).join("/");
      for (const finding of findBlockInput(shown, source)) {
        violations.push({ ...finding, specifier: "" });
      }
    }
  }
  violations.push(...await kindNameViolations(root));
  return violations;
}

/**
 * The places a block kind's name decides something outside the kinds' modules
 * (kindNames.ts), in the packages' sources, the apps' cores and the story harness.
 */
export async function kindNameViolations(root: string): Promise<Violation[]> {
  const violations: Violation[] = [];
  const folders = [["packages"], ["apps"], ["storybook", "harness"]];
  for (const parts of folders) {
    const folder = join(root, ...parts);
    try {
      await Deno.stat(folder);
    } catch (error) {
      // A checkout without one of the folders has nothing there to check.
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    for await (const file of sourceFiles(folder)) {
      const shown = relative(root, file).split(SEPARATOR).join("/");
      if (!inKindNameScope(shown)) continue;
      for (const finding of findKindNames(shown, await Deno.readTextFile(file))) {
        violations.push({ ...finding, specifier: "" });
      }
    }
  }
  return violations;
}

/**
 * Formats violations for a person, one per line.
 */
export function formatViolations(violations: readonly Violation[]): string {
  return violations
    .map((violation) =>
      `${violation.file}:${violation.line}: ${
        violation.specifier ? `"${violation.specifier}" ` : ""
      }${violation.message}`
    )
    .join("\n");
}

if (import.meta.main) {
  const root = Deno.args[0] ?? Deno.cwd();
  const violations = await checkWorkspace(root);
  if (violations.length > 0) {
    printError(
      `Package boundaries: ${violations.length} problem(s)\n${formatViolations(violations)}`,
    );
    Deno.exit(1);
  }
  printLine("Package boundaries: every import is allowed.");
}
