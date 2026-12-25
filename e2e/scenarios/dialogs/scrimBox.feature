Feature: A dialog covers the whole window, sidebar included

  @window @both-themes
  Scenario: A dialog on the vault home covers the sidebar
    Given the vault home with the sidebar open
    When I open Rename for a project
    Then the scrim box is the window below the title bar
    And a click at a sidebar row closes nothing and opens nothing behind the dialog

  @window @both-themes
  Scenario: Every dialog has the same scrim box
    Given each dialog the app can open, on the board and on the vault home
    When it is open
    Then its scrim box equals the window below the title bar

  @window @both-themes
  Scenario: The title bar stays usable
    Given a dialog is open
    Then the window buttons in the title bar still work

  @window @both-themes
  Scenario: A question asked while presenting dims the whole slide
    Given I am presenting a board whose slide has a link to a site I have not opened before
    When I click the link
    Then the question about the site is open
    And its scrim box is the whole window
