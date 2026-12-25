Feature: A long text in the change card can be read with the keyboard

  @window
  Scenario: The focus ring leaves the words alone
    Given a change card whose old text has 200 lines
    When a person moves the keyboard to the old text
    Then a focus ring stands around the old text
    And the ring crosses none of its words
