// ==UserScript== 
// @name         TDS ROE Maze One-Stop Co-Pilot
// @namespace    https://tds-network-games.sanand.workers.dev/
// @version      2.3.0
// @description  One-stop tactical HUD, live canvas overlay, 5-layer trap-proof auto-explorer (blocks ! traps, noted traps & meeting rooms), auto trap-warning notes, ROI task router, 1-click task & result copiers, and team map share for TDS ROE Maze.
// @match        https://tds-network-games.sanand.workers.dev/maze/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const GLOBAL_KEY = '__ROE_MAZE_COPILOT__';
  if (window[GLOBAL_KEY] && typeof window[GLOBAL_KEY].destroy === 'function') {
    window[GLOBAL_KEY].destroy();
  }

  // Exact tile codes from maze.js
  const CODE = { UNKNOWN: 0, FLOOR: 1, WALL: 2, DOOR: 3, KEY: 4, COOP: 5, PAD: 6 };
  const DIRS = [
    { dx: 0, dy: -1, arrow: '↑', key: 'W' },
    { dx: 0, dy: 1, arrow: '↓', key: 'S' },
    { dx: -1, dy: 0, arrow: '←', key: 'A' },
    { dx: 1, dy: 0, arrow: '→', key: 'D' },
  ];

  const TRAP_NOTE_RE = /\b(trap|traps|meeting\s*trap|team\s*meeting|revolving|avoid|danger|freeze|teleports?)\b|⚠/i;
  const TRAP_SAFE_RE = /\b(no\s+trap|not\s+a?\s*trap|safe\s+here|clear\s+here)\b/i;
  const MEETING_ROOM_RE = /\b(meeting|conference|board\s*room|boardroom|huddle|stand[\s-]?up|sync\s*room|all[\s-]?hands|briefing|scrum)\b/i;

  const CP = {
    activePath: [],         // [{x, y}, ...] drawn on canvas overlay
    activeTarget: null,     // {x, y, label}
    exploring: false,
    exploreRunId: 0,
    navigating: false,
    navRunId: 0,
    pauseOnSpot: true,
    autoNoteTraps: true,
    avoidNotedTraps: true,
    avoidMeetingRooms: true,
    showOverlay: true,
    seenAlertSpots: new Set(),
    notedTraps: new Set(),  // "x,y" squares where we already auto-left a trap note
    sharedMap: null,        // Imported teammate map ghost overlay
    checkpointsAlerted: new Set(),
    hudTab: 'nav',          // 'nav' | 'tasks' | 'tools'
    minimized: false,
    rafId: null,
    timerId: null,
    overlayCanvas: null,
    overlayCtx: null,
    hudEl: null,
  };

  // =========================================================================
  // 1. Helpers & 5-Layer Trap / Room Risk Detection (via window.maze)
  // =========================================================================
  const getMaze = () => window.maze;
  const getS = () => window.maze?.S;
  const keyOf = (x, y) => `${x},${y}`;
  const parseKey = (k) => { const [x, y] = k.split(',').map(Number); return { x, y }; };

  function isWalkable(S, x, y) {
    if (!S?.map || x < 0 || y < 0 || x >= S.W || y >= S.H) return false;
    const c = S.map[y * S.W + x];
    if (c === CODE.FLOOR || c === CODE.DOOR || c === CODE.PAD) return true;
    if (c === CODE.KEY) {
      const door = S.doors?.get(keyOf(x, y));
      const inv = S.inventory || {};
      if (door?.key && inv[`key:${door.key}`] > 0) return true;
      if (door?.name && inv[`key:${door.name}`] > 0) return true;
      return Object.keys(inv).some((k) => k.startsWith('key:') && inv[k] > 0 && door?.name && door.name.toLowerCase().includes(k.slice(4).toLowerCase()));
    }
    return false;
  }

  function regionAt(S, x, y) {
    if (!S?.regions) return null;
    for (const r of S.regions.values()) {
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return r;
    }
    return null;
  }

  function regionNameAt(S, x, y) {
    return regionAt(S, x, y)?.name || 'Corridor';
  }

  function isMeetingRoom(region) {
    return Boolean(region?.name && !region.market && MEETING_ROOM_RE.test(region.name));
  }

  function isInMeetingRoom(S, x, y) {
    return isMeetingRoom(regionAt(S, x, y));
  }

  function hasTrapWarningNote(S, x, y) {
    const notes = S?.notes?.get(keyOf(x, y));
    if (!notes || !notes.length) return false;
    return notes.some((n) => {
      const txt = String(n?.text || '');
      return TRAP_NOTE_RE.test(txt) && !TRAP_SAFE_RE.test(txt);
    });
  }

  function isConfirmedTrap(S, x, y) {
    const k = keyOf(x, y);
    const o = S?.objs?.get(k);
    if (o && o.type === 'trap') return true;
    if (CP.sharedMap?.traps?.some((t) => t.x === x && t.y === y)) return true;
    return false;
  }

  function isTrapHazard(S, x, y, { blockMeetingRooms = false } = {}) {
    if (isConfirmedTrap(S, x, y)) return true;
    if (CP.avoidNotedTraps && hasTrapWarningNote(S, x, y)) return true;
    if (blockMeetingRooms && CP.avoidMeetingRooms && isInMeetingRoom(S, x, y)) return true;
    return false;
  }

  function isTaskFinished(S, obj, led = null) {
    const st = led?.status || obj?.status || 'open';
    if (st === 'solved' || st === 'pending' || st === 'failed') return true;
    if (st === 'locked' && !(S?.inventory?.retry > 0)) return true;
    return false;
  }

  // =========================================================================
  // 2. Automatic Trap Warning Note (Helps All Classmates Avoid Traps)
  // =========================================================================
  async function checkAndAutoNoteTrap(S) {
    if (!CP.autoNoteTraps || !S?.me) return false;
    const { x, y } = S.me;
    const k = keyOf(x, y);
    // Only leave a note if standing directly on a confirmed trap tile (avoids false notes after revolving-door teleports)
    const obj = S.objs?.get(k);
    if (!obj || obj.type !== 'trap') return false;
    if (CP.notedTraps.has(k) || hasTrapWarningNote(S, x, y)) {
      CP.notedTraps.add(k);
      return false;
    }
    CP.notedTraps.add(k);
    const trapTxt = String(S.trapNote?.text || '');
    const noteMsg = /meeting/i.test(trapTxt)
      ? '⚠ MEETING TRAP here (-1 min)! Avoid this square.'
      : /revolving/i.test(trapTxt)
        ? '⚠ REVOLVING DOOR trap here! Avoid this square.'
        : '⚠ TRAP here! Avoid this square.';
    try {
      await getMaze().cmd({ t: 'note', text: noteMsg });
      setToast(`Auto-noted trap at (${x},${y}) for other players!`);
      return true;
    } catch (_) {
      CP.notedTraps.delete(k);
      return false;
    }
  }

  function trapFreezeLeftMs(S) {
    if (!S?.trapNote?.until) return 0;
    return Math.max(0, S.trapNote.until - (Date.now() + (S.offset || 0)));
  }

  // =========================================================================
  // 3. Trap-Proof Dijkstra Pathfinding & Frontier Finder
  // =========================================================================
  function runDijkstra(S, start, { strictAvoidTraps = true, blockMeetingRooms = false } = {}) {
    const startKey = keyOf(start.x, start.y);
    const startInMeeting = isInMeetingRoom(S, start.x, start.y);
    const dist = new Map([[startKey, 0]]);
    const prev = new Map();
    const heap = [[0, startKey]];

    while (heap.length > 0) {
      let minIdx = 0;
      for (let i = 1; i < heap.length; i++) {
        if (heap[i][0] < heap[minIdx][0]) minIdx = i;
      }
      const [d, cur] = heap.splice(minIdx, 1)[0];
      if (d > (dist.get(cur) ?? Infinity)) continue;

      const { x, y } = parseKey(cur);
      for (const dir of DIRS) {
        const nx = x + dir.dx, ny = y + dir.dy;
        if (!isWalkable(S, nx, ny)) continue;
        // If player is currently inside a meeting room, allow stepping out of it while still blocking traps
        const meetingBlock = blockMeetingRooms && !startInMeeting;
        const hardTrap = isTrapHazard(S, nx, ny, { blockMeetingRooms: false });
        const meetingHazard = meetingBlock && CP.avoidMeetingRooms && isInMeetingRoom(S, nx, ny);
        if (strictAvoidTraps && (hardTrap || meetingHazard)) continue;

        const nk = keyOf(nx, ny);
        const stepCost = hardTrap ? 500 : meetingHazard ? 80 : 1;
        const nd = d + stepCost;
        if (nd < (dist.get(nk) ?? Infinity)) {
          dist.set(nk, nd);
          prev.set(nk, cur);
          heap.push([nd, nk]);
        }
      }
    }
    return { dist, prev };
  }

  function buildPath(prev, startKey, targetKey) {
    if (startKey === targetKey) return [parseKey(startKey)];
    if (!prev.has(targetKey)) return null;
    const path = [];
    let cur = targetKey;
    while (cur && cur !== startKey) {
      path.push(parseKey(cur));
      cur = prev.get(cur);
    }
    path.push(parseKey(startKey));
    path.reverse();
    return path;
  }

  function pathCorners(path) {
    if (!path || path.length <= 2) return path || [];
    const pts = [path[0]];
    for (let i = 1; i < path.length - 1; i++) {
      const dx1 = path[i].x - path[i - 1].x, dy1 = path[i].y - path[i - 1].y;
      const dx2 = path[i + 1].x - path[i].x, dy2 = path[i + 1].y - path[i].y;
      if (dx1 !== dx2 || dy1 !== dy2) pts.push(path[i]);
    }
    pts.push(path[path.length - 1]);
    return pts;
  }

  function anyHazardNearPath(S, path, { blockMeetingRooms = false } = {}) {
    if (!path || path.length < 2) return false;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of path) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    minX = Math.max(0, minX - 1); maxX = Math.min(S.W - 1, maxX + 1);
    minY = Math.max(0, minY - 1); maxY = Math.min(S.H - 1, maxY + 1);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (isTrapHazard(S, x, y, { blockMeetingRooms })) return true;
      }
    }
    return false;
  }

  function isRunCancelled(runKind, runId) {
    if (runId === null) return false;
    if (runKind === 'explore') return CP.exploreRunId !== runId;
    if (runKind === 'nav') return CP.navRunId !== runId;
    return false;
  }

  function stopNavigation(msg) {
    if (!CP.navigating) return;
    CP.navigating = false;
    CP.navRunId++;
    try { getMaze()?.cmd({ t: 'stop' }).catch(() => {}); } catch (_) {}
    if (msg) setToast(msg);
  }

  async function waitUntilStopped(S, runKind, runId, targetWp, remainingPath = [], { blockMeetingRooms = false, timeoutMs = 15000 } = {}) {
    const start = Date.now();
    // Wait briefly for server to start moving or reach short 1-step waypoint
    const graceEnd = start + Math.min(320, (S.stepMs || 180) + 120);
    while (Date.now() < graceEnd) {
      if (isRunCancelled(runKind, runId)) return 'cancelled';
      if (S.moving) break;
      if (targetWp && S.me.x === targetWp.x && S.me.y === targetWp.y) return 'arrived';
      if (trapFreezeLeftMs(S) > 0) { await checkAndAutoNoteTrap(S); return 'trapped'; }
      await new Promise((r) => setTimeout(r, 40));
    }

    while (Date.now() - start < timeoutMs) {
      if (isRunCancelled(runKind, runId)) return 'cancelled';
      if (remainingPath.length > 1) {
        const aheadHazard = remainingPath.some((p) => (p.x !== S.me.x || p.y !== S.me.y) && isTrapHazard(S, p.x, p.y, { blockMeetingRooms }));
        if (aheadHazard) {
          try { await getMaze().cmd({ t: 'stop' }); } catch (_) {}
          return 'reroute';
        }
      }
      if (isConfirmedTrap(S, S.me.x, S.me.y) || trapFreezeLeftMs(S) > 0) {
        await checkAndAutoNoteTrap(S);
        return 'trapped';
      }
      if (!S.moving) {
        if (!targetWp || (S.me.x === targetWp.x && S.me.y === targetWp.y)) return 'arrived';
        return 'reroute'; // stopped short (e.g. bump, revolving door teleport, or trap)
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    return 'timeout';
  }

  async function travelAlongPath(path, label = '', runId = null, { blockMeetingRooms = false, runKind = 'explore' } = {}) {
    const maze = getMaze();
    const S = getS();
    if (!maze || !S || !path || path.length < 2) return 'arrived';

    const goal = path[path.length - 1];
    CP.activePath = path;
    CP.activeTarget = { x: goal.x, y: goal.y, label };

    // Use straight corner-to-corner segments whenever any hazard is near the path so server BFS can NEVER tie-break into a trap
    const useStraightSegments = anyHazardNearPath(S, path, { blockMeetingRooms });

    if (!useStraightSegments) {
      S.travelTo = [goal.x, goal.y];
      await maze.cmd({ t: 'travel', x: goal.x, y: goal.y });
      if (runId !== null) {
        return await waitUntilStopped(S, runKind, runId, goal, path, {
          blockMeetingRooms,
          timeoutMs: Math.max(5000, path.length * (S.stepMs || 180) + 4000),
        });
      }
      return 'started';
    }

    const waypoints = pathCorners(path).slice(1);
    for (const wp of waypoints) {
      if (isRunCancelled(runKind, runId)) return 'cancelled';
      S.travelTo = [wp.x, wp.y];
      await maze.cmd({ t: 'travel', x: wp.x, y: wp.y });
      const st = await waitUntilStopped(S, runKind, runId, wp, path, { blockMeetingRooms, timeoutMs: 12000 });
      if (st !== 'arrived') return st;
    }
    return 'arrived';
  }

  // Resilient auto-rerouting navigation: automatically waits out traps, notes them, detours around obstacles, and finishes reaching (goalX, goalY)
  async function navigateToGoal(goalX, goalY, label = '') {
    const S = getS();
    if (!S?.me || !S?.map) return false;
    stopExploring();
    stopNavigation();

    CP.navigating = true;
    const runId = ++CP.navRunId;
    const goalKey = keyOf(goalX, goalY);
    const niceLabel = label || `(${goalX},${goalY})`;

    try {
      for (let attempt = 0; attempt < 25; attempt++) {
        if (CP.navRunId !== runId) return false;
        if (S.me.x === goalX && S.me.y === goalY) {
          CP.activePath = [];
          setToast(`Arrived at ${niceLabel}!`);
          return true;
        }

        // Wait out any trap freeze and auto-note the trap before continuing
        await checkAndAutoNoteTrap(S);
        const freezeMs = trapFreezeLeftMs(S);
        if (freezeMs > 0) {
          setToast(`Trap noted! Waiting ${Math.ceil(freezeMs / 1000)}s then auto-resuming -> ${niceLabel}...`);
          await new Promise((r) => setTimeout(r, Math.min(900, freezeMs + 250)));
          continue;
        }

        // Compute fresh trap-proof path from current position (strict first, penalized fallback if unavoidable)
        const startKey = keyOf(S.me.x, S.me.y);
        let { dist, prev } = runDijkstra(S, S.me, { strictAvoidTraps: true, blockMeetingRooms: false });
        if (!dist.has(goalKey)) {
          ({ dist, prev } = runDijkstra(S, S.me, { strictAvoidTraps: false, blockMeetingRooms: false }));
        }
        const path = buildPath(prev, startKey, goalKey);
        if (!path || path.length < 2) {
          setToast(`Cannot find path to ${niceLabel}.`);
          return false;
        }

        if (attempt === 0) setToast(`Walking ${path.length - 1} steps -> ${niceLabel}`);
        else setToast(`Rerouting (${path.length - 1} steps) -> ${niceLabel}...`);

        try {
          const st = await travelAlongPath(path, niceLabel, runId, { blockMeetingRooms: false, runKind: 'nav' });
          if (st === 'cancelled') return false;
          if (st === 'arrived' && S.me.x === goalX && S.me.y === goalY) {
            CP.activePath = [];
            setToast(`Arrived at ${niceLabel}!`);
            return true;
          }
          // Otherwise ('trapped', 'reroute', 'timeout'): loop automatically and finish reaching the goal!
        } catch (err) {
          if (trapFreezeLeftMs(S) > 0 || /wait|trap|freeze|busy|move/i.test(String(err?.message || ''))) {
            await checkAndAutoNoteTrap(S);
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          setToast(err?.message || String(err));
          return false;
        }
      }
      setToast(`Paused navigation to ${niceLabel} after too many detours.`);
      return false;
    } finally {
      if (CP.navRunId === runId) CP.navigating = false;
    }
  }

  function getReachableTasks(S) {
    if (!S?.me || !S?.map) return [];
    let { dist, prev } = runDijkstra(S, S.me, { strictAvoidTraps: true, blockMeetingRooms: false });
    let fallback = null;
    const startKey = keyOf(S.me.x, S.me.y);
    const ledgerById = new Map((S.ledger || []).map((l) => [l.id, l]));
    const list = [];

    for (const o of S.objs.values()) {
      if (o.type !== 'challenge') continue;
      const ledPre = ledgerById.get(o.id);
      if (isTaskFinished(S, o, ledPre)) continue;
      const k = keyOf(o.x, o.y);
      let useDist = dist, usePrev = prev;
      if (!useDist.has(k)) {
        if (!fallback) fallback = runDijkstra(S, S.me, { strictAvoidTraps: false, blockMeetingRooms: false });
        if (!fallback.dist.has(k)) continue;
        useDist = fallback.dist; usePrev = fallback.prev;
      }
      const d = useDist.get(k);
      const led = ledgerById.get(o.id);
      const solves = o.solves ?? 0;
      const marks = led?.max ?? null;
      const path = buildPath(usePrev, startKey, k);
      const steps = path ? path.length - 1 : d;
      const inMtg = isInMeetingRoom(S, o.x, o.y);
      const easeBonus = Math.min(18, solves * 1.5);
      const markBonus = marks ? marks * 3 : 0;
      const priority = d - easeBonus - markBonus + (inMtg ? 12 : 0);
      list.push({
        id: o.id, x: o.x, y: o.y, steps, cost: d,
        sec: Math.round((steps * (S.stepMs || 180)) / 100) / 10,
        solves, marks, title: led?.title || `Task (${o.x},${o.y})`,
        room: regionNameAt(S, o.x, o.y),
        inMeetingRoom: inMtg,
        status: o.status || 'open',
        priority, path,
      });
    }
    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  function findBestTarget(S, mode) {
    if (!S?.me || !S?.map) return null;
    const blockMeetingRooms = mode === 'frontier' && CP.avoidMeetingRooms;
    const { dist, prev } = runDijkstra(S, S.me, { strictAvoidTraps: true, blockMeetingRooms });
    const startKey = keyOf(S.me.x, S.me.y);

    if (mode === 'task') {
      const tasks = getReachableTasks(S);
      if (!tasks.length) return null;
      return { x: tasks[0].x, y: tasks[0].y, path: tasks[0].path, label: tasks[0].title, steps: tasks[0].steps };
    }

    if (mode === 'gift') {
      const cands = [];
      for (const o of S.objs.values()) {
        if (o.type !== 'perk' || o.claimed) continue;
        const k = keyOf(o.x, o.y);
        if (dist.has(k)) cands.push({ x: o.x, y: o.y, cost: dist.get(k), k, label: `Gift (${o.x},${o.y})` });
      }
      cands.sort((a, b) => a.cost - b.cost);
      if (!cands.length) return null;
      const b = cands[0];
      const path = buildPath(prev, startKey, b.k);
      return { x: b.x, y: b.y, path, label: b.label, steps: path.length - 1 };
    }

    if (mode === 'frontier') {
      const cands = [];
      for (let y = 0; y < S.H; y++) {
        for (let x = 0; x < S.W; x++) {
          const k = keyOf(x, y);
          if (k === startKey || !dist.has(k) || isTrapHazard(S, x, y, { blockMeetingRooms })) continue;
          let unseen = 0;
          for (const d of DIRS) {
            const nx = x + d.dx, ny = y + d.dy;
            if (nx >= 0 && ny >= 0 && nx < S.W && ny < S.H && S.map[ny * S.W + nx] === CODE.UNKNOWN) unseen++;
          }
          if (unseen > 0) {
            const dCost = dist.get(k);
            // Slightly prefer corridor/non-room tiles over deep room centers to minimize hidden-trap exposure
            const inRoomPenalty = regionAt(S, x, y) ? 0.6 : 0;
            cands.push({ x, y, k, score: dCost + inRoomPenalty - unseen * 0.4, cost: dCost, unseen });
          }
        }
      }
      cands.sort((a, b) => a.score - b.score);
      if (!cands.length) return null;
      const b = cands[0];
      const path = buildPath(prev, startKey, b.k);
      return { x: b.x, y: b.y, path, label: `Frontier (${b.x},${b.y})`, steps: path.length - 1 };
    }

    if (mode === 'social') {
      const cands = [];
      for (const r of S.regions.values()) {
        if (!r.market) continue;
        for (let y = r.y; y < r.y + r.h; y++) {
          for (let x = r.x; x < r.x + r.w; x++) {
            const k = keyOf(x, y);
            if (dist.has(k)) cands.push({ x, y, k, cost: dist.get(k), label: r.name });
          }
        }
      }
      for (let y = 0; y < S.H; y++) {
        for (let x = 0; x < S.W; x++) {
          if (S.map[y * S.W + x] === CODE.PAD) {
            const k = keyOf(x, y);
            if (dist.has(k)) cands.push({ x, y, k, cost: dist.get(k), label: `Team Pad (${x},${y})` });
          }
        }
      }
      cands.sort((a, b) => a.cost - b.cost);
      if (!cands.length) return null;
      const b = cands[0];
      const path = buildPath(prev, startKey, b.k);
      return { x: b.x, y: b.y, path, label: b.label, steps: path.length - 1 };
    }
    return null;
  }

  // =========================================================================
  // 4. Smart Auto-Explorer (5-Step Safe Hops, Meeting-Room Guard & Auto-Note)
  // =========================================================================
  function stopExploring(msg) {
    if (!CP.exploring) return;
    CP.exploring = false;
    CP.exploreRunId++;
    try { getMaze()?.cmd({ t: 'stop' }).catch(() => {}); } catch (_) {}
    if (msg) setToast(msg);
    renderHUD();
  }

  async function startExploring() {
    const S = getS();
    if (!S?.me || !S?.map) return setToast('Enter a maze first.');
    stopNavigation();
    CP.exploring = true;
    const runId = ++CP.exploreRunId;
    for (const o of S.objs.values()) CP.seenAlertSpots.add(o.id);
    setToast('Auto-exploring (avoiding traps, noted hazards & meeting rooms)...');
    renderHUD();

    try {
      while (CP.exploring && CP.exploreRunId === runId) {
        // 1. If standing on a hidden trap, auto-note it & wait out the freeze, then keep exploring!
        await checkAndAutoNoteTrap(S);
        const freezeMs = trapFreezeLeftMs(S);
        if (freezeMs > 0) {
          setToast(`Trap noted! Waiting ${Math.ceil(freezeMs / 1000)}s then resuming explore...`);
          await new Promise((r) => setTimeout(r, Math.min(900, freezeMs + 250)));
          continue;
        }

        // 2. Optional pause on newly discovered ? task or $ gift
        if (CP.pauseOnSpot) {
          for (const o of S.objs.values()) {
            if (!CP.seenAlertSpots.has(o.id) && ((o.type === 'challenge' && !isTaskFinished(S, o)) || (o.type === 'perk' && !o.claimed))) {
              CP.seenAlertSpots.add(o.id);
              stopExploring(`Found new ${o.type === 'challenge' ? '? Task' : '$ Gift'} at (${o.x},${o.y})!`);
              return;
            }
          }
        }

        // 3. Pick nearest trap-safe, meeting-room-safe frontier
        const target = findBestTarget(S, 'frontier');
        if (!target) {
          stopExploring(CP.avoidMeetingRooms ? 'All safe fog explored (meeting rooms skipped)!' : 'All reachable trap-free fog explored!');
          return;
        }

        // 4. Cap each hop to 5 steps so newly revealed fog, room names, and trap notes are re-checked immediately
        const hopPath = target.path.length > 6 ? target.path.slice(0, 6) : target.path;

        try {
          const st = await travelAlongPath(hopPath, target.label, runId, { blockMeetingRooms: CP.avoidMeetingRooms });
          if (st === 'trapped') {
            await checkAndAutoNoteTrap(S);
            continue;
          }
        } catch (err) {
          if (trapFreezeLeftMs(S) > 0 || /wait|trap|freeze|busy|move/i.test(String(err?.message || ''))) {
            await checkAndAutoNoteTrap(S);
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          throw err;
        }
        await new Promise((r) => setTimeout(r, 90));
      }
    } catch (e) {
      stopExploring(`Explorer paused: ${e.message || e}`);
    }
  }

  // =========================================================================
  // 5. 1-Click Task Copier, Signed Result Copier & Team Map Share
  // =========================================================================
  async function copyActiveTask() {
    const S = getS();
    const h = S?.here;
    if (!h || h.type !== 'challenge') {
      return setToast('Step onto a ? task (or press E) first.');
    }
    const lines = [
      'Solve this TDS ROE Maze task accurately. Put the EXACT final answer on line 1 (matching the required format), then a brief 2-line check.',
      `Title: ${h.title}`,
      `Marks: ${h.marks} | Answer Type: ${h.answer_type || 'text'} | Kind: ${h.kind}`,
      h.policy ? `Policy: ${h.policy}` : '',
      '---',
      h.text || '',
      h.prompt ? `\nPrompt:\n${h.prompt}` : '',
      h.hints?.length ? `\nHints:\n- ${h.hints.join('\n- ')}` : '',
    ].filter(Boolean).join('\n');
    await navigator.clipboard.writeText(lines);
    setToast(`Copied "${h.title}" to clipboard!`);
  }

  async function copySignedResult() {
    const maze = getMaze();
    if (!maze) return;
    try {
      setToast('Fetching signed result...');
      const r = await maze.cmd({ t: 'receipt' });
      await navigator.clipboard.writeText(r.receipt);
      setToast(`Copied signed result (${r.claims?.total ?? 0} marks) — paste in exam & Save!`);
    } catch (e) {
      setToast(`Result error: ${e.message || e}`);
    }
  }

  async function exportTeamMap() {
    const S = getS();
    if (!S?.map) return setToast('No map loaded yet.');
    const walls = [], walkable = [];
    for (let y = 0; y < S.H; y++) {
      for (let x = 0; x < S.W; x++) {
        const c = S.map[y * S.W + x];
        if (c === CODE.WALL) walls.push(`${x},${y}`);
        else if (c !== CODE.UNKNOWN) walkable.push(`${x},${y}`);
      }
    }
    const ledgerById = new Map((S.ledger || []).map((l) => [l.id, l]));
    const traps = [...S.objs.values()].filter((o) => o.type === 'trap').map((o) => ({ x: o.x, y: o.y, id: o.id }));
    for (const [k] of S.notes || []) {
      const { x, y } = parseKey(k);
      if (hasTrapWarningNote(S, x, y) && !traps.some((t) => t.x === x && t.y === y)) {
        traps.push({ x, y, id: `noted-${k}` });
      }
    }
    const payload = {
      version: 2,
      world: S.world?.id || 'unknown',
      w: S.W, h: S.H,
      exportedAt: new Date().toISOString(),
      player: S.me ? { x: S.me.x, y: S.me.y } : null,
      walls, walkable,
      tasks: [...S.objs.values()].filter((o) => o.type === 'challenge').map((o) => ({
        x: o.x, y: o.y, id: o.id, solves: o.solves ?? 0,
        title: ledgerById.get(o.id)?.title || '',
        marks: ledgerById.get(o.id)?.max ?? null,
      })),
      gifts: [...S.objs.values()].filter((o) => o.type === 'perk').map((o) => ({ x: o.x, y: o.y, id: o.id })),
      dice: [...S.objs.values()].filter((o) => o.type === 'dice').map((o) => ({ x: o.x, y: o.y, id: o.id })),
      traps,
      doors: [...S.doors.values()],
      regions: [...S.regions.values()],
    };
    await navigator.clipboard.writeText(JSON.stringify(payload));
    setToast(`Exported map (${payload.tasks.length} tasks, ${payload.traps.length} traps) to clipboard!`);
  }

  function importTeamMap() {
    const raw = window.prompt('Paste teammate Map JSON to overlay on your map:');
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      if (!CP.sharedMap) {
        CP.sharedMap = { tasks: [], gifts: [], traps: [], walls: new Set() };
      }
      const addUnique = (arr, items) => {
        const seen = new Set(arr.map((i) => `${i.x},${i.y}`));
        for (const it of items || []) {
          const k = `${it.x},${it.y}`;
          if (!seen.has(k)) { seen.add(k); arr.push(it); }
        }
      };
      addUnique(CP.sharedMap.tasks, data.tasks);
      addUnique(CP.sharedMap.gifts, data.gifts);
      addUnique(CP.sharedMap.traps, data.traps);
      for (const w of data.walls || []) CP.sharedMap.walls.add(w);
      setToast(`Merged team map: ${CP.sharedMap.tasks.length} tasks, ${CP.sharedMap.traps.length} traps overlaid!`);
      renderHUD();
    } catch (e) {
      setToast(`Invalid JSON: ${e.message}`);
    }
  }

  // =========================================================================
  // 6. Live Canvas Overlay (Pixel-Synced via window.maze.tileToClient)
  // =========================================================================
  function mountOverlay() {
    const mapCanvas = document.getElementById('map');
    if (!mapCanvas) return;
    const parent = mapCanvas.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';

    const ov = document.createElement('canvas');
    ov.id = 'roe-copilot-overlay';
    Object.assign(ov.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '5',
    });
    parent.appendChild(ov);
    CP.overlayCanvas = ov;
    CP.overlayCtx = ov.getContext('2d');

    const loop = () => {
      drawOverlay();
      CP.rafId = requestAnimationFrame(loop);
    };
    CP.rafId = requestAnimationFrame(loop);
  }

  function drawOverlay() {
    const ov = CP.overlayCanvas, ctx = CP.overlayCtx;
    const mapCanvas = document.getElementById('map');
    const S = getS(), maze = getMaze();
    if (!ov || !ctx || !mapCanvas || !S?.map || !S?.me || document.getElementById('game')?.hidden) return;

    const r = mapCanvas.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    const tw = Math.round(r.width * dpr), th = Math.round(r.height * dpr);
    if (ov.width !== tw || ov.height !== th) { ov.width = tw; ov.height = th; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    if (!CP.showOverlay) return;

    let origin;
    try { origin = maze.tileToClient(0, 0); } catch { return; }
    const ox = origin.x - r.left, oy = origin.y - r.top, z = S.zoom;
    const toXY = (x, y) => [ox + x * z, oy + y * z];

    // 1. Highlight Meeting Rooms (high trap risk) with red-orange caution tint
    if (CP.avoidMeetingRooms && S.regions) {
      for (const reg of S.regions.values()) {
        if (!isMeetingRoom(reg)) continue;
        const [rx, ry] = toXY(reg.x, reg.y);
        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
        ctx.fillRect(rx - z / 2, ry - z / 2, reg.w * z, reg.h * z);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(rx - z / 2, ry - z / 2, reg.w * z, reg.h * z);
        if (z >= 14) {
          ctx.fillStyle = 'rgba(248, 113, 113, 0.95)';
          ctx.font = '700 10px monospace';
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.fillText('⚠ MEETING', rx - z / 2 + 3, ry - z / 2 + 2);
        }
        ctx.restore();
      }
    }

    // 2. Imported teammate ghost overlay
    if (CP.sharedMap) {
      for (const t of CP.sharedMap.tasks) {
        if (S.objs.has(keyOf(t.x, t.y))) continue;
        const [cx, cy] = toXY(t.x, t.y);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, z * 0.42, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.9)';
        ctx.font = `700 ${Math.max(9, z * 0.5)}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('?', cx, cy);
      }
      for (const tr of CP.sharedMap.traps) {
        const [cx, cy] = toXY(tr.x, tr.y);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.95)';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - z * 0.45, cy - z * 0.45, z * 0.9, z * 0.9);
      }
    }

    // 3. Crowd-noted trap warning rings (from S.notes)
    if (CP.avoidNotedTraps && S.notes) {
      for (const [k] of S.notes) {
        const { x, y } = parseKey(k);
        if (isConfirmedTrap(S, x, y) || !hasTrapWarningNote(S, x, y)) continue;
        const [cx, cy] = toXY(x, y);
        if (cx < -z || cy < -z || cx > r.width + z || cy > r.height + z) continue;
        ctx.save();
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.95)';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(cx, cy, z * 0.52, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Confirmed trap halos & task solve-count badges
    for (const o of S.objs.values()) {
      const [cx, cy] = toXY(o.x, o.y);
      if (cx < -z || cy < -z || cx > r.width + z || cy > r.height + z) continue;
      if (o.type === 'trap') {
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, z * 0.58, 0, Math.PI * 2); ctx.stroke();
      } else if (o.type === 'challenge' && !isTaskFinished(S, o) && o.solves > 0 && z >= 16) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(cx + z * 0.12, cy - z * 0.62, Math.max(16, z * 0.75), 11);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '700 9px monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`✓${o.solves}`, cx + z * 0.5, cy - z * 0.62 + 5.5);
      }
    }

    // 5. Active route path
    if (CP.activePath.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = Math.max(2, z * 0.14);
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      CP.activePath.forEach((p, idx) => {
        const [cx, cy] = toXY(p.x, p.y);
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
      const last = CP.activePath[CP.activePath.length - 1];
      const [gx, gy] = toXY(last.x, last.y);
      ctx.setLineDash([]);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(gx, gy, z * 0.52, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  // =========================================================================
  // 7. Compact Draggable HUD (Zero Keystroke Hijacking)
  // =========================================================================
  function setToast(msg) {
    const el = document.getElementById('cp-toast');
    if (el) el.textContent = msg;
  }

  function mountHUD() {
    const hud = document.createElement('div');
    hud.id = 'roe-copilot-hud';
    Object.assign(hud.style, {
      position: 'fixed', left: '12px', bottom: '12px', width: '340px',
      zIndex: '99999', background: 'rgba(15, 23, 42, 0.94)', color: '#e2e8f0',
      border: '1px solid #334155', borderRadius: '10px',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '12px',
      boxShadow: '0 10px 28px rgba(0,0,0,0.48)', overflow: 'hidden',
    });

    hud.innerHTML = `
      <div id="cp-head" style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:#1e293b;cursor:move;user-select:none;border-bottom:1px solid #334155;">
        <span style="font-weight:700;color:#38bdf8;">⚡ ROE Maze Co-Pilot</span>
        <span id="cp-clock" style="color:#fbbf24;font-weight:700;">--:--</span>
        <button id="cp-min" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:15px;line-height:1;">−</button>
      </div>
      <div id="cp-body" style="padding:8px 10px;display:flex;flex-direction:column;gap:8px;">
        <div id="cp-stats" style="font-size:11px;color:#cbd5e1;line-height:1.4;"></div>
        <div id="cp-perk-bar" style="display:none;background:#1e293b;border:1px solid #475569;border-radius:6px;padding:6px;font-size:11px;"></div>
        <div style="display:flex;gap:4px;">
          <button data-cptab="nav" style="flex:1;padding:5px;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Navigate</button>
          <button data-cptab="tasks" style="flex:1;padding:5px;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Tasks</button>
          <button data-cptab="tools" style="flex:1;padding:5px;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Tools</button>
        </div>
        <div id="cp-content"></div>
        <div id="cp-toast" style="font-size:11px;color:#fde047;min-height:14px;word-break:break-word;"></div>
      </div>
    `;
    document.body.appendChild(hud);
    CP.hudEl = hud;

    hud.querySelectorAll('[data-cptab]').forEach((b) => {
      b.onclick = () => { CP.hudTab = b.dataset.cptab; renderHUD(); };
    });

    document.getElementById('cp-min').onclick = () => {
      CP.minimized = !CP.minimized;
      document.getElementById('cp-body').style.display = CP.minimized ? 'none' : 'flex';
      document.getElementById('cp-min').textContent = CP.minimized ? '+' : '−';
    };

    const head = document.getElementById('cp-head');
    let drag = false, ox = 0, oy = 0;
    head.onmousedown = (e) => {
      if (e.target.tagName === 'BUTTON') return;
      drag = true; const r = hud.getBoundingClientRect(); ox = e.clientX - r.left; oy = e.clientY - r.top;
    };
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      hud.style.left = `${Math.max(0, e.clientX - ox)}px`;
      hud.style.top = `${Math.max(0, e.clientY - oy)}px`;
      hud.style.bottom = 'auto';
    });
    window.addEventListener('mouseup', () => { drag = false; });

    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.key.toLowerCase() === 'm') {
        hud.style.display = hud.style.display === 'none' ? 'block' : 'none';
      } else if ((CP.exploring || CP.navigating) && ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(e.key)) {
        stopExploring('Manual override — auto-explore stopped.');
        stopNavigation('Manual override — navigation stopped.');
      }
    });

    CP.timerId = setInterval(tick, 1000);
    renderHUD();
  }

  function tick() {
    const S = getS();
    if (S?.me) checkAndAutoNoteTrap(S);

    const clk = document.getElementById('cp-clock');
    if (S?.clock && clk) {
      const leftMs = Math.max(0, S.clock.ends_at - (Date.now() + (S.offset || 0)));
      const mins = Math.floor(leftMs / 60000), secs = Math.floor((leftMs % 60000) / 1000);
      clk.textContent = leftMs ? `${mins}:${String(secs).padStart(2, '0')}` : 'TIME UP';
      clk.style.color = leftMs < 5 * 60000 ? '#f87171' : '#fbbf24';
      const minsCeil = Math.ceil(leftMs / 60000);
      for (const m of [30, 15, 5, 2]) {
        if (minsCeil === m && !CP.checkpointsAlerted.has(m)) {
          CP.checkpointsAlerted.add(m);
          setToast(`CHECKPOINT (${m}m left): Click "Copy Result" -> paste in exam & Save!`);
        }
      }
    }
    if (!CP.minimized) renderStatsAndPerks();
  }

  function renderStatsAndPerks() {
    const S = getS();
    const statsEl = document.getElementById('cp-stats');
    const perkBar = document.getElementById('cp-perk-bar');
    if (!statsEl) return;
    if (!S?.me || !S?.map) {
      statsEl.textContent = 'Waiting for maze entry...';
      if (perkBar) perkBar.style.display = 'none';
      return;
    }
    const openTasks = [...S.objs.values()].filter((o) => o.type === 'challenge' && !isTaskFinished(S, o)).length;
    const openGifts = [...S.objs.values()].filter((o) => o.type === 'perk' && !o.claimed).length;
    const traps = [...S.objs.values()].filter((o) => o.type === 'trap').length;
    statsEl.innerHTML = `Pos: <b>(${S.me.x},${S.me.y})</b> · Marks: <b style="color:#4ade80">${S.total ?? 0}</b><br>Open ?: <b>${openTasks}</b> · Gifts $: <b>${openGifts}</b> · Traps !: <b style="color:#f87171">${traps}</b>`;

    if (perkBar) {
      const inv = S.inventory || {};
      const actions = [];
      for (const [k, n] of Object.entries(inv)) {
        if (!n) continue;
        if (k.startsWith('minutes:') || k.startsWith('freeze:')) actions.push({ perk: k, label: `Use +${k.split(':')[1]}m` });
        else if (k === 'bonus') actions.push({ perk: k, label: 'Open Bonus Task' });
        else if (k === 'skip' && S.trapNote && Date.now() - S.trapNote.at < 25000) actions.push({ perk: k, label: 'Skip Trap Wait!' });
      }
      if (actions.length) {
        perkBar.style.display = 'flex';
        perkBar.style.flexWrap = 'wrap';
        perkBar.style.gap = '4px';
        perkBar.innerHTML = actions.map((a) => `<button data-quickperk="${a.perk}" style="padding:3px 6px;background:#7c3aed;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:11px;font-weight:700;">${a.label}</button>`).join('');
        perkBar.querySelectorAll('[data-quickperk]').forEach((b) => {
          b.onclick = async () => {
            try {
              const r = await getMaze().cmd({ t: 'use', perk: b.dataset.quickperk });
              setToast(r.text || `Used ${b.dataset.quickperk}!`);
              renderHUD();
            } catch (e) { setToast(e.message || String(e)); }
          };
        });
      } else {
        perkBar.style.display = 'none';
      }
    }
  }

  function renderHUD() {
    if (!CP.hudEl) return;
    renderStatsAndPerks();
    CP.hudEl.querySelectorAll('[data-cptab]').forEach((b) => {
      const active = b.dataset.cptab === CP.hudTab;
      b.style.background = active ? '#0284c7' : '#334155';
      b.style.color = active ? '#fff' : '#cbd5e1';
    });

    const box = document.getElementById('cp-content');
    const S = getS();
    if (!box) return;

    if (CP.hudTab === 'nav') {
      box.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <button id="cp-go-task" style="padding:6px;background:#0284c7;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">→ Best ? Task</button>
          <button id="cp-go-gift" style="padding:6px;background:#7c3aed;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">→ Nearest $ Gift</button>
          <button id="cp-explore" style="padding:6px;background:${CP.exploring ? '#dc2626' : '#0d9488'};color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">${CP.exploring ? '■ Stop Explore' : '▶ Auto-Explore'}</button>
          <button id="cp-go-social" style="padding:6px;background:#475569;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">→ Cafe / Door</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:6px;font-size:11px;color:#94a3b8;">
          <label style="cursor:pointer;"><input type="checkbox" id="cp-pause-cb" ${CP.pauseOnSpot ? 'checked' : ''}> Pause on new ?/$</label>
          <label style="cursor:pointer;"><input type="checkbox" id="cp-mtg-cb" ${CP.avoidMeetingRooms ? 'checked' : ''}> Avoid meeting rms</label>
          <label style="cursor:pointer;"><input type="checkbox" id="cp-autonote-cb" ${CP.autoNoteTraps ? 'checked' : ''}> Auto-note traps</label>
          <label style="cursor:pointer;"><input type="checkbox" id="cp-avoidnotes-cb" ${CP.avoidNotedTraps ? 'checked' : ''}> Avoid noted traps</label>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px;">
          <button id="cp-copy-task" style="padding:6px;background:#16a34a;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Copy Active Task</button>
          <button id="cp-copy-res" style="padding:6px;background:#d97706;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Copy Result</button>
        </div>
      `;

      const goMode = async (mode) => {
        stopExploring();
        const t = findBestTarget(getS(), mode);
        if (!t) return setToast(`No reachable ${mode} found yet.`);
        await navigateToGoal(t.x, t.y, t.label);
      };
      document.getElementById('cp-go-task').onclick = () => goMode('task');
      document.getElementById('cp-go-gift').onclick = () => goMode('gift');
      document.getElementById('cp-go-social').onclick = () => goMode('social');
      document.getElementById('cp-explore').onclick = () => (CP.exploring ? stopExploring('Stopped.') : startExploring());
      document.getElementById('cp-pause-cb').onchange = (e) => { CP.pauseOnSpot = e.target.checked; };
      document.getElementById('cp-mtg-cb').onchange = (e) => { CP.avoidMeetingRooms = e.target.checked; };
      document.getElementById('cp-autonote-cb').onchange = (e) => { CP.autoNoteTraps = e.target.checked; };
      document.getElementById('cp-avoidnotes-cb').onchange = (e) => { CP.avoidNotedTraps = e.target.checked; };
      document.getElementById('cp-copy-task').onclick = copyActiveTask;
      document.getElementById('cp-copy-res').onclick = copySignedResult;
    } else if (CP.hudTab === 'tasks') {
      const tasks = getReachableTasks(S);
      const hasTp = (S?.inventory?.teleport || 0) > 0;
      if (!tasks.length) {
        box.innerHTML = '<div style="color:#94a3b8;padding:6px;">No open tasks discovered yet. Use Auto-Explore to scan rooms.</div>';
      } else {
        box.innerHTML = `<div style="max-height:210px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;">
          ${tasks.slice(0, 15).map((t, i) => `
            <div style="display:flex;justify-content:space-between;align-items:center;background:#0f172a;padding:5px 7px;border-radius:6px;border:1px solid #1e293b;">
              <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:195px;">
                <b style="color:#e2e8f0;">${t.title}</b><br>
                <span style="font-size:10px;color:#94a3b8;">${t.steps}st (${t.sec}s) · ✓${t.solves}${t.marks ? ` · ${t.marks}m` : ''} · ${t.inMeetingRoom ? '⚠ ' : ''}${t.room}</span>
              </div>
              <div style="display:flex;gap:4px;">
                <button data-tgo="${i}" style="padding:3px 7px;background:#0284c7;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:700;">Go</button>
                ${hasTp ? `<button data-ttp="${i}" style="padding:3px 6px;background:#7c3aed;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Teleport here">⚡</button>` : ''}
              </div>
            </div>`).join('')}
        </div>`;
        box.querySelectorAll('[data-tgo]').forEach((b) => {
          b.onclick = async () => {
            stopExploring();
            const t = tasks[Number(b.dataset.tgo)];
            await navigateToGoal(t.x, t.y, t.title);
          };
        });
        box.querySelectorAll('[data-ttp]').forEach((b) => {
          b.onclick = async () => {
            stopExploring();
            const t = tasks[Number(b.dataset.ttp)];
            try { await getMaze().cmd({ t: 'use', perk: 'teleport', x: t.x, y: t.y }); setToast(`Teleported to ${t.title}!`); renderHUD(); }
            catch (e) { setToast(e.message || String(e)); }
          };
        });
      }
    } else if (CP.hudTab === 'tools') {
      box.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <button id="cp-export" style="padding:6px;background:#334155;color:#e2e8f0;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Export Map JSON</button>
          <button id="cp-import" style="padding:6px;background:#334155;color:#e2e8f0;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Import Team Map</button>
          <button id="cp-toggle-ov" style="padding:6px;background:#334155;color:#e2e8f0;border:none;border-radius:6px;cursor:pointer;">Overlay: ${CP.showOverlay ? 'ON' : 'OFF'}</button>
          <button id="cp-clear-path" style="padding:6px;background:#334155;color:#e2e8f0;border:none;border-radius:6px;cursor:pointer;">Clear Path</button>
        </div>
        <div style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.4;">
          • Toggle HUD: <b>Alt+M</b> · Stop walk: <b>Esc</b><br>
          • Red-tinted rooms = <b>Meeting Rooms</b> (auto-skipped during Explore).<br>
          • Orange dashed rings = student trap-warning notes (auto-avoided).
        </div>
      `;
      document.getElementById('cp-export').onclick = exportTeamMap;
      document.getElementById('cp-import').onclick = importTeamMap;
      document.getElementById('cp-toggle-ov').onclick = () => { CP.showOverlay = !CP.showOverlay; renderHUD(); };
      document.getElementById('cp-clear-path').onclick = () => { CP.activePath = []; CP.activeTarget = null; setToast('Path cleared.'); };
    }
  }

  function destroy() {
    stopExploring();
    stopNavigation();
    if (CP.rafId) cancelAnimationFrame(CP.rafId);
    if (CP.timerId) clearInterval(CP.timerId);
    CP.overlayCanvas?.remove();
    CP.hudEl?.remove();
  }

  function boot() {
    if (!window.maze || !document.getElementById('map')) {
      return setTimeout(boot, 250);
    }
    mountOverlay();
    mountHUD();
    window[GLOBAL_KEY] = {
      CP,
      getReachableTasks: () => getReachableTasks(getS()),
      findBestTarget: (mode) => findBestTarget(getS(), mode),
      checkAndAutoNoteTrap: () => checkAndAutoNoteTrap(getS()),
      travelAlongPath,
      navigateToGoal,
      stopNavigation,
      startExploring,
      stopExploring,
      copyActiveTask,
      copySignedResult,
      exportTeamMap,
      importTeamMap,
      destroy,
    };
  }

  boot();
})();
