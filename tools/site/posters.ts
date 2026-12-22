/**
 * @module
 * The drawn board sketches that stand in for the site's videos until the recordings exist. A
 * poster is an image, which cannot read the page's custom properties, so each color is looked up
 * in the kit's tokens at build time (`themeTokens`) and written into the file: nothing here is a
 * color typed by hand, and a test checks that every color in a poster is one of the kit's.
 */
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";

/**
 * One theme's tokens by name, with every `var()` reference resolved to a value.
 */
export type TokenMap = ReadonlyMap<string, string>;

const DECLARATION = /^\s*--([a-z0-9-]+):\s*(.+?);\s*$/gm;
const REFERENCE = /^var\(--([a-z0-9-]+)\)$/;

/**
 * The tokens of one theme, read from the text of the kit's `tokens.css`: the light theme is the
 * first block (`:root, [data-theme="light"]`) and the dark theme is the block of
 * `[data-theme="dark"]`. A value that is `var(--other)` is replaced by that token's value, and a
 * reference that loops or points at nothing is refused.
 */
export function themeTokens(tokensCss: string, theme: "light" | "dark"): TokenMap {
  const heading = theme === "light" ? ':root, [data-theme="light"] {' : '[data-theme="dark"] {';
  const start = tokensCss.indexOf(heading);
  if (start < 0) throw new NotFoundError({ message: `tokens.css has no ${theme} theme block` });
  const end = tokensCss.indexOf("\n}", start);
  const block = tokensCss.slice(start + heading.length, end);
  const raw = new Map<string, string>();
  // The theme free block (sizes, families) comes first, so a theme's own token wins over it.
  const plainStart = tokensCss.indexOf("\n:root {");
  if (plainStart >= 0) {
    const plain = tokensCss.slice(plainStart, tokensCss.indexOf("\n}", plainStart));
    for (const match of plain.matchAll(DECLARATION)) raw.set(match[1] ?? "", match[2] ?? "");
  }
  for (const match of block.matchAll(DECLARATION)) raw.set(match[1] ?? "", match[2] ?? "");
  const light = theme === "dark" ? themeTokens(tokensCss, "light") : new Map<string, string>();
  const resolved = new Map<string, string>();
  const resolve = (name: string, seen: readonly string[]): string => {
    if (seen.includes(name)) {
      throw new ArgumentError({ message: `token "${name}" refers to itself` });
    }
    const value = raw.get(name) ?? light.get(name);
    if (value === undefined) throw new NotFoundError({ message: `token "${name}" is not defined` });
    const reference = REFERENCE.exec(value);
    return reference === null ? value : resolve(reference[1] ?? "", [...seen, name]);
  };
  for (const name of raw.keys()) resolved.set(name, resolve(name, []));
  return resolved;
}

/**
 * The value of a token, refused when the theme does not define it.
 */
export function tokenValue(tokens: TokenMap, name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new NotFoundError({ message: `token "${name}" is not defined` });
  return value;
}

/**
 * The kit tokens a poster draws with, as the class each one fills: the board's ground and dots,
 * the frame, the card, the ink, the five note colors, the person's blue and the agent's signal.
 */
const CLASS_TOKENS: ReadonlyArray<readonly [string, string, string]> = [
  ["bg", "fill", "canvas"],
  ["dot", "fill", "canvas-dot"],
  ["frame", "fill", "canvas-frame"],
  ["card", "fill", "card"],
  ["ink", "fill", "foreground"],
  ["y", "fill", "palette-yellow-light"],
  ["p", "fill", "palette-pink-light"],
  ["b", "fill", "palette-blue-light"],
  ["g", "fill", "palette-green-light"],
  ["o", "fill", "palette-orange-light"],
  ["blue", "fill", "selection"],
  ["sig", "fill", "signal"],
  ["soft", "fill", "selection-soft"],
  ["btn2", "fill", "secondary"],
  ["on-blue", "fill", "selection-foreground"],
];

/**
 * The poster's style sheet for one theme: a class per role, filled from the theme's tokens.
 */
function paletteRules(tokens: TokenMap): string {
  const line = ([name, property, token]: readonly [string, string, string]): string =>
    `.${name}{${property}:${tokenValue(tokens, token)}}`;
  const edge = tokenValue(tokens, "border-strong");
  const connector = tokenValue(tokens, "connector");
  const selection = tokenValue(tokens, "selection");
  return [
    ...CLASS_TOKENS.map(line),
    `.frame,.card,.btn2{stroke:${edge};stroke-width:2}`,
    `.bar{fill:${tokenValue(tokens, "foreground")};opacity:.18}`,
    `.conn{fill:none;stroke:${connector};stroke-width:3;stroke-linecap:round}`,
    `.sel{fill:none;stroke:${selection};stroke-width:3}`,
  ].join("\n    ");
}

/**
 * How a poster takes its theme: following the visitor's system, or always dark (the hero band).
 */
export type PosterTheme = "system" | "dark";

/**
 * The style element of a poster. The light theme is the base; under the system theme the dark
 * values arrive in a `prefers-color-scheme` block, and under the dark theme they are the base.
 */
export function posterStyle(light: TokenMap, dark: TokenMap, theme: PosterTheme): string {
  const family = tokenValue(light, "font-sans");
  const text = `text{font-family:${family};font-weight:600}`;
  if (theme === "dark") return `<style>\n    ${paletteRules(dark)}\n    ${text}\n  </style>`;
  return `<style>\n    ${
    paletteRules(light)
  }\n    ${text}\n    @media (prefers-color-scheme:dark){\n    ${
    paletteRules(dark)
  }\n    }\n  </style>`;
}

/**
 * A repeatable run of numbers for the large board's notes, so a rebuild draws the same sketch.
 */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const NOTE_CLASSES = ["y", "p", "b", "g", "o"] as const;

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

function sticky(x: number, y: number, size: number, tone: string, rotation = 0, lines = 2): string {
  const turn = `rotate(${rotation} ${x + size / 2} ${y + size / 2})`;
  let out =
    `<g transform="${turn}"><rect class="${tone}" x="${x}" y="${y}" width="${size}" height="${size}" rx="6"/>`;
  for (let line = 0; line < lines; line += 1) {
    const width = line < lines - 1 ? size * 0.62 : size * 0.38;
    const top = rounded(y + size * 0.2 + line * size * 0.17);
    out += `<rect class="bar" x="${rounded(x + size * 0.14)}" y="${top}" width="${
      rounded(width)
    }" height="${rounded(Math.max(6, size * 0.06))}" rx="3"/>`;
  }
  return `${out}</g>\n`;
}

function frame(x: number, y: number, width: number, height: number, label: string): string {
  return `<rect class="frame" x="${x}" y="${y}" width="${width}" height="${height}" rx="14"/>\n` +
    `<rect class="bar" x="${x + 20}" y="${y + 18}" width="${
      label.length * 9
    }" height="12" rx="6"/>\n`;
}

function cursor(x: number, y: number, tone: "blue" | "sig", name: string, width: number): string {
  return `<g transform="translate(${x} ${y})"><path class="${tone}" d="M0 0 L0 30 L8 23 L14 36 L20 33 L14 21 L25 21 Z"/>` +
    `<rect class="${tone}" x="22" y="30" width="${width}" height="26" rx="13"/>` +
    `<text class="on-blue" x="${
      22 + width / 2
    }" y="48" font-size="14" text-anchor="middle">${name}</text></g>\n`;
}

function approval(x: number, y: number, width: number, height: number, question: string): string {
  const bottom = y + height - 56;
  return `<g><rect class="card" x="${x}" y="${y}" width="${width}" height="${height}" rx="16"/>` +
    `<rect class="sig" x="${x + 24}" y="${y + 24}" width="12" height="12" rx="6"/>` +
    `<text class="ink" x="${x + 48}" y="${y + 36}" font-size="18">${question}</text>` +
    `<rect class="bar" x="${x + 24}" y="${y + 58}" width="${
      rounded(width * 0.55)
    }" height="10" rx="5"/>` +
    `<rect class="blue" x="${x + 24}" y="${bottom}" width="128" height="36" rx="12"/>` +
    `<text class="on-blue" x="${x + 88}" y="${
      bottom + 24
    }" font-size="16" text-anchor="middle">Allow once</text>` +
    `<rect class="btn2" x="${x + 164}" y="${bottom}" width="96" height="36" rx="12"/>` +
    `<text class="ink" x="${x + 212}" y="${
      bottom + 24
    }" font-size="16" text-anchor="middle">Show</text></g>\n`;
}

function sheet(width: number, height: number, label: string, style: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${label}">\n  ${style}\n` +
    `  <defs><pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle class="dot" cx="2" cy="2" r="1.6"/></pattern></defs>\n` +
    `  <rect class="bg" width="${width}" height="${height}"/>\n  <rect fill="url(#dots)" width="${width}" height="${height}"/>\n${body}</svg>\n`;
}

/**
 * The names of the posters the site draws.
 */
export const POSTER_NAMES = ["hero", "clip1", "clip2", "clip3"] as const;

/**
 * One poster's name.
 */
export type PosterName = typeof POSTER_NAMES[number];

function heroBody(): string {
  return sticky(80, 110, 120, "y", -6) + sticky(230, 70, 110, "p", 5) +
    sticky(110, 270, 110, "b", 4) + sticky(280, 230, 120, "g", -5) +
    sticky(70, 430, 110, "o", 6) + sticky(250, 420, 100, "y", -4, 1) +
    `<path class="conn" d="M410 300 C470 300 480 220 540 220" stroke-dasharray="2 10"/>\n` +
    frame(560, 70, 320, 260, "Group one") + sticky(584, 120, 100, "y") +
    sticky(704, 120, 100, "p") +
    sticky(584, 236, 60, "b", 0, 1) + frame(910, 70, 310, 260, "Group two") +
    sticky(934, 120, 100, "g") + sticky(1054, 120, 100, "o") +
    frame(560, 360, 320, 200, "Group three") + sticky(584, 410, 100, "b") +
    sticky(704, 410, 100, "y") +
    `<path class="conn" d="M880 200 L910 200"/><path class="conn" d="M720 330 L720 360"/>\n` +
    approval(910, 400, 310, 190, "Move 6 notes into 3 frames?") +
    `<rect class="sel" x="578" y="114" width="236" height="120" rx="8" stroke-dasharray="8 6"/>\n` +
    cursor(520, 330, "blue", "You", 58) + cursor(840, 300, "sig", "Agent", 74);
}

function clipOneBody(): string {
  return frame(60, 60, 320, 240, "Ideas") + sticky(84, 110, 92, "y") + sticky(196, 110, 92, "p") +
    sticky(84, 208, 60, "b", 0, 1) + frame(420, 60, 320, 240, "Next steps") +
    sticky(444, 110, 92, "g") + sticky(556, 110, 92, "o") +
    `<rect class="sel" x="76" y="102" width="220" height="108" rx="8" stroke-dasharray="8 6"/>\n` +
    approval(200, 340, 400, 190, "Move 6 notes into 3 frames?") +
    cursor(560, 470, "blue", "You", 58) +
    `<g transform="translate(76 560)"><rect class="soft" x="0" y="-22" width="150" height="40" rx="12"/>` +
    `<text class="ink" x="75" y="4" font-size="16" text-anchor="middle">Undo the turn</text></g>\n`;
}

function clipTwoBody(): string {
  // Each beat is drawn back to front: the board first, then the agent's cursor and the cards over it.
  const next = sequence(7);
  let out = "";
  for (
    const [x, y] of [[40, 40], [300, 40], [560, 40], [40, 300], [300, 300], [560, 300]] as const
  ) {
    out += frame(x, y, 200, 220, "");
    for (let column = 0; column < 2; column += 1) {
      for (let row = 0; row < 2; row += 1) {
        const tone = NOTE_CLASSES[Math.floor(next() * NOTE_CLASSES.length)] ?? "y";
        out += sticky(x + 16 + column * 88, y + 48 + row * 84, 72, tone, 0, 1);
      }
    }
  }
  for (let note = 0; note < 10; note += 1) {
    out += sticky(
      60 + note * 72,
      540,
      48,
      NOTE_CLASSES[note % 5] ?? "y",
      note % 2 === 0 ? 4 : -4,
      0,
    );
  }
  return out +
    `<path class="conn" d="M240 150 L300 150"/><path class="conn" d="M500 150 L560 150"/>` +
    `<path class="conn" d="M140 260 L140 300"/><path class="conn" d="M500 410 L560 410"/>\n` +
    `<rect class="sel" x="296" y="296" width="208" height="228" rx="14"/>\n` +
    cursor(430, 440, "blue", "You", 58);
}

function clipThreeBody(): string {
  let out = frame(40, 60, 330, 420, "Board") + sticky(64, 112, 100, "y") +
    sticky(184, 112, 100, "b") +
    sticky(64, 236, 100, "g", 0, 1) +
    `<g><rect class="card" x="420" y="90" width="340" height="270" rx="20"/>\n`;
  const rows: ReadonlyArray<readonly [string, boolean]> = [
    ["Your own key", false],
    ["Ollama, on this computer", true],
    ["LM Studio, on this computer", false],
  ];
  rows.forEach(([label, chosen], index) => {
    const y = 118 + index * 72;
    out +=
      `<rect class="${
        chosen ? "soft" : "btn2"
      }" x="440" y="${y}" width="300" height="56" rx="14"/>` +
      `<rect class="${chosen ? "blue" : "bar"}" x="458" y="${
        y + 22
      }" width="12" height="12" rx="6"/>` +
      `<text class="ink" x="484" y="${y + 34}" font-size="17">${label}</text>\n`;
  });
  return `${out}</g>\n${approval(420, 390, 340, 170, "Group these notes?")}${
    cursor(600, 340, "blue", "You", 58)
  }`;
}

/**
 * One poster as SVG text. The hero poster is always dark, because the hero band reads the kit's
 * dark tokens whatever the visitor's system says; the clips follow the system.
 */
export function posterSvg(name: PosterName, light: TokenMap, dark: TokenMap): string {
  if (name === "hero") {
    const label =
      "A sketch of a Notorious board: loose notes grouped into frames by an AI agent, with an approval card.";
    return sheet(1280, 720, label, posterStyle(light, dark, "dark"), heroBody());
  }
  const style = posterStyle(light, dark, "system");
  if (name === "clip1") {
    const label =
      "A sketch of an approval card with Allow once and Show buttons, above a board with highlighted notes.";
    return sheet(800, 600, label, style, clipOneBody());
  }
  if (name === "clip2") {
    return sheet(
      800,
      600,
      "A sketch of a large zoomed out board with many notes and frames.",
      style,
      clipTwoBody(),
    );
  }
  const label = "A sketch of a model menu listing a cloud model and local models, beside a board.";
  return sheet(800, 600, label, style, clipThreeBody());
}
