Feature: What others changed since a point

  Scenario: One row for each block a writer changed
    Given a point on the board "Plan"
    And the agent "Research" has edited one sticky five times since
    When Sam's changes since that point are listed for "Plan"
    Then there is one row, for that sticky, by "Research", with the time of the last edit

  Scenario: My own changes are not listed
    Given a point on the board "Plan"
    And Sam and the agent "Research" have each moved a different sticky since
    When Sam's changes since that point are listed for "Plan"
    Then only the sticky "Research" moved is listed

  Scenario: Two writers on one block are two rows
    Given a point on the board "Plan"
    And "Research" rewrote a sticky and "Ana" moved the same sticky since
    When Sam's changes since that point are listed for "Plan"
    Then one row says "Research" changed it and another says "Ana" moved it

  Scenario: A row says what happened
    Given a point on the board "Plan"
    And "Research" has added a sticky, moved a second, rewritten a third, removed a fourth and drawn a line since
    When Sam's changes since that point are listed for "Plan"
    Then the rows say added, moved, changed, removed and added

  Scenario: Something added and removed again is not listed
    Given a point on the board "Plan"
    And "Research" has added a sticky and removed it since
    When Sam's changes since that point are listed for "Plan"
    Then the list is empty

  Scenario: A change that arrives late is listed
    Given a point on the board "Plan"
    And "Ana" moved a sticky before that point on a device that was offline
    When her device syncs and Sam's changes since that point are listed
    Then the sticky "Ana" moved is listed
