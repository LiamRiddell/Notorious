/**
 * @module
 * The key presses the keyboard tour and the Tab walk share, as a person makes them.
 */
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * Presses a key, or a chord written as Playwright writes one ("Shift+F6"), as a person does, and
 * waits two frames for the page to answer.
 */
export async function press(page: PlaywrightPage, key: string): Promise<void> {
  const keys = key.split("+");
  for (const part of keys) await page.keyboard.down(part);
  for (const part of keys.reverse()) await page.keyboard.up(part);
  await page.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );
}
