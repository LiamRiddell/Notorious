Feature: An earlier version of a board is only there to look at

  Background:
    Given a board with a checklist, its first task ticked, and a note with tasks
    And I put a new task at the top of each since

  @window
  Scenario: Pressing a box in an earlier version ticks nothing on the board
    Given I choose History in the board menu, then the change before I added the new tasks
    When I press the first box of the checklist and the first box of the note
    Then the board says "Read-only: you are viewing an earlier version."
    When I press Back to now
    Then the board holds the same tasks, ticked as I left them
