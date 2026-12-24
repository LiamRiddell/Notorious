@window
Feature: A sticky takes typing
  A person writes on a sticky in the window, and sees what an agent puts beside it.

  Background:
    Given Sam has a board "Plan"

  @both-themes
  Scenario: A new sticky takes what Sam types
    When Sam adds a sticky "Ship it"
    Then Sam sees a sticky "Ship it" on the board

  Scenario Outline: Sam writes more on a sticky after opening it with <way>
    Given Sam adds a sticky "Draft"
    When Sam opens the sticky "Draft" with <way> and types " two"
    Then Sam sees a sticky "Draft two" on the board

    Examples:
      | way            |
      | Enter          |
      | F2             |
      | a double press |

  Scenario: The window shows what an agent adds
    Given an agent "Planner" works on the board
    When the agent adds a sticky "From Planner"
    Then Sam sees a sticky "From Planner" on the board
