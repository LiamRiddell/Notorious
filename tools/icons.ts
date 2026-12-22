/**
 * @module
 * Builds `packages/ui/src/iconMap.ts` and `iconPaths.ts`, the one icon adapter every consumer draws from (the
 * kit's Icon through `window.NuiIconSet`, `iconSvg()`, the React `Icon` and the canvas's icon
 * painter), out of the icon map in `packages/ui/icons/phosphor.json` (docs/product/ui/icons.md,
 * ADR-0420). The drawings are Phosphor's (MIT), fetched at the version the map pins, and
 * rewritten into the kit's `0 -960 960 960` box by `iconPathData.ts`, so switching sets changes
 * the map and this tool and nothing else. The app never touches the network: this runs only
 * when the map or the version changes, and its output is checked in and reviewed. Run with
 * `deno task icons:sync`.
 */
import { delay } from "@notorious/common";
import { fromFileUrl } from "@std/path";
import {
  dictionary,
  fieldsOf,
  type Infer,
  list,
  number,
  oneOf,
  read,
  text,
} from "@notorious/validation";
import { ArgumentError, FormatError, IOError, NotFoundError } from "@notorious/validation/errors";
import { intoKitBox, readPathData, writePathData } from "./iconPathData.ts";

/**
 * One drawing to fetch: a path key and its rest and active files.
 */
export interface DrawingFiles {
  readonly key: string;
  readonly plain: string;
  readonly filled: string;
}

const KIT_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SET_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const PATH_DATA = /^M[0-9\s-]+[mlhvcqz0-9\s-]*$/;

/**
 * The most a nudge moves a glyph, in 1/24ths of its box.
 */
export const MAX_NUDGE = 3;

const own = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

/**
 * One nudge: x and y in whole 1/24ths of the box, each at most MAX_NUDGE either way.
 */
const NUDGE = list(number({ min: -MAX_NUDGE, max: MAX_NUDGE, whole: true }), { min: 2, max: 2 });

/**
 * The parts of the icon map this script reads. Every name and the version end up in a URL or a
 * generated file, so each is checked against a strict form before anything else reads it. The
 * map's notes and other fields are left unread.
 */
const ICON_SPECIFICATION = fieldsOf({
  set: oneOf(["phosphor"], undefined, "must be phosphor"),
  box: number({ min: 1, max: 4_096, whole: true }),
  map: dictionary(text({ max: 64, pattern: SET_NAME }), { max: 2_000 }),
  alwaysFilled: list(text({ max: 64 }), { max: 2_000 }),
  restOnly: list(text({ max: 64 }), { max: 2_000 }),
  weightFor: dictionary(oneOf(["bold"], undefined, "must be bold"), { max: 2_000 }),
  nudge: dictionary(NUDGE, { max: 2_000 }),
  sources: fieldsOf({
    drawings: fieldsOf({
      package: oneOf(["@phosphor-icons/core"], undefined, "must be @phosphor-icons/core"),
      version: text({ max: 14, pattern: VERSION }),
    }),
  }),
});

/**
 * The parts of the icon map this script reads.
 */
export type IconSpecification = Infer<typeof ICON_SPECIFICATION>;

/**
 * Checks that every name a field lists is in the map, naming the field and the icon at fault.
 */
function expectMapped(specification: IconSpecification, field: string, names: string[]): void {
  for (const name of names) {
    if (!own(specification.map, name)) {
      throw new NotFoundError({ message: `${field} names "${name}", which is not in the map` });
    }
  }
}

/**
 * Checks the map's shape, so a hostile or mistyped map fails here and not in a URL: its fields
 * through the schema, then the rules that join them, each naming the icon at fault.
 */
export function readSpecification(raw: unknown): IconSpecification {
  const specification = read(ICON_SPECIFICATION, raw, "icon map");
  for (const name of Object.keys(specification.map)) {
    if (!KIT_NAME.test(name)) {
      throw new ArgumentError({ message: `"${name}" is not a kit icon name` });
    }
  }
  expectMapped(specification, "weightFor", Object.keys(specification.weightFor));
  expectMapped(specification, "alwaysFilled", specification.alwaysFilled);
  expectMapped(specification, "restOnly", specification.restOnly);
  expectMapped(specification, "nudge", Object.keys(specification.nudge));
  return specification;
}

/**
 * The path key for a kit name: the set's name, or `<name>@<weight>` for a name in weightFor.
 */
export function pathKey(specification: IconSpecification, name: string): string {
  const drawing = specification.map[name];
  if (drawing === undefined || !own(specification.map, name)) {
    throw new NotFoundError({ message: `no icon named "${name}"` });
  }
  return own(specification.weightFor, name)
    ? `${drawing}@${specification.weightFor[name]}`
    : drawing;
}

/**
 * The files behind every distinct path key, at the pinned version: the rest form (regular, or
 * the weight weightFor names) and the active form (fill).
 */
export function drawingFiles(specification: IconSpecification): DrawingFiles[] {
  const { package: name, version } = specification.sources.drawings;
  const base = `https://unpkg.com/${name}@${version}/assets`;
  const seen = new Map<string, DrawingFiles>();
  for (const kitName of Object.keys(specification.map)) {
    const key = pathKey(specification, kitName);
    if (seen.has(key)) continue;
    const [drawing = "", weight] = key.split("@");
    seen.set(key, {
      key,
      plain: weight
        ? `${base}/${weight}/${drawing}-${weight}.svg`
        : `${base}/regular/${drawing}.svg`,
      filled: `${base}/fill/${drawing}-fill.svg`,
    });
  }
  return [...seen.values()];
}

/**
 * Takes the path data out of a drawing's SVG and rewrites it into the kit's box. Every element
 * must be a path (Phosphor's files hold one or a few); anything else, script-shaped text
 * included, is refused.
 */
export function extractPath(svg: string, box: number): string {
  if (typeof svg !== "string" || svg.length > 60_000) {
    throw new FormatError({ message: "the drawing is not SVG text of a sensible size" });
  }
  const body = svg.replace(/^\s*<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const paths = [...body.matchAll(/<path\b\s+d="([^"]*)"\s*\/>/g)];
  const rest = body.replace(/<path\b\s+d="([^"]*)"\s*\/>/g, "").trim();
  if (paths.length === 0 || rest !== "" || body === svg) {
    throw new FormatError({
      message: `expected only paths, found ${paths.length} and "${rest.slice(0, 40)}"`,
    });
  }
  const data = writePathData(intoKitBox(paths.flatMap((path) => readPathData(path[1] ?? "")), box));
  if (data.length === 0 || data.length > 20_000 || !PATH_DATA.test(data)) {
    throw new FormatError({ message: "the path is not plain SVG path data" });
  }
  return data;
}

/**
 * The two generated modules: `iconMap.ts` (the source, the box, the names, the always filled
 * names and the nudges) and `iconPaths.ts` (the drawings), kept apart so neither passes the
 * thousand lines a file may hold.
 */
export interface IconModules {
  readonly map: string;
  readonly paths: string;
}

/**
 * The header both generated modules start with.
 */
function generatedHeader(specification: IconSpecification): string {
  const { package: name, version } = specification.sources.drawings;
  return `// Generated by tools/icons.ts from packages/ui/icons/phosphor.json. Do not edit.
// Derived from Phosphor Icons (${name}@${version}), regular and fill, rewritten into the
// kit's 0 -960 960 960 box. MIT License, Copyright (c) 2023 Phosphor Icons: see
// packages/ui/icons/LICENSE.
`;
}

/**
 * Path key to path data, sorted, with `<key>-fill` only where the active drawing differs and no
 * restOnly name uses the drawing.
 */
function pathTable(
  specification: IconSpecification,
  paths: ReadonlyMap<string, { plain: string; filled: string }>,
): Record<string, string> {
  const restOnly = new Set(specification.restOnly.map((name) => pathKey(specification, name)));
  const table: Record<string, string> = {};
  for (const key of [...paths.keys()].sort()) {
    const drawing = paths.get(key);
    if (drawing === undefined) continue;
    table[key] = drawing.plain;
    if (drawing.filled !== drawing.plain && !restOnly.has(key)) {
      table[`${key}-fill`] = drawing.filled;
    }
  }
  return table;
}

/**
 * The names module's source text: names sorted, nudges of zero left out.
 */
function renderMapModule(specification: IconSpecification): string {
  // The names, their nudges (none of zero) and the source, then the module that holds them.
  const map: Record<string, string> = {};
  for (const name of Object.keys(specification.map).sort()) {
    map[name] = pathKey(specification, name);
  }
  const nudge: Record<string, readonly number[]> = {};
  for (const name of Object.keys(specification.nudge).sort()) {
    const value = specification.nudge[name];
    if (value !== undefined && value.some((part) => part !== 0)) nudge[name] = value;
  }
  const { package: name, version } = specification.sources.drawings;
  const source = {
    set: specification.set,
    package: name,
    version,
    rest: "regular",
    active: "fill",
  };
  return `${generatedHeader(specification)}
/**
 * Where the drawings came from.
 */
export const ICON_SOURCE = Object.freeze(${JSON.stringify(source)} as const);

/**
 * The box every path is drawn in.
 */
export const ICON_VIEW_BOX = "0 -960 960 960";

/**
 * Kit icon name to path key.
 */
export const ICON_MAP: Readonly<Record<string, string>> = Object.freeze(${JSON.stringify(map)});

/**
 * Names always drawn filled, because their meaning is a solid shape.
 */
export const ICON_ALWAYS_FILLED: readonly string[] = Object.freeze(${
    JSON.stringify([...specification.alwaysFilled].sort())
  });

/**
 * Optical nudges: kit name to x and y in 1/24ths of the box, only where one is not zero.
 */
export const ICON_NUDGE: Readonly<Record<string, readonly [number, number]>> = Object.freeze(${
    JSON.stringify(nudge)
  } as const);
`;
}

/**
 * Both generated modules' source text. Keys are sorted, so a module changes only when the map or
 * the drawings do.
 */
export function renderModules(
  specification: IconSpecification,
  paths: ReadonlyMap<string, { plain: string; filled: string }>,
): IconModules {
  const table = JSON.stringify(pathTable(specification, paths));
  return {
    map: renderMapModule(specification),
    paths: `${generatedHeader(specification)}
/**
 * Path key to path data; \`<key>-fill\` only where the active drawing differs.
 */
export const ICON_PATHS: Readonly<Record<string, string>> = Object.freeze(${table});
`,
  };
}
async function fetchText(url: string): Promise<string> {
  for (let attempt = 0;; attempt++) {
    const response = await fetch(url);
    if (response.ok) return await response.text();
    await response.body?.cancel();
    if (attempt === 3 || response.status === 404) {
      throw new IOError({ message: `${response.status} for ${url}` });
    }
    await delay(500 * 2 ** attempt);
  }
}

if (import.meta.main) {
  const root = fromFileUrl(new URL("../packages/ui/", import.meta.url));
  const specification = readSpecification(
    JSON.parse(await Deno.readTextFile(`${root}icons/phosphor.json`)),
  );
  const files = drawingFiles(specification);
  const paths = new Map<string, { plain: string; filled: string }>();
  for (let index = 0; index < files.length; index += 16) {
    await Promise.all(
      files.slice(index, index + 16).map(async (file) => {
        const [plain, filled] = await Promise.all([fetchText(file.plain), fetchText(file.filled)]);
        paths.set(file.key, {
          plain: extractPath(plain, specification.box),
          filled: extractPath(filled, specification.box),
        });
      }),
    );
  }
  const modules = renderModules(specification, paths);
  await Deno.writeTextFile(`${root}src/iconMap.ts`, modules.map);
  await Deno.writeTextFile(`${root}src/iconPaths.ts`, modules.paths);
}
