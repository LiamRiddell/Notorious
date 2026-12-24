Feature: A note told done is kept

  Background:
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"

  Scenario Outline: The note survives the <worker> stopping
    When the <worker> stops and starts again
    Then Sam sees a sticky "Keep me" on the board

    Examples:
      | worker       |
      | vault worker |
      | board worker |

  Scenario: The note survives the core restarting
    When the core restarts
    Then Sam sees a sticky "Keep me" on the board

  Scenario: An agent's note survives the core restarting
    Given an agent "Planner" works on the board
    And the agent adds a sticky "From the agent"
    When the core restarts
    Then Sam sees a sticky "From the agent" on the board
