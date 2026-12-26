@held:arranging.separate
Feature: An agent moves overlapping blocks apart

  Scenario: Stickies that covered each other are apart once an agent has moved them
    Given Sam has a board "Plan"
    And the sticky "Red" partly covers the sticky "Blue"
    And the core restarts
    And an agent "Planner" works on the board
    When the agent moves the overlapping blocks apart
    Then the board has no overlapping blocks
    And Sam sees a sticky "Red" on the board
    And Sam sees a sticky "Blue" on the board
