Feature: A deleted picture comes back

  Background:
    Given a board with a picture and two stickies, and an agent "Research" offered one tool per command

  Scenario: A restore brings the picture back
    Given everything on the board was deleted
    When Research restores the board to the change before the deletion
    Then the board holds the picture and both stickies, the picture showing the same file

  Scenario: Taking back an agent's deletion of a picture
    Given Research deleted the picture
    When its changes are taken back
    Then the board holds the picture again

  Scenario: A picture whose file is gone does not stop the rest
    Given everything on the board was deleted and the picture's file no longer exists
    When Research restores the board to the change before the deletion
    Then the board holds both stickies
    And the answer says the picture was left out and why

  @window
  Scenario: Undo on an agent's turn brings back the picture it deleted
    Given an agent's turn in the chat deleted the picture
    When I press Undo on that turn
    Then the picture is on the board again
