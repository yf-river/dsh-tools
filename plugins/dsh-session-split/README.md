# @yf-river/dsh-session-split

Remembers each Session's reading position and splits the centre column into panes.

## What it fixes

The shipped Client keeps a Session's reading position in memory only, so a page
reload always returns to the bottom. Worse, anything within 24px of the bottom is
stored as "follow the tail" rather than as a position, so a reader who scrolled
up a few pixels comes back to the *current* bottom — and content that arrived
while they were away pushes the view further down than where they left it.

This plugin records a content-anchored position per Session in `localStorage` and
re-asserts it when the transcript mounts:

- A position is taken **on the reader's gesture**, not on a timer, so a wheel
  movement followed immediately by a Session click is still captured.
- Dragging the scrollbar raises no wheel event, so a scroll above the floor is
  also adopted as a gesture. A landing at the floor is not: that is where the
  Client's own tail-following puts the view, and recording it would erase the
  position being restored.
- Nothing is recorded until the reader has moved the window, so the Client's own
  tail-following, fold animations, and restore frames never become remembered
  positions.
- A reader who stops at the bottom deliberately still gets tail-following: that
  is what they asked for.

### One position the Client keeps for itself

Within about 50px of the very top of a transcript, the Client re-lands the view
on mount by reclaiming the room it reserves below the content. That moves the
scroll offset by a fixed amount whatever was saved, and it does so with this
plugin's record deleted, so the plugin does not correct it: the Client owns that
viewport, and re-asserting against it produces an endless exchange in which the
Client always writes last. Everywhere else a restored position lands exactly.

## Panes, like a terminal multiplexer

The centre column splits into panes. Two ways to open one:

- Drag a Session row onto a pane. Which way the pointer leans from that pane's
  centre — horizontally or vertically — decides the axis, and the direction
  decides the side, so a drop near the top edge splits above, near the bottom
  edge below, and beside splits sideways. While the pointer is over a valid
  target the region the new pane will occupy is tinted and outlined, and a card
  names the Session being carried, so the arrangement is visible before the drop.
- Press `+` in a pane's header. A searchable list of Sessions opens; choosing one
  splits that pane to the right.

A drop addresses the pane under the pointer, not the board: with several panes
open, splitting the whole board would rearrange a layout the reader had already
arranged. Any pane can be split on any of its four sides, so a layout can be two
columns, two rows, or a mix — the model is a tree, not a row of columns.

## Workspaces

The multi-desktop view is a place the reader goes to, not a mode the plugin
imposes. It has its own row in the sidebar footer: click it to enter, click it
again to leave. Until then a sidebar click keeps opening one Session exactly as it
always did, so nothing about ordinary reading changes.

Entering shows an empty desktop with a line saying how to fill it. The first
Session dragged in becomes its first pane, and from then on dragging opens panes
beside each other. Every arrangement is remembered, so leaving and coming back —
or a reload — finds it again; a reload lands on the plain Conversation by design,
and the arrangements are waiting when the view is opened again.

Each arrangement is a workspace, and the strip across the top of the board
switches between them — the same idea as several desktops. A workspace keeps its
own panes, seams and shares, so a reader who works in two places at once returns
to either arrangement whole, instead of rebuilding it.

The strip names each workspace: double-click a tab to rename it, press `+` to add
an empty one, and middle-click to discard one. Eight are kept. An empty workspace
is dropped before a live one, oldest first, so a workspace holding panes is never
evicted — it is unfinished work, not a discarded arrangement.

Clicking a Session in the sidebar while the view is open shows it in the pane the
reader last touched, keeping every seam where it was. An outline marks that pane,
so the target of the next click is visible rather than guessed. Dragging still
means "open another pane": one gesture navigates, the other arranges.

An empty workspace says how to fill it rather than showing a blank column, and the
board stays visible while the view is open, so the way back to the other desktops
is never hidden behind the arrangement that is currently empty.

Drag the divider between two panes to change their share; double-click it to
return to an even split. The divider is a keyboard stop as well: arrow keys move
it 5%, Shift with an arrow moves it 1%, and Enter evens the split. The gesture is
tracked on the window, so a fast drag keeps working after the pointer leaves the
one-pixel element.

A pane never becomes narrower than 320px, or 12% of its split, whichever is more
generous — a share alone would allow a column six characters wide, where every
line wraps into a stack of single words. Shares are re-clamped when the board
changes size, so a layout arranged on a wide window stays readable on a narrow
one.

A split that would leave either side below that width is refused rather than
squeezed, and the drop target says so. Splitting a 580px pane sideways would give
two 290px columns, which is worse than not splitting: the reader can close a pane
or grow this one first. Dropping on a pane with room still splits it, in whichever
direction has room.

The first split keeps the Session the reader is looking at. Opening a pane used to
replace that Session with the dragged one, which reads as the conversation
vanishing; the pane being read stays put and the new one opens beside it.

The drag stays at frame rate on long transcripts. Changing a flex share re-flows
everything inside both panes, which measures about 220ms per frame with two
thousand-node transcripts — the divider visibly lags behind the pointer. Both
cells therefore leave the flow at the size they had when the gesture began, and
the drag moves an edge only (about 17ms per frame, measured); the content is laid
out again once, on release.

Leaving the flow means three boxes have to be placed explicitly, and getting any
of them wrong is visible immediately: a cell with one edge set shrinks to its
content and the trailing pane becomes a sliver, and the divider — which was an
in-flow sibling — collapses to the start of its group unless it is pinned to the
seam. Both are asserted per frame, not only after the drop, by the acceptance
script; checking the settled layout alone passes while the gesture is broken.

Closing a pane gives its space to its sibling: a split with one child left
collapses into that child, so nothing is left empty. Closing the last pane returns
the centre column to the single Conversation.

Dropping a Session onto a pane that already shows it is refused, and so is
dragging the Session the centre column shows while no split is open. Both would
be a second viewport onto one transcript, which is not what a drop is asking for.
The drop target says why instead of accepting silently.

The workspaces are stored per browser under `dsh-session-split:workspaces:v1`, so
the whole set comes back after a reload or a restart, including which one was
active and each divider's position. A layout saved under the older single-tree key
is read once and adopted as the first workspace, so an existing arrangement
survives the upgrade.

A pane is dropped only when the Session behind it is provably gone. The sidebar
list cannot prove that on its own: it is one page of summaries, so a readable
Session that simply fell outside the loaded page looks absent, and pruning against
it erased panes the reader had just opened. Pruning therefore waits for the list to
settle, and then drops a pane only on a definite answer that the Session no longer
exists — an unanswerable probe keeps the pane.

A pane is labelled from the same summary page, so a Session outside it has no title
yet. Rather than showing a placeholder that never resolves, the pane remembers the
first real title it sees and otherwise shows a short handle taken from the Session
id, which identifies the pane and cannot be mistaken for a title.

## Sealed volumes

Sealing a Session retires the old volume and publishes a new one whose header
points at it through `parentSession`. The old volume is still listed (archived and
date-stamped), so a pane holding it would otherwise stay on a log that no longer
grows. When the Session list or the Workspace archive set changes, every pane
whose Session is a retired volume is redirected to its newest live successor, and
the layout is persisted. A subagent or an ordinary fork is left alone: only an
archived or seal-date-stamped ancestor counts as a retired volume. If the
successor is already shown in the same workspace, the pane keeps the old volume so
one transcript is never displayed twice.

## Design Studio in a browser tab

Every pane header carries a link that opens Design Studio for that Session's id as
a full page in a new browser tab, at `/dsh-design-studio/app?session=<id>` on the
same DSH origin. The link opens with `target="_blank"` and
`rel="noopener noreferrer"`; the multi-desktop view itself stays open in the
original tab. Sealed volumes are redirected before the link is followed, so a pane
that has moved to the new volume opens that volume's Design Studio.

The panes live in the centre column, not in the right bar. The right bar is a
single column pinned to the far edge, so a drop there could only ever open
rightwards; owning the centre column is what allows a pane on any side.

## Position in the profile

Client-only. The Browser half does all of the work; the Host half exists because a
Client bundle is discovered by scanning the Host Loader's entries.

```yaml
- insert:
    - id: session-split
      name: '@yf-river/dsh-session-split'
```

## Configuration

None. The reading-position record is per browser profile and capped at 300
Sessions, oldest dropped first.

## Tests

`acceptance-8081.mjs` drives a real browser against a running instance and
asserts the behaviours above, including the two that are easy to regress: a
click inside a pane must not leave the desktops, and a Session never opened in
this page must still fill its pane once dropped.

```sh
URL='http://127.0.0.1:8081/?token=...' node acceptance-8081.mjs
```

It reads `PLAYWRIGHT_PATH` and `PLAYWRIGHT_CHROMIUM` for the module and browser
locations, so another machine can point them at its own install. The run needs a
clean `dsh-session-split:workspaces:v1` key; the script clears it itself.

Structure alone does not prove a pane is readable. The cases measure laid-out
geometry rather than the presence of nodes, because a transcript can exist in the
DOM at zero height — the pane then looks empty while every structural check passes.

## Notes

- `localStorage` being unavailable (private window, blocked origin) costs the
  remembered positions, never the Session.
- Positions are stored under `dsh-session-split:scroll:v1`; clearing that key
  forgets every position.
