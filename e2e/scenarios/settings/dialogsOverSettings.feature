Feature: Dialogs over Settings

  @window
  Scenario: A dialog over Settings dims the whole settings card
    Given Settings is open on Agents with a vault open
    When I press Add agent
    Then the dialog is open
    And the dimming covers the settings card from its top edge to its bottom edge
