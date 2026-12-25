# e2e/scenarios/shapes/true-outline.feature
@window
Feature: Hover, selection and find follow a shape's true outline

  Scenario Outline: The hover line follows the outline
    Given a board with a <outline>
    When I point at it
    Then a line is drawn along its outline and not along its box

    Examples:
      | outline  |
      | oval     |
      | rhombus  |
      | triangle |
      | star     |

  Scenario: Pointing at the empty corner of an oval's box hovers nothing
    Given a board with an oval
    When I point inside its box but outside its curve
    Then no hover line is drawn

  Scenario: A large oval shows no flat edge up close
    Given a board with an oval 1,000 by 1,000
    When I zoom to 400%
    Then its edge is a smooth curve

  Scenario: A selected shape shows its outline and a square box of handles
    Given a board with a triangle
    When I select it
    Then a line follows the triangle and the handles sit on its box

  Scenario: Find rings the outline
    Given a board with a rhombus labeled "Approve"
    When I search the board for "Approve"
    Then the ring follows the rhombus

  Scenario: A turned and flipped shape keeps its ring on the outline
    Given a board with a triangle turned 45 degrees and flipped top to bottom
    When I point at it
    Then the hover line lies on the triangle as drawn

  Scenario: The ring follows a shape while another person resizes it
    Given two people have the same board open
    When one resizes an oval the other has selected
    Then the other's selection line follows the oval's new curve

  Scenario: An agent's selection shows the same line
    Given an agent selects a star through board.selection.set
    Then a person looking at the board sees the selection line on the star's outline

  Scenario: Undo of an outline change moves the ring
    Given a selected rectangle switched to an oval
    When I undo
    Then the selection line follows the rectangle again
