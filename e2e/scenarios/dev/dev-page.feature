Feature: The page for development is only the app

  @window
  Scenario: Working on the app
    Given the development page is open
    When I save a change to a part
    Then the page shows the change
    And nothing on the page is there but the app

  Scenario: Starting it on a machine without the claude command
    When I run the development page
    Then it starts with no word about an agent
    And it may run no program it does not need

  @window
  Scenario: Saving a part shows the change with nothing else on the page
    Given the development page is open on a board
    When I save a change to a part the page shows
    Then the page shows the change without reloading
    And the page holds no element the app did not draw
    And no host element carries a source place attribute

  Scenario: The development page starts without the claude command
    Given no claude command is installed
    When I run the development page
    Then it serves the app
    And its output says nothing about a developer agent
    And it starts no program other than its own page server and bundler

  @window
  Scenario: A change that cannot be swapped in still arrives
    Given the development page is open
    When I save a change that cannot be patched in place
    Then the page reloads
    And the console says once why it reloaded

  @window
  Scenario: A script on the page cannot ask the board what it draws
    Given a board is open
    When a script sends a board inspection event
    Then the event comes back with no answer
