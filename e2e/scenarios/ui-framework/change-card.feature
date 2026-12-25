Feature: A card for one change

  @window
  Scenario: Words before and after
    Given a change card whose text went from "Fly on Monday" to "Fly on Tuesday"
    Then I see both texts, each named as before or after

  @window
  Scenario: The old words are still being read
    Given a change card whose old text has not arrived
    Then the place for it is kept and says it is on its way
    When the old text arrives
    Then the card does not change size under the pointer

  @window
  Scenario: A move has no words to compare
    Given a change card for a sticky that only moved
    Then it says the sticky moved and shows no empty before or after

  @window
  Scenario: Long text stays in the card
    Given a change card whose old text is 200 lines
    Then the card keeps its greatest height and the text scrolls inside it

  @window
  Scenario: The place of a removed block is marked
    Given a mark for a removed sticky named "Old budget"
    Then I see a dashed outline named "Old budget, removed"
