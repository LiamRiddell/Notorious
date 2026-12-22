/**
 * @module
 * The AI agent plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { AI_AGENT_WORDS } from "../words.ts";
import { AI_AGENT_PAGE } from "../src/aiAgentPage.ts";
import { AI_AGENT_WORDS_PART } from "../src/aiAgentWords.ts";
import { englishLeft, inLanguage } from "#plugin-words";
import { renderToStaticMarkup } from "react-dom/server";
import { AddModelDialog, AgentModels } from "../src/agentModels.tsx";

Deno.test("the AI agent plugin hands in its own words, which read in every language", async () => {
  assertEquals(AI_AGENT_PAGE.words, AI_AGENT_WORDS_PART);
  assertEquals(await pluginWordsProblems(AI_AGENT_WORDS_PART, AI_AGENT_WORDS), []);
});

Deno.test("the models section and the Add model dialog say nothing in English in the accented language", async () => {
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <div>
        <AgentModels
          models={[]}
          addModel={() => Promise.resolve()}
          removeModel={() => Promise.resolve()}
        />
        <AddModelDialog onClose={() => {}} onAdd={() => Promise.resolve()} />
      </div>,
    ));
  assertEquals(
    englishLeft(html, [
      "agentModels.title",
      "agentModels.intro",
      "agentModels.add",
      "agentModels.dialogTitle",
      "agentModels.empty",
    ]),
    [],
  );
});
