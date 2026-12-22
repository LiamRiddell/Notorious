/**
 * @module
 * The outlines' names in English, as the plugin's own words say them (`../words.ts`), for the
 * processes that answer an agent and draw nothing: the core and its MCP gateway, through the
 * plugin's `./commands` entry. An agent reads the same name a person sees in English ("Oval" for
 * `circle`, "Database" for `flow_chart_magnetic_disk`), in whatever language the person's page
 * shows. The page's code never imports this file, so its English stays out of the page's first
 * script (ADR-0401).
 */
import { catalogOf, formatMessage } from "@notorious/i18n";
import type { ShapeType } from "@notorious/protocol";
import { SHAPES_WORDS } from "../words.ts";
import { OUTLINE_CHOICES } from "./shapeCatalog.ts";
import { shapeLabel } from "./shapeDefinition.ts";

/**
 * The plugin's English words, read once.
 */
const ENGLISH = catalogOf("en", SHAPES_WORDS.english);

/**
 * An outline's name in English, from the message that holds it; its id read as words when the
 * message cannot say it, which a test of every outline rules out.
 */
export function englishShapeName(shape: ShapeType): string {
  const choice = OUTLINE_CHOICES[shape];
  const message = ENGLISH.message(choice.message ?? "tool.shape.name");
  if (message === undefined) return shapeLabel(shape);
  return formatMessage(message, { category: choice.category, shape }, { language: "en" });
}
