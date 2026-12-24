Feature: The update notice

  @window
  Scenario: The first setup is never covered by the update notice
    Given a new computer and a newer version that is ready
    When I open Notorious for the first time
    Then the button that starts the setup is not covered by anything
    And the update notice is not on the screen

  @window
  Scenario: The update notice comes once the setup is done
    Given a new computer and a newer version that is ready
    When I finish the first setup
    Then the update notice says that the newer version is ready
