Feature: The history benchmark measures an agent at work

  Scenario: It counts the agent's writes and ends
    When I run the history benchmark on a board of 200 blocks
    Then it says how many writes the agent made, more than none, and how long they took
    And the benchmark ends by itself

  Scenario: An agent that is never answered fails the run
    Given the live board never answers the agent
    When I run the history benchmark
    Then it fails and says the agent's writes were not answered
