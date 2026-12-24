Feature: History from the board menu

  Background:
    Given a board "Plan" with changes is open in a window 1280 wide, the side panel open

  @window
  Scenario: Choosing History opens the History panel
    When I choose Board, then History in the board menu
    Then the History panel lists the board's changes

  @window
  Scenario: The arrow keys and Enter open the History panel
    When I reach History in the board menu with the arrow keys and press Enter
    Then the History panel lists the board's changes

  @window
  Scenario: With History off, the row says where to turn it on
    Given History is off in Settings, Labs
    When I open Board in the board menu
    Then History is dimmed and says "Turn on History in Settings, Labs"
    And the Board rows lie whole, clear of the side panel

  @window
  Scenario: With History on, the row needs no words
    When I open Board in the board menu
    Then History has nothing written under it
    And the Board rows lie whole, clear of the side panel
