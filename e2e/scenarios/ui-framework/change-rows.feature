Feature: Rows for what changed

  @window
  Scenario: A row says who changed what and when
    Given a change row for the sticky "Book flights", changed by "Research" at 02:14
    Then I see "Research", "Changed", "Book flights" and "02:14"
    And a screen reader reads them as one row

  @window
  Scenario: A row that was put back says so without color
    Given a change row that was put back
    Then it says "Put back"

  @window
  Scenario: A row with no action says why
    Given a change row whose Undo is not available because Sam changed the block since
    When I move focus to its Undo
    Then I read the reason

  @window
  Scenario: Arrow keys walk the rows
    Given ten change rows with focus on the first
    When I press Down twice
    Then focus is on the third row

  @window
  Scenario: The writer line holds the count and one action
    Given a writer line for "Research" with 23 changes
    Then I see "Research", "23 changes" and one Undo all button

  @window
  Scenario: The return pill can be opened or put away
    Given a return pill that says "23 changes since you last looked"
    When I press its close button
    Then the pill is gone and focus is back where it was

  @window
  Scenario: A long name does not break the row
    Given a change row for a sticky whose first line is 300 characters
    Then the row is cut with an ellipsis and its whole name is readable
