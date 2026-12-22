/**
 * @module
 * The style popover's Brand colors (#221, ADR-0182): the heading, the vault's brand colors first,
 * each named in its tooltip and for assistive technology, and "+ Add colors", which opens the
 * custom color picker with a name field targeting the brand list: Add puts the color last in the
 * vault's list, where every palette of the vault shows it. A right-click or the menu key on a
 * brand color offers Rename and Remove. Picking a brand color sets its hex on the block, so
 * renaming or removing it never changes a block. Without a vault to keep them (a test), "+ Add
 * colors" opens the picker for All colors, as before.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["+ Add colors"] --> FORM["Name and picker"] -->|"Add"| VAULT["onAddBrand: the vault's list"]
 *   SWATCH["A brand color"] -->|"click"| BLOCK["onCommit: its hex"]
 *   SWATCH -->|"right-click"| MENU["Rename, Remove"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "../../kit.ts";
import { isCustomColor } from "../colorChoice.ts";
import { ColorPicker } from "./colorPicker.tsx";
import { SwatchGrid } from "./styleSwatches.tsx";

/**
 * One brand color as the popover draws it: its id, its name and its hex.
 */
export interface BrandSwatch {
  readonly id: string;
  readonly name: string;
  readonly hex: string;
}

/**
 * The most brand colors a vault keeps, as the vault format holds them.
 */
export const MAX_BRAND_SWATCHES = 50;

/**
 * The longest brand color name, in characters.
 */
export const MAX_BRAND_NAME = 64;

/**
 * Why a brand color name typed cannot be kept, or null when it can: it is trimmed first, and
 * the core refuses hidden characters itself.
 */
export function brandNameProblem(typed: string): string | null {
  const name = typed.trim();
  if (name.length === 0) return "Name the color";
  if (Array.from(name).length > MAX_BRAND_NAME) return `${MAX_BRAND_NAME} characters at most`;
  return null;
}

/**
 * The brand colors drawn: those with a custom hex, the first of each hex, 50 at most.
 */
export function brandSwatches(brand: readonly BrandSwatch[] | undefined): readonly BrandSwatch[] {
  const seen = new Set<string>();
  const kept: BrandSwatch[] = [];
  for (const color of brand ?? []) {
    if (!isCustomColor(color.hex) || seen.has(color.hex)) continue;
    seen.add(color.hex);
    kept.push(color);
    if (kept.length === MAX_BRAND_SWATCHES) break;
  }
  return kept;
}

/**
 * What the Brand colors part is given.
 */
export interface BrandPartProps {
  readonly brand?: readonly BrandSwatch[] | undefined;
  readonly color: string;
  readonly allowCustom?: boolean | undefined;
  onPreview(color: string | null): void;
  onCommit(color: string): void;
  /**
   * Opens the picker for All colors: what "+ Add colors" does when no vault keeps brand colors.
   */
  onAddCustom(): void;
  readonly onAddBrand?: ((name: string, hex: string) => void) | undefined;
  readonly onRenameBrand?: ((id: string, name: string) => void) | undefined;
  readonly onRemoveBrand?: ((id: string) => void) | undefined;
  readonly onDropper?: (() => void) | undefined;
}

/**
 * What the part shows under its swatches: nothing, the add form, or a rename of one color.
 */
type BrandForm = null | { readonly adding: true } | { readonly renaming: BrandSwatch };

/**
 * A brand color right-clicked: which, and where its menu opens.
 */
interface BrandMenu {
  readonly color: BrandSwatch;
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * "Brand colors": the heading, the vault's brand colors, "+ Add colors" and the forms it opens.
 */
export function BrandPart(props: BrandPartProps): ReactNode {
  const [form, setForm] = useState<BrandForm>(null);
  const [menu, setMenu] = useState<BrandMenu | null>(null);
  const brand = brandSwatches(props.brand);
  const names = new Map(brand.map((color) => [color.hex, color.name]));
  const editable = props.onRenameBrand !== undefined || props.onRemoveBrand !== undefined;
  const full = brand.length >= MAX_BRAND_SWATCHES;
  const onAdd = props.onAddBrand === undefined
    ? props.onAddCustom
    : () => setForm(form !== null && "adding" in form ? null : { adding: true });
  return (
    <div className="flex flex-col gap-1" data-part="brand-head">
      <span className="text-label text-muted-foreground">Brand colors</span>
      {brand.length === 0 ? null : (
        <div
          onContextMenu={(event) => {
            const color = brandAt(event.target, brand);
            if (color === null || !editable) return;
            event.preventDefault();
            setMenu({ color, at: { x: event.clientX, y: event.clientY } });
          }}
          onKeyDown={(event) => {
            // The menu key or Shift F10 on a brand color offers Rename and Remove.
            if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
            const color = brandAt(event.target, brand);
            if (color === null || !editable || !(event.target instanceof Element)) return;
            event.preventDefault();
            const box = event.target.getBoundingClientRect();
            setMenu({ color, at: { x: box.left, y: box.bottom } });
          }}
        >
          <SwatchGrid
            label="Brand colors"
            values={brand.map((color) => color.hex)}
            names={(value) => names.get(value)}
            current={props.color}
            onPreview={props.onPreview}
            onCommit={props.onCommit}
          />
        </div>
      )}
      {props.allowCustom === true ? <AddColorsLink full={full} onPress={onAdd} /> : null}
      {menu === null ? null : (
        <BrandColorMenu
          {...props}
          menu={menu}
          onRename={setForm}
          onClose={() => setMenu(null)}
        />
      )}
      <BrandFormPart {...props} form={form} onDone={() => setForm(null)} />
    </div>
  );
}

/**
 * The form open under the swatches, if any.
 */
function BrandFormPart(
  props: BrandPartProps & { readonly form: BrandForm; onDone(): void },
): ReactNode {
  const { form } = props;
  if (form === null) return null;
  if ("adding" in form) {
    return (
      <BrandAdder
        initial={isCustomColor(props.color) ? props.color : undefined}
        onDropper={props.onDropper}
        onAdd={(name, hex) => {
          props.onAddBrand?.(name, hex);
          props.onDone();
        }}
      />
    );
  }
  return (
    <BrandRenamer
      color={form.renaming}
      onRename={(name) => {
        if (name !== form.renaming.name) props.onRenameBrand?.(form.renaming.id, name);
        props.onDone();
      }}
      onCancel={props.onDone}
    />
  );
}

/**
 * The brand color a pointer or the keyboard is on, or null for anything else.
 */
function brandAt(target: EventTarget | null, brand: readonly BrandSwatch[]): BrandSwatch | null {
  const swatch = target instanceof Element ? target.closest("[data-swatch]") : null;
  const value = swatch?.getAttribute("data-swatch") ?? null;
  return brand.find((color) => color.hex === value) ?? null;
}

/**
 * Rename and Remove for one brand color.
 */
function BrandColorMenu(
  props: BrandPartProps & {
    readonly menu: BrandMenu;
    onRename(form: BrandForm): void;
    onClose(): void;
  },
): ReactNode {
  const { color } = props.menu;
  const items = [
    ...(props.onRenameBrand === undefined
      ? []
      : [{ label: "Rename", value: "rename", icon: "pencil" }]),
    ...(props.onRemoveBrand === undefined
      ? []
      : [{ label: "Remove", value: "remove", icon: "trash-2" }]),
  ];
  return (
    <Nui.Menu
      label={`Brand color ${color.name}`}
      at={props.menu.at}
      items={items}
      onSelect={(value) => {
        if (value === "rename") props.onRename({ renaming: color });
        if (value === "remove") props.onRemoveBrand?.(color.id);
      }}
      onClose={props.onClose}
    />
  );
}

/**
 * "+ Add colors", in the interface's blue (`info`, 4.5:1 or better on the card), as the reference
 * whiteboard writes it; dimmed, saying why, once the vault keeps 50.
 */
function AddColorsLink(props: { readonly full: boolean; onPress(): void }): ReactNode {
  return (
    <button
      type="button"
      className="nui-focus inline-flex items-center gap-0.5 self-start text-label font-medium"
      style={{ color: "var(--info)", background: "transparent", border: 0, padding: 0 }}
      data-add-colors=""
      aria-disabled={props.full ? "true" : undefined}
      data-tip={props.full ? `A vault keeps ${MAX_BRAND_SWATCHES} brand colors at most` : undefined}
      onClick={props.full ? undefined : props.onPress}
    >
      <Nui.Icon name="plus" size="sm" />
      Add colors
    </button>
  );
}

/**
 * The custom color picker, a name field under it and Add, which keeps the color picked under the
 * name typed; Enter in the name adds too. The picker shows its color here and never on the board.
 */
function BrandAdder(
  props: {
    readonly initial: string | undefined;
    readonly onDropper?: (() => void) | undefined;
    onAdd(name: string, hex: string): void;
  },
): ReactNode {
  const [name, setName] = useState("");
  const [hex, setHex] = useState<string | null>(props.initial ?? null);
  const problem = brandNameProblem(name) ?? (hex === null ? "Pick a color" : null);
  const add = () => {
    if (problem === null && hex !== null) props.onAdd(name.trim(), hex);
  };
  return (
    <div className="flex flex-col gap-1" data-part="brand-add">
      <ColorPicker
        initial={props.initial}
        onPreview={setHex}
        onCommit={setHex}
        onDropper={props.onDropper}
      />
      <Nui.Input
        size="sm"
        aria-label="Brand color name"
        placeholder="Name"
        maxLength={MAX_BRAND_NAME * 2}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          add();
        }}
      />
      <Nui.Button
        size="sm"
        variant="secondary"
        disabled={problem !== null}
        {...(problem === null ? {} : { title: problem })}
        onClick={add}
      >
        Add to brand colors
      </Nui.Button>
    </div>
  );
}

/**
 * A name field holding a brand color's name: Enter or Save renames it, Escape leaves it.
 */
function BrandRenamer(
  props: { readonly color: BrandSwatch; onRename(name: string): void; onCancel(): void },
): ReactNode {
  const [name, setName] = useState(props.color.name);
  const problem = brandNameProblem(name);
  const save = () => {
    if (problem === null) props.onRename(name.trim());
  };
  return (
    <div className="flex items-center gap-1" data-part="brand-rename">
      <Nui.Input
        size="sm"
        aria-label={`New name for ${props.color.name}`}
        maxLength={MAX_BRAND_NAME * 2}
        value={name}
        invalid={problem !== null}
        autoFocus
        onChange={(event) => setName(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Escape leaves the name as it was and keeps the popover open.
            event.stopPropagation();
            props.onCancel();
          }
          if (event.key !== "Enter") return;
          event.preventDefault();
          save();
        }}
      />
      <Nui.Button size="sm" variant="secondary" disabled={problem !== null} onClick={save}>
        Save
      </Nui.Button>
    </div>
  );
}
