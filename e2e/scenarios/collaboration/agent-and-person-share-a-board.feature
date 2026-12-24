Feature: An agent and a person share a board

  Background:
    Given Sam has a board "Plan"

  Scenario: The person sees what the agent adds
    Given an agent "Planner" works on the board
    When the agent adds a sticky "Ship it"
    Then Sam sees a sticky "Ship it" on the board

  Scenario: The agent finds what the person adds
    Given an agent "Planner" works on the board
    When Sam adds a sticky "Budget"
    Then the agent finds a sticky "Budget" on the board

  Scenario: A read-only agent cannot add to the board
    Given a read-only agent "Reader" works on the board
    When the agent adds a sticky "Sneak"
    Then the agent is refused
    And the board has no sticky "Sneak"
