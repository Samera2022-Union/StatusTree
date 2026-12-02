import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  buildGraphViewModel,
  computeSwimlaneLayout,
  evaluateTree,
  LAYOUT_CONSTANTS,
  loadAndEvaluateTree,
  packIntervals,
  parseStatusTreeDoc,
  worldWaypointsToCytoscape,
} from "../index.js";

describe("Swimlane + Orthogonal Bus Cable Organizer (理线器)", () => {
  it("Left-Edge interval packer separates overlapping spans and reuses tracks for disjoint spans", () => {
    const res = packIntervals(
      [
        { id: "a", start: 0, end: 100 },
        { id: "b", start: 50, end: 150 },
        { id: "c", start: 120, end: 220 }, // disjoint from a (100 + 14 <= 120)
      ],
      14,
    );
    expect(res.trackCount).toBe(2);
    expect(res.trackOf.get("a")).not.toBe(res.trackOf.get("b"));
    expect(res.trackOf.get("c")).toBe(res.trackOf.get("a"));
  });

  it("worldWaypointsToCytoscape round-trips exact world coordinates", () => {
    const src = { x: 100, y: 200 };
    const dst = { x: 700, y: 420 };
    const waypoints = [
      { x: 220, y: 200 },
      { x: 220, y: 310 },
      { x: 580, y: 310 },
      { x: 580, y: 420 },
    ];
    const { weights, distances } = worldWaypointsToCytoscape(src, dst, waypoints);
    const dx = dst.x - src.x;
    const dy = dst.y - src.y;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len;
    const ny = dx / len;

    waypoints.forEach((wp, i) => {
      const w = weights[i]!;
      const d = distances[i]!;
      const rx = src.x * (1 - w) + dst.x * w + nx * d;
      const ry = src.y * (1 - w) + dst.y * w + ny * d;
      expect(Math.abs(rx - wp.x)).toBeLessThan(0.05);
      expect(Math.abs(ry - wp.y)).toBeLessThan(0.05);
    });
  });

  it("produces zero node overlaps and zero orthogonal-bus node intersections on research & engineering templates", () => {
    const templatePaths = [
      path.resolve(process.cwd(), "examples/research-template.statustree.yaml"),
      path.resolve(process.cwd(), "examples/engineering-template.statustree.yaml"),
    ];

    for (const tplPath of templatePaths) {
      const { evaluated } = loadAndEvaluateTree(tplPath, { checkArtifacts: false });
      const graph = buildGraphViewModel(evaluated, { includeSoftEdges: true });

      for (const groupBy of ["track", "status"] as const) {
        const layout = computeSwimlaneLayout(evaluated, graph, { groupBy });

        expect(layout.lanes.length).toBeGreaterThanOrEqual(2);
        expect(Object.keys(layout.positions).length).toBe(graph.nodes.length);

        // 1. Check zero node bounding-box overlaps
        const boxes = graph.nodes.map((n) => {
          const p = layout.positions[n.id]!;
          const w = n.type === "gate" ? LAYOUT_CONSTANTS.GATE_W : LAYOUT_CONSTANTS.NODE_W;
          const h = n.type === "gate" ? LAYOUT_CONSTANTS.GATE_H : LAYOUT_CONSTANTS.NODE_H;
          return {
            id: n.id,
            left: p.x - w / 2,
            right: p.x + w / 2,
            top: p.y - h / 2,
            bottom: p.y + h / 2,
          };
        });

        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            const overlapX = a.left < b.right && a.right > b.left;
            const overlapY = a.top < b.bottom && a.bottom > b.top;
            expect(overlapX && overlapY, `Overlap between ${a.id} and ${b.id} (${groupBy})`).toBe(false);
          }
        }

        // 2. Check ALL routed interior orthogonal segments (horizontal AND vertical) never intersect any unrelated node box
        for (const e of graph.edges) {
          const geo = layout.edges[e.id]!;
          expect(geo).toBeDefined();
          if (geo.waypoints.length >= 2) {
            for (let k = 0; k < geo.waypoints.length - 1; k++) {
              const p1 = geo.waypoints[k]!;
              const p2 = geo.waypoints[k + 1]!;
              const xMin = Math.min(p1.x, p2.x);
              const xMax = Math.max(p1.x, p2.x);
              const yMin = Math.min(p1.y, p2.y);
              const yMax = Math.max(p1.y, p2.y);
              for (const box of boxes) {
                if (box.id === e.from || box.id === e.to) continue;
                const hitsX = xMax > box.left && xMin < box.right;
                const hitsY = yMax > box.top && yMin < box.bottom;
                expect(
                  hitsX && hitsY,
                  `Routed seg ${k} of ${e.from}->${e.to} (${p1.x},${p1.y})->(${p2.x},${p2.y}) intersected ${box.id} (${groupBy})`,
                ).toBe(false);
              }
            }
          }
        }
      }
    }
  });

  it("places suspended nodes in their own status swimlane when groupBy='status'", () => {
    const doc = parseStatusTreeDoc({
      version: 1,
      project: { id: "status-lane-demo", name: "Status Lane Demo" },
      tracks: [{ id: "main", name: "Main", order: 0 }],
      nodes: [
        { id: "a", track: "main", title: "Active", status: "in_progress" },
        { id: "b", track: "main", title: "Paused", status: "suspended", progress: 40 },
        { id: "c", track: "main", title: "Done", status: "completed" },
      ],
    });
    const ev = evaluateTree(doc);
    const graph = buildGraphViewModel(ev);
    const layout = computeSwimlaneLayout(ev, graph, { groupBy: "status" });

    const suspendedLane = layout.lanes.find((l) => l.id === "suspended");
    expect(suspendedLane).toBeDefined();
    expect(suspendedLane!.label).toBe("已暂停");
    expect(suspendedLane!.subtitle).toBe("1 项");
    const posB = layout.positions["n:b"]!;
    expect(posB.y).toBeGreaterThanOrEqual(suspendedLane!.topY);
    expect(posB.y).toBeLessThanOrEqual(suspendedLane!.bottomY);
  });

  it("places ended nodes in their own status swimlane when groupBy='status'", () => {
    const doc = parseStatusTreeDoc({
      version: 1,
      project: { id: "ended-lane-demo", name: "Ended Lane Demo" },
      tracks: [{ id: "main", name: "Main", order: 0 }],
      nodes: [
        { id: "root", track: "main", title: "Topic Root", status: "ended" },
        { id: "child", track: "main", title: "Done Child", status: "completed", depends_on: "root" },
      ],
    });
    const ev = evaluateTree(doc);
    const graph = buildGraphViewModel(ev);
    const layout = computeSwimlaneLayout(ev, graph, { groupBy: "status" });

    const endedLane = layout.lanes.find((l) => l.id === "ended");
    expect(endedLane).toBeDefined();
    expect(endedLane!.label).toBe("已结题方向");
    expect(endedLane!.subtitle).toBe("1 项");
    const posRoot = layout.positions["n:root"]!;
    expect(posRoot.y).toBeGreaterThanOrEqual(endedLane!.topY);
    expect(posRoot.y).toBeLessThanOrEqual(endedLane!.bottomY);
  });

  it("places baseline nodes in the top global baseline swimlane when groupBy='status'", () => {
    const doc = parseStatusTreeDoc({
      version: 1,
      project: { id: "baseline-lane-demo", name: "Baseline Lane Demo" },
      tracks: [{ id: "main", name: "Main", order: 0 }],
      nodes: [
        { id: "base", track: "main", title: "Global Baseline", status: "baseline", progress: 50 },
        { id: "work", track: "main", title: "Regular Work", status: "in_progress" },
      ],
    });
    const ev = evaluateTree(doc);
    const graph = buildGraphViewModel(ev);
    const layout = computeSwimlaneLayout(ev, graph, { groupBy: "status" });

    const baselineLane = layout.lanes.find((l) => l.id === "baseline");
    expect(baselineLane).toBeDefined();
    expect(baselineLane!.label).toContain("全局基线");
    expect(layout.lanes[0]!.id).toBe("baseline");
    const posBase = layout.positions["n:base"]!;
    expect(posBase.y).toBeGreaterThanOrEqual(baselineLane!.topY);
    expect(posBase.y).toBeLessThanOrEqual(baselineLane!.bottomY);
  });
});
