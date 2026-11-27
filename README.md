# TDS Maze Co-Pilot

A single-file, zero-setup browser tactical HUD and route optimizer for the **IIT Madras BS in Data Science — Tools in Data Science (TDS) Maze Game** (`tds-network-games.sanand.workers.dev/maze/`).

Built directly on the maze client's public `window.maze` interface (`S`, `cmd`, `tileToClient`), it adds a live canvas overlay, 5-layer trap-proof pathfinding, interruptible Auto-Explore, automatic trap warning notes for teammates, ROI task ranking, 1-click task/result copying, and team map sharing—while keeping all Google step-up auth actions strictly manual.

## Key Features

- **5-Layer Trap-Proof Routing:** Hard-blocks confirmed `!` traps, imported team traps, and classmate trap-warning notes (rendered as orange dashed rings), and walks straight corner-to-corner segments whenever a hazard is nearby so server pathfinding cannot tie-break into a trap.
- **Meeting-Room Guard:** Flags meeting-style rooms (meeting, conference, boardroom, huddle, standup, sync, briefing) with a red `⚠ MEETING` overlay and skips them during **Auto-Explore** (toggleable via **Avoid meeting rms**).
- **Resilient Auto-Explore & Auto-Resume Navigation:** Explores fog in 5-step safe hops to re-check newly revealed room names and notes. If a hidden trap, freeze, or revolving door interrupts **Auto-Explore** or any **Go** button, the script automatically notes the trap, waits out the freeze, recomputes a detour, and finishes reaching the target.
- **Automatic Trap Warning Notes:** Posts a warning note (`⚠ MEETING TRAP here (-1 min)! Avoid this square.` or revolving-door warning) once whenever you trigger a hidden trap so classmates—and their Co-Pilots—avoid it too.
- **Smart Task Ranking:** Lists all reachable open `?` tasks sorted by walking distance, marks, and `✓N` student solve count, automatically skipping `solved`, `pending` ("Marked later"), `failed`, and un-retryable `locked` tasks.
- **1-Click Task & Signed Result Copy:** Copies the active `?` task prompt/hints cleanly for your solver, and fetches + copies your signed exam receipt directly in one click with checkpoint reminders at 30m, 15m, 5m, and 2m left.
- **Team Map Sharing:** Export your discovered layout (walls, tasks, gifts, traps, doors) as JSON, or import a teammate's JSON to overlay their `?` tasks and `!` traps directly through your fog of war.
- **Quick Bag Shortcuts:** Surfaces one-click purple buttons in the HUD whenever you hold extra-time (`+Nm`), `bonus` task, or `skip` (while frozen in a meeting trap) perks.

## Quick Start

### Option 1: DevTools Console (No Extension Needed)

1. Open your exam page, click **Open the maze**, and enter a maze world.
2. Press **`F12`** (or right-click → **Inspect**) and open the **Console** tab.
3. If Chrome displays a yellow paste warning, type **`allow pasting`** manually and press **Enter** (first time only).
4. Copy the full contents of `roe_maze_copilot.js`, paste it into the Console, and press **Enter**.
5. Close DevTools—the **⚡ ROE Maze Co-Pilot** panel appears in the bottom-left corner with your live `(x, y)` coordinates and synced server countdown.

### Option 2: Tampermonkey Userscript (Auto-Loads Every Time)

1. Install the **Tampermonkey** extension in Chrome or Edge.
2. Click **Create a new script**, replace the template with `roe_maze_copilot.js`, and press **`Ctrl+S`**.
3. Open or reload `https://tds-network-games.sanand.workers.dev/maze/`—the Co-Pilot loads automatically.

## Exam Workflow

1. **Scan safely:** Click **▶ Auto-Explore** in the **Navigate** tab (keep **Pause on new ?/$**, **Avoid meeting rms**, **Auto-note traps**, and **Avoid noted traps** checked). Press **`Esc`** or any **`WASD`/Arrow** key at any time to take immediate manual control.
2. **Pick fast marks:** Open the HUD's **Tasks** tab. Click **Go** on high-solve-count (`✓N`) nearby tasks, or **⚡** if you have a `teleport` perk in your Bag.
3. **Solve quickly:** Stand on a `?` tile (press **`E`** if needed), click **Copy Active Task**, solve it in your workspace, and submit in the game's **Here** panel.
4. **Share maps with classmates:** In the **Tools** tab, click **Export Map JSON** to copy your map, or **Import Team Map** to overlay a classmate's tasks and traps through your fog.
5. **Save checkpoints:** At the 30m, 15m, 5m, and 2m alerts (and right before time expires), click **Copy Result**, paste into the exam page's **Your maze result** box, and click **Check** and **Save**.

## Controls & Shortcuts

| Control / Shortcut | Behavior |
| :--- | :--- |
| **▶ Auto-Explore** | Walks 5-step trap-safe hops into fog; pauses on new `?`/`$` spots if checked |
| `Esc` or `WASD` / Arrows | Immediately stops Auto-Explore or active Go navigation for manual control |
| **→ Best ? Task** / **→ Nearest $ Gift** / **→ Cafe / Door** | Auto-rerouting walk around known/noted traps to the nearest target |
| **Tasks tab → Go / ⚡** | Walks (or teleports) to any discovered open task ranked by ROI & `✓N` solves |
| **Copy Active Task** | Copies the current `?` task's title, marks, prompt, and hints to clipboard |
| **Copy Result** | Calls `receipt` and copies your signed exam result string in one click |
| **Export / Import Team Map** | Shares discovered layouts or overlays teammate `?` tasks and `!` traps |
| `Alt+M` / `−` / Drag header | Hide, minimize, or reposition the floating HUD |
| `E` / `1`–`5` / `H` / `R` | Native maze keys: inspect tile, switch panels, room crowds, result dialog |

## Map Overlay Legend

| Visual Indicator | Meaning |
| :--- | :--- |
| **Cyan dashed line & ring** | Active trap-safe route and destination |
| **Red solid ring** | Confirmed `!` trap (hard-blocked) |
| **Orange dashed ring** | Classmate trap-warning note in `S.notes` (hard-blocked when enabled) |
| **Red-tinted room (`⚠ MEETING`)** | Detected meeting room (skipped during Auto-Explore when enabled) |
| **Blue `✓N` badge on `?`** | Number of students who have already solved that task |
| **Yellow hollow `?` / Red box** | Imported teammate task or trap still behind your fog of war |

## Repository Files

| File | Description |
| :--- | :--- |
| `roe_maze_copilot.js` | Unified v2.3.0 browser Co-Pilot (DevTools Console / Tampermonkey userscript) |
| `roe_maze_solver.py` | Optional standalone Python 3 CLI for offline multi-task orienteering, task ROI, dice EV/Kelly analysis, and merging multiple map JSON files |

## Human-in-the-Loop & Fair Play

Actions that may require Google re-authentication—taking gifts (`$`), trading in cafeterias/common rooms, rolling at dice tables (`%`), and pushing team doors—are intentionally kept **manual** via the game's own buttons. Make sure browser pop-ups are allowed for `tds-network-games.sanand.workers.dev` so Google step-up sign-in prompts open cleanly.
