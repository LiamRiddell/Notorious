@window @held:search.findReplace
Feature: Find and replace on a board

  Scenario: Replace all changes the word in every sticky
    Given Sam has a board "Plan"
    And Sam adds a sticky "Ship Monday"
    And Sam adds a sticky "Party Monday"
    And the core restarts
    When Sam replaces every "Monday" with "Friday"
    Then Sam sees a sticky "Ship Friday" on the board
    And Sam sees a sticky "Party Friday" on the board
    And the board has no sticky "Ship Monday"
