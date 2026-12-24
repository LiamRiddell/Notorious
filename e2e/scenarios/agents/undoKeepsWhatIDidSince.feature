Feature: Undoing an agent's changes keeps what I did since
  I can take an agent's changes back whatever I did to the board in between. Its changes go and
  mine stay.

  Background:
    Given a board with a bold sticky "Ask Rosa", a folded note "Suppliers", a sticky "Old tiles" and a checklist
    And the checklist says "Buy red paint" and "Call Rosa", nothing ticked

  Scenario: Switching the type of blocks the agent changed costs me nothing
    Given an agent made a word of "Ask Rosa" italic, opened "Suppliers" and deleted "Old tiles"
    And I switched "Ask Rosa" to a note and "Suppliers" to a sticky
    When I undo the agent's changes
    Then "Old tiles" is on the board again
    And "Ask Rosa" is still a note and "Suppliers" still a sticky

  Scenario: A task I ticked stays ticked when the agent's words go
    Given an agent changed "Buy red paint" to "Buy white paint" and made both tasks bold
    And I ticked "Call Rosa"
    When I undo the agent's changes
    Then the checklist says "Buy red paint" and "Call Rosa", neither bold
    And only "Call Rosa" is ticked

  Scenario: An emoji the agent changed for another comes back
    Given "Old tiles" ends in an orange circle
    And an agent changed the orange circle to a green one
    When I undo the agent's changes
    Then "Old tiles" ends in the orange circle
