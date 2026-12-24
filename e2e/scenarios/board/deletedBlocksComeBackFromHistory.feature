Feature: Deleted blocks come back out of History

  Background:
    Given a board with a frame of stickies, a note, a link, a picture and shapes joined by lines
    And a bold sticky with a link on one of its words, and a checklist with its first line ticked
    And I deleted everything on it
    And I closed Notorious and opened it again

  @window
  Scenario: Everything I deleted is copied out of History and pasted
    Given I choose History in the board menu, then the change before I deleted it all
    When I select everything, copy it, press Back to now and paste
    Then the board holds everything it held, with its words, its picture and its lines

  @window
  Scenario: Bold words, a link in them and a ticked checklist come back as they were
    When I choose History in the board menu, then the change before I deleted it all
    Then the sticky is bold with its link, and the checklist has its boxes and its tick
    When I select the sticky and the checklist, copy them, press Back to now and paste
    Then the board holds the sticky, bold and with the same link, and the checklist with the same tick

  @window
  Scenario: One picture is copied out of History with a right click
    Given I choose History in the board menu, then the change before I deleted it all
    When I right click the picture, choose Copy, press Back to now and paste
    Then the board holds the picture and nothing else

  @window
  Scenario: The earlier version says how to get blocks back
    When I choose History in the board menu, then the change before I deleted it all
    Then the board says "To get blocks back, copy them, go back to now and paste."
