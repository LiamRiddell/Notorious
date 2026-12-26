Feature: History says where a change is from

  @window
  Scenario: A change made here is told as from this device
    Given a board where I added four stickies, joined two of them with a line and deleted all four
    When I open History
    Then the newest row ends with "from this device"
    And the oldest of my rows ends with "from this device"
    And no row says "added on"

  @window
  Scenario: A change made on another computer is not told as from this one
    Given a board with a sticky "Ana" moved on her own computer, which has synced since
    When I open History
    Then the row for the move by "Ana" ends with "from another device"
    And no row says "added on"
