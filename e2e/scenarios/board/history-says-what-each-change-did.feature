Feature: History says what each change did

  Background:
    Given a board where I added four stickies, joined two of them with a line and deleted all four

  @window
  Scenario: A deletion is told from an addition
    When I open History
    Then the newest row says 4 blocks were deleted
    And the oldest of my rows says 4 blocks were added

  @window
  Scenario: A change of lines alone does not say 0 blocks
    When I open History
    Then the row for the line says a line was added

  Scenario: Agents read the same counts
    When an agent reads the board's timeline
    Then each change says how many blocks it added, changed and removed
