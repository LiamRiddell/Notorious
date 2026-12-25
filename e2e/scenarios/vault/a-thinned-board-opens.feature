Feature: A board whose old history was thinned is still the board

  Scenario: A thinned board opens with its notes
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"
    And the old history of the board is thinned
    When the core restarts
    Then Sam sees a sticky "Keep me" on the board

  Scenario: An edit on a thinned board is there after the next start
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"
    And the old history of the board is thinned
    And Sam adds a sticky "Added later"
    When the core restarts
    Then Sam sees a sticky "Keep me" on the board
    And Sam sees a sticky "Added later" on the board

  Scenario: An agent reads a thinned board
    Given Sam has a board "Plan"
    And Sam adds a sticky "Budget"
    And the old history of the board is thinned
    When an agent "Planner" works on the board
    Then the agent finds a sticky "Budget" on the board

  Scenario: An agent's script writes on a thinned board
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"
    And the old history of the board is thinned
    When an agent adds a sticky "From a script" in a script
    Then Sam sees a sticky "From a script" on the board
    And Sam sees a sticky "Keep me" on the board

  Scenario: A thinned board comes back after its worker stops
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"
    And the old history of the board is thinned
    And Sam adds a sticky "Added later"
    When the board worker stops and starts again
    Then Sam sees a sticky "Keep me" on the board
    And Sam sees a sticky "Added later" on the board
