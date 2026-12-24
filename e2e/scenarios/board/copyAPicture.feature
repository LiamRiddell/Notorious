Feature: A picture is copied and pasted

  Background:
    Given a board with a picture and the sticky "Draft the FAQ" is open

  @window
  Scenario: A picture copied with a sticky is pasted with it
    When I select the picture and the sticky, copy them and paste
    Then the board holds both twice, the second picture showing the same file

  @window
  Scenario: A picture I cut is there again when I paste it
    When I cut the picture and paste
    Then the board holds the picture once, showing the same file
