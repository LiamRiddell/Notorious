# e2e/scenarios/connectors/line-handles.feature
Feature: A line's handles and label look like the rest of the board

  @window
  Scenario Outline: A line's end handles match a block's handles
    Given a board in the <theme> theme with a sticky joined to a shape by a line
    And the board is at <zoom> zoom
    When I select the line and then the sticky
    Then the line's end handles were the same size and colors on screen as the sticky's resize handles

    Examples:
      | theme | zoom |
      | light | 25%  |
      | light | 100% |
      | light | 400% |
      | dark  | 25%  |
      | dark  | 100% |
      | dark  | 400% |

  @window
  Scenario: The dots a line snaps to are the dots a block shows
    Given a board with two stickies
    When I drag a line from the first sticky over the second
    Then the second sticky shows four dots, one on each side
    And each is the size of the connection dots a block shows under the Line tool

  @window
  Scenario: A label hides the line behind it in both themes
    Given a line labeled "Approved" in the light theme
    When I switch to the dark theme
    Then the label is readable on its chip
    And the line does not show through the chip

  Scenario: Opening a board changes nothing in it
    Given a vault whose board holds lines with labels and bends
    When I open the board and select each line
    Then the board's file is byte for byte what it was
