Feature: An agent exports a board
  An agent takes a board away as Markdown, CSV or JSON Canvas, as a person does with the Export
  dialog. It gets the files themselves, since only a person chooses a folder.

  Background:
    Given Sam has a board "Harbor plan" with a note "Costs" that says "rent = 3 * 100"

  Scenario Outline: The agent gets the files the Export dialog writes, as <format>
    When an agent exports "Harbor plan" as <format>
    Then it gets the same files, name and text, that Sam's Export dialog writes

    Examples:
      | format      |
      | Markdown    |
      | CSV         |
      | JSON Canvas |

  Scenario: The first export of a board nobody has open has its sums worked out
    Given Notorious was started again and nobody has opened a board
    When an agent exports "Harbor plan" as Markdown
    Then the file "Costs.md" says "rent = 3 * 100 → 300"

  Scenario: Sam's export of a project has the sums of boards nobody has open
    Given Notorious was started again and nobody has opened a board
    When Sam exports the project "Harbor plan" is in as Markdown
    Then the file "Costs.md" says "rent = 3 * 100 → 300"

  Scenario: An agent that edits a board and exports it in one script gets its own edit
    When an agent adds a sticky "fuel = 6 * 7" and exports "Harbor plan" in the same script
    Then the export says "fuel = 6 * 7 → 42"

  Scenario: An agent limited to one board is not told the name of another
    Given Sam has a board "Umbra buyout" that "Harbor plan" links to
    And an agent may use "Harbor plan" and no other board
    When the agent exports "Harbor plan" in every format
    Then the link says "This board is not available to you"
    And nothing the agent is told says "Umbra buyout"
    And asking for "Umbra buyout" is refused as asking for a board that never was

  Scenario: An agent in Code Mode gets a whole board that is more than a script hands back
    Given Sam adds 200 notes to "Harbor plan"
    When an agent in Code Mode exports "Harbor plan" as JSON Canvas with the tool beside its scripts
    Then it gets one file that holds all 201 notes

  Scenario: A script that logs more than it can hand back is told what was cut
    Given Sam adds 200 notes to "Harbor plan"
    When an agent logs the whole export of "Harbor plan" in a script
    Then the answer says how much of it was cut

  Scenario: A board that makes more files than one answer holds is refused with what to do instead
    Given Sam adds 10,000 notes to "Harbor plan"
    When an agent exports "Harbor plan" as Markdown
    Then it is refused, told that one answer holds 10,000 files, and told to name fewer blocks
    And naming the note "Costs" alone gets the file "Costs.md"
