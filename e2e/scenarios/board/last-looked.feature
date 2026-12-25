Feature: Where I last looked

  Scenario: Closing a board leaves the mark there
    Given Sam closed the board "Plan" last night
    And the agent "Research" has added a sticky since
    When Sam opens "Plan"
    Then what changed since Sam last looked holds that sticky

  Scenario: A board left open with nobody at it counts as away
    Given Sam left "Plan" open and touched nothing for ten minutes
    And "Research" has added a sticky in that time
    When Sam moves the pointer over the board again
    Then what changed since Sam last looked holds that sticky

  Scenario: Changes made while I am working are not saved up as news
    Given Sam is working on "Plan" and nothing waits to be looked at
    And "Research" adds a sticky while Sam works
    When Sam closes "Plan" and opens it again
    Then nothing is listed as changed since Sam last looked

  Scenario: A half-read list is kept
    Given "Plan" has three changes since Sam last looked
    When Sam closes and restarts the app without clearing them, and "Research" makes a fourth
    Then "Plan" has four changes since Sam last looked

  Scenario: Clearing starts again from now
    Given "Plan" has three changes since Sam last looked
    When Sam clears them
    Then "Plan" has none, also after a restart

  Scenario: A crash never hides a change
    Given Sam is working on "Plan"
    When the app is killed, "Research" adds a sticky, and Sam opens "Plan" again
    Then that sticky is among the changes since Sam last looked

  Scenario: A board I never opened has no list
    Given a board "New" that Sam has never opened on this device
    When Sam opens "New"
    Then nothing is listed as changed since Sam last looked

  Scenario: A damaged mark is the same as none
    Given the saved mark of "Plan" can't be read
    When Sam opens "Plan"
    Then the board opens, nothing is listed, and a new mark is kept from now

  Scenario: An agent can't read or move my mark
    Given the agent "Research" may use the board "Plan"
    When it asks for the place Sam last looked, or tries to clear it
    Then it is refused and the mark is unchanged

  @window
  Scenario: Opening a board on the screen keeps a mark
    Given a board "Fresh" with no saved mark on this device
    When Sam opens "Fresh" in the app's window
    Then the device keeps a mark for "Fresh"
