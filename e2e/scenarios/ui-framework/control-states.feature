@window @both-themes
Feature: Control states

  Scenario Outline: Every control answers hover and press
    Given <control> at rest
    When the pointer is over it
    Then its fill changes
    When the button is held
    Then its fill or its scale changes again

    Examples:
      | control          |
      | tool flyout row  |
      | select trigger   |
      | menu row         |
      | sidebar row      |

  Scenario: Every control shows the one focus ring
    Given each interactive part in the kit states story
    When it takes keyboard focus
    Then it shows a 2 px ring with a 2 px gap in the ring color

  Scenario: A dialog footer is set in one style
    Given any dialog with two buttons
    Then both labels have the same size, line height and weight
