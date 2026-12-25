Feature: The control states check

  Scenario: A new part without a pressed rule
    Given a part with a button and no row in the pressed table
    When the check runs
    Then it fails and names the part
