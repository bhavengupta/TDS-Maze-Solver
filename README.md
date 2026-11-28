# TDS ROE Maze Co-Pilot & Universal Lab Agent

A lightweight, two-file autonomous solver suite for the **IIT Madras BS in Data Science — Tools in Data Science (TDS) ROE Maze** (`https://tds-network-games.sanand.workers.dev/maze/`).

Built directly on the maze client's public `window.maze` interface (`S`, `cmd`, `tileToClient`) and the Lab JSON APIs, it pairs an **always-on trap-proof browser Co-Pilot** (`roe_maze_copilot.js` **v6.4.0**) with a **zero-dependency Python Universal Lab Agent** (`roe_lab_agent.py` **v4.0**) — while keeping every student's personal AI Pipe token strictly on their own device.

## Files to Upload / Use

| File | Version | Purpose |
| :--- | :---: | :--- |
| `roe_maze_copilot.js` | **v6.4.0** | One-stop browser HUD, automatic trap-proof navigation, Forensics/Observatory Intel recorder, high-precision in-maze solver, and 0-token Lab curl handoff |
| `roe_lab_agent.py` | **v4.0** | Zero-dependency Python 3 Dual-Mode Lab Agent (handles both Batch labs like Bug Bounty / Food Stall and Interactive Investigation labs like Incident) |
| `README.md` | — | Setup, controls, and 45-minute ROE workflow guide |

## Key Features

### 1. Browser Co-Pilot (`roe_maze_copilot.js` v6.4.0)
- **Always-On Automatic Trap-Proofing:** Permanently avoids confirmed `!` traps, trap warning notes, imported team traps, and any trap you've hit. Uses straight corner-to-corner segments within a 2-tile margin of hazards so server pathing cannot cut across a trap, refuses to route through a trap if no safe path exists, and auto-posts a warning note whenever a hidden trap is triggered.
- **Non-Stop `▶ Explore All`:** Explores every reachable tile continuously in 12-step hops without pausing on unsolved, `"Marked later"` (`pending`), or cooldown tasks, and automatically resumes after trap freezes.
- **High-Precision, Zero-Waste Solver (`Solve` Tab & `⚡ Solve Now`):**
  - **Tier 1 (0 ms, 0 tokens):** Deterministic local solver for clean arithmetic, base64/hex decoding, and simple list stats (restricted to short unambiguous prompts on server-checked tasks so it never guesses on word problems).
  - **Tier 2 (`gpt-4.1` → `gemini-2.5-flash` → `gpt-4.1-mini` Auto-Failover):** Passes full `SPOT` data (including `questions` and extra fields) and recorded `INTEL` directly into executable async JS so the AI never mistypes numbers or tables.
  - **SHA-256 Zero-Token Verification:** On `client`-kind tasks, tries free local formatting/rounding variants against the game's `sha256` hash before spending any retry tokens, then runs up to 2 stateful self-corrections if needed.
  - **Limited-Try Guard & Caching:** Cross-checks JS code output against AI reasoning, runs a second-model tie-breaker when they disagree, caches answers per task (`↻` forces a fresh solve), and only auto-submits 100% SHA-256 verified answers.
- **Zero-Token Lab Handoff:** Clicking **⚡ Solve / Link** on any Lab task opens the lab, extracts the Bearer ticket, and copies the ready-to-paste `curl` command directly to your clipboard (0 browser AI tokens wasted) for `roe_lab_agent.py`.
- **Self-Adapting `Intel` & `Tasks` Tabs:** Passively logs room signs, hidden WebSocket sensors, decoded Observatory (`◉`) clues, and unknown spot/event types (fed automatically into the solver). Ranks open tasks by ROI and `✓N` solves, excludes `solved`/`pending`/`failed` tasks, and surfaces enclosed `🔒` tasks with **Near** and **⚡ Teleport** buttons.
- **Team Map Sharing & 1-Click Result Copy:** Export/import map JSON to share `?` tasks and `!` traps, and copy your signed receipt in 1 click with checkpoint reminders at 30m, 15m, 5m, and 2m left.

### 2. Universal Lab Agent (`roe_lab_agent.py` v4.0)
- **Zero `pip install` Required:** Uses only the Python 3 standard library.
- **Interactive Exam Terminal:** Leave one terminal open for the entire 45-minute ROE — paste any Lab's curl command and press Enter.
- **Dual-Mode Auto-Detection:**
  - **Mode A (Batch / Testing / Optimization Labs — e.g., Bug Bounty, Food Stall):** Probes `/check` at 0% cost to discover the required JSON key (`tests`, `plan`, etc.), locally executes and self-tests Python code before touching `/check`, prunes invalid tests for free when all survivors are caught, accounts for right-censored stockout demand + Newsvendor sizing on forecasting tasks, and caps checks at 2 (0% + 5%) to protect net marks.
  - **Mode B (Interactive / Multi-Step Investigation Labs — e.g., Incident or unseen custom-endpoint labs):** Automatically activates when `/check` returns `bad_action`, `"Use <endpoint>..."`, or 404/405. Probes the discovered endpoint at 0% cost, runs a multi-step Python + live `API(endpoint, body)` investigation loop with persistent `STATE`, analyzes logs/metrics in Python, and submits `SUBMIT_PAYLOAD` to `/submit` (auto-fixing any HTTP 400 schema feedback).

## Quick Start

### Step 1: Browser Co-Pilot (No Extension Needed)
1. Open the exam page, click **Open the maze**, and enter a maze world.
2. Press **`F12`** (or right-click → **Inspect**) and open the **Console** tab.
3. If Chrome shows a paste warning, type `allow pasting` and press **Enter** (first time only).
4. Copy the entire `roe_maze_copilot.js` file, paste it into the Console, and press **Enter**.
5. Open the **Solve** tab in the bottom-left **⚡ ROE Co-Pilot** HUD, click **Get AI Pipe Token ↗** (`https://aipipe.org/login`), paste your personal token, and click **Test Key**.

### Step 2: Python Universal Lab Agent (Keep Open in 1 Terminal)
1. Save `roe_lab_agent.py` in a folder and open a terminal there.
2. Set your personal AI Pipe token and launch interactive mode:

**Windows (PowerShell):**
```powershell
$env:AIPIPE_TOKEN="eyJ..."
python roe_lab_agent.py
```

**macOS / Linux:**
```bash
export AIPIPE_TOKEN="eyJ..."
python3 roe_lab_agent.py
```

*(Optional self-test to verify both Batch and Interactive modes before the exam: `python roe_lab_agent.py --test`)*

## Exam Workflow

1. **Scout the map:** Click **▶ Explore All** in the **Nav** tab to uncover rooms, tasks, gifts, traps, and Forensics Intel automatically. Press **`Esc`** or **`WASD`/Arrows** anytime to take manual control.
2. **Clear fast in-maze tasks:** Open the **Tasks** tab, click **Go** (or **⚡** if you have a `teleport` perk) on high-solve (`✓N`) tasks, and click **⚡ Solve Now**. Review the filled answer and badge (`SHA-256 VERIFIED ✓` or `CODE+AI AGREE ✓`) and click **Check**.
3. **Crush Lab tasks with `roe_lab_agent.py`:** Stand on any Lab `?` task and click **⚡ Solve / Link** (or click **Copy an example command** on the Lab page). Switch to your open `python roe_lab_agent.py` terminal, paste (`Ctrl+V`), and press **Enter**. Marks sync back to the maze automatically once submitted.
4. **External non-Lab tabs:** Solve in the opened tab (or paste the copied **Tab Agent** in its F12 Console), copy the completion code, return to the maze tab, and click **Hand In**.
5. **Save checkpoints:** At 30m, 15m, 5m, and 2m left (and before time runs out), click **Copy Result**, paste into the exam page's **Your maze result** box, and click **Check** and **Save**.

## Controls & Shortcuts

| Control / Shortcut | Behavior |
| :--- | :--- |
| **▶ Explore All** | Non-stop automatic trap-proof exploration in 12-step hops |
| `Esc` or `WASD` / Arrows | Instantly stops Explore All or active Go navigation |
| **→ Best ? Task** / **→ Gift $ / ♥** / **→ Cafe / Door** | Trap-proof auto-rerouting walk to the nearest target |
| **⚡ Solve / Link** / **↻** / **Hand In** | Solves direct/roll tasks, copies Lab curl (0 tokens), forces fresh solve, or hands in a code |
| **Tasks tab → Go / Near / ⚡** | Routes to open tasks ranked by ROI & `✓N` solves (skips `solved` & `pending`) |
| **Intel tab → Copy All Intel / Inspect Room** | Copies recorded room signs, hidden WS sensors, and Observatory readings |
| **Tools tab → Export / Import Team Map** | Shares discovered `?` tasks and `!` traps via JSON |
| `Alt+M` / `−` / Drag header | Hide, minimize, or move the floating HUD |

## Privacy & Fair Play

- **Per-user tokens only:** Your AI Pipe token stays strictly in your own browser's `localStorage` (`roe-copilot-ai-v4`) or local terminal environment variable — never hardcode or commit your token to GitHub.
- **Human-in-the-loop:** Google step-up actions (taking gifts, trading, dice bets, pushing team doors) stay manual via the game's own buttons. Allow browser pop-ups for `tds-network-games.sanand.workers.dev`.
