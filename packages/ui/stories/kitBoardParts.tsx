/**
 * @module
 * The `Kit/Parts` drawings of the parts the board's cards and its record panel draw (#1378): a
 * link card, a text block, a note's heading, line and text, Solve's highlighting, the history
 * graph, an activity entry, the ask bar and the side panel, each with the props the app gives
 * it at a real moment. kit.stories.tsx makes a story of each.
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { Nui } from "../kit.ts";
import { type KitPart, mark, nothing, present, press } from "./kitPlay.ts";

/**
 * The parts of the board's cards.
 */
const CARD_PARTS: Readonly<Record<string, KitPart>> = {
  LinkCard: {
    draw: () => (
      <Nui.LinkCard
        title={<span dir="auto">Japan Rail Pass</span>}
        url="https://japanrailpass.example/en"
        width={320}
      />
    ),
    shown: ["Japan Rail Pass"],
  },
  TextBlock: {
    draw: () => (
      // On the board's ground, where a text block sits: one written, one new and still empty.
      <span className="flex flex-col gap-4" style={{ background: "var(--canvas)", padding: 16 }}>
        <Nui.TextBlock align="start" placeholder="Type something">Week one: Tokyo</Nui.TextBlock>
        <Nui.TextBlock align="center" placeholder="Type something" />
      </span>
    ),
    shown: ["Week one: Tokyo", "Type something"],
  },
  NoteHeading: {
    draw: () => (
      <Nui.Note title="Budget" width={320} variant="solve">
        <Nui.NoteHeading>Flights</Nui.NoteHeading>
      </Nui.Note>
    ),
    shown: ["Flights"],
  },
  NoteLine: {
    draw: () => (
      <Nui.Note title="Budget" width={320} variant="solve">
        <Nui.NoteLine expr="flights = 2 * 420" result="840" />
        <Nui.NoteLine expr="hotel / 0" error="Can't divide by zero" />
      </Nui.Note>
    ),
    shown: ["840", "Can't divide by zero"],
  },
  NoteText: {
    draw: () => (
      <Nui.Note title="Budget" width={320} variant="solve">
        <Nui.NoteText>Book before March, when the fares go up.</Nui.NoteText>
      </Nui.Note>
    ),
    shown: ["Book before March, when the fares go up."],
  },
  Highlight: {
    draw: () => (
      // Inside a note's line, where the app colors Solve's parts with the same categories.
      <Nui.Note title="Monthly costs" width={320} variant="solve">
        <Nui.NoteLine result="£1,500.00">
          <Nui.Highlight expr="rent + 300 GBP" />
        </Nui.NoteLine>
      </Nui.Note>
    ),
    shown: ["rent", "300"],
    act: (root) => {
      // The app reads the same categories through Highlight.tokenize to color a note's lines.
      const categories = Nui.Highlight.tokenize("rent + 300 GBP").map(([category]) => category);
      expectTrue(
        categories.some((category) => category !== "plain" && category !== ""),
        "Highlight.tokenize names a category for the line",
      );
      present("span", "colored parts")(root);
    },
  },
};

/**
 * The parts of the board's record panel: Activity and History.
 */
const RECORD_PARTS: Readonly<Record<string, KitPart>> = {
  HistoryGraph: {
    draw: () => (
      <Nui.HistoryGraph
        label="Board history"
        points={[
          { id: "3", kind: "label", text: "Today" },
          { id: "2", author: "Research agent:violet", text: "moved 40 blocks", time: "14:32" },
          { id: "1", author: "Sam:blue", text: "added Flights", time: "14:10", selected: true },
          { id: "0", kind: "checkpoint", text: "Before the trip plan", time: "09:00" },
        ]}
        onSelect={(id) => mark(`Showing point ${id}`)}
      />
    ),
    shown: ["moved 40 blocks", "added Flights", "Before the trip plan"],
    act: press("[role='option']", "Showing point 2"),
  },
  ActivityEntry: {
    draw: () => (
      <div role="log" aria-label="Activity">
        <Nui.ActivityEntry kind="day" text="Today" />
        <Nui.ActivityEntry
          kind="change"
          author="Research agent:violet"
          text="moved 3 blocks"
          time="14:32"
          title="Research agent moved 3 blocks at 14:32"
          onClick={() => mark("Entry shown")}
        />
      </div>
    ),
    shown: ["Today", "moved 3 blocks"],
    act: press("[role='log'] button", "Entry shown"),
  },
  ChatMessage: {
    draw: () => (
      <div role="log" aria-label="The board agent's thread" className="flex flex-col gap-4">
        <Nui.ChatMessage role="user">Plan our week in Kyoto</Nui.ChatMessage>
        <Nui.ChatMessage role="assistant" author="Board agent">
          Monday: temples in the east.
        </Nui.ChatMessage>
        <Nui.ChatMessage role="system" tone="working">The board agent is working</Nui.ChatMessage>
        <Nui.ChatMessage
          role="system"
          tone="danger"
          actions={["Open settings", "Try again"]}
          onAction={(value) =>
            mark(`${value} pressed`)}
        >
          The provider refused the key.
        </Nui.ChatMessage>
      </div>
    ),
    shown: ["Plan our week in Kyoto", "Board agent", "The provider refused the key."],
    act: press("[role='alert'] button", "Open settings pressed"),
  },
  AskBar: {
    draw: () => (
      <Nui.AskBar
        label="Ask an agent"
        width="100%"
        context={["3 blocks"]}
        defaultValue="Total the flights"
        onChange={nothing}
        busy={false}
      />
    ),
    shown: ["3 blocks"],
    act: present("input[aria-label], textarea[aria-label], [role='textbox']", "a named field"),
  },
  SidePanel: {
    draw: () => (
      <Nui.SidePanel
        variant="floating"
        view="activity"
        views="activity|history"
        heading="Activity"
        resizable={false}
        label="Board record"
        onViewChange={(next) => mark(`Panel ${next}`)}
        onHide={() => mark("Panel hidden")}
      >
        <p className="m-0">Research agent moved 3 blocks.</p>
      </Nui.SidePanel>
    ),
    shown: ["Activity", "Research agent moved 3 blocks."],
    act: press("[aria-label='Board record'] [role='tab'][aria-label='History']", "Panel history"),
  },
};

/**
 * Every part this file draws, by name.
 */
export const BOARD_PARTS: Readonly<Record<string, KitPart>> = { ...CARD_PARTS, ...RECORD_PARTS };
