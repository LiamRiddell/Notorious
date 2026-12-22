/**
 * @module
 * `deno run ... tools/launchMedia/documentationEncode.ts <shots folder> <site/media/ui folder>`: turns the
 * stills `documentationShots.ts` took into the files the website's docs use. Each still is cut to the part
 * that is the subject (when it needs a second cut), written as `name.png` (the fallback, and where
 * the build reads the picture's size) and `name.webp` (what browsers draw), both at twice the
 * pixel density. Colors are never written in full range: the PNG is sRGB, and WebP is limited
 * range by its own format.
 */
import { join, resolve } from "@std/path";
import { printLine } from "../printing.ts";
import { runFfmpeg } from "./ffmpegRun.ts";

/**
 * One still: its file name, and a second cut in pixels of the 2x still when it needs one.
 */
interface Still {
  readonly name: string;
  readonly cut?: {
    readonly width: number;
    readonly height: number;
    readonly x: number;
    readonly y: number;
  };
}

/**
 * The stills of the docs, in the order the shots are taken.
 */
export const DOCUMENTATION_STILLS: readonly Still[] = [
  { name: "docs-board" },
  { name: "docs-chat-card" },
  { name: "docs-chat-done" },
  { name: "docs-settings-agents" },
  { name: "docs-add-model" },
  { name: "docs-add-agent", cut: { width: 1088, height: 900, x: 0, y: 0 } },
  { name: "docs-agent-key", cut: { width: 1088, height: 450, x: 0, y: 0 } },
  { name: "docs-settings-keyboard" },
  { name: "docs-settings-privacy" },
  { name: "docs-export", cut: { width: 1088, height: 520, x: 0, y: 0 } },
];

if (import.meta.main) {
  const shots = resolve(Deno.args[0] ?? "docs-shots-out/shots");
  const target = resolve(Deno.args[1] ?? "site/media/ui");
  const only = Deno.args[2]?.split(",");
  await Deno.mkdir(target, { recursive: true });
  for (const still of DOCUMENTATION_STILLS) {
    if (only !== undefined && !only.includes(still.name)) continue;
    const input = join(shots, `${still.name}.png`);
    const png = join(target, `${still.name}.png`);
    const cut = still.cut === undefined
      ? []
      : ["-vf", `crop=${still.cut.width}:${still.cut.height}:${still.cut.x}:${still.cut.y}`];
    await runFfmpeg(["-y", "-i", input, ...cut, "-frames:v", "1", "-compression_level", "9", png]);
    await runFfmpeg([
      "-y",
      "-i",
      png,
      "-frames:v",
      "1",
      "-pix_fmt",
      "bgra",
      "-c:v",
      "libwebp",
      "-quality",
      "90",
      "-compression_level",
      "6",
      join(target, `${still.name}.webp`),
    ]);
    printLine(`encoded ${still.name}`);
  }
}
