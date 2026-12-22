/// <reference lib="dom" />
/**
 * @module
 * The shapes of a story file (Storybook's Component Story Format) that the board stories use,
 * declared here rather than imported from `@storybook/react-vite`, so story files import only
 * the harness and type check inside the Deno workspace (ADR-0020). Storybook reads the
 * objects; these types only keep the story files honest.
 */
import type { ReactNode } from "react";

/**
 * What Storybook hands a play function.
 */
export interface PlayContext<Args> {
  /**
   * The element the story is drawn in.
   */
  readonly canvasElement: HTMLElement;
  /**
   * The story's arguments, after the controls changed them.
   */
  readonly args: Args;
}

/**
 * A story file's default export: its title, how it draws, and its arguments' controls.
 */
export interface StoryMeta<Args> {
  readonly title: string;
  readonly render: (args: Args) => ReactNode;
  readonly args?: Partial<Args>;
  /**
   * The controls for each argument, in Storybook's own shape.
   */
  readonly argTypes?: Readonly<Record<string, unknown>>;
  /**
   * Storybook's parameters: the layout, the accessibility check and the rest.
   */
  readonly parameters?: Readonly<Record<string, unknown>>;
}

/**
 * One story: its arguments and the play function that interacts with it and checks the result.
 */
export interface Story<Args> {
  readonly name?: string;
  readonly args?: Partial<Args>;
  /**
   * Storybook's tags: `pixel-ratios` also runs the story at device pixel ratios 1.5 and 2
   * (storybook/scripts/interactionTests.ts).
   */
  readonly tags?: readonly string[];
  readonly parameters?: Readonly<Record<string, unknown>>;
  /**
   * Globals this story pins, such as `{ language: "ar-XB" }` (storybook/configuration/language.ts);
   * the toolbar's choice applies to the others.
   */
  readonly globals?: Readonly<Record<string, unknown>>;
  readonly play?: (context: PlayContext<Args>) => Promise<void>;
}
