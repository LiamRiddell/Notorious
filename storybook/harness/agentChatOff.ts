/// <reference lib="dom" />
/**
 * @module
 * Turns the AI agent plugin off while a story is on screen, so the stories of the window layers and
 * of the canvas end strip, which are about a window with a layer of their own or none, do not also
 * draw the agent chat that the app's composition brings (agent chat step 4). The plugin is turned
 * back on when the story goes.
 */
import { useEffect, useState } from "react";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";

/**
 * Turns the AI agent plugin off before the story's first draw and back on after it.
 */
export function useAgentChatOff(): void {
  const [before] = useState(() => {
    const was = PAGE_PLUGINS.isEnabled("aiAgent");
    PAGE_PLUGINS.set("aiAgent", false);
    return was;
  });
  useEffect(() => () => void PAGE_PLUGINS.set("aiAgent", before), [before]);
}
