Feature: A locked list says how to unlock it, and that works

  Background:
    Given a board with a locked checklist, a locked note with tasks and a sticky "Call Anna"

  @window
  Scenario Outline: A box pressed on a locked list while something else is selected
    Given I select the sticky "Call Anna"
    When I press the first box of the locked <list>
    Then the board says "Locked by Sam. Press Ctrl+Shift+L to unlock"
    When I press Ctrl+Shift+L
    Then the <list> is unlocked, and nothing else on the board has changed

    Examples:
      | list      |
      | checklist |
      | note      |

  @window
  Scenario Outline: A box pressed on a locked list while typing in <something else>
    Given I am typing in <something else>
    When I press the first box of the locked checklist
    Then the board says "Locked by Sam. Press Ctrl+Shift+L to unlock"
    When I press Ctrl+Shift+L
    Then the checklist is unlocked, and nothing else on the board has changed

    Examples:
      | something else         |
      | the sticky "Call Anna" |
      | the Find bar           |
