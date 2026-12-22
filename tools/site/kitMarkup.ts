/**
 * @module
 * The website's pages are written with `<kit-...>` tags, and this module draws each one with the
 * Notorious UI kit's own React component, rendered to static HTML at build time with
 * `renderToStaticMarkup`: `<kit-button>` is `Nui.Button`, `<kit-badge>` is `Nui.Badge`, and so on.
 * The markup, the classes and the data attributes are the app's, so the kit's styles (and the
 * app's hover, pressed and focus rules) apply to the site without a copy.
 *
 * Every attribute is read, never trusted: a choice must be one of the kit's own, and the markup of
 * a card's body is only what the page's author wrote.
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Nui } from "@notorious/ui/kit";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";

/**
 * The kit components the pages may use, by tag name.
 */
export const KIT_TAGS = [
  "button",
  "badge",
  "card",
  "notice",
  "icon",
  "copyfield",
  "logo",
  "chat",
  "section",
  "tabs",
  "iconchip",
] as const;

/**
 * A kit tag's name.
 */
export type KitTag = typeof KIT_TAGS[number];

const TAG = new RegExp(
  `<kit-(${
    KIT_TAGS.join("|")
  })((?:\\s+[a-z][a-z0-9-]*(?:="[^"]*")?)*)\\s*>((?:(?!<kit-)[\\s\\S])*?)</kit-\\1>`,
  "g",
);
const ATTRIBUTE = /([a-z][a-z0-9-]*)(?:="([^"]*)")?/g;

/**
 * The attributes of a tag as written: a name with no value reads as an empty text.
 */
export function readAttributes(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of text.matchAll(ATTRIBUTE)) {
    const name = match[1] ?? "";
    if (found.has(name)) throw new ArgumentError({ message: `attribute "${name}" is set twice` });
    found.set(name, match[2] ?? "");
  }
  return found;
}

/**
 * The one of `choices` that `value` is, `undefined` when the value is absent, and an error for
 * anything else.
 */
export function choose<const Choice extends string>(
  name: string,
  choices: readonly Choice[],
  value: string | undefined,
): Choice | undefined {
  if (value === undefined) return undefined;
  const found = choices.find((choice) => choice === value);
  if (found === undefined) {
    throw new ArgumentError({ message: `${name} "${value}" is not one of ${choices.join(", ")}` });
  }
  return found;
}

/**
 * The pass-through attributes: `data-*`, `aria-*`, `id` and `class` (the site's own class names
 * are added after the kit's), which the kit puts on its root.
 */
export function passThrough(attributes: ReadonlyMap<string, string>): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const [name, value] of attributes) {
    if (/^(data|aria)-[a-z0-9-]+$/.test(name) || name === "id") extra[name] = value;
    if (name === "class") extra["className"] = value;
  }
  return extra;
}

/**
 * The props of one kit component: the given values with the absent ones left out, then the
 * pass-through attributes. The kit's props are exact, so an absent value is no key at all.
 */
/**
 * The given values' type with every optional key's undefined removed.
 */
type Present<Values> = { [Key in keyof Values]: Exclude<Values[Key], undefined> };

function given<Values extends object>(
  values: Values,
  attributes: ReadonlyMap<string, string>,
): Present<Values>;
function given(
  values: Readonly<Record<string, unknown>>,
  attributes: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values)) if (value !== undefined) props[name] = value;
  return { ...props, ...passThrough(attributes) };
}

const BUTTON_VARIANTS = [
  "default",
  "secondary",
  "outline",
  "ghost",
  "glass",
  "assistant",
  "link",
] as const;
const BUTTON_SIZES = ["default", "sm", "lg", "icon", "icon-sm", "icon-lg"] as const;
const BADGE_TONES = [
  "neutral",
  "outline",
  "signal",
  "assistant",
  "success",
  "warning",
  "danger",
  "info",
] as const;
const CARD_TONES = [
  "signal",
  "amber",
  "green",
  "blue",
  "violet",
  "pink",
  "red",
  "neutral",
] as const;
const NOTICE_TONES = ["info", "assistant", "success", "warning", "danger"] as const;
const LOGO_VARIANTS = ["mark", "horizontal", "stacked", "wordmark"] as const;
const LOGO_TONES = ["auto", "accent", "ink", "white"] as const;
const CHAT_ROLES = ["assistant", "user", "system"] as const;
const ICON_SIZES = ["xs", "sm", "md", "lg", "xl"] as const;

/**
 * Turns the kit's `<button>` into a link, with the same classes and attributes, for a button
 * that goes to a page. The kit draws its Button as a `<button>` only.
 */
export function asLink(markup: string, href: string): string {
  const end = markup.indexOf(">");
  if (!markup.startsWith("<button ") || end < 0 || !markup.endsWith("</button>")) {
    throw new ArgumentError({ message: "the kit's button is not drawn as a button element" });
  }
  const opening = markup.slice("<button ".length, end).replace(/(^| )type="button"/, "");
  return `<a href="${escapeHtml(href)}" ${opening.trim()}>${
    markup.slice(end + 1, -"</button>".length)
  }</a>`;
}

function renderButton(attributes: ReadonlyMap<string, string>, inner: string): string {
  const icon = attributes.get("icon");
  const iconRight = attributes.get("icon-right");
  const element = createElement(
    Nui.Button,
    given({
      variant: choose("variant", BUTTON_VARIANTS, attributes.get("variant")),
      size: choose("size", BUTTON_SIZES, attributes.get("size")),
      icon,
      iconRight,
      label: attributes.get("label"),
    }, attributes),
    inner.trim(),
  );
  const markup = renderToStaticMarkup(element);
  const href = attributes.get("href");
  return href === undefined ? markup : asLink(markup, href);
}

function renderBadge(attributes: ReadonlyMap<string, string>, inner: string): string {
  return renderToStaticMarkup(createElement(
    Nui.Badge,
    given({
      tone: choose("tone", BADGE_TONES, attributes.get("tone")),
      dot: attributes.has("dot"),
      icon: attributes.get("icon"),
    }, attributes),
    inner.trim(),
  ));
}

/**
 * A card's body is the page author's own markup, handed to the kit as it is.
 */
function body(inner: string): ReactNode {
  const trimmed = inner.trim();
  return trimmed === ""
    ? undefined
    : createElement("div", { dangerouslySetInnerHTML: { __html: trimmed } });
}

function renderCard(attributes: ReadonlyMap<string, string>, inner: string): string {
  return renderToStaticMarkup(createElement(
    Nui.Card,
    given({
      title: attributes.get("title"),
      description: attributes.get("description"),
      icon: attributes.get("icon"),
      tone: choose("tone", CARD_TONES, attributes.get("tone")),
    }, attributes),
    body(inner),
  ));
}

function renderNotice(attributes: ReadonlyMap<string, string>, inner: string): string {
  return renderToStaticMarkup(createElement(
    Nui.Notice,
    given({
      tone: choose("tone", NOTICE_TONES, attributes.get("tone")),
      title: attributes.get("title"),
      icon: attributes.has("icon") ? attributes.get("icon") || true : undefined,
    }, attributes),
    body(inner),
  ));
}

function renderIcon(attributes: ReadonlyMap<string, string>): string {
  return renderToStaticMarkup(createElement(
    Nui.Icon,
    given({
      name: attributes.get("name"),
      size: choose("size", ICON_SIZES, attributes.get("size")),
    }, attributes),
  ));
}

function renderLogo(attributes: ReadonlyMap<string, string>): string {
  return renderToStaticMarkup(createElement(
    Nui.Logo,
    given({
      variant: choose("variant", LOGO_VARIANTS, attributes.get("variant")),
      tone: choose("tone", LOGO_TONES, attributes.get("tone")),
      size: attributes.get("size"),
      label: attributes.get("label"),
    }, attributes),
  ));
}

function renderCopyField(attributes: ReadonlyMap<string, string>, inner: string): string {
  return renderToStaticMarkup(createElement(
    Nui.CopyField,
    given({
      value: attributes.get("value") ?? inner.trim(),
      label: attributes.get("label"),
    }, attributes),
  ));
}

function renderChat(attributes: ReadonlyMap<string, string>, inner: string): string {
  return renderToStaticMarkup(createElement(
    Nui.ChatMessage,
    given({
      role: choose("role", CHAT_ROLES, attributes.get("role")),
      author: attributes.get("author"),
      time: attributes.get("time"),
    }, attributes),
    inner.trim(),
  ));
}

/**
 * A section as the kit draws it open, then put in the state the page asks for. The kit leaves a
 * closed section's content out of its markup, which would leave a page with questions and no
 * answers, so the content is always drawn and a closed section only hides it, as the page's
 * script opens it again. The kit's generated ids are all the same in a static render, so each
 * is given the section's own `id` (or its title) as a prefix to stay unique on the page.
 */
function renderSection(attributes: ReadonlyMap<string, string>, inner: string): string {
  const open = attributes.has("open");
  const markup = renderToStaticMarkup(createElement(
    Nui.Section,
    given({
      title: attributes.get("title"),
      description: attributes.get("description"),
      open: true,
      divider: false,
    }, attributes),
    body(inner),
  ));
  const name = (attributes.get("id") ?? attributes.get("title") ?? "section")
    .toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "");
  const unique = markup.replaceAll("_R_0_", `${name}-`);
  if (open) return unique;
  const closed = unique
    .replace('data-state="open"', 'data-state="closed"')
    .replace('aria-expanded="true"', 'aria-expanded="false"')
    .replace('class="nui-section__content">', 'class="nui-section__content" hidden="">');
  if (closed.split('hidden=""').length !== 2) {
    throw new ArgumentError({ message: "the kit's section markup is not as the build expects" });
  }
  return closed;
}

function renderTabs(attributes: ReadonlyMap<string, string>): string {
  return renderToStaticMarkup(createElement(
    Nui.Tabs,
    given({
      items: (attributes.get("items") ?? "").split("|").filter((item) => item !== ""),
      variant: choose("variant", ["underline", "pill"] as const, attributes.get("variant")),
      label: attributes.get("label"),
    }, attributes),
  ));
}

function renderIconChip(attributes: ReadonlyMap<string, string>): string {
  return renderToStaticMarkup(createElement(
    Nui.IconChip,
    given({
      icon: attributes.get("icon"),
      tone: choose("tone", CARD_TONES, attributes.get("tone")),
    }, attributes),
  ));
}

/**
 * Draws one kit tag as the kit's own HTML.
 */
export function renderKitTag(
  tag: KitTag,
  attributes: ReadonlyMap<string, string>,
  inner: string,
): string {
  // One case for each kit tag the pages may write; the type of the tag makes a missing case a compile error.
  switch (tag) {
    case "button":
      return renderButton(attributes, inner);
    case "badge":
      return renderBadge(attributes, inner);
    case "card":
      return renderCard(attributes, inner);
    case "notice":
      return renderNotice(attributes, inner);
    case "icon":
      return renderIcon(attributes);
    case "copyfield":
      return renderCopyField(attributes, inner);
    case "logo":
      return renderLogo(attributes);
    case "chat":
      return renderChat(attributes, inner);
    case "section":
      return renderSection(attributes, inner);
    case "tabs":
      return renderTabs(attributes);
    case "iconchip":
      return renderIconChip(attributes);
  }
}

/**
 * Replaces every `<kit-...>` tag in a page with the kit's markup. A tag holding another tag is
 * drawn after the inner one, so a card can hold a button. A `<kit-` tag left over (a name the
 * kit has no component for, or a malformed one) is an error, never text on the page.
 */
export function renderKitTags(html: string): string {
  let current = html;
  for (let pass = 0; pass < 8; pass += 1) {
    const next = current.replaceAll(
      TAG,
      (_whole, tag: KitTag, attributes: string, inner: string) =>
        renderKitTag(tag, readAttributes(attributes), inner),
    );
    if (next === current) break;
    current = next;
  }
  const left = /<kit-[a-z0-9-]*/.exec(current);
  if (left !== null) {
    throw new NotFoundError({ message: `unknown or malformed kit tag "${left[0]}"` });
  }
  return current;
}
