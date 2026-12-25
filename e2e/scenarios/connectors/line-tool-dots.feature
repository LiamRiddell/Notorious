# e2e/scenarios/connectors/line-tool-dots.feature
Feature: The Line tool shows where a line can start

  @window
  Scenario: Pointing at a block with the Line tool shows its four connection dots
    Given a board with one sticky and the Line tool in hand
    When I point at the sticky
    Then the sticky shows four connection dots, one outside each side

  @window
  Scenario: A Line tool drag from a connection dot joins the line to that side
    Given a board with two stickies and the Line tool in hand
    When I move from the first sticky to its right dot and drag from there to the second sticky
    Then the line starts at the middle of the first sticky's right side
    And it is joined to the first sticky
