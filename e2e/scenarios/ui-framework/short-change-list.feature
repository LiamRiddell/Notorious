Feature: A list of changes stays short

  @window
  Scenario: The time stays beside who and what
    Given a change row for the sticky "Hotel near the station", moved by "Sam Okafor" at 09:40, with an Undo
    Then "Sam Okafor", "Moved" and "09:40" are on one line

  @window
  Scenario: A name of 20 characters is whole beside the time
    Given a change row as wide as the side panel's list, moved by "Margaret Wainwrights" at 09:40, with an Undo
    Then "Margaret Wainwrights", "Moved" and "09:40" are on one line

  @window
  Scenario: A longer name is cut before the time is
    Given a change row as wide as the side panel's list, moved by "Alexandria Konstantinopoulou of Thessaloniki" at 09:40, with an Undo
    Then the writer's name is cut with an ellipsis
    And "Moved" and "09:40" are whole on the same line as the name

  @window
  Scenario: The mark of a long reason stands on its first line
    Given a writer line whose Undo all is not available, with a reason of more than one line
    Then the reason's mark is level with the first line of the reason
