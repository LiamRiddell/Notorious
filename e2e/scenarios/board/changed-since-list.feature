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

  Scenario: An agent asks what changed since it last read a board
    Given the agent "Research" may use the board "Plan" and holds the point of its last listing
    When it lists the changes since that point
    Then it gets what others changed since, and a new point for the next time

  Scenario: An agent can't list a board outside its scope
    Given the agent "Research" may use the board "Plan" and no other board
    When it lists the changes on the board "Private"
    Then it is refused and learns nothing about "Private"

  Scenario: An agent is not told of its own changes
    Given the agent "Research" may use the board "Plan" and is the only one to change it since its last listing
    When it lists the changes since that point
    Then it gets no changes

  Scenario: A point from another board is refused, not answered as no changes
    Given the agent "Research" may use the board "Plan" and holds a point of another board
    When it lists the changes since that point
    Then it is told that the board doesn't hold that point
