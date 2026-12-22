# Kit index (generated, do not edit)

Made by `deno task devloop:kit-index` from `packages/ui/tokens/tokens.json` and the kit bundle.
Use it to answer "same as X" and "which token" without searching the kit's CSS. A name below is
a CSS variable: write `var(--name)`.

## Colors: name, light | dark value, meaning
--background #eeedeb | #0a0a0b: App ground
--foreground #0a0a0a | #f4f4f1: Primary text and icons on background, card,...
--card #ffffff | #151517: Lifted panels (board, inspector, content),...
--card-foreground #0a0a0a | #f4f4f1: Text on card
--popover #ffffff | #1a1a1d: Menus, tooltips that are not inverted, select...
--popover-foreground #0a0a0a | #f4f4f1: Text on popover
--tooltip #0a0a0a | #2e2e33: The tooltip bubble's fill, inverted against the...
--tooltip-foreground #ffffff | #f4f4f1: Text on tooltip
--tooltip-inset #4c4b44 | #45454c: The fill of a key cap inside a tooltip
--primary #0a0a0a | #f4f4f1: The one solid action per view (ink pill),...
--primary-foreground #ffffff | #0a0a0b: Text and icons on primary fills (17:1 in both...
--secondary #f4f3f1 | #1f1f22: Secondary button fill
--secondary-foreground #0a0a0a | #f4f4f1: Text on secondary
--secondary-hover #e6e4e0 | #2a2a2f: Hover fill for the secondary button, inside a...
--muted #f4f3f1 | #1d1d20: Quiet fills inside a card
--skeleton #ececea | #27272b: The fill of every skeleton shape
--skeleton-shimmer rgba(255, 255, 255, 0.6) | rgba(255, 255, 255, 0.06): The band that sweeps across a skeleton while it...
--embed-ground #1b1b1f | #0e0e0f: The dark a video link card's still is drawn in...
--embed-play rgba(255, 255, 255, 0.92): The play disc over a video link card's still
--embed-foreground #ffffff: The ink on a video link card's still
--embed-scrim rgba(0, 0, 0, 0.7): The shade at the foot of a video link card's...
--embed-curtain #000000: The black a video frame sits on until it...
--foreground-on-color #ffffff: The ink on a saturated person or stamp color
--muted-foreground #63615c | #a3a19c: Secondary text
--muted-foreground-more #46443f | #c4c2bd: Secondary and subtle text under More contrast...
--subtle-foreground #73716c | #8a8884: Tertiary text only
--accent #f1f0ed | #232327: Hover and active fill for ghost buttons, menu...
--accent-foreground #0a0a0a | #f4f4f1: Text on accent
--accent-on-ground #e0dfdb | #232327: Hover fill for anything that sits directly on...
--accent-pressed #e2e1dd | #2c2c31: Pressed fill for ghost buttons, menu rows, list...
--accent-on-ground-pressed #d5d4cf | #2c2c31: Pressed fill for controls on the app ground...
--destructive #c42b1c | #f06a5f: Destructive button fill and destructive menu...
--destructive-foreground #ffffff | #0a0a0b: Text on destructive fills (5.7:1 light, 6.5:1...
--border #e7e5e1 | #26262a: Hairlines
--border-strong #d3d0cb | #3a3a40: Hover borders, the close button ring, outlines...
--border-more #76726b | #7a7a82: Hairlines, inputs, dividers, a switch's off...
--border-strong-more #5f5b55 | #9a9aa2: Hover borders and outlines that must read on...
--block-header-edge #e7e5e1 | #3a3a40: The hairline around a block header and its...
--input #e2e0dc | #2f2f34: Input, select, textarea and outline-button...
--ring #3859ff | #6b84ff: Focus rings
--ring-more #005ea8 | #5cb8ff: Focus rings under More contrast (#2964)
--selection #3859ff | #6b84ff: The selection blue (the reference whiteboard's...
--selection-foreground #ffffff | #0a0a0b: Text and icons on a selection fill, such as the...
--selection-soft #e8ecfc | #1c2346: Selection fills
--selection-soft-pressed #d9dffc | #26305c: Pressed fill on a selected or current row and...
--selection-halo rgba(56, 89, 255, 0.14) | rgba(107, 132, 255, 0.22): The soft halo outside a focused field's edge...
--selection-handle #ffffff | #f4f4f1: The fill of a selection handle (the corner...
--selection-fill rgba(56, 89, 255, 0.08) | rgba(107, 132, 255, 0.12): The area of a marquee or a lasso, and a frame...
--selection-fill-strong rgba(56, 89, 255, 0.12) | rgba(107, 132, 255, 0.18): Blocks crossed by a marquee, and the frame...
--handle-shadow rgba(10, 10, 10, 0.24) | rgba(0, 0, 0, 0.5): The soft drop under a selection handle on the...
--sticky-wash rgba(255, 255, 255, 0.07): The light wash over the lower half of a...
--guide #e5383b | #ff6b6b: Alignment and spacing guides while a block...
--handle-stroke #8a8782 | #8a8884: The neutral edge of a selection handle (on a...
--chart-1 #ff5a36 | #ff6a47: First chart series (signal)
--chart-2 #2f6fd6 | #8db8f5: Second chart series
--chart-3 #1e7a45 | #7fd89a: Third chart series
--chart-4 #b07a00 | #f2c46b: Fourth chart series
--chart-5 #5b3cc4 | #c3b1ff: Fifth chart series
--sidebar #eeedeb | #0a0a0b: Sidebar ground
--sidebar-foreground #0a0a0a | #f4f4f1: Sidebar item text
--sidebar-primary #0a0a0a | #f4f4f1: Sidebar primary action
--sidebar-primary-foreground #ffffff | #0a0a0b: Text on sidebar-primary
--sidebar-accent #e3e2df | #1f1f22: The current item on the app ground
--sidebar-accent-foreground #0a0a0a | #f4f4f1: Text on sidebar-accent
--sidebar-border #e7e5e1 | #26262a: Sidebar dividers
--sidebar-ring #3859ff | #6b84ff: Sidebar focus ring
--caption-close #c42b1c: Fill of the Windows close caption button on...
--caption-close-pressed #b02719: Fill of the Windows close caption button while...
--caption-close-foreground #ffffff: The close glyph on caption-close (5.66:1), in...
--titlebar-inactive-foreground #807e79 | #706f6b: Every label, icon and caption glyph in the...
--canvas #fbfbfa | #111113: The board's surface inside its lifted panel
--canvas-dot #d4d3cf | #2b2b30: Dot grid on canvas, 1.5 px dots at about 1.3 to...
--canvas-frame #f3f2ef | #18181b: Fill of a frame region on the canvas (a group...
--canvas-floating #f6f6f4 | #0e0e10: The board's surface in the floating chrome...
--canvas-grid #e9e9e6 | #1c1c20: The lines of the board's line grid (BoardView...
--palette-white #ffffff | #d9d9dc: White in the board palette (StylePopover,...
--palette-gray-light #e6e6e6 | #9a9aa0: Light gray in the board palette (StylePopover,...
--palette-gray #808080 | #6b6b70: Gray in the board palette (StylePopover, swatch...
--palette-black #1a1a1a | #3a3a3f: Black in the board palette (StylePopover,...
--palette-yellow-light #fff9b1 | #6b6420: Light yellow in the board palette...
--palette-yellow #f5d128 | #c9a817: Yellow in the board palette (StylePopover,...
--palette-orange-light #ffd7a8 | #7a4f1c: Light orange in the board palette...
--palette-orange #ff9d48 | #d97b2b: Orange in the board palette (StylePopover,...
--palette-red-light #ffc6c6 | #7a2e2e: Light red in the board palette (StylePopover,...
--palette-red #f24726 | #d9442b: Red in the board palette (StylePopover, swatch...
--palette-pink-light #ffcee0 | #7a3550: Light pink in the board palette (StylePopover,...
--palette-pink #da0063 | #e0457f: Pink in the board palette (StylePopover, swatch...
--palette-violet-light #e5d1ff | #4f3a7a: Light violet in the board palette...
--palette-violet #9510ac | #b14bd0: Violet in the board palette (StylePopover,...
--palette-blue-light #c6dcff | #2e4a7a: Light blue in the board palette (StylePopover,...
--palette-blue #414bb2 | #6c76e0: Blue in the board palette (StylePopover, swatch...
--palette-cyan-light #c2eff7 | #1f5c66: Light cyan in the board palette (StylePopover,...
--palette-cyan #12cdd4 | #17a8ae: Cyan in the board palette (StylePopover, swatch...
--palette-teal-light #c5f2e2 | #1f5e4c: Light teal in the board palette (StylePopover,...
--palette-teal #0ca789 | #14a386: Teal in the board palette (StylePopover, swatch...
--palette-green-light #d5f692 | #4d6620: Light green in the board palette (StylePopover,...
--palette-green #8fd14f | #74b33c: Green in the board palette (StylePopover,...
--palette-brown-light #e8d5c4 | #5e4634: Light brown in the board palette (StylePopover,...
--palette-brown #a0663c | #b07a50: Brown in the board palette (StylePopover,...
--thread-1-fill #414bb2 | #6c76e0: Thread color 1, fill
--thread-1-ink #ffffff | #111113: Thread color 1, ink
--thread-1-ring #414bb2 | #6c76e0: Thread color 1, ring
--thread-2-fill #ff9d48 | #d97b2b: Thread color 2, fill
--thread-2-ink #1a1a1a | #111113: Thread color 2, ink
--thread-2-ring #d0803a | #d97b2b: Thread color 2, ring
--thread-3-fill #8fd14f | #74b33c: Thread color 3, fill
--thread-3-ink #1a1a1a | #111113: Thread color 3, ink
--thread-3-ring #6c9d3b | #74b33c: Thread color 3, ring
--thread-4-fill #9510ac | #aa48c8: Thread color 4, fill
--thread-4-ink #ffffff: Thread color 4, ink
--thread-4-ring #9510ac | #aa48c8: Thread color 4, ring
--thread-5-fill #0ca789 | #14a386: Thread color 5, fill
--thread-5-ink #1a1a1a | #111113: Thread color 5, ink
--thread-5-ring #0ca789 | #14a386: Thread color 5, ring
--thread-6-fill #da0063 | #e0457f: Thread color 6, fill
--thread-6-ink #ffffff | #111113: Thread color 6, ink
--thread-6-ring #da0063 | #e0457f: Thread color 6, ring
--connector #c9c6c0 | #45454c: Connector lines between canvas items
--signal #ff5a36 | #ff6a47: The brand and agent color
--signal-foreground #0a0a0a | #0a0a0b: Text and icons on a signal fill (6.4:1)
--signal-soft #ffede7 | #2e1610: Tinted ground behind the board agent's changes...
--result #2f7a1f | #86d96b: Solve results and Totals
--result-soft #eaf6e4 | #14260f: Tinted ground behind result text
--glass rgba(255, 255, 255, 0.89) | rgba(26, 26, 29, 0.86): Kept for one sync as an alias of...
--glass-strong rgba(255, 255, 255, 0.89) | rgba(26, 26, 29, 0.86): Kept for one sync as an alias of...
--material-float-fill rgba(255, 255, 255, 0.89) | rgba(26, 26, 29, 0.86): The fill of every floating chrome surface
--glass-border rgba(10, 10, 10, 0.08) | rgba(255, 255, 255, 0.09): Edge of any glass surface
--glass-highlight rgba(255, 255, 255, 0.9) | rgba(255, 255, 255, 0.06): One-pixel inner top highlight on glass, so it...
--scrim rgba(20, 19, 17, 0.24) | rgba(0, 0, 0, 0.5): Behind the command palette and dialogs
--scrim-dialog rgba(0, 0, 0, 0.4): Behind a dialog and a sheet, with no blur
--tone-signal-bg #ffede7 | #2e1610: Badge ground, signal tone
--tone-signal-border #ffc4b3 | #5c2a1d: Badge and sticky edge
--tone-signal-fg #c2361a | #ff8a6e: Icon and text on tone-signal-bg (4.8:1 light,...
--tone-amber-bg #fef5d6 | #2a2210: Badge and sticky ground, amber tone
--tone-amber-border #f6dd8e | #574416: Badge and sticky edge
--tone-amber-fg #8a5a00 | #f2c46b: Icon and text on tone-amber-bg (5.4:1 light,...
--tone-green-bg #e4f6ea | #12261a: Badge and sticky ground, green tone
--tone-green-border #a9ddb9 | #24502f: Badge and sticky edge
--tone-green-fg #1e7a45 | #7fd89a: Icon and text on tone-green-bg (4.8:1 light,...
--tone-blue-bg #e6f0fd | #111f33: Badge and sticky ground, blue tone
--tone-blue-border #a9c8f5 | #24426b: Badge and sticky edge
--tone-blue-fg #1a469d | #b7d4f9: Icon and text on tone-blue-bg (7.6:1 light,...
--tone-violet-bg #efeafd | #1d1830: Badge and sticky ground, violet tone
--tone-violet-border #c9b8f6 | #3d3366: Badge and sticky edge
--tone-violet-fg #5b3cc4 | #c3b1ff: Icon and text on tone-violet-bg (6.2:1 light,...
--tone-pink-bg #fde8f1 | #2c1220: Badge and sticky ground, pink tone
--tone-pink-border #f4b4cf | #5a2442: Badge and sticky edge
--tone-pink-fg #b4235e | #f59ac1: Icon and text on tone-pink-bg (5.4:1 light,...
--tone-red-bg #fde8e6 | #2e1311: Badge ground, red tone (errors, removals)
--tone-red-border #f5b5ae | #5e2621: Badge and sticky edge
--tone-red-fg #b42318 | #ff8f84: Icon and text on tone-red-bg (5.6:1 light,...
--tone-neutral-bg #f1f0ee | #1f1f22: Badge ground, neutral tone
--tone-neutral-border #dddbd7 | #34343a: Badge and sticky edge
--tone-neutral-fg #4a4844 | #c9c7c2: Icon and text on tone-neutral-bg (8.0:1 light,...
--assistant #c2361a | #ff8a6e: The board agent's color
--assistant-soft #ffede7 | #2e1610: The board agent's fill
--assistant-border #ffc4b3 | #5c2a1d: The board agent's edge
--success #1e7a45 | #7fd89a: Success text and icons
--success-soft #e4f6ea | #12261a: Success ground
--warning #8a5a00 | #f2c46b: Warning text and icons
--warning-soft #fef5d6 | #2a2210: Warning ground
--find-match #8a5a00 | #f2c46b: The outline of a block that matches the find...
--text-selection rgba(56, 89, 255, 0.24) | rgba(107, 132, 255, 0.4): Selected text on the board (::selection in...
--danger #b42318 | #ff8f84: Error text and icons, and Solve error lines
--danger-soft #fde8e6 | #2e1311: Error ground
--info #1a469d | #b7d4f9: Informational text and icons
--info-soft #e6f0fd | #111f33: Informational ground (the notice strip)
--hl-number #0a0a0a | #f4f4f1: Solve syntax
--hl-unit #0b7a75 | #5ee0d6: Solve syntax
--hl-keyword #6d3fd6 | #c3b1ff: Solve syntax
--hl-operator #6b6b66 | #8e8e89: Solve syntax
--hl-variable #9a5b00 | #f2c46b: Solve syntax
--hl-string #a0337f | #f29bd0: Solve syntax
--hl-function #1f5fbf | #8db8f5: Solve syntax
--hl-label #5a5a55 | #a8a8a3: Solve syntax
--hl-comment #63615c | #a3a19c: Solve syntax
--hl-error #b42318 | #ff8f84: Solve syntax
--logo-accent #ff5a36: The logo's accent (#FF5A36)
--logo-ink #0a0a0a: The logo's ink (#0A0A0A)
--logo-white #ffffff: The logo's white (#FFFFFF)
--logo-paper #fafaf9: The light ground the logo is shown on in brand...
--logo-night #0e0e0e: The dark ground the logo is shown on in brand...
--logo-auto #0a0a0a | #ffffff: The logo's neutral color for the current theme

## Measures: name=value
spacing: space-unit=4px space-0-5=2px space-1=4px space-1-5=6px space-2=8px space-2-5=10px space-3=12px space-4=16px space-5=20px space-6=24px space-8=32px space-10=40px space-12=48px space-16=64px panel-padding=24px section-padding=24px field-gap=20px card-padding=16px card-padding-board=16px link-title-size=18px link-name-size=15px link-label-size=14px card-padding-x=20px row-padding-x=12px leading-gap=12px page-padding=40px region-gap=40px chrome-inset=8px chrome-gap=8px island-padding=4px flyout-padding=12px menu-padding=6px sticky-padding=24px dialog-padding=40px dialog-padding-top=32px dialog-close-inset=24px
radius: radius-xs=4px radius-sm=6px radius-md=8px card-radius-board=14px radius-lg=10px radius-xl=14px radius-2xl=18px radius-island=16px radius-island-item=12px radius-menu=20px radius-menu-row=12px radius-composer=20px radius-square=0px radius-panel-large=24px radius-sticky=0px radius-dialog=16px radius-full=9999px
size: control-sm=32px control-md=36px control-lg=40px control-xl=48px island-size=48px island-control=40px flyout-row=40px flyout-width=240px media-panel-size=480px tile-compact-width=44px tile-compact-height=46px flyout-tiles-width=184px menu-row=32px control-padding-x-sm=12px control-padding-x-md=16px control-padding-x-lg=20px field-padding-x=12px hit-target-min=24px hit-target-touch=40px kbd-height=20px topbar-height=40px navigation-panel-width=264px dock-min-window=800px zoom-card-width=238px titlebar-inset-start=80px titlebar-inset-end=138px titlebar-min-drag=48px switcher-max-width=480px switcher-popover-width=400px tab-min-width=128px tab-max-width=200px bp-tab-close-slot=160px caption-button-width=46px caption-glyph=10px bp-titlebar-compact=672px bp-topbar-full=1328px sidebar-width=280px sidebar-width-collapsed=56px bp-sidebar-full=1024px inspector-width=400px panel-width-wide=480px inspector-width-max=560px dialog-width-sm=400px dialog-width-md=520px dialog-width-lg=600px launcher-width=880px launcher-height=600px prompt-box-width=560px find-bar-width=400px field-popover-width=360px shortcuts-sheet-height=280px shortcut-column-width=360px ask-bar-width=520px chat-panel-width=536px chat-panel-max-height=600px chat-header-height=72px menu-enter-travel=4px screen-min-width=480px comment-card-width=320px comment-card-max-height=360px composer-width=340px composer-height=48px comments-panel-width=360px tools-panel-width=450px find-count-width=72px toolbar-choice-max-width=200px page-column-width=760px minimap-width=176px bp-inspector-dock=1232px bp-narrow=760px note-width=320px start-card-width=160px measure-width=320px menu-width=280px popover-max-height=384px toast-width=384px palette-width=640px overlay-top=96px bp-palette-compact=480px bp-ask-bar-compact=240px icon-xs=14px icon-sm=16px icon-md=18px icon-lg=20px icon-xl=24px chip-sm=24px chip-md=28px chip-lg=36px swatch-sticky=50px swatch-lg=32px chip-xl=44px dot-gap=20px block-header-height=32px block-header-gap=8px block-header-padding-start=8px block-header-padding-end=4px block-header-title-max=200px block-header-hide-width=32px block-chip-height=20px comment-pin-size=28px handle-size=11px handle-size-hover=13px connection-dot-size=8px connection-dot-hover-size=20px connection-dot-offset=20px selection-offset-inset=0px selection-offset-outset=16px rotate-handle-size=20px find-ring-width=2px find-ring-width-current=3px find-ring-gap=2px peer-ring-gap=3px rotate-handle-offset=16px skeleton-bar=8px skeleton-line=20px skeleton-gap=8px
stroke: focus-ring-width=2px focus-ring-gap=2px focus-halo-width=3px selection-halo-width=4px stroke-hairline=1px stroke-emphasis=2px stroke-ring=4px underline-offset=3px
blur: blur-glass=18px material-float-blur=8px material-float-saturate=4 blur-scrim=6px blur-swap=4px
opacity: opacity-disabled=0.45 opacity-dimmed=0.5 opacity-caret-rest=0.35 opacity-secondary=0.7 highlighter-opacity=0.35 dim-unmatched=0.3
duration: duration-fast=120ms duration-swap=160ms duration-base=200ms duration-slow=300ms duration-entrance=260ms duration-stagger=50ms duration-breath=1300ms duration-flash=1000ms duration-inertia=325ms duration-tooltip-delay=357ms duration-tooltip-grace=300ms duration-settle=150ms duration-dialog=250ms duration-toast-hold=7000ms duration-banner-hold=4000ms duration-long-press=500ms duration-double-press=300ms duration-spin=1000ms duration-sweep=4000ms duration-loop=6000ms duration-drift=18000ms duration-flow=900ms duration-float=1800ms duration-roll=1200ms
z: z-canvas=0 z-local-raise=1 z-board-labels=5 z-float=10 z-panel=20 z-raised=30 z-popover=40 z-tooltip=45 z-overlay=50 z-toast=60 z-window-edge=2147483647
type: text-hero=56px/60px/500 text-section=32px/40px/500 text-card-title=24px/28px/500 text-display=36px/44px/700 text-title-lg=28px/36px/600 text-title=20px/28px/600 text-dialog-title=24px/32px/400 text-heading=16px/24px/600 text-body=15px/24px/400 text-body-medium=15px/20px/500 text-label=14px/20px/500 text-small=14px/20px/400 text-caption=13px/20px/400 text-group-label=13px/20px/500 text-mono=14px/24px/400 text-mono-medium=14px/24px/500 text-mono-small=12px/16px/500 text-figure=32px/40px/500

## Kit parts: part: property=token that the kit sets for it (a part's own states and themes)
art: a=tone-pink-border b=tone-violet-border broth=tone-amber-border c=tone-amber-border light=tone-amber-border moon=tone-amber-border sun=tone-amber-border
avatar: a-border=tone-blue-border/tone-green-border/tone-pink-border/tone-violet-border a-fg=tone-blue-fg/tone-green-fg/tone-pink-fg/tone-violet-fg b-border=tone-amber-border/tone-green-border/tone-pink-border b-fg=tone-amber-fg/tone-green-fg/tone-pink-fg edge=border/glass-border/nui-tone-border size=chip-md/chip-sm/control-lg/control-sm type=text-body-medium-size/text-label-size
badge: bg=assistant-soft/tone-amber-bg/tone-blue-bg/tone-green-bg/+5 border=assistant-border/border-strong/tone-amber-border/tone-blue-border/+6 fg=assistant/foreground/tone-amber-fg/tone-blue-fg/+6 h=chip-sm
banner: edge=assistant-border/border/tone-amber-border/tone-blue-border/+1 fill=assistant-soft/danger-soft/info-soft/muted/+1 tone=assistant/danger/info/muted-foreground/+1
bottom: reserve=nui-inset/nui-reserve
button: bg=accent/accent-on-ground/card/destructive/+9 border=border-strong/glass-border/input/selection fg=accent-foreground/destructive-foreground/foreground/muted-foreground/+5 gap=space-1-5/space-2 h=control-lg/control-md/control-sm/control-xl/+1 hover=accent/accent-on-ground px=control-padding-x-lg/control-padding-x-md/control-padding-x-sm
caption: fg=foreground/titlebar-inactive-foreground
change: marker=assistant/muted-foreground/subtle-foreground result=muted-foreground/result
connector: stroke=connector/selection width=stroke-emphasis
cursor: fill=signal ink=signal-foreground
dialog: tone=assistant/danger/info/muted-foreground/+1 width=dialog-width-md/dialog-width-sm
edit: fg=assistant
empty: measure=measure-width
end: inset=nui-inset
figure: size=text-figure-size/text-title-size
frame: edge=border/nui-edit-fg/selection fill=canvas-frame
idea: h=control-lg/control-md/control-sm line=text-body-line/text-body-medium-line/text-heading-line shadow=shadow-card
ink: color=foreground
inline: text-padding-inline=nui-item-px
input: h=control-lg/control-md/control-sm
item: bg=card/nui-tone-bg edge=border/nui-edit-fg/nui-tone-border/selection edge-hover=border-strong/nui-edit-fg px=space-4 radius=radius-2xl/radius-md/radius-xl
kbd: bg=card fg=destructive-foreground h=kbd-height
list: gap=space-1/space-2
lock: fg=assistant
logo: mark=logo-auto tile=logo-accent word=logo-auto
menu: icon=icon-md/icon-sm lead=chip-sm/icon-md/icon-sm mark=icon-sm/icon-xs max-h=popover-max-height pad=space-1-5 radius=radius-lg/radius-md row=control-md/control-sm
mind: across=space-8 between=space-3 line=stroke-emphasis
minimap: block=border-strong peer=tone-neutral-fg
note: font=font-mono line=text-mono-line
notice: bg=assistant-soft/danger-soft/info-soft/success-soft/+1 fg=assistant/danger/info/success/+1
palette: list-max-h=popover-max-height
panel: gap=nui-inset/space-2 width=inspector-width/panel-width-wide
progress: fill=destructive/primary h=space-1/space-2
property: value=foreground/result
rail: width=control-xl
section: chevron=foreground/muted-foreground
segmented: h=control-md/control-sm
select: h=control-lg/control-md/control-sm icon=icon-md/icon-sm lead=chip-sm/icon-md/icon-sm row=control-md/control-sm row-radius=radius-lg/radius-md
shape: fill=card line=foreground text=foreground
sheet: width=inspector-width-max
sidebar: fill=accent-on-ground/selection-soft/sidebar icon=muted-foreground/selection
slider: knob=nui-knob on=primary rest=border-strong track=space-1/stroke-emphasis
stack: ring=background/card/glass-strong size=chip-md/chip-sm/control-sm
swatch: size=swatch-lg
switch: inset=space-0-5
switcher: bg=accent-on-ground/card/sidebar-accent board=foreground/nui-title-bar-strong glyph=foreground/muted-foreground/nui-title-bar-muted list-width=switcher-popover-width project=muted-foreground/nui-title-bar-muted
tab: bg=accent-on-ground/card/sidebar-accent close=muted-foreground/nui-title-bar-muted fg=foreground/nui-title-bar-muted/nui-title-bar-strong fill=accent-on-ground/background/card/sidebar-accent
text: block-color=foreground
thumb: a=tone-amber-fg/tone-green-fg/tone-violet-fg a-soft=tone-amber-border/tone-green-border/tone-violet-border b=tone-blue-fg/tone-green-fg/tone-pink-fg b-soft=tone-blue-border/tone-green-border/tone-pink-border
title: bar-back-width=control-md bar-divider-gap=space-2/space-3 bar-fade-end=space-4 bar-fade-start=space-4 bar-gap=space-1/space-2 bar-glyph=nui-title-bar-mark bar-mark=foreground/titlebar-inactive-foreground bar-muted=muted-foreground/titlebar-inactive-foreground bar-strong=foreground/titlebar-inactive-foreground
tone: bg=tone-amber-bg/tone-neutral-bg border=tone-amber-border/tone-neutral-border fg=muted-foreground/tone-amber-fg/tone-neutral-fg
tool: radius=radius-sm size=control-lg/control-md/control-sm
toolbar: active-bg=primary-foreground/selection-soft active-fg=foreground/primary active-icon=primary/selection assistant-fg=assistant fg=foreground/primary-foreground gap=space-1 hover=accent inset=space-1 muted=muted-foreground rule=border/glass-border tool=control-lg/control-md/control-sm
top: reserve=nui-reserve

## Kit states: selector: property=token the kit paints in that state
.nui-activity-entry[data-clickable="true"]:hover: background=accent
.nui-activity-entry[data-clickable="true"][data-selected="true"]:hover: background=selection-soft
.nui-avatar-stack[data-interactive][data-variant="card"]:hover: background=accent
.nui-avatar-stack[data-interactive][data-variant="ground"]:hover: background=accent-on-ground
.nui-board-card[data-selected="true"]: border-color=selection
.nui-board-switcher-list__row-more[aria-expanded="true"]: background=accent color=foreground
.nui-board-switcher-list__row[data-current="true"]: background=selection-soft color=foreground
.nui-breadcrumb__link:hover: background=accent-on-ground color=foreground
.nui-breadcrumb__link[data-current="true"]: color=foreground
.nui-caption-buttons__button[aria-disabled="true"]:active: color=titlebar-inactive-foreground
.nui-caption-buttons__button[data-action="close"][data-pressed="true"]: color=caption-close-foreground
.nui-caption-buttons__button[data-pressed="true"]: background=sidebar-accent color=muted-foreground
.nui-card[data-selected="true"]: border-color=selection
.nui-checkbox__box:hover: border-color=muted-foreground
.nui-checkbox__box[data-state="indeterminate"]: background=primary border-color=primary
.nui-command-palette__item[data-active="true"]: background=selection-soft color=foreground
.nui-connector[data-active="true"]: stroke=selection
.nui-context-toolbar__field:hover: border-color=border-strong
.nui-context-toolbar__step:hover: background=accent
.nui-filter-chip__remove:hover: background=secondary-hover color=foreground
.nui-history-graph__row:hover: background=accent
.nui-icon-picker__cell:hover: background=accent
.nui-icon-picker__cell[data-state="checked"]:hover: background=selection-soft
.nui-input:hover: border-color=border-strong
.nui-input[data-disabled]:hover: border-color=input
.nui-item-state__connect[data-active="true"]: background=selection
.nui-item:hover: border-color=nui-item-edge-hover
.nui-link-card__link:hover: color=border-strong
.nui-list-row[data-interactive="true"]:hover: background=accent
.nui-list-row[data-interactive="true"][data-surface="ground"]:hover: background=accent-on-ground
.nui-list-row[data-surface="ground"][data-selected="true"]:hover: background=selection-soft
.nui-menu__radio[data-state="checked"]: border-color=selection
.nui-note-check[data-checked="true"]: background=selection border-color=selection color=primary-foreground
.nui-note-line[data-active="true"]: background=muted
.nui-option-card[data-selected="true"]: border-color=selection
.nui-page__title-button:hover: background=accent
.nui-prompt-box__switch[data-mode="note"]:hover: background=accent
.nui-radio-group__radio:hover: border-color=muted-foreground
.nui-radio-group__radio[data-state="checked"]: background=primary-foreground border-color=primary
.nui-segmented-control__item:hover: color=foreground
.nui-segmented-control__item[data-variant="nav"]:hover: background=accent-on-ground
.nui-segmented-control__item[data-variant="nav"][data-state="active"]: background=sidebar-accent color=foreground
.nui-segmented-control__item[data-variant="pill"][data-state="active"]: background=card color=foreground
.nui-select:disabled:hover: border-color=input
.nui-select:hover: border-color=border-strong
.nui-select[data-state="open"]: border-color=ring
.nui-select__option[data-disabled]:hover: color=popover-foreground
.nui-select__option[data-state="checked"]:focus-visible: background=selection-soft color=foreground
.nui-select__option[data-state="checked"][data-disabled]:hover: background=selection-soft color=foreground
.nui-sidebar-item:hover: background=accent-on-ground
.nui-sidebar-item[data-editing="true"]:hover: background=card
.nui-sidebar-item[data-menu="true"][data-reveal="hover"]:hover: fill=accent-on-ground
.nui-sidebar-item[data-menu="true"][data-reveal="hover"][data-state="active"]: fill=selection-soft
.nui-sidebar-item[data-state="active"]: background=selection-soft color=foreground
.nui-step-dots__dot[data-state="current"]: background=foreground
.nui-step-dots__dot[data-state="done"]: background=muted-foreground
.nui-style-popover__add:hover: background=accent color=foreground
.nui-style-popover__line:hover: background=secondary
.nui-style-popover__line[data-state="on"]: background=accent color=selection
.nui-switch[data-state="checked"]: background=primary
.nui-switch__thumb[data-state="unchecked"]: background=card
.nui-tabs__tab:hover: color=foreground
.nui-tabs__tab[data-state="active"]: color=foreground
.nui-tabs__tab[data-variant="pill"][data-state="active"]: background=card
.nui-text-check[data-checked="true"]: background=selection border-color=selection
.nui-textarea:disabled:hover: border-color=input
.nui-textarea:hover: border-color=border-strong
.nui-title-bar__tab-close:hover: background=border-strong color=foreground
.nui-title-bar__tab[data-state="active"]: fill=sidebar-accent
.nui-tone-picker__swatch:hover: border-color=nui-tone-fg
.nui-tone-picker__swatch[data-tone="none"]:hover: border-color=muted-foreground
.nui-tool-flyout__row:hover: background=accent
.nui-tool-flyout__row[data-current="true"]: background=selection-soft color=selection
.nui-tool-flyout__swatch-cell:hover: background=accent
.nui-tool-flyout__swatch-cell[data-current="true"]: background=selection-soft
.nui-toolbar-button[data-tone="assistant"][data-state="active"]: background=signal color=signal-foreground
