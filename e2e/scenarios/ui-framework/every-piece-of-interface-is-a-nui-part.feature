Feature: Every piece of interface is a Nui part

  Scenario: A builder needs a part Nui does not have
    Given no Nui part does the job
    When the builder adds one to the UI package
    Then the app and every plugin can use it as they use any other Nui part
    And it has its states, its keyboard, both themes and a story before anyone uses it

  Scenario: Someone makes a control by hand
    Given a change that adds a plain button to a plugin
    When the style check runs
    Then it is refused, and the message names the Nui part to use or how to add one

  Scenario: The design system is synced again
    Given parts were added here since the last sync
    When the kit is synced
    Then those parts are still there and still win where the kit has none
