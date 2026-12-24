Feature: What a person types is not left behind by the window

  Scenario: A model key being tested is never on the disk in plain text
    Given Notorious on Windows and a provider that takes a long time to answer
    When the person types a key and presses Test, and then quits
    Then no file Notorious or its window wrote holds the key

  Scenario: An edit still waiting when the window reloads is made once
    Given an edit the core has not answered
    When the window reloads
    Then the edit is made once
