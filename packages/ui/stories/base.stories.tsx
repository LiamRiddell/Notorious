/**
 * @module
 * Every shadcn/ui component in `src/base/` that `@notorious/ui/react` is built on, as the
 * shadcn CLI wrote it, in light and dark (#1378): the button, the input, the separator, the
 * tabs, the tooltip, the popover, the dialog, the dropdown menu and the context menu. Each story
 * draws the component the way the kit's wrappers use it and plays it: a press reaches its
 * handler, a tab shows its panel, focus opens the tooltip, a menu item runs, a right-click opens
 * the context menu and Escape closes the dialog. The accessibility check runs on each as it does
 * on every story. The base is never imported by the app; `deno task shadcn:sync` brings updates
 * in, and these stories show an update still draws and behaves.
 */
import type { ReactNode } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Button as BaseButton } from "../src/base/components/button.tsx";
import {
  ContextMenu as BaseContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "../src/base/components/context-menu.tsx";
import {
  Dialog as BaseDialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../src/base/components/dialog.tsx";
import {
  DropdownMenu as BaseDropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../src/base/components/dropdown-menu.tsx";
import { Input as BaseInput } from "../src/base/components/input.tsx";
import {
  Popover as BasePopover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "../src/base/components/popover.tsx";
import { Separator as BaseSeparator } from "../src/base/components/separator.tsx";
import {
  Tabs as BaseTabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../src/base/components/tabs.tsx";
import {
  Tooltip as BaseTooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../src/base/components/tooltip.tsx";
import { mark, marked, press, waitFor } from "./kitPlay.ts";

/**
 * A story's arguments: the component to draw.
 */
interface BaseArgs {
  readonly component: string;
}

/**
 * What each component draws, by name.
 */
const COMPONENTS: Readonly<Record<string, () => ReactNode>> = {
  Button: () => (
    // The primary last, on the right (#1281).
    <div className="flex gap-2">
      <BaseButton variant="ghost">Cancel</BaseButton>
      <BaseButton variant="outline">Export board</BaseButton>
      <BaseButton onClick={() => mark("Created")}>Create vault</BaseButton>
    </div>
  ),
  Input: () => (
    <label className="grid gap-1.5">
      <span className="text-label">Location</span>
      <BaseInput defaultValue="C:\\Users\\Sam\\Documents\\Notorious" spellCheck={false} />
    </label>
  ),
  Separator: () => (
    <div className="grid gap-2">
      <p className="m-0 text-body">Boards</p>
      <BaseSeparator decorative={false} />
      <p className="m-0 text-body">Deleted</p>
    </div>
  ),
  Tabs: () => (
    <BaseTabs defaultValue="boards">
      <TabsList aria-label="Home">
        <TabsTrigger value="boards">Boards</TabsTrigger>
        <TabsTrigger value="deleted">Deleted</TabsTrigger>
      </TabsList>
      <TabsContent value="boards">Trip budget and Itinerary</TabsContent>
      <TabsContent value="deleted">Nothing deleted in 30 days</TabsContent>
    </BaseTabs>
  ),
  Tooltip: () => (
    <TooltipProvider delayDuration={400}>
      <BaseTooltip>
        <TooltipTrigger asChild>
          <BaseButton variant="ghost" size="icon" aria-label="Undo">↶</BaseButton>
        </TooltipTrigger>
        <TooltipContent>Undo</TooltipContent>
      </BaseTooltip>
    </TooltipProvider>
  ),
  Popover: () => (
    <BasePopover defaultOpen>
      <PopoverTrigger asChild>
        <BaseButton variant="outline">Board details</BaseButton>
      </PopoverTrigger>
      <PopoverContent aria-label="Board details">
        <PopoverHeader>
          <PopoverTitle>Trip budget</PopoverTitle>
          <PopoverDescription>6 notes, edited 2 hours ago</PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </BasePopover>
  ),
  Dialog: () => (
    <BaseDialog defaultOpen onOpenChange={(open) => open || mark("Dialog closed")}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Make a vault here?</DialogTitle>
          <DialogDescription>
            Notorious keeps its files in a folder named .notorious.
          </DialogDescription>
        </DialogHeader>
        {/* The primary last, on the right (#1281). */}
        <DialogFooter>
          <BaseButton variant="outline">Choose another folder</BaseButton>
          <BaseButton>Create vault</BaseButton>
        </DialogFooter>
      </DialogContent>
    </BaseDialog>
  ),
  DropdownMenu: () => (
    <BaseDropdownMenu defaultOpen modal={false}>
      <DropdownMenuTrigger asChild>
        <BaseButton variant="outline">Board</BaseButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Board">
        <DropdownMenuLabel>Trip budget</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => mark("Ran Export")}>
          Export board
          <DropdownMenuShortcut>Ctrl+E</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive">Delete board</DropdownMenuItem>
      </DropdownMenuContent>
    </BaseDropdownMenu>
  ),
  ContextMenu: () => (
    <BaseContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        <div
          data-context-area=""
          // Inline, since Tailwind reads the classes of src/ and not of the stories.
          style={{
            display: "grid",
            placeItems: "center",
            width: "var(--menu-width)",
            height: "var(--control-xl)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-lg)",
          }}
        >
          Right-click the board
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Board">
        <ContextMenuItem onSelect={() => mark("Ran Paste")}>
          Paste
          <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive">Delete</ContextMenuItem>
      </ContextMenuContent>
    </BaseContextMenu>
  ),
};

/**
 * Draws a component in the app's root, under headings that name it.
 */
function BaseStory(props: BaseArgs): ReactNode {
  const draw = Object.hasOwn(COMPONENTS, props.component) ? COMPONENTS[props.component] : undefined;
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 24 }}>
      <h1 className="sr-only">Base components</h1>
      <h2 className="sr-only">{props.component}</h2>
      {draw === undefined ? <p>No component named {props.component}</p> : draw()}
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<BaseArgs> = {
  title: "Kit/Base",
  render: (args) => <BaseStory {...args} />,
  args: { component: "Button" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of one component whose play function checks the page shows `texts`, then runs `act`.
 */
function component(
  name: string,
  texts: readonly string[],
  act?: (root: HTMLElement) => void | Promise<void>,
): Story<BaseArgs> {
  return {
    name,
    args: { component: name },
    play: async (context: PlayContext<BaseArgs>) => {
      expectTrue(Object.hasOwn(COMPONENTS, name), `there is a drawing of ${name}`);
      // Menus, popovers and dialogs draw in a layer outside the story's element.
      const page = context.canvasElement.ownerDocument.body;
      for (const text of texts) {
        expectTrue((page.textContent ?? "").includes(text), `${name} shows "${text}"`);
      }
      await act?.(context.canvasElement);
    },
  };
}

/**
 * The menu items on the page whose text holds `label`.
 */
function menuItem(page: Document, label: string): HTMLElement | undefined {
  return [...page.querySelectorAll<HTMLElement>("[role='menuitem']")]
    .find((each) => (each.textContent ?? "").includes(label));
}

export const Button = component(
  "Button",
  ["Cancel", "Export board", "Create vault"],
  press("button[data-variant='default']", "Created"),
);
export const Input = component("Input", ["Location"], (root) => {
  const field = root.querySelector("input");
  expectTrue(field?.value.endsWith("Notorious") === true, "the field holds the folder");
});
export const Separator = component("Separator", ["Boards", "Deleted"], (root) => {
  expectTrue(root.querySelector("[role='separator']") !== null, "a rule between them");
});
export const Tabs = component("Tabs", ["Boards", "Trip budget and Itinerary"], async (root) => {
  const tab = root.querySelector<HTMLElement>("[role='tab'][aria-selected='false']");
  expectTrue(tab !== null, "there is a second tab");
  // A tab is chosen as it takes focus, as the arrow keys move it.
  tab?.focus();
  await waitFor(
    () => (root.textContent ?? "").includes("Nothing deleted in 30 days"),
    "the Deleted tab shows its panel",
  );
});
export const Tooltip = component("Tooltip", [], async (root) => {
  root.querySelector<HTMLElement>("button[aria-label='Undo']")?.focus();
  await waitFor(
    () => root.ownerDocument.querySelector("[role='tooltip']") !== null,
    "focus opens the tooltip",
  );
});
export const Popover = component("Popover", ["Trip budget", "6 notes, edited 2 hours ago"]);
export const Dialog = component(
  "Dialog",
  ["Make a vault here?", "Choose another folder", "Create vault"],
  async (root) => {
    const page = root.ownerDocument;
    const target = page.activeElement ?? page.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => marked(page, "Dialog closed"), "Escape closes the dialog");
  },
);
export const DropdownMenu = component(
  "DropdownMenu",
  ["Trip budget", "Export board", "Delete board"],
  async (root) => {
    const page = root.ownerDocument;
    menuItem(page, "Export board")?.click();
    await waitFor(() => marked(page, "Ran Export"), "choosing Export board runs it");
  },
);
export const ContextMenu = component("ContextMenu", ["Right-click the board"], async (root) => {
  const page = root.ownerDocument;
  const area = root.querySelector<HTMLElement>("[data-context-area]");
  expectTrue(area !== null, "there is an area to right-click");
  const box = area?.getBoundingClientRect();
  area?.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: (box?.left ?? 0) + 20,
      clientY: (box?.top ?? 0) + 20,
    }),
  );
  await waitFor(() => menuItem(page, "Paste") !== undefined, "a right-click opens the menu");
  menuItem(page, "Paste")?.click();
  await waitFor(() => marked(page, "Ran Paste"), "choosing Paste runs it");
});
