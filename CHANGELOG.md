# Changelog

All notable changes to Notorious are listed here, newest first. 0.35.3 is the first public release.

## 0.35.63 (2026-12-26)

### Fixed

- History now says where a change came from in plain words, such as "from this device". A change made on another computer is no longer shown as made on this one.

## 0.35.62 (2026-12-25)

### Fixed

- Restoring a board or undoing someone's changes no longer fails when a folded block has to get its connector back first. The connector comes back, and the block is folded again.
- Restoring a board or undoing someone's changes no longer fails or leaves an empty block when a picture's file is missing. Everything else comes back, and the answer names the picture that was left out.

## 0.35.61 (2026-12-25)

### Fixed

- A double press on a block opens it. The bar over a selection could slide across the block as it came in and take the second press. A block too tall for the bar to fit above or below it still has the bar on top, and a press there is the bar's.

## 0.35.60 (2026-12-25)

### Changed

- A line's handles now match a block's, and the Line tool shows a block's connection dots so you can start a line from a side.

## 0.35.59 (2026-12-25)

### Fixed

- Tool menu rows and dropdowns now show when you press them. The two buttons at the bottom of a dialog match, and the ring around the chat box stands clear of its edge while you type.

## 0.35.58 (2026-12-25)

### Fixed

- Notes added just before Notorious stopped without warning are kept when you quit while their board is still opening, or when another program holds the recovery file. Before, they could be lost for good. While that file can't be opened Notorious says so, and the notes show by themselves after.

## 0.35.57 (2026-12-25)

### Fixed

- A dialog now dims the sidebar too, so nothing behind it can be pressed by mistake, wherever you open it from. The title bar stays bright, so you can still move, minimize or close the window.

## 0.35.56 (2026-12-25)

### Added

- An agent can ask what other people and agents changed on a board since it last looked. It gets one line for each change, newest first, without its own changes. What an agent reads from your vault is now in the answer's text too, for apps that show only text.

## 0.35.55 (2026-12-25)

### Changed

- A collaborator's or an agent's selection now follows a shape's outline. An oval, a triangle or a star someone else selected is outlined along its edge instead of by a box around it.

## 0.35.54 (2026-12-25)

### Fixed

- The mark beside a reason in a list, such as a storage place that can't be reached, stands on the reason's first line when the reason takes more than one.

## 0.35.53 (2026-12-25)

### Fixed

- History and the activity log now say whether a change added, changed or deleted blocks, and count lines too. Before, every change read as "changed", so a deletion looked the same as an addition.

## 0.35.52 (2026-12-25)

### Fixed

- A deleted picture comes back when you restore a board, undo what an agent changed, or press Undo on an agent's turn. Before, the picture was refused and nothing else came back with it.

## 0.35.51 (2026-12-25)

### Fixed

- A correct agent script is no longer refused because your computer is busy. Its check is limited by the work it does and not by the time it waits for its turn. If it gets no turn for half a minute, the agent is told to send the script again.

## 0.35.50 (2026-12-25)

### Fixed

- A board with edits older than your history setting opens again. It could say it was not a board, though its files were safe.

## 0.35.49 (2026-12-24)

### Fixed

- The update notice now waits until you have finished setting up Notorious.

## 0.35.48 (2026-12-24)

### Fixed

- Pressing a checklist box while you look at an earlier version of a board no longer ticks a task on the board as it is now. It tells you the board is read-only. Pressing a box on a locked block now selects the block and tells you which key unlocks it.
- You can copy or cut a picture on a board and paste it again. Before, the paste was refused, and so was everything you had copied along with the picture.
- An earlier version of a board now shows its text as it was, with the bold, links, bullets and ticks it had, and blocks you copy out of it keep them. Undoing an agent's changes puts formatting back too.
- History in the board menu now opens the History panel, where you can look at a board as it was and copy blocks out of it, so blocks you deleted before you last closed the app can come back. It lists the newest 499 changes. You can't restore a whole version yet, and the switch in Settings, Labs is now called History.
- You can undo an agent's changes after you switched the type of a block it changed, and when it changed one emoji for another. Before, the whole undo could be refused. A task you ticked since stays ticked.

### Removed

- The comment and chat tool that ran beside the app for its own developers is gone. The app you install is unchanged.

## 0.35.47 (2026-12-24)

### Fixed

- Links in the website's questions and answers are links now. On a phone one of them used to push the front page wider than the screen.

## 0.35.46 (2026-12-24)

### Security

- On Windows, a model key being tested, a passphrase, a vault key, a storage password or secret key, or an edit could stay in plain text in a folder beside the program. Notorious no longer keeps that copy. To remove what an earlier version left, close Notorious and delete only `notorious.exe.WebView2`.

## 0.35.45 (2026-12-24)

### Fixed

- The app takes about 20 MB less memory from the start. Its core was loading a compiler that only the check of agents' scripts needs, which has a process of its own.
- An agent that asks for more files than one answer holds, such as a board of over 10,000 notes as Markdown, is told so before the notes are worked out. Before, it could wait half a minute or give up.

## 0.35.44 (2026-12-24)

### Fixed

- The website and the security policy now say which parts of the app can reach your files, what the web view on Windows keeps of what you type, and what leaves your computer. With a hosted model that includes the text an agent reads, so no page says any more that your boards stay on your computer.

## 0.35.43 (2026-12-24)

### Fixed

- The Windows page no longer suggests unpacking the zip into Documents\Notorious, where new vaults go. If you did, don't delete that whole folder to remove Notorious, because your vaults can be in it. Delete only the program's files, which the Windows page lists.

## 0.35.42 (2026-12-24)

### Added

- An agent can now export a board as Markdown, CSV or JSON Canvas, the same files the Export dialog writes. It gets each file's name and text, since only you choose a folder. An agent limited to some boards is never told the name of another.

### Fixed

- Exporting thousands of cards with the same name, or none, as Markdown no longer freezes the app for seconds.
- An export now holds the sums of every note, also on boards you haven't opened since the app started. Before, exporting a project or the vault could write those notes without their results.

## 0.35.41 (2026-12-24)

### Changed

- The post on building a Deno desktop app now says the Deno team is joining Cloudflare, maintains the runtime until October 2027 and plans no new features, and that we haven't decided what that means for Notorious.

## 0.35.40 (2026-12-24)

### Fixed

- Exporting a board to Markdown now names each sticky's file by its first words instead of Untitled. A card that sat in a frame keeps the frame's name at the top of its file.

## 0.35.39 (2026-12-24)

### Fixed

- The one time hint about the scroll wheel no longer covers the search field of More tools in a small window. It waits while the panel is open and comes back when you close it.

## 0.35.38 (2026-12-24)

### Fixed

- A message that names a folder writes your home folder as ~ the way the log does, including account names with spaces.

## 0.35.37 (2026-12-23)

### Fixed

- The minimap no longer draws a pen drawing or a block of text as a solid black block. Each is now a light outline of its box, so a sticky you circled with the pen can still be seen on the map.

## 0.35.36 (2026-12-23)

### Fixed

- A board's card on another board now shows each sticky in its own color. Before, every sticky on the card was the same pale yellow, so yellow, blue, pink and green stickies could not be told apart. A board you have not opened or changed since this update keeps the old look until you do.

## 0.35.35 (2026-12-23)

### Fixed

- A save that a network folder kept but reported as failed no longer leaves a block's content unsaved until the app restarts.

## 0.35.34 (2026-12-23)

### Fixed

- The Export dialog's file name now ends in the format you chose. A name typed with another picture, PDF or canvas ending is written with the chosen one, and the File row shows the name that is written.

## 0.35.33 (2026-12-23)

### Fixed

- The Export dialog no longer jumps when you open the Format list, and its File row stays on screen in a small window.

## 0.35.32 (2026-12-23)

### Fixed

- While Export waits for you to choose a folder in the window that opens, its dialog now says it is waiting, and tells you where to look if the window is behind Notorious.

## 0.35.31 (2026-12-23)

### Fixed

- An agent is no longer told it can add a Mermaid diagram, a table or a stamp when this version has them turned off, so it plans with what it has instead of being refused.

## 0.35.30 (2026-12-23)

### Fixed

- Agents can now connect when another program is using port 47321. Notorious opens on the next free port and shows the address in Settings, Agents. An agent you set up earlier needs that new address.

## 0.35.29 (2026-12-23)

### Fixed

- If you cancel the folder dialog and the path you typed is refused, Notorious now tells you what to do: press Browse, choose the folder, then try again.
- Stickies and notes you add from the keyboard, the rail or the add menu now land in a free place you can see, clear of the tool rail, the chat bar and the minimap. If nothing in view is free, the board moves to show the new one.
- Search in the navigation panel now finds the words in your notes on every board. Each result shows its board's name, and choosing it opens that board.

### Changed

- The welcome screen now says "An infinite canvas for you and your agents." under the name.

## 0.35.28 (2026-12-23)

### Fixed

- A board an agent makes or fills now gets its picture on Home soon after the agent stops, instead of showing an empty card until somebody opens it. The app paints the picture in the background once you and the agent have both been quiet for 15 seconds, however long ago it last looked.

## 0.35.27 (2026-12-23)

### Fixed

- Text in a board exported as SVG sits where it does on the board. It was drawn too low in shapes, stickies and notes.

## 0.35.26 (2026-12-23)

### Fixed

- The keyboard shortcuts sheet now rests above the ask bar instead of under it, grows with a tall window (55 percent of the board) so more rows show at once, and no longer lists keys whose command is turned off.

## 0.35.25 (2026-12-23)

### Fixed

- The Export dialog now opens on PNG, or the format you last used, instead of JSON Canvas.

## 0.35.24 (2026-12-23)

### Fixed

- On an empty board the hint under the prompt box now says that Escape, then a tool's letter, picks a tool, and Ctrl+, opens Settings while the prompt box has the keyboard.

## 0.35.23 (2026-12-23)

### Fixed

- A board shown in a window, or read by an agent, no longer misses a note that arrives right behind the board's own answer when it connects. After a board restarted while others were writing, a connection could be left without a note that was saved, until the board was opened again.

## 0.35.22 (2026-12-23)

### Fixed

- The full words of a model menu note show as its tooltip, and the toast after deleting a frame shows its hint about Ctrl+Backspace as its own lines instead of cutting it off.

## 0.35.21 (2026-12-23)

### Fixed

- Closing the Windows folder dialog that an export opens no longer shows "Something went wrong": the Export dialog says the export was canceled and nothing was written.

## 0.35.20 (2026-12-23)

### Changed

- The README, FAQ and website say that other tools called Notorious are not ours. Questions and ideas now have a home in GitHub Discussions.

## 0.35.19 (2026-12-23)

### Fixed

- The ask bar follows a board's new name after it is renamed, instead of keeping "Untitled board".

## 0.35.18 (2026-12-23)

### Fixed

- If your computer's credential store never answers (a Linux desktop with no keyring running), Notorious now waits for it once each time a vault opens and gets on, instead of waiting again on every read. Saving a key always asks the store, so a locked keyring's password box is never skipped.

## 0.35.17 (2026-12-23)

### Fixed

- Fit to screen now frames your blocks in the space no floating control covers, so the last stickies are no longer hidden under the minimap, the zoom card or the board name. Hide the minimap and Fit uses the space it gave back.

## 0.35.16 (2026-12-23)

### Fixed

- Adding stickies and notes from the keyboard now puts each one in its own place. Press N and Enter three times and you get three stickies side by side, where before each landed exactly on the last.

## 0.35.15 (2026-12-23)

### Fixed

- The "Undid" toast and its Redo button now stay with the board you undid on. Open another board and the toast is gone, so Redo is no longer offered where it could only say "Nothing to redo".

## 0.35.14 (2026-12-23)

### Fixed

- When Notorious could not open the address agents connect to, the dialog that shows a new agent's key now says so, in the same words as Settings, and no longer hands out commands that cannot work.

## 0.35.13 (2026-12-23)

### Fixed

- Going Back from "Create your vault" and pressing Get started again no longer empties the name and the location you typed.

## 0.35.12 (2026-12-23)

### Fixed

- Starting Notorious twice at the same moment after a crash could leave two copies running. One start now always hands over to the other.

## 0.35.11 (2026-12-23)

### Fixed

- When a provider refuses the key you typed, the chat now says that the provider did not accept the key and that you can replace it in Settings, Agents, instead of saying the key is gone. The message box says why it is off, in place of "Choose a model to start" when a model is already chosen.

### Changed

- The website says what Notorious is in the words people search for, has a blog feed and a dated blog list that builds itself from each post, and describes itself to search engines with structured data and dates in its sitemap.

## 0.35.10 (2026-12-23)

### Fixed

- Editing a note that has a line it cannot answer, such as a currency conversion without rates, no longer cuts off every answer on the right or adds a scrollbar under the last line. The message now sits on its own row under that line, as it does when you read the note.

## 0.35.9 (2026-12-23)

### Fixed

- An agent can no longer accept work, its own or another agent's, whatever its key reaches. Accepting is for people: the tool is no longer offered to agents, a call to it is refused with the reason, and an agent can still discard its own thread.

## 0.35.8 (2026-12-23)

### Fixed

- While you edit a note in a narrow window, its formatting bar no longer slides under the board name or the comments button. Every control on the bar can be reached and clicked.

## 0.35.7 (2026-12-23)

### Fixed

- Opening Notorious after it was ended without a clean exit (a crash, a forced end, a power loss) no longer waits several seconds before the window shows.

### Changed

- A new version now reaches Windows and Linux as soon as their builds are done, without waiting for a Mac build machine. The macOS downloads are added to the release when they are built, and the release notes say they follow until they are all there.

## 0.35.6 (2026-12-22)

### Fixed

- If Notorious closed unexpectedly before you had a vault, the notice no longer sits over "Open an existing vault" and "Get started", and it no longer says your work was saved when there was none yet.

## 0.35.5 (2026-12-22)

### Fixed

- An agent can now find an existing project: `board_list` also lists the projects the key reaches with their ids and the boards in each, so a board can be made in a project that is already there instead of in a new one. A key limited to some boards is told only of the projects that hold them.
- The slash menu no longer closes when text is put into a sticky the instant its edit opens. The edit's late caret placement now leaves the caret where that text put it.

## 0.35.4 (2026-12-22)

### Fixed

- An edit made after a full disk or a crash cut a save short is no longer lost when the app is stopped again before its next save.
- Setting the computer's clock back no longer stops a board's changes from reaching the screen, or keeps an agent's hold on a block, for as long as the clock was set back.
- A save that a network folder kept but reported as failed no longer leaves the board unsaved until the app restarts.
- Prose with numbers, quotation marks or a web address is drawn as plain text, not as a calculation. Real calculations are unchanged.
- Pasting text onto a sticky you just placed puts the text in that sticky, as one step to undo.
- The first paste after a new board opens goes onto the board and no longer renames it.
- Discard puts back the tags, layers and front to back order an agent changed, with flips, folds and frame options, and the tags and layers it created or renamed. Your own edits made in between stay.
- Web and email links open in your browser or mail program, and so does Download in the update message. Neither worked in the installed app on any system. A link that cannot be opened offers its address to copy.
- The built in chat's last conversation on a board comes back after a reload or a restart, and New chat starts a fresh one.
- The shading on a note's changed lines goes away after four seconds. It stayed for good once a calculation's answer arrived, and it no longer marks lines you typed yourself.
- In a narrow window the navigation keeps the keyboard while it is open over the board, and Escape closes it. On Home, Tab reaches every board card.
- A chat reply that the model's length limit cut short says so, with a Continue button.
- Messages about a failed save show the home folder as `~` and no longer the account's name.
- The macOS app states the lowest system it runs on, macOS 12, read from its own programs.

### Changed

- The dialog an agent causes by asking for access says what it can read and change, that your answer lasts for one connection, and how to revoke it.
- An agent can place up to 64 pictures or files in one call, not eight, and is told the limit when it asks for more.
- The chat's model menu says how many models a provider lists.
- The Linux packages state what they need, and name the missing package when WebKitGTK or GTK is absent.

### For developers

- The agent endpoint answers a refused key with a standard challenge, and a request that names no session with 400.
- A script in Code Mode is told the real reason when it asks for an undo, a lock or a write it may not make.
- The guide to connecting other agents opens with a one minute Claude Code setup and says how far each program was tested.

## 0.35.3 (2026-12-22)

### Added

- Downloads for macOS and Linux. Each release has a setup and a zip for Windows, a `.deb`, an AppImage and an archive for Linux, and a disk image and a zip for macOS on Apple silicon and on Intel, each with a SHA-256 file.
- An installer beside every archive: a per person setup for Windows, a disk image for each Mac architecture, and a .deb and an AppImage for Linux.
- A project website with the product video, a download page with the checksum and the SmartScreen steps, a blog and a privacy page, in the app's light and dark themes.
- A Code of Conduct, bug report and feature request forms, and a project status page that says what works, what is held back and what is not yet proven.

### Changed

- The README opens with the demo board, a short paragraph and four short feature blocks, and keeps the architecture and build steps under "For developers".
- Command and parameter descriptions, the export dialog and the generated references describe what Notorious does in their own words and no longer name other products.
- The Windows setup shows the Notorious clover and app icon in its wizard, and Apps and features links to the project page, its issues and its releases.
- The launch FAQ says what leaves the machine: the update check, on by default and off in Settings, and exchange rates and link previews, both off until turned on.

### Fixed

- Board, Export as, Markdown opens the export dialog on Markdown, and JSON Canvas on JSON Canvas. Both rows used to open it on JSON Canvas. With nothing selected they export the whole board.
- The chat's model menu lists the provider's models when the chat is open on a board. It showed "This provider lists no models" there, although it worked on Home.
- Choosing a model in the chat's model menu changes the model chip, and the next turn runs on that model. Marking a model as a favorite and refreshing a provider's list had the same gap.
- The Show button of a turn in the agent chat selects, frames and rings the blocks the turn changed or made. A turn with no blocks to show says so in the board's status line.
- After the chat's Undo of a turn on a board, the turn row says the board is as it was before the turn and offers Redo.
- Choosing Ollama or any OpenAI-compatible service in Settings, Agents, Add model no longer drops the page into its error screen. The Add agent form shows its two switches with their words, and Settings, Labs lists only what the alpha ships.
- The board's Undo in the tool rail is the person's own and never takes an agent's turn, which the Undo on the turn's summary row takes.
