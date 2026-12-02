/**
 * Swimlane + Orthogonal Bus Cable Organizer ("泳道 + 正交理线器").
 *
 * Solves tangled multi-track dependency graphs by:
 * 1. Organizing nodes into crisp horizontal swimlanes (by parallel Track or by Status)
 *    with X-axis aligned to compacted topological stages (L0, L1, ...).
 * 2. Reserving dedicated horizontal inter-lane Cable Corridors (线槽走廊) and
 *    vertical inter-column Gutters (竖向理线槽) so NO wire cuts across node cards.
 * 3. Running VLSI Left-Edge interval coloring on every horizontal corridor and
 *    vertical gutter so overlapping wires get strictly separated parallel bus rails
 *    (cable-comb spacing) with rounded 90° bends and fanned entry ports.
 */

import type { EvaluatedTree } from "./engine.js";
import type { GraphEdgeVM, GraphNodeVM, GraphViewModel } from "./graphView.js";
import type { DerivedState } from "./schema.js";

export type SwimlaneGroupBy = "track" | "status";

export interface SwimlaneBand {
  id: string;
  label: string;
  subtitle?: string;
  color: string;
  topY: number;
  bottomY: number;
  height: number;
  leftX: number;
  rightX: number;
}

export interface StageColumnGuide {
  colIndex: number;
  depthLabel: string;
  centerX: number;
  leftX: number;
  rightX: number;
}

export interface RoutedEdgeGeometry {
  edgeId: string;
  kind: "straight" | "segments";
  waypoints: Array<{ x: number; y: number }>;
  segmentWeights: number[];
  segmentDistances: number[];
  sourceEndpoint: string;
  targetEndpoint: string;
  crossLane: boolean;
  corridorIndex?: number;
}

export interface SwimlaneLayoutResult {
  positions: Record<string, { x: number; y: number }>;
  edges: Record<string, RoutedEdgeGeometry>;
  lanes: SwimlaneBand[];
  columns: StageColumnGuide[];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export const LAYOUT_CONSTANTS = {
  NODE_W: 196,
  NODE_H: 56,
  GATE_W: 44,
  GATE_H: 24,
  ROW_GAP: 26,
  LANE_PAD_Y: 22,
  BASE_COL_GAP: 86,
  GATE_LEVEL_STEP: 78,
  WIRE_PITCH: 11,
  MIN_CORRIDOR_H: 42,
  CORRIDOR_PAD: 16,
  LANE_HEADER_W: 210,
} as const;

interface StatusLaneSpec {
  id: string;
  label: string;
  color: string;
  match: (state: DerivedState, activeFocus: boolean) => boolean;
}

const STATUS_LANES: StatusLaneSpec[] = [
  {
    id: "baseline",
    label: "⭐ 全局基线 / 目标",
    color: "#facc15",
    match: (s) => s === "baseline",
  },
  {
    id: "focus-active",
    label: "进行中 & 当前焦点",
    color: "#38bdf8",
    match: (s, f) => s === "in_progress" || f,
  },
  {
    id: "suspended",
    label: "已暂停",
    color: "#a855f7",
    match: (s) => s === "suspended",
  },
  {
    id: "waiting-review",
    label: "等待人类 / 外部确认",
    color: "#fbbf24",
    match: (s) => s === "waiting_review",
  },
  {
    id: "ready",
    label: "可立即推进前沿",
    color: "#818cf8",
    match: (s) => s === "ready",
  },
  {
    id: "stopped-invalid",
    label: "停点 / 反例 / 异常",
    color: "#fb7185",
    match: (s) => s === "stopped" || s === "invalid",
  },
  {
    id: "blocked",
    label: "前置阻塞等待",
    color: "#64748b",
    match: (s) => s === "blocked",
  },
  {
    id: "completed",
    label: "已完成里程碑",
    color: "#34d399",
    match: (s) => s === "completed",
  },
  {
    id: "ended",
    label: "已结题方向",
    color: "#2dd4bf",
    match: (s) => s === "ended",
  },
  {
    id: "deferred",
    label: "已搁置",
    color: "#475569",
    match: (s) => s === "deferred",
  },
];

interface IntervalItem {
  id: string;
  start: number;
  end: number;
}

/**
 * Classic VLSI Left-Edge interval coloring algorithm:
 * Assigns non-overlapping parallel bus track indices (0, 1, 2, ...) to 1D spans.
 */
export function packIntervals(
  items: IntervalItem[],
  gap = 14,
): { trackOf: Map<string, number>; trackCount: number } {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const trackEnds: number[] = [];
  const trackOf = new Map<string, number>();

  for (const item of sorted) {
    let placed = -1;
    for (let t = 0; t < trackEnds.length; t++) {
      if (trackEnds[t]! + gap <= item.start) {
        placed = t;
        trackEnds[t] = item.end;
        break;
      }
    }
    if (placed === -1) {
      placed = trackEnds.length;
      trackEnds.push(item.end);
    }
    trackOf.set(item.id, placed);
  }

  return { trackOf, trackCount: trackEnds.length };
}

/**
 * Convert world waypoints into Cytoscape `segment-weights` & `segment-distances`
 * under `edge-distances: "node-position"` (vectorNormInverse = (-dy/L, dx/L)).
 */
export function worldWaypointsToCytoscape(
  src: { x: number; y: number },
  dst: { x: number; y: number },
  waypoints: Array<{ x: number; y: number }>,
): { weights: number[]; distances: number[] } {
  const dx = dst.x - src.x;
  const dy = dst.y - src.y;
  const lenSq = dx * dx + dy * dy;
  const len = Math.sqrt(lenSq);
  if (len < 1e-6 || waypoints.length === 0) {
    return { weights: [], distances: [] };
  }
  const weights: number[] = [];
  const distances: number[] = [];
  for (const p of waypoints) {
    const rx = p.x - src.x;
    const ry = p.y - src.y;
    const w = (rx * dx + ry * dy) / lenSq;
    const d = (rx * -dy + ry * dx) / len;
    weights.push(Number(w.toFixed(5)));
    distances.push(Number(d.toFixed(2)));
  }
  return { weights, distances };
}

function dedupeWaypoints(pts: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1.5) {
      out.push(p);
    }
  }
  // Remove collinear middle points
  const clean: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < out.length; i++) {
    const p = out[i]!;
    if (i > 0 && i < out.length - 1) {
      const a = clean[clean.length - 1]!;
      const c = out[i + 1]!;
      const sameX = Math.abs(a.x - p.x) < 1 && Math.abs(p.x - c.x) < 1;
      const sameY = Math.abs(a.y - p.y) < 1 && Math.abs(p.y - c.y) < 1;
      if (sameX || sameY) continue;
    }
    clean.push(p);
  }
  return clean;
}

export function computeSwimlaneLayout(
  evaluated: EvaluatedTree,
  graph: GraphViewModel,
  options: { groupBy?: SwimlaneGroupBy } = {},
): SwimlaneLayoutResult {
  const groupBy: SwimlaneGroupBy = options.groupBy ?? "track";
  const {
    NODE_W,
    NODE_H,
    GATE_W,
    GATE_H,
    ROW_GAP,
    LANE_PAD_Y,
    BASE_COL_GAP,
    GATE_LEVEL_STEP,
    WIRE_PITCH,
    MIN_CORRIDOR_H,
    CORRIDOR_PAD,
    LANE_HEADER_W,
  } = LAYOUT_CONSTANTS;

  const progressNodes = graph.nodes.filter(
    (n): n is Extract<GraphNodeVM, { type: "node" }> => n.type === "node",
  );
  const gateNodes = graph.nodes.filter(
    (n): n is Extract<GraphNodeVM, { type: "gate" }> => n.type === "gate",
  );

  if (progressNodes.length === 0) {
    return {
      positions: {},
      edges: {},
      lanes: [],
      columns: [],
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
    };
  }

  const nodeByGraphId = new Map<string, GraphNodeVM>();
  for (const n of graph.nodes) nodeByGraphId.set(n.id, n);

  // Build adjacency for gate ownership discovery
  const outEdgesByNode = new Map<string, GraphEdgeVM[]>();
  const inEdgesByNode = new Map<string, GraphEdgeVM[]>();
  for (const e of graph.edges) {
    const o = outEdgesByNode.get(e.from) ?? [];
    o.push(e);
    outEdgesByNode.set(e.from, o);
    const i = inEdgesByNode.get(e.to) ?? [];
    i.push(e);
    inEdgesByNode.set(e.to, i);
  }

  // Trace each gate to its owning progress node and hop distance (gateLevel)
  const gateOwner = new Map<string, { targetGraphId: string; level: number }>();
  for (const g of gateNodes) {
    let cur = g.id;
    let level = 0;
    const seen = new Set<string>([cur]);
    while (true) {
      const outs = (outEdgesByNode.get(cur) ?? []).filter((e) => !e.soft);
      const next = outs[0]?.to;
      if (!next || seen.has(next)) break;
      seen.add(next);
      level++;
      const nextNode = nodeByGraphId.get(next);
      if (nextNode?.type === "node") {
        gateOwner.set(g.id, { targetGraphId: next, level });
        break;
      }
      cur = next;
    }
  }

  // ── 1. Assign Lanes ────────────────────────────────────────────────────────
  const laneMetaList: Array<{ id: string; label: string; subtitle?: string; color: string }> = [];
  const laneIndexByGraphId = new Map<string, number>();

  if (groupBy === "track") {
    const presentTracks = new Set(progressNodes.map((n) => n.trackId));
    const orderedTracks = [...evaluated.doc.tracks]
      .filter((t) => presentTracks.has(t.id))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

    for (const t of orderedTracks) {
      const tv = evaluated.tracks.find((x) => x.track.id === t.id);
      const subtitle = tv ? `${tv.counts.completed}/${tv.total} 已完成` : undefined;
      laneMetaList.push({
        id: t.id,
        label: t.name,
        subtitle,
        color: t.color ?? "#6366f1",
      });
    }
    const idxByTrack = new Map(laneMetaList.map((l, idx) => [l.id, idx]));
    for (const n of progressNodes) {
      let idx = idxByTrack.get(n.trackId);
      if (idx === undefined) {
        idx = laneMetaList.length;
        idxByTrack.set(n.trackId, idx);
        laneMetaList.push({ id: n.trackId, label: n.trackId, color: "#64748b" });
      }
      laneIndexByGraphId.set(n.id, idx);
    }
  } else {
    // Group by operational status
    const buckets = new Map<string, Extract<GraphNodeVM, { type: "node" }>[]>();
    for (const n of progressNodes) {
      const spec =
        STATUS_LANES.find((s) => s.match(n.state, n.activeFocus)) ?? STATUS_LANES[STATUS_LANES.length - 1]!;
      const arr = buckets.get(spec.id) ?? [];
      arr.push(n);
      buckets.set(spec.id, arr);
    }
    for (const spec of STATUS_LANES) {
      const items = buckets.get(spec.id);
      if (!items || items.length === 0) continue;
      const laneIdx = laneMetaList.length;
      laneMetaList.push({
        id: spec.id,
        label: spec.label,
        subtitle: `${items.length} 项`,
        color: spec.color,
      });
      for (const n of items) {
        laneIndexByGraphId.set(n.id, laneIdx);
      }
    }
  }

  // Assign each gate to its target's lane
  for (const g of gateNodes) {
    const info = gateOwner.get(g.id);
    laneIndexByGraphId.set(g.id, info ? (laneIndexByGraphId.get(info.targetGraphId) ?? 0) : 0);
  }

  // ── 2. Assign Compacted Stage Columns (X-axis) ─────────────────────────────
  const rawDepthByGraphId = new Map<string, number>();
  let maxRealDepth = 0;
  for (const n of progressNodes) {
    const d = evaluated.nodesById[n.nodeId]?.depth;
    if (d !== null && d !== undefined) {
      rawDepthByGraphId.set(n.id, d);
      if (d > maxRealDepth) maxRealDepth = d;
    }
  }
  for (const n of progressNodes) {
    if (!rawDepthByGraphId.has(n.id)) {
      rawDepthByGraphId.set(n.id, maxRealDepth + 1);
    }
  }

  const uniqueDepths = [...new Set(rawDepthByGraphId.values())].sort((a, b) => a - b);
  const colIndexByDepth = new Map(uniqueDepths.map((d, idx) => [d, idx]));
  const colByGraphId = new Map<string, number>();
  for (const n of progressNodes) {
    colByGraphId.set(n.id, colIndexByDepth.get(rawDepthByGraphId.get(n.id)!)!);
  }
  const numCols = uniqueDepths.length;

  // Track which progress nodes own at least one gate directly to their left
  const nodesWithGates = new Set<string>();
  for (const info of gateOwner.values()) {
    nodesWithGates.add(info.targetGraphId);
  }
  const maxGateLevelPerCol = new Array<number>(numCols).fill(0);
  for (const g of gateNodes) {
    const info = gateOwner.get(g.id);
    if (!info) continue;
    const col = colByGraphId.get(info.targetGraphId) ?? 0;
    if (info.level > maxGateLevelPerCol[col]!) {
      maxGateLevelPerCol[col] = info.level;
    }
  }

  // Compute initial column X centers (left of column 0 leaves room for lane header)
  const colLeft = new Array<number>(numCols).fill(0);
  const colCenter = new Array<number>(numCols).fill(0);
  const colRight = new Array<number>(numCols).fill(0);
  let cursorX = LANE_HEADER_W + 44;
  for (let c = 0; c < numCols; c++) {
    if (c > 0) {
      cursorX += BASE_COL_GAP + maxGateLevelPerCol[c]! * GATE_LEVEL_STEP;
    } else if (maxGateLevelPerCol[0]! > 0) {
      cursorX += maxGateLevelPerCol[0]! * GATE_LEVEL_STEP;
    }
    colLeft[c] = cursorX;
    colCenter[c] = cursorX + NODE_W / 2;
    colRight[c] = cursorX + NODE_W;
    cursorX += NODE_W;
  }

  // ── 3. Assign Sub-Rows within each (Lane, Col) Cell (Barycenter Ordered) ──
  const numLanes = laneMetaList.length;
  const cells: Array<Array<Array<Extract<GraphNodeVM, { type: "node" }>>>> = Array.from(
    { length: numLanes },
    () => Array.from({ length: numCols }, () => []),
  );
  for (const n of progressNodes) {
    const l = laneIndexByGraphId.get(n.id) ?? 0;
    const c = colByGraphId.get(n.id) ?? 0;
    cells[l]![c]!.push(n);
  }

  // Order nodes inside each cell left-to-right using barycenter of upstream hard predecessors
  const rowIndexByGraphId = new Map<string, number>();
  for (let c = 0; c < numCols; c++) {
    for (let l = 0; l < numLanes; l++) {
      const list = cells[l]![c]!;
      list.sort((a, b) => {
        const score = (node: Extract<GraphNodeVM, { type: "node" }>) => {
          const preds = evaluated.nodesById[node.nodeId]?.predecessors ?? [];
          const vals: number[] = [];
          for (const pid of preds) {
            const gId = `n:${pid}`;
            const pLane = laneIndexByGraphId.get(gId);
            const pRow = rowIndexByGraphId.get(gId);
            if (pLane !== undefined) {
              vals.push(pLane * 10 + (pRow ?? 0));
            }
          }
          if (vals.length === 0) return l * 10 + (evaluated.nodesById[node.nodeId]?.node.order ?? 0) * 0.01;
          return vals.reduce((s, v) => s + v, 0) / vals.length;
        };
        const sa = score(a);
        const sb = score(b);
        if (Math.abs(sa - sb) > 0.01) return sa - sb;
        return (
          (evaluated.nodesById[a.nodeId]?.node.order ?? 0) -
          (evaluated.nodesById[b.nodeId]?.node.order ?? 0)
        );
      });
      list.forEach((node, idx) => rowIndexByGraphId.set(node.id, idx));
    }
  }

  const maxRowsPerLane = cells.map((laneCells) =>
    Math.max(1, ...laneCells.map((arr) => arr.length)),
  );
  const laneInteriorHeight = maxRowsPerLane.map(
    (rows) => LANE_PAD_Y * 2 + rows * NODE_H + (rows - 1) * ROW_GAP,
  );

  // Preliminary X positions for all nodes & gates
  const posX = new Map<string, number>();
  for (const n of progressNodes) {
    posX.set(n.id, colCenter[colByGraphId.get(n.id)!]!);
  }
  for (const g of gateNodes) {
    const info = gateOwner.get(g.id);
    if (info) {
      const targetX = posX.get(info.targetGraphId) ?? colCenter[0]!;
      posX.set(g.id, targetX - NODE_W / 2 - info.level * GATE_LEVEL_STEP + 10);
    } else {
      posX.set(g.id, colCenter[0]!);
    }
  }

  const widthOf = (gId: string) =>
    nodeByGraphId.get(gId)?.type === "gate" ? GATE_W : NODE_W;
  const heightOf = (gId: string) =>
    nodeByGraphId.get(gId)?.type === "gate" ? GATE_H : NODE_H;

  // ── 4. Classify Edges & Reserve Horizontal Corridor Bus Rails ──────────────
  type RoutePlan =
    | { kind: "straight" }
    | { kind: "step"; gutterKey: string; trunkGroup?: string }
    | { kind: "corridor"; corridorIdx: number; outGutterKey: string; inGutterKey: string };

  const routePlanByEdge = new Map<string, RoutePlan>();
  const corridorSpans: Array<IntervalItem[]> = Array.from({ length: numLanes + 1 }, () => []);

  // Helper: check if any node sits strictly between two X coords on the same lane & row
  const hasInterveningSameRowNode = (
    laneIdx: number,
    rowIdx: number,
    xMin: number,
    xMax: number,
    excludeIds: Set<string>,
  ) => {
    for (let c = 0; c < numCols; c++) {
      const cell = cells[laneIdx]![c]!;
      for (const n of cell) {
        if (excludeIds.has(n.id)) continue;
        if (rowIndexByGraphId.get(n.id) !== rowIdx) continue;
        const nx = posX.get(n.id)!;
        if (nx > xMin && nx < xMax) return true;
      }
    }
    return false;
  };

  for (const e of graph.edges) {
    const srcNode = nodeByGraphId.get(e.from);
    const dstNode = nodeByGraphId.get(e.to);
    if (!srcNode || !dstNode) continue;

    const sx = posX.get(e.from)!;
    const tx = posX.get(e.to)!;
    const sLane = laneIndexByGraphId.get(e.from) ?? 0;
    const tLane = laneIndexByGraphId.get(e.to) ?? 0;
    const sCol =
      srcNode.type === "node"
        ? (colByGraphId.get(e.from) ?? 0)
        : (colByGraphId.get(gateOwner.get(e.from)?.targetGraphId ?? "") ?? 0);
    const tCol =
      dstNode.type === "node"
        ? (colByGraphId.get(e.to) ?? 0)
        : (colByGraphId.get(gateOwner.get(e.to)?.targetGraphId ?? "") ?? 0);

    // Gate -> its direct parent gate/node: crisp short step or straight
    if (srcNode.type === "gate") {
      routePlanByEdge.set(e.id, {
        kind: "step",
        gutterKey: `gate-out:${e.from}`,
      });
      continue;
    }

    const sRow = rowIndexByGraphId.get(e.from) ?? 0;
    const tRow =
      dstNode.type === "node"
        ? (rowIndexByGraphId.get(e.to) ?? 0)
        : (rowIndexByGraphId.get(gateOwner.get(e.to)?.targetGraphId ?? "") ?? 0);

    const isForward = tx > sx + widthOf(e.from) / 2 + widthOf(e.to) / 2;
    const isAdjacentCol =
      dstNode.type === "node"
        ? tCol === sCol + 1
        : tCol === sCol + 1;

    // Case A: Direct horizontal straight edge (same lane, same row, no box between)
    if (
      !e.soft &&
      isForward &&
      sLane === tLane &&
      sRow === tRow &&
      !hasInterveningSameRowNode(sLane, sRow, sx, tx, new Set([e.from, e.to]))
    ) {
      routePlanByEdge.set(e.id, { kind: "straight" });
      continue;
    }

    // Case B: Adjacent column stepped edge (either same lane or adjacent lane, no intervening columns!)
    if (!e.soft && isForward && isAdjacentCol && Math.abs(sLane - tLane) <= 1) {
      routePlanByEdge.set(e.id, {
        kind: "step",
        gutterKey: `col-gap:${sCol}`,
        trunkGroup: sLane === tLane ? `fanout:${e.from}:col:${sCol}` : undefined,
      });
      continue;
    }

    // Case C: Long-span, multi-lane cross-track, soft relation, or back-edge -> Route cleanly in horizontal Cable Corridor!
    let corridorIdx: number;
    if (sLane === tLane) {
      // Forward long-span goes along bottom edge of lane; back-edge goes along top edge!
      corridorIdx = isForward ? sLane + 1 : sLane;
    } else if (sLane < tLane) {
      // Going downward: place bus in the corridor immediately above destination lane
      corridorIdx = tLane;
    } else {
      // Going upward: place bus in the corridor immediately above source lane
      corridorIdx = sLane;
    }
    corridorIdx = Math.max(0, Math.min(numLanes, corridorIdx));

    const approxOutX = sx + widthOf(e.from) / 2 + 20;
    const approxInX = tx - widthOf(e.to) / 2 - 20;
    corridorSpans[corridorIdx]!.push({
      id: e.id,
      start: Math.min(approxOutX, approxInX),
      end: Math.max(approxOutX, approxInX),
    });

    routePlanByEdge.set(e.id, {
      kind: "corridor",
      corridorIdx,
      outGutterKey: `col-gap:${sCol}`,
      inGutterKey:
        dstNode.type === "gate"
          ? `gate-in:${e.to}`
          : nodesWithGates.has(e.to)
            ? `node-in:${e.to}`
            : `col-gap:${Math.max(0, tCol - 1)}`,
    });
  }

  // Run Left-Edge interval coloring on every horizontal corridor
  const corridorPacked = corridorSpans.map((spans) => packIntervals(spans, 16));
  const corridorHeight = corridorPacked.map((p) =>
    p.trackCount === 0
      ? MIN_CORRIDOR_H
      : Math.max(MIN_CORRIDOR_H, CORRIDOR_PAD * 2 + (p.trackCount - 1) * WIRE_PITCH + 10),
  );

  // ── 5. Compute Exact Lane Y Coordinates & Node Y Coordinates ───────────────
  const laneTopY: number[] = [];
  const laneBottomY: number[] = [];
  const corridorTopY: number[] = [];
  let cursorY = 48; // top space for Stage column headers

  for (let l = 0; l < numLanes; l++) {
    corridorTopY[l] = cursorY;
    cursorY += corridorHeight[l]!;
    laneTopY[l] = cursorY;
    cursorY += laneInteriorHeight[l]!;
    laneBottomY[l] = cursorY;
  }
  corridorTopY[numLanes] = cursorY;
  cursorY += corridorHeight[numLanes]!;

  const posY = new Map<string, number>();
  for (let l = 0; l < numLanes; l++) {
    const laneTop = laneTopY[l]!;
    const laneH = laneInteriorHeight[l]!;
    for (let c = 0; c < numCols; c++) {
      const cell = cells[l]![c]!;
      if (cell.length === 0) continue;
      // Vertically center shorter columns inside the lane for visual balance!
      const blockH = cell.length * NODE_H + (cell.length - 1) * ROW_GAP;
      const startY = laneTop + (laneH - blockH) / 2 + NODE_H / 2;
      cell.forEach((node, idx) => {
        posY.set(node.id, startY + idx * (NODE_H + ROW_GAP));
      });
    }
  }

  // Place gate Y positions aligned neatly to their target node (with slight offset if multiple sibling gates)
  const usedGatePos: Array<{ x: number; y: number }> = [];
  for (const g of gateNodes) {
    const info = gateOwner.get(g.id);
    let y = info ? (posY.get(info.targetGraphId) ?? laneTopY[0]! + 40) : laneTopY[0]! + 40;
    const gx = posX.get(g.id)!;
    // Avoid collision with another gate at same x/y
    while (usedGatePos.some((p) => Math.abs(p.x - gx) < 30 && Math.abs(p.y - y) < 30)) {
      y += 32;
    }
    usedGatePos.push({ x: gx, y });
    posY.set(g.id, y);
  }

  const positions: Record<string, { x: number; y: number }> = {};
  for (const n of graph.nodes) {
    positions[n.id] = {
      x: Math.round(posX.get(n.id) ?? 0),
      y: Math.round(posY.get(n.id) ?? 0),
    };
  }

  // ── 6. Compute Port Vertical Offsets (Comb Fan-In / Fan-Out on Cards) ──────
  const inPortPctByEdge = new Map<string, number>();
  const outPortPctByEdge = new Map<string, number>();

  for (const n of graph.nodes) {
    const ins = inEdgesByNode.get(n.id) ?? [];
    if (ins.length > 1) {
      // Sort incoming edges by source Y so top wires take upper ports, bottom take lower ports
      const sortedIns = [...ins].sort(
        (a, b) => (positions[a.from]?.y ?? 0) - (positions[b.from]?.y ?? 0),
      );
      const maxSpread = n.type === "gate" ? 28 : 30; // +/- % of node height
      sortedIns.forEach((edge, idx) => {
        const t = sortedIns.length === 1 ? 0 : (idx / (sortedIns.length - 1)) * 2 - 1;
        inPortPctByEdge.set(edge.id, Math.round(t * maxSpread));
      });
    } else if (ins.length === 1) {
      inPortPctByEdge.set(ins[0]!.id, 0);
    }

    const outs = outEdgesByNode.get(n.id) ?? [];
    if (outs.length > 1) {
      // Only spread outgoing ports for non-shared corridor/soft edges
      const sortedOuts = [...outs].sort(
        (a, b) => (positions[a.to]?.y ?? 0) - (positions[b.to]?.y ?? 0),
      );
      const maxSpread = n.type === "gate" ? 20 : 24;
      sortedOuts.forEach((edge, idx) => {
        const plan = routePlanByEdge.get(edge.id);
        if (plan?.kind === "step" && plan.trunkGroup) {
          // Fan-out trunk shares clean center exit!
          outPortPctByEdge.set(edge.id, 0);
        } else {
          const t = sortedOuts.length === 1 ? 0 : (idx / (sortedOuts.length - 1)) * 2 - 1;
          outPortPctByEdge.set(edge.id, Math.round(t * maxSpread));
        }
      });
    } else if (outs.length === 1) {
      outPortPctByEdge.set(outs[0]!.id, 0);
    }
  }

  // ── 7. Pack Vertical Drop Gutters (So Vertical Drops Never Overlap!) ───────
  interface VerticalSegReq {
    reqId: string;
    gutterKey: string;
    minX: number;
    maxX: number;
    yStart: number;
    yEnd: number;
  }

  const vReqsByGutter = new Map<string, VerticalSegReq[]>();
  const addVReq = (req: VerticalSegReq) => {
    const arr = vReqsByGutter.get(req.gutterKey) ?? [];
    arr.push(req);
    vReqsByGutter.set(req.gutterKey, arr);
  };

  // Compute corridor exact Y rail for each corridor edge
  const railYByEdge = new Map<string, number>();
  for (const e of graph.edges) {
    const plan = routePlanByEdge.get(e.id);
    if (plan?.kind !== "corridor") continue;
    const packed = corridorPacked[plan.corridorIdx]!;
    const trackIdx = packed.trackOf.get(e.id) ?? 0;
    const h = corridorHeight[plan.corridorIdx]!;
    const totalUsed = Math.max(0, (packed.trackCount - 1) * WIRE_PITCH);
    const startY = corridorTopY[plan.corridorIdx]! + (h - totalUsed) / 2;
    railYByEdge.set(e.id, startY + trackIdx * WIRE_PITCH);
  }

  const gutterBounds = (
    gutterKey: string,
    fallbackMin: number,
    fallbackMax: number,
  ): { minX: number; maxX: number } => {
    if (gutterKey.startsWith("col-gap:")) {
      const c = Number(gutterKey.slice("col-gap:".length));
      if (c >= 0 && c < numCols - 1) {
        const nextGateReserve =
          maxGateLevelPerCol[c + 1]! > 0
            ? maxGateLevelPerCol[c + 1]! * GATE_LEVEL_STEP + 24
            : 16;
        const minX = colRight[c]! + 16;
        const maxX = Math.max(minX + 12, colLeft[c + 1]! - nextGateReserve);
        return { minX, maxX };
      }
      if (c >= numCols - 1) {
        const rightMost = colRight[numCols - 1]!;
        return { minX: rightMost + 18, maxX: rightMost + 64 };
      }
    }
    return { minX: fallbackMin, maxX: fallbackMax };
  };

  // Collect vertical segment requests
  const seenTrunkGroups = new Set<string>();
  for (const e of graph.edges) {
    const plan = routePlanByEdge.get(e.id);
    if (!plan || plan.kind === "straight") continue;
    const src = positions[e.from]!;
    const dst = positions[e.to]!;
    const sPortY = src.y + ((outPortPctByEdge.get(e.id) ?? 0) / 100) * heightOf(e.from);
    const tPortY = dst.y + ((inPortPctByEdge.get(e.id) ?? 0) / 100) * heightOf(e.to);

    if (plan.kind === "step") {
      if (plan.trunkGroup) {
        if (!seenTrunkGroups.has(plan.trunkGroup)) {
          seenTrunkGroups.add(plan.trunkGroup);
          const groupEdges = graph.edges.filter((other) => {
            const op = routePlanByEdge.get(other.id);
            return op?.kind === "step" && op.trunkGroup === plan.trunkGroup;
          });
          const ys = [sPortY, ...groupEdges.map((ge) => positions[ge.to]!.y)];
          const b = gutterBounds(
            plan.gutterKey,
            src.x + widthOf(e.from) / 2 + 12,
            dst.x - widthOf(e.to) / 2 - 12,
          );
          addVReq({
            reqId: plan.trunkGroup,
            gutterKey: plan.gutterKey,
            minX: b.minX,
            maxX: b.maxX,
            yStart: Math.min(...ys),
            yEnd: Math.max(...ys),
          });
        }
      } else {
        const minX = src.x + widthOf(e.from) / 2 + 12;
        const maxX = Math.max(minX + 16, dst.x - widthOf(e.to) / 2 - 12);
        const b = gutterBounds(plan.gutterKey, minX, maxX);
        addVReq({
          reqId: `step:${e.id}`,
          gutterKey: plan.gutterKey,
          minX: Math.max(minX, b.minX),
          maxX: Math.min(maxX, b.maxX),
          yStart: Math.min(sPortY, tPortY),
          yEnd: Math.max(sPortY, tPortY),
        });
      }
    } else if (plan.kind === "corridor") {
      const ry = railYByEdge.get(e.id)!;
      const outMin = src.x + widthOf(e.from) / 2 + 14;
      const outB = gutterBounds(plan.outGutterKey, outMin, outMin + 44);
      addVReq({
        reqId: `out:${e.id}`,
        gutterKey: plan.outGutterKey,
        minX: Math.max(outMin, outB.minX),
        maxX: Math.max(outMin + 24, outB.maxX),
        yStart: Math.min(sPortY, ry),
        yEnd: Math.max(sPortY, ry),
      });

      const isGateDst = nodeByGraphId.get(e.to)?.type === "gate";
      const isTightIn = isGateDst || nodesWithGates.has(e.to);
      const inMax = dst.x - widthOf(e.to) / 2 - (isTightIn ? 8 : 14);
      const inMin = isTightIn ? dst.x - widthOf(e.to) / 2 - 26 : inMax - 44;
      const inB = isTightIn
        ? { minX: inMin, maxX: inMax }
        : gutterBounds(plan.inGutterKey, inMin, inMax);
      addVReq({
        reqId: `in:${e.id}`,
        gutterKey: plan.inGutterKey,
        minX: isTightIn ? inB.minX : Math.min(inMax - 24, inB.minX),
        maxX: Math.min(inMax, inB.maxX),
        yStart: Math.min(tPortY, ry),
        yEnd: Math.max(tPortY, ry),
      });
    }
  }

  // Pack vertical segments within each gutter using Left-Edge coloring!
  const vXByReqId = new Map<string, number>();
  for (const [, reqs] of vReqsByGutter.entries()) {
    const packed = packIntervals(
      reqs.map((r) => ({ id: r.reqId, start: r.yStart, end: r.yEnd })),
      10,
    );
    const count = Math.max(1, packed.trackCount);
    for (const r of reqs) {
      const slot = packed.trackOf.get(r.reqId) ?? 0;
      const spanW = Math.max(0, r.maxX - r.minX);
      const step = count <= 1 ? 0 : Math.min(11, spanW / (count - 1));
      const totalUsed = step * (count - 1);
      const startX = r.minX + Math.max(0, (spanW - totalUsed) / 2);
      vXByReqId.set(r.reqId, Math.round(startX + slot * step));
    }
  }

  // ── 8. Build Final Cytoscape Edge Geometries ───────────────────────────────
  const edges: Record<string, RoutedEdgeGeometry> = {};

  for (const e of graph.edges) {
    const plan = routePlanByEdge.get(e.id);
    const src = positions[e.from];
    const dst = positions[e.to];
    if (!plan || !src || !dst) continue;

    const sLane = laneIndexByGraphId.get(e.from) ?? 0;
    const tLane = laneIndexByGraphId.get(e.to) ?? 0;
    const crossLane = sLane !== tLane;

    const outPct = outPortPctByEdge.get(e.id) ?? 0;
    const inPct = inPortPctByEdge.get(e.id) ?? 0;
    const sourceEndpoint = `50% ${outPct}%`;
    const targetEndpoint = `-50% ${inPct}%`;

    const sPortY = src.y + (outPct / 100) * heightOf(e.from);
    const tPortY = dst.y + (inPct / 100) * heightOf(e.to);

    if (plan.kind === "straight") {
      edges[e.id] = {
        edgeId: e.id,
        kind: "straight",
        waypoints: [],
        segmentWeights: [],
        segmentDistances: [],
        sourceEndpoint: "50% 0%",
        targetEndpoint: "-50% 0%",
        crossLane,
      };
      continue;
    }

    let rawWaypoints: Array<{ x: number; y: number }> = [];
    let corridorIndex: number | undefined;

    if (plan.kind === "step") {
      const reqId = plan.trunkGroup ?? `step:${e.id}`;
      const vx =
        vXByReqId.get(reqId) ??
        Math.round((src.x + widthOf(e.from) / 2 + dst.x - widthOf(e.to) / 2) / 2);
      rawWaypoints = [
        { x: vx, y: sPortY },
        { x: vx, y: tPortY },
      ];
    } else if (plan.kind === "corridor") {
      corridorIndex = plan.corridorIdx;
      const ry = railYByEdge.get(e.id)!;
      const vxOut = vXByReqId.get(`out:${e.id}`) ?? src.x + widthOf(e.from) / 2 + 22;
      const vxIn = vXByReqId.get(`in:${e.id}`) ?? dst.x - widthOf(e.to) / 2 - 22;
      rawWaypoints = [
        { x: vxOut, y: sPortY },
        { x: vxOut, y: ry },
        { x: vxIn, y: ry },
        { x: vxIn, y: tPortY },
      ];
    }

    const waypoints = dedupeWaypoints(rawWaypoints);
    const { weights, distances } = worldWaypointsToCytoscape(src, dst, waypoints);

    edges[e.id] = {
      edgeId: e.id,
      kind: waypoints.length > 0 ? "segments" : "straight",
      waypoints,
      segmentWeights: weights,
      segmentDistances: distances,
      sourceEndpoint,
      targetEndpoint,
      crossLane,
      corridorIndex,
    };
  }

  // ── 9. Build Swimlane Bands & Stage Column Guides for SVG Backdrop ─────────
  const minX = 16;
  const maxX = (colRight[numCols - 1] ?? 400) + 72;

  const lanes: SwimlaneBand[] = laneMetaList.map((meta, idx) => ({
    id: meta.id,
    label: meta.label,
    subtitle: meta.subtitle,
    color: meta.color,
    topY: laneTopY[idx]!,
    bottomY: laneBottomY[idx]!,
    height: laneInteriorHeight[idx]!,
    leftX: minX,
    rightX: maxX,
  }));

  const columns: StageColumnGuide[] = uniqueDepths.map((depthVal, idx) => ({
    colIndex: idx,
    depthLabel: depthVal > maxRealDepth ? "环/未分层" : `Stage L${depthVal}`,
    centerX: colCenter[idx]!,
    leftX: colLeft[idx]!,
    rightX: colRight[idx]!,
  }));

  return {
    positions,
    edges,
    lanes,
    columns,
    bounds: {
      minX,
      maxX,
      minY: 16,
      maxY: cursorY + 24,
    },
  };
}
