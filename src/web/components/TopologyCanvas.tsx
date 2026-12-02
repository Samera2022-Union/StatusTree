import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import cytoscape from "cytoscape";
import dagre from "cytoscape-dagre";
import {
  Maximize2,
  ZoomIn,
  ZoomOut,
  Crosshair,
  ExternalLink,
  ScanSearch,
} from "lucide-react";
import type { EvaluatedTree, GraphViewModel, TagMatchMode } from "../api.js";
import type { ChapterPartition } from "../../core/chapters.js";
import {
  resolveTagColor,
  resolveTagLabel,
  type DerivedState,
} from "../../core/schema.js";
import {
  collectGraphTaskChainIds,
  nodeMatchesTagFilter,
  toGraphNodeId,
} from "../../core/graphView.js";
import { STATUSTREE_GITHUB_URL } from "../../core/exporters.js";
import {
  computeSwimlaneLayout,
  LAYOUT_CONSTANTS,
  type SwimlaneLayoutResult,
} from "../../core/layout.js";

cytoscape.use(dagre as never);

export type LayoutMode = "swimlane-track" | "swimlane-status" | "dagre-lr" | "dagre-tb";

export interface TopologyCanvasHandle {
  fit: () => void;
  focusNode: (nodeId: string) => void;
  zoomToReadable: (targetNodeId?: string | null) => void;
  focusChapterNodes: (nodeIds: string[]) => void;
  exportPngDataUrl: () => string | null;
}

interface TopologyCanvasProps {
  graph: GraphViewModel | null;
  evaluated: EvaluatedTree | null;
  chapterPartition?: ChapterPartition | null;
  dark: boolean;
  layoutMode: LayoutMode;
  calmCrossLane: boolean;
  includeSoftEdges?: boolean;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onQuickToggleComplete?: (nodeId: string, currentState: DerivedState) => void;
  highlightCriticalPath: boolean;
  highlightTagIds?: string[];
  tagMatchMode?: TagMatchMode;
  dimmedNodeIds?: Set<string>;
  recentlyChangedNodeIds?: Set<string>;
  filterKey: string;
}

interface HoverTooltip {
  nodeId: string;
  label: string;
  state: DerivedState;
  trackName: string;
  trackColor?: string;
  tags?: string[];
  summary?: string;
  blockerSummary?: string | null;
  stopReason?: string;
  humanNote?: string;
  unlocksCount: number;
  activeFocus: boolean;
  spliceTitle?: string;
  spliceCount?: number;
}

const STATE_BADGE: Record<DerivedState, string> = {
  completed: "✓ 已完成",
  ended: "🏁 已结题",
  baseline: "⭐ 全局基线",
  in_progress: "● 进行中",
  suspended: "⏸ 已暂停",
  waiting_review: "⏳ 待确认",
  ready: "⚡ 可推进",
  blocked: "🔒 阻塞",
  stopped: "🛑 停点",
  deferred: "◦ 搁置",
  invalid: "⚠ 配置异常",
};

function getPalette(dark: boolean) {
  return dark
    ? {
        bg: "#0f1013",
        surface: "#17191e",
        border: "#2a2e38",
        text: "#e5e7eb",
        muted: "#9ca3af",
        completedBg: "#065f46",
        completedBorder: "#34d399",
        endedBg: "#134e4a",
        endedBorder: "#2dd4bf",
        endedText: "#f0fdfa",
        baselineBg: "#713f12",
        baselineBorder: "#facc15",
        baselineText: "#fef9c3",
        baselineGlow: "#facc15",
        inProgressBg: "#075985",
        inProgressBorder: "#38bdf8",
        suspendedBg: "#3b1d5e",
        suspendedBorder: "#c084fc",
        suspendedText: "#f3e8ff",
        reviewBg: "#78350f",
        reviewBorder: "#fbbf24",
        readyBg: "#3730a3",
        readyBorder: "#818cf8",
        blockedBg: "#1a1d24",
        blockedBorder: "#4b5563",
        blockedText: "#cbd5e1",
        stoppedBg: "#881337",
        stoppedBorder: "#fb7185",
        deferredBg: "#181a20",
        deferredBorder: "#475569",
        deferredText: "#94a3b8",
        invalidBg: "#9a3412",
        invalidBorder: "#fb923c",
        focusBorder: "#fde047",
        andEdge: "#6366f1",
        directEdge: "#7c8aa5",
        orEdge: "#94a3b8",
        notEdge: "#f87171",
        settledEdge: "#fb7185",
        informsEdge: "#2dd4bf",
        spawnsEdge: "#c084fc",
        refutesEdge: "#f43f5e",
        supersedesEdge: "#f59e0b",
        criticalEdge: "#facc15",
      }
    : {
        bg: "#f8fafc",
        surface: "#ffffff",
        border: "#cbd5e1",
        text: "#0f172a",
        muted: "#64748b",
        completedBg: "#10b981",
        completedBorder: "#059669",
        endedBg: "#0d9488",
        endedBorder: "#0f766e",
        endedText: "#ffffff",
        baselineBg: "#ca8a04",
        baselineBorder: "#854d0e",
        baselineText: "#ffffff",
        baselineGlow: "#eab308",
        inProgressBg: "#0284c7",
        inProgressBorder: "#0369a1",
        suspendedBg: "#f3e8ff",
        suspendedBorder: "#9333ea",
        suspendedText: "#581c87",
        reviewBg: "#fef3c7",
        reviewBorder: "#d97706",
        readyBg: "#4f46e5",
        readyBorder: "#4338ca",
        blockedBg: "#e2e8f0",
        blockedBorder: "#94a3b8",
        blockedText: "#334155",
        stoppedBg: "#e11d48",
        stoppedBorder: "#be123c",
        deferredBg: "#f1f5f9",
        deferredBorder: "#cbd5e1",
        deferredText: "#64748b",
        invalidBg: "#ea580c",
        invalidBorder: "#c2410c",
        focusBorder: "#eab308",
        andEdge: "#4f46e5",
        directEdge: "#64748b",
        orEdge: "#94a3b8",
        notEdge: "#ef4444",
        settledEdge: "#e11d48",
        informsEdge: "#0d9488",
        spawnsEdge: "#9333ea",
        refutesEdge: "#e11d48",
        supersedesEdge: "#d97706",
        criticalEdge: "#eab308",
      };
}

export const TopologyCanvas = React.forwardRef<TopologyCanvasHandle, TopologyCanvasProps>(
  function TopologyCanvas(
    {
      graph,
      evaluated,
      chapterPartition = null,
      dark,
      layoutMode,
      calmCrossLane,
      includeSoftEdges = true,
      selectedNodeId,
      onSelectNode,
      onQuickToggleComplete,
      highlightCriticalPath,
      highlightTagIds = [],
      tagMatchMode = "any",
      dimmedNodeIds,
      recentlyChangedNodeIds,
      filterKey,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const cyRef = useRef<cytoscape.Core | null>(null);
    const svgGroupRef = useRef<SVGGElement | null>(null);
    const tagOverlayGroupRef = useRef<SVGGElement | null>(null);
    const lastFilterKeyRef = useRef<string>("");
    const isPointerDownRef = useRef<boolean>(false);
    const prevSelectedNodeIdRef = useRef<string | null>(selectedNodeId);
    const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);
    const [zoomPct, setZoomPct] = useState<number>(100);

    const onSelectRef = useRef(onSelectNode);
    const onToggleRef = useRef(onQuickToggleComplete);
    const evaluatedRef = useRef(evaluated);
    const graphRef = useRef(graph);
    const selectedNodeIdRef = useRef(selectedNodeId);
    const includeSoftEdgesRef = useRef(includeSoftEdges);
    const chapterPartitionRef = useRef(chapterPartition);
    onSelectRef.current = onSelectNode;
    onToggleRef.current = onQuickToggleComplete;
    evaluatedRef.current = evaluated;
    graphRef.current = graph;
    selectedNodeIdRef.current = selectedNodeId;
    includeSoftEdgesRef.current = includeSoftEdges;
    chapterPartitionRef.current = chapterPartition;

    const applySelectedTaskChain = (cy: cytoscape.Core) => {
      cy.batch(() => {
        cy.elements()
          .unselect()
          .removeClass(
            "selected-chain outside-selected-chain selected-lineage dimmed highlighted hover-peek",
          );
        const selId = selectedNodeIdRef.current;
        const ev = evaluatedRef.current;
        const g = graphRef.current;
        if (!selId || !ev || !g) return;

        const sel = cy.getElementById(toGraphNodeId(selId));
        if (sel.length === 0) return;

        sel.select();
        const { nodeIds, edgeIds } = collectGraphTaskChainIds(ev, g, selId, {
          includeSoftEdges: includeSoftEdgesRef.current,
          chapterPartition: chapterPartitionRef.current,
        });

        cy.nodes().forEach((n) => {
          if (nodeIds.has(n.id())) {
            n.addClass("selected-chain");
          } else {
            n.addClass("outside-selected-chain");
          }
        });
        cy.edges().forEach((e) => {
          if (edgeIds.has(e.id())) {
            e.addClass("selected-chain");
          } else {
            e.addClass("outside-selected-chain");
          }
        });
      });
    };

    const isSwimlane =
      layoutMode === "swimlane-track" || layoutMode === "swimlane-status";

    const swimlaneLayout: SwimlaneLayoutResult | null = useMemo(() => {
      if (!isSwimlane || !evaluated || !graph || graph.nodes.length === 0) return null;
      return computeSwimlaneLayout(evaluated, graph, {
        groupBy: layoutMode === "swimlane-status" ? "status" : "track",
      });
    }, [isSwimlane, layoutMode, evaluated, graph]);

    const syncBackdropTransform = () => {
      const cy = cyRef.current;
      if (!cy) return;
      setZoomPct(Math.round(cy.zoom() * 100));
      const pan = cy.pan();
      const zoom = cy.zoom();
      const tf = `translate(${pan.x}, ${pan.y}) scale(${zoom})`;
      if (svgGroupRef.current) svgGroupRef.current.setAttribute("transform", tf);
      if (tagOverlayGroupRef.current) tagOverlayGroupRef.current.setAttribute("transform", tf);
    };

    const runZoomToReadable = (explicitTargetId?: string | null) => {
      const cy = cyRef.current;
      if (!cy) return;
      const ev = evaluatedRef.current;

      const pickNodeEle = (nid: string | null | undefined) => {
        if (!nid) return null;
        const el = cy.getElementById(toGraphNodeId(nid));
        return el.length > 0 ? el : null;
      };

      // 1. Explicit target -> 2. Currently selected -> 3. Active focus (non-dimmed) -> 4. Best active/visible non-dimmed node
      let target: cytoscape.CollectionArgument | null =
        pickNodeEle(explicitTargetId) ??
        pickNodeEle(selectedNodeId) ??
        pickNodeEle(
          ev?.stats.activeFocusIds.find(
            (id) => !dimmedNodeIds?.has(id) && pickNodeEle(id) !== null,
          ),
        );

      if (!target) {
        const allProgress = cy.nodes("node[kind='node']").not(".chapter-dimmed");
        const preferred = allProgress.filter(
          "[state='in_progress'], [state='waiting_review'], [state='ready']",
        );
        target =
          preferred.length > 0
            ? preferred.first()
            : allProgress.length > 0
              ? allProgress.first()
              : null;
      }

      const readableZoom = 1.0;
      if (target) {
        cy.animate({
          center: { eles: target },
          zoom: readableZoom,
          duration: 240,
        });
      } else {
        cy.animate({
          zoom: {
            level: readableZoom,
            renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
          },
          duration: 240,
        });
      }
    };

    const fitViewport = (cy: cytoscape.Core, layout: SwimlaneLayoutResult | null) => {
      if (!layout) {
        cy.fit(undefined, 40);
        syncBackdropTransform();
        return;
      }
      const w = cy.width();
      const h = cy.height();
      if (w <= 0 || h <= 0) return;
      const padX = 28;
      const padTop = 28;
      const padBottom = 64; // leave clear space above bottom legend bar
      const bw = Math.max(1, layout.bounds.maxX - layout.bounds.minX);
      const bh = Math.max(1, layout.bounds.maxY - layout.bounds.minY);
      const zoom = Math.max(
        0.18,
        Math.min(1.15, (w - padX * 2) / bw, (h - padTop - padBottom) / bh),
      );
      const cx = (layout.bounds.minX + layout.bounds.maxX) / 2;
      const cyWorld = (layout.bounds.minY + layout.bounds.maxY) / 2;
      const usableCenterY = padTop + (h - padTop - padBottom) / 2;
      cy.viewport({
        zoom,
        pan: {
          x: w / 2 - cx * zoom,
          y: usableCenterY - cyWorld * zoom,
        },
      });
      syncBackdropTransform();
    };

    useImperativeHandle(ref, () => ({
      fit: () => {
        const cy = cyRef.current;
        if (!cy) return;
        fitViewport(cy, swimlaneLayout);
      },
      focusNode: (nodeId: string) => {
        const cy = cyRef.current;
        if (!cy) return;
        const target = cy.getElementById(toGraphNodeId(nodeId));
        if (target.length > 0) {
          cy.elements().unselect();
          target.select();
          cy.animate({
            center: { eles: target },
            zoom: Math.max(cy.zoom(), 0.96),
            duration: 280,
          });
        }
      },
      zoomToReadable: (targetNodeId?: string | null) => {
        runZoomToReadable(targetNodeId);
      },
      focusChapterNodes: (nodeIds: string[]) => {
        const cy = cyRef.current;
        if (!cy || nodeIds.length === 0) return;
        let col = cy.collection();
        for (const nid of nodeIds) {
          const el = cy.getElementById(toGraphNodeId(nid));
          if (el.length > 0) col = col.union(el);
        }
        if (col.length === 0) return;
        const bb = col.boundingBox();
        const w = cy.width();
        const h = cy.height();
        if (w <= 0 || h <= 0) return;
        const padX = 56;
        const padTop = 70;
        const padBottom = 74;
        const rawZoom = Math.min(
          (w - padX * 2) / Math.max(1, bb.w),
          (h - padTop - padBottom) / Math.max(1, bb.h),
        );
        const zoom = Math.max(0.32, Math.min(1.05, rawZoom));
        const cx = (bb.x1 + bb.x2) / 2;
        const cyWorld = (bb.y1 + bb.y2) / 2;
        const usableCenterY = padTop + (h - padTop - padBottom) / 2;
        cy.animate({
          zoom,
          pan: {
            x: w / 2 - cx * zoom,
            y: usableCenterY - cyWorld * zoom,
          },
          duration: 260,
        });
      },
      exportPngDataUrl: () => {
        const cy = cyRef.current;
        if (!cy) return null;
        return cy.png({
          output: "base64uri",
          full: true,
          scale: 2,
          bg: dark ? "#0f1013" : "#f8fafc",
        });
      },
    }));

    // Build / rebuild Cytoscape graph
    useEffect(() => {
      const container = containerRef.current;
      if (!container || !graph) return;

      const p = getPalette(dark);
      const trackNameById = new Map(
        (evaluated?.doc.tracks ?? []).map((t) => [t.id, t.name]),
      );

      const elements: cytoscape.ElementDefinition[] = [];

      for (const n of graph.nodes) {
        const presetPos = swimlaneLayout?.positions[n.id];
        if (n.type === "node") {
          const prefix = `${n.activeFocus ? "🎯 " : ""}${n.state === "baseline" ? "⭐ " : ""}${n.isSplicePoint ? "✂ " : ""}`;
          const baseBadge =
            n.state === "in_progress" && n.progress !== undefined
              ? `● 进行中 ${n.progress}%`
              : n.state === "baseline" && n.progress !== undefined
                ? `⭐ 全局基线 ${n.progress}%`
                : n.state === "suspended" && n.progress !== undefined
                  ? `⏸ 已暂停 ${n.progress}%`
                  : n.state === "ready" && n.unlocksCount > 0
                    ? `⚡ 可推进 · 解锁 ${n.unlocksCount}`
                    : STATE_BADGE[n.state];
          const badge = n.isSplicePoint
            ? `${baseBadge} · 切分点 →${n.spliceDownstreamCount ?? 0}`
            : baseBadge;
          const displayLabel = `${prefix}${n.label}\n${badge}`;
          elements.push({
            group: "nodes",
            position: presetPos ? { x: presetPos.x, y: presetPos.y } : undefined,
            data: {
              id: n.id,
              nodeId: n.nodeId,
              rawTitle: n.label,
              label: displayLabel,
              kind: "node",
              state: n.state,
              trackId: n.trackId,
              trackName: trackNameById.get(n.trackId) ?? n.trackId,
              trackColor: n.trackColor ?? p.andEdge,
              external: n.external ? "yes" : "no",
              activeFocus: n.activeFocus ? "yes" : "no",
              splice: n.isSplicePoint ? "yes" : "no",
              spliceTitle: n.spliceChapterTitle ?? "",
              spliceCount: n.spliceDownstreamCount ?? 0,
              critical: n.onCriticalPath ? "yes" : "no",
              unlocksCount: n.unlocksCount,
              blockerSummary: n.blockerSummary ?? "",
              summary: n.summary ?? "",
            },
          });
        } else {
          elements.push({
            group: "nodes",
            position: presetPos ? { x: presetPos.x, y: presetPos.y } : undefined,
            data: {
              id: n.id,
              label: n.label,
              kind: "gate",
              gateKind: n.gateKind,
            },
          });
        }
      }

      for (const e of graph.edges) {
        const routed = swimlaneLayout?.edges[e.id];
        const isCalm =
          calmCrossLane &&
          (e.soft || (isSwimlane && Boolean(routed?.crossLane)));
        elements.push({
          group: "edges",
          data: {
            id: e.id,
            source: e.from,
            target: e.to,
            edgeType: e.edgeType,
            soft: e.soft ? "yes" : "no",
            label: e.label ?? "",
            critical: e.onCriticalPath ? "yes" : "no",
            calm: isCalm ? "yes" : "no",
            routeKind: routed ? routed.kind : "bezier",
            segWeights: routed?.segmentWeights ?? [],
            segDistances: routed?.segmentDistances ?? [],
            srcEp: routed?.sourceEndpoint ?? "outside-to-node",
            tgtEp: routed?.targetEndpoint ?? "outside-to-node",
          },
        });
      }

      const filterChanged = lastFilterKeyRef.current !== filterKey;
      const savedPan = !filterChanged && cyRef.current ? { ...cyRef.current.pan() } : null;
      const savedZoom = !filterChanged && cyRef.current ? cyRef.current.zoom() : null;
      lastFilterKeyRef.current = filterKey;

      if (cyRef.current) {
        cyRef.current.destroy();
        cyRef.current = null;
      }

      const cy = cytoscape({
        container,
        elements,
        pixelRatio: Math.max(window.devicePixelRatio || 1, 2),
        textureOnViewport: false,
        motionBlur: false,
        style: [
          // ── Base progress node ───────────────────────────────────────
          {
            selector: "node[kind='node']",
            style: {
              shape: "round-rectangle",
              label: "data(label)",
              width: LAYOUT_CONSTANTS.NODE_W,
              height: LAYOUT_CONSTANTS.NODE_H,
              padding: "6px",
              "font-family":
                "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, 'PingFang SC', 'Microsoft YaHei', sans-serif",
              "font-size": 11,
              "font-weight": 600,
              "text-valign": "center",
              "text-halign": "center",
              "text-wrap": "wrap",
              "text-max-width": "180px",
              "line-height": 1.3,
              "border-width": 2,
              "z-index": 20,
              "transition-property": "opacity, border-width, border-color",
              "transition-duration": 140,
            } as never,
          },
          {
            selector: "node[kind='node'][state='completed'][external='no']",
            style: {
              "background-color": p.completedBg,
              "border-color": p.completedBorder,
              color: "#ffffff",
            } as never,
          },
          {
            selector: "node[kind='node'][state='in_progress'][external='no']",
            style: {
              "background-color": p.inProgressBg,
              "border-color": p.inProgressBorder,
              color: "#ffffff",
              "border-width": 2.5,
              "underlay-color": p.inProgressBorder,
              "underlay-padding": 4,
              "underlay-opacity": 0.22,
            } as never,
          },
          {
            selector: "node[kind='node'][state='suspended'][external='no']",
            style: {
              "background-color": p.suspendedBg,
              "border-color": p.suspendedBorder,
              "border-style": "dashed",
              "border-width": 2,
              color: p.suspendedText,
            } as never,
          },
          {
            selector: "node[kind='node'][state='waiting_review'][external='no']",
            style: {
              "background-color": p.reviewBg,
              "border-color": p.reviewBorder,
              color: dark ? "#fef3c7" : "#78350f",
            } as never,
          },
          {
            selector: "node[kind='node'][state='ready'][external='no']",
            style: {
              "background-color": p.readyBg,
              "border-color": p.readyBorder,
              color: "#ffffff",
              "underlay-color": p.readyBorder,
              "underlay-padding": 3,
              "underlay-opacity": 0.2,
            } as never,
          },
          {
            selector: "node[kind='node'][state='blocked'][external='no']",
            style: {
              "background-color": p.blockedBg,
              "border-color": p.blockedBorder,
              "border-width": 1.5,
              color: p.blockedText,
            } as never,
          },
          {
            selector: "node[kind='node'][state='stopped'][external='no']",
            style: {
              "background-color": p.stoppedBg,
              "border-color": p.stoppedBorder,
              "border-width": 2.5,
              color: "#ffffff",
            } as never,
          },
          {
            selector: "node[kind='node'][state='ended'][external='no']",
            style: {
              "background-color": p.endedBg,
              "border-color": p.endedBorder,
              "border-width": 2.5,
              color: p.endedText,
            } as never,
          },
          {
            selector: "node[kind='node'][state='baseline'][external='no']",
            style: {
              "background-color": p.baselineBg,
              "border-color": p.baselineBorder,
              "border-width": 3.5,
              color: p.baselineText,
              "underlay-color": p.baselineGlow,
              "underlay-padding": 7,
              "underlay-opacity": 0.34,
              "z-index": 24,
            } as never,
          },
          {
            selector: "node[kind='node'][state='deferred'][external='no']",
            style: {
              "background-color": p.deferredBg,
              "border-color": p.deferredBorder,
              "border-style": "dashed",
              "border-width": 1.5,
              color: p.deferredText,
              opacity: 0.72,
            } as never,
          },
          {
            selector: "node[kind='node'][state='invalid'][external='no']",
            style: {
              "background-color": p.invalidBg,
              "border-color": p.invalidBorder,
              "border-style": "dashed",
              "border-width": 2.5,
              color: "#ffffff",
            } as never,
          },
          {
            selector: "node[kind='node'][external='yes']",
            style: {
              "background-color": p.surface,
              "border-color": p.muted,
              "border-width": 1.5,
              "border-style": "dashed",
              color: p.muted,
              opacity: 0.72,
            } as never,
          },
          {
            selector: "node[kind='node'][activeFocus='yes']",
            style: {
              "border-color": p.focusBorder,
              "border-width": 3,
              "underlay-color": p.focusBorder,
              "underlay-padding": 6,
              "underlay-opacity": 0.25,
            } as never,
          },
          // ── Gates ────────────────────────────────────────────────────
          {
            selector: "node[kind='gate'][gateKind='and']",
            style: {
              shape: "round-rectangle",
              label: "data(label)",
              width: LAYOUT_CONSTANTS.GATE_W,
              height: LAYOUT_CONSTANTS.GATE_H,
              "background-color": p.surface,
              "border-color": p.andEdge,
              "border-width": 1.8,
              color: p.andEdge,
              "font-size": 9,
              "font-weight": "bold",
              "text-valign": "center",
              "text-halign": "center",
              "z-index": 20,
            } as never,
          },
          {
            selector: "node[kind='gate'][gateKind='or']",
            style: {
              shape: "ellipse",
              label: "data(label)",
              width: 38,
              height: LAYOUT_CONSTANTS.GATE_H,
              "background-color": p.surface,
              "border-color": p.orEdge,
              "border-width": 1.8,
              color: p.muted,
              "font-size": 9,
              "font-weight": "bold",
              "text-valign": "center",
              "text-halign": "center",
              "z-index": 20,
            } as never,
          },
          {
            selector: "node[kind='gate'][gateKind='not']",
            style: {
              shape: "ellipse",
              label: "data(label)",
              width: 38,
              height: LAYOUT_CONSTANTS.GATE_H,
              "background-color": p.notEdge,
              "border-color": p.notEdge,
              "border-width": 2,
              color: "#ffffff",
              "font-size": 9,
              "font-weight": "bold",
              "text-valign": "center",
              "text-halign": "center",
              "z-index": 20,
            } as never,
          },
          // ── Edge Geometry: Swimlane Orthogonal Cable Router vs Dagre ─
          {
            selector: "edge",
            style: {
              width: 1.8,
              "target-arrow-shape": "triangle",
              "arrow-scale": 0.85,
              "z-index": 5,
              "transition-property": "opacity, width",
              "transition-duration": 140,
            } as never,
          },
          {
            selector: "edge[routeKind='straight']",
            style: {
              "curve-style": "straight",
              "source-endpoint": "data(srcEp)",
              "target-endpoint": "data(tgtEp)",
            } as never,
          },
          {
            selector: "edge[routeKind='segments']",
            style: {
              "curve-style": "segments",
              "edge-distances": "node-position",
              "segment-weights": "data(segWeights)",
              "segment-distances": "data(segDistances)",
              "segment-radii": 8,
              "radius-type": "arc-radius",
              "source-endpoint": "data(srcEp)",
              "target-endpoint": "data(tgtEp)",
            } as never,
          },
          {
            selector: "edge[routeKind='bezier']",
            style: {
              "curve-style": "bezier",
            } as never,
          },
          // ── Edge Types ───────────────────────────────────────────────
          {
            selector: "edge[edgeType='direct']",
            style: {
              "line-color": p.directEdge,
              "target-arrow-color": p.directEdge,
              opacity: 0.78,
            } as never,
          },
          {
            selector: "edge[edgeType='and']",
            style: {
              "line-color": p.andEdge,
              "target-arrow-color": p.andEdge,
              opacity: 0.82,
            } as never,
          },
          {
            selector: "edge[edgeType='or']",
            style: {
              "line-color": p.orEdge,
              "line-style": "dashed",
              "line-dash-pattern": [6, 3],
              "target-arrow-color": p.orEdge,
              opacity: 0.78,
            } as never,
          },
          {
            selector: "edge[edgeType='not']",
            style: {
              width: 2.2,
              "line-color": p.notEdge,
              "target-arrow-color": p.notEdge,
              "target-arrow-shape": "tee",
              opacity: 0.9,
            } as never,
          },
          {
            selector: "edge[edgeType='settled']",
            style: {
              "line-color": p.settledEdge,
              "line-style": "dashed",
              "line-dash-pattern": [7, 4],
              "target-arrow-color": p.settledEdge,
              label: "data(label)",
              "font-size": 9,
              color: p.settledEdge,
              "text-background-color": p.bg,
              "text-background-opacity": 0.9,
              "text-background-padding": "2px",
              opacity: 0.85,
            } as never,
          },
          {
            selector: "edge[soft='yes']",
            style: {
              width: 1.5,
              "line-style": "dotted",
              "target-arrow-shape": "vee",
              label: "data(label)",
              "font-size": 9,
              "text-background-color": p.bg,
              "text-background-opacity": 0.92,
              "text-background-padding": "2px",
              "text-background-shape": "roundrectangle",
              opacity: 0.72,
            } as never,
          },
          {
            selector: "edge[edgeType='informs']",
            style: {
              "line-color": p.informsEdge,
              "target-arrow-color": p.informsEdge,
              color: p.informsEdge,
            } as never,
          },
          {
            selector: "edge[edgeType='spawns']",
            style: {
              "line-color": p.spawnsEdge,
              "target-arrow-color": p.spawnsEdge,
              color: p.spawnsEdge,
            } as never,
          },
          {
            selector: "edge[edgeType='refutes']",
            style: {
              "line-color": p.refutesEdge,
              "target-arrow-color": p.refutesEdge,
              color: p.refutesEdge,
            } as never,
          },
          {
            selector: "edge[edgeType='supersedes']",
            style: {
              "line-color": p.supersedesEdge,
              "target-arrow-color": p.supersedesEdge,
              color: p.supersedesEdge,
            } as never,
          },
          // ── Calm Cross-Lane Mode ("理线降噪": whisper until hovered/selected) ─
          {
            selector: "edge[calm='yes']",
            style: {
              opacity: 0.24,
              "text-opacity": 0,
            } as never,
          },
          // ── Interactive states (hover lineage, selected focus, critical path) ─
          {
            selector: ".crit-highlight",
            style: {
              "border-color": p.criticalEdge,
              "border-width": 3,
              "line-color": p.criticalEdge,
              "target-arrow-color": p.criticalEdge,
              width: 3,
              opacity: 1,
            } as never,
          },
          {
            selector: ".crit-dim",
            style: {
              opacity: 0.28,
            },
          },
          {
            selector: "node[splice='yes']",
            style: {
              "border-color": "#22d3ee",
              "border-width": 2.8,
              "underlay-color": "#22d3ee",
              "underlay-opacity": 0.22,
              "underlay-padding": 5,
            } as never,
          },
          {
            selector: "node.chapter-dimmed",
            style: {
              opacity: 0.38,
            },
          },
          {
            selector: "edge.chapter-dimmed",
            style: {
              opacity: 0.2,
            },
          },
          // ── Hover preview (only active when no node is selected) ─────
          {
            selector: "node.dimmed",
            style: {
              opacity: 0.36,
            },
          },
          {
            selector: "edge.dimmed",
            style: {
              opacity: 0.18,
            },
          },
          {
            selector: "node.highlighted",
            style: {
              opacity: 1,
            },
          },
          {
            selector: "edge.highlighted",
            style: {
              opacity: 1,
              "text-opacity": 1,
              width: 2.6,
              "z-index": 30,
            } as never,
          },
          // ── Persistent Selected Task Chain (always stays lit!) ───────
          {
            selector: "node.outside-selected-chain",
            style: {
              opacity: 0.44,
            },
          },
          {
            selector: "edge.outside-selected-chain",
            style: {
              opacity: 0.2,
              "text-opacity": 0,
            } as never,
          },
          {
            selector: "node.selected-chain",
            style: {
              opacity: 1,
              "z-index": 26,
            } as never,
          },
          {
            selector: "node[kind='node'][activeFocus='no'][splice='no'].selected-chain",
            style: {
              "underlay-color": p.andEdge,
              "underlay-padding": 4,
              "underlay-opacity": 0.18,
            } as never,
          },
          {
            selector: "edge.selected-chain",
            style: {
              opacity: 0.96,
              "text-opacity": 1,
              width: 2.4,
              "z-index": 26,
            } as never,
          },
          // ── Hover peek on background nodes while a task chain is open ─
          {
            selector: "node.hover-peek",
            style: {
              opacity: 1,
              "z-index": 32,
            } as never,
          },
          {
            selector: "edge.hover-peek",
            style: {
              opacity: 0.92,
              "text-opacity": 1,
              width: 2.4,
              "z-index": 31,
            } as never,
          },
          {
            selector: "node.tag-dimmed",
            style: {
              opacity: 0.22,
            },
          },
          {
            selector: "edge.tag-dimmed",
            style: {
              opacity: 0.14,
              "text-opacity": 0,
            } as never,
          },
          {
            selector: "node.tag-highlighted",
            style: {
              opacity: 1,
              "underlay-color": "#38bdf8",
              "underlay-padding": 6,
              "underlay-opacity": 0.28,
              "z-index": 27,
            } as never,
          },
          {
            selector: "edge.tag-highlighted",
            style: {
              opacity: 0.96,
              "text-opacity": 1,
              width: 2.5,
              "z-index": 27,
            } as never,
          },
          {
            selector: "node.recently-changed",
            style: {
              "border-color": "#22d3ee",
              "border-width": 3.5,
              "underlay-color": "#22d3ee",
              "underlay-padding": 8,
              "underlay-opacity": 0.36,
              "z-index": 34,
            } as never,
          },
          {
            selector: "node:selected",
            style: {
              opacity: 1,
              "border-width": 3.5,
              "border-color": p.focusBorder,
              "overlay-color": p.focusBorder,
              "overlay-opacity": 0.16,
              "overlay-padding": 5,
              "z-index": 35,
            } as never,
          },
        ],
        layout: isSwimlane
          ? ({ name: "preset", fit: false } as never)
          : ({
              name: "dagre",
              rankDir: layoutMode === "dagre-tb" ? "TB" : "LR",
              nodeSep: 30,
              rankSep: 68,
              edgeSep: 16,
              padding: 36,
            } as never),
        minZoom: 0.18,
        maxZoom: 2.5,
        wheelSensitivity: 0.25,
      });

      cyRef.current = cy;

      // In swimlane mode, lock node dragging so users pan smoothly without breaking PCB wire alignment
      if (isSwimlane) {
        cy.nodes().lock();
      }

      if (savedPan && savedZoom !== null) {
        cy.viewport({ zoom: savedZoom, pan: savedPan });
        syncBackdropTransform();
      } else {
        fitViewport(cy, swimlaneLayout);
      }

      cy.on("pan zoom resize", syncBackdropTransform);

      // Restore persistent selected task chain highlight
      applySelectedTaskChain(cy);

      // Prevent hover-dim flicker while user is dragging/panning the canvas
      const onPointerDown = () => {
        isPointerDownRef.current = true;
        cy.batch(() => {
          cy.elements().removeClass("dimmed highlighted hover-peek");
        });
        setTooltip(null);
      };
      const onPointerUp = () => {
        isPointerDownRef.current = false;
      };
      container.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);

      // ── Hover: preview full task chain (or peek without dimming selected chain) ─
      cy.on("mouseover", "node", (evt) => {
        if (isPointerDownRef.current) return;
        const node = evt.target;

        if (selectedNodeIdRef.current) {
          // A node is already selected: keep its entire task chain brightly open!
          // Gently illuminate the hovered node so users can still inspect & switch tasks easily.
          cy.batch(() => {
            cy.elements().removeClass("hover-peek");
            node.addClass("hover-peek");
            node.connectedEdges().addClass("hover-peek");
          });
        } else if (
          node.data("kind") === "node" &&
          evaluatedRef.current &&
          graphRef.current
        ) {
          const hoveredId = node.data("nodeId") as string;
          const { nodeIds, edgeIds } = collectGraphTaskChainIds(
            evaluatedRef.current,
            graphRef.current,
            hoveredId,
            {
              includeSoftEdges: includeSoftEdgesRef.current,
              chapterPartition: chapterPartitionRef.current,
            },
          );
          cy.batch(() => {
            cy.elements().removeClass("dimmed highlighted");
            cy.nodes().forEach((n) => {
              n.addClass(nodeIds.has(n.id()) ? "highlighted" : "dimmed");
            });
            cy.edges().forEach((e) => {
              e.addClass(edgeIds.has(e.id()) ? "highlighted" : "dimmed");
            });
          });
        } else {
          const lineage = node.union(node.predecessors()).union(node.successors());
          cy.batch(() => {
            cy.elements().removeClass("dimmed highlighted");
            cy.elements().not(lineage).addClass("dimmed");
            lineage.addClass("highlighted");
          });
        }

        if (node.data("kind") === "node") {
          const nid = node.data("nodeId") as string;
          const nv = evaluatedRef.current?.nodesById[nid];
          setTooltip({
            nodeId: nid,
            label: node.data("rawTitle"),
            state: node.data("state"),
            trackName: node.data("trackName"),
            trackColor: node.data("trackColor"),
            tags: nv?.effectiveTags,
            summary: nv?.node.summary,
            blockerSummary: nv?.blockerSummary,
            stopReason: nv?.node.stop_reason,
            humanNote: nv?.node.human_note,
            unlocksCount: nv?.unlocksCount ?? 0,
            activeFocus: Boolean(nv?.node.active_focus),
            spliceTitle: (node.data("spliceTitle") as string) || undefined,
            spliceCount: (node.data("spliceCount") as number) || undefined,
          });
        } else {
          setTooltip(null);
        }
      });

      cy.on("mouseout", "node", () => {
        cy.batch(() => {
          cy.elements().removeClass("dimmed highlighted hover-peek");
        });
        setTooltip(null);
      });

      // ── Click: select node & open its entire task chain ──────────────
      cy.on("tap", "node[kind='node']", (evt) => {
        const nodeId = evt.target.data("nodeId") as string;
        onSelectRef.current(nodeId);
      });

      cy.on("tap", (evt) => {
        if (evt.target === cy) {
          onSelectRef.current(null);
        }
      });

      // ── Double-click: quick toggle done/active (migrated from saGraph) ─
      cy.on("dblclick", "node[kind='node'][external='no']", (evt) => {
        const nodeId = evt.target.data("nodeId") as string;
        const state = evt.target.data("state") as DerivedState;
        if (state !== "blocked" && state !== "invalid") {
          onToggleRef.current?.(nodeId, state);
        }
      });

      const ro = new ResizeObserver(() => {
        cy.resize();
        cy.forceRender();
        syncBackdropTransform();
      });
      ro.observe(container);

      return () => {
        container.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        ro.disconnect();
      };
    }, [graph, dark, layoutMode, calmCrossLane, swimlaneLayout, filterKey]);

    // Update critical path class overlay without tearing down Cytoscape
    useEffect(() => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.elements().removeClass("crit-highlight crit-dim");
      if (highlightCriticalPath) {
        const crit = cy.elements("[critical='yes']");
        if (crit.length > 0) {
          cy.elements().not(crit).addClass("crit-dim");
          crit.addClass("crit-highlight");
        }
      }
    }, [highlightCriticalPath, graph]);

    // Update tag-line highlight overlay without tearing down Cytoscape
    useEffect(() => {
      const cy = cyRef.current;
      if (!cy || !graph) return;
      cy.elements().removeClass("tag-highlighted tag-dimmed");
      if (highlightTagIds.length === 0) return;

      const matchedGraphIds = new Set<string>();
      for (const n of graph.nodes) {
        if (n.type === "node" && nodeMatchesTagFilter(n.tags, highlightTagIds, tagMatchMode)) {
          matchedGraphIds.add(n.id);
        }
      }
      cy.batch(() => {
        cy.nodes().forEach((node) => {
          if (node.data("kind") === "node") {
            node.addClass(matchedGraphIds.has(node.id()) ? "tag-highlighted" : "tag-dimmed");
          } else {
            const connected = node.neighborhood("node[kind='node']");
            const allMatch =
              connected.length > 0 &&
              connected.some((cn) => matchedGraphIds.has((cn as cytoscape.NodeSingular).id()));
            node.addClass(allMatch ? "tag-highlighted" : "tag-dimmed");
          }
        });
        cy.edges().forEach((edge) => {
          const srcMatch = matchedGraphIds.has(edge.source().id());
          const dstMatch = matchedGraphIds.has(edge.target().id());
          edge.addClass(srcMatch && dstMatch ? "tag-highlighted" : "tag-dimmed");
        });
      });
    }, [highlightTagIds, tagMatchMode, graph]);

    // Update phased-chapter dimming overlay without tearing down Cytoscape
    useEffect(() => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.elements().removeClass("chapter-dimmed");
      if (!dimmedNodeIds || dimmedNodeIds.size === 0) return;
      for (const nid of dimmedNodeIds) {
        const el = cy.getElementById(toGraphNodeId(nid));
        if (el.length > 0) {
          el.addClass("chapter-dimmed");
          el.connectedEdges().addClass("chapter-dimmed");
        }
      }
      // Also dim logic gates whose connected progress nodes are all dimmed
      cy.nodes("node[kind='gate']").forEach((gate) => {
        const neighbors = gate.neighborhood("node[kind='node']");
        if (
          neighbors.length > 0 &&
          neighbors.every((n) => (n as cytoscape.NodeSingular).hasClass("chapter-dimmed"))
        ) {
          gate.addClass("chapter-dimmed");
          gate.connectedEdges().addClass("chapter-dimmed");
        }
      });
    }, [dimmedNodeIds, graph]);

    // Update recently-changed highlight ring without tearing down Cytoscape
    useEffect(() => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.nodes().removeClass("recently-changed");
      if (!recentlyChangedNodeIds || recentlyChangedNodeIds.size === 0) return;
      for (const nid of recentlyChangedNodeIds) {
        const el = cy.getElementById(toGraphNodeId(nid));
        if (el.length > 0) {
          el.addClass("recently-changed");
        }
      }
    }, [recentlyChangedNodeIds, graph]);

    // Sync persistent selected node + full task chain highlight
    useEffect(() => {
      const cy = cyRef.current;
      const wasNull = prevSelectedNodeIdRef.current === null;
      prevSelectedNodeIdRef.current = selectedNodeId;
      if (!cy) return;

      applySelectedTaskChain(cy);

      // If opening the right-hand NodeInspector drawer just covered the clicked node, nudge pan left
      if (wasNull && selectedNodeId) {
        requestAnimationFrame(() => {
          const liveCy = cyRef.current;
          if (!liveCy || selectedNodeIdRef.current !== selectedNodeId) return;
          liveCy.resize();
          const sel = liveCy.getElementById(toGraphNodeId(selectedNodeId));
          if (sel.length > 0 && liveCy.width() > 260) {
            const rx = sel.renderedPosition().x;
            if (rx > liveCy.width() - 80) {
              liveCy.animate({
                panBy: { x: Math.max(-640, liveCy.width() - 150 - rx), y: 0 },
                duration: 180,
              });
            }
          }
        });
      }
    }, [selectedNodeId, includeSoftEdges, chapterPartition, graph]);

    const selectedTrackOfNode =
      selectedNodeId && evaluated?.nodesById[selectedNodeId]
        ? evaluated.nodesById[selectedNodeId]!.node.track
        : null;
    const isEmpty = !graph || graph.nodes.length === 0;

    return (
      <div className="relative flex-1 h-full w-full canvas-grid overflow-hidden">
        {/* Synchronized Swimlane & Stage Column SVG Backdrop */}
        {isSwimlane && swimlaneLayout && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none select-none z-0"
            aria-hidden="true"
          >
            <g ref={svgGroupRef}>
              {/* Stage column vertical guides & top labels */}
              {swimlaneLayout.columns.map((col) => (
                <g key={`col-${col.colIndex}`}>
                  <line
                    x1={col.centerX}
                    y1={36}
                    x2={col.centerX}
                    y2={swimlaneLayout.bounds.maxY}
                    stroke={dark ? "rgba(148,163,184,0.08)" : "rgba(100,116,139,0.12)"}
                    strokeWidth={1}
                    strokeDasharray="4 6"
                  />
                  <rect
                    x={col.centerX - 42}
                    y={10}
                    width={84}
                    height={22}
                    rx={11}
                    fill={dark ? "rgba(23,25,30,0.95)" : "rgba(255,255,255,0.95)"}
                    stroke={dark ? "rgba(100,116,139,0.55)" : "rgba(148,163,184,0.55)"}
                    strokeWidth={1.2}
                  />
                  <text
                    x={col.centerX}
                    y={25}
                    textAnchor="middle"
                    fontSize={11.5}
                    fontWeight={700}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fill={dark ? "#cbd5e1" : "#334155"}
                  >
                    {col.depthLabel}
                  </text>
                </g>
              ))}

              {/* Swimlane horizontal bands + left header ribbons */}
              {swimlaneLayout.lanes.map((lane) => {
                const isSelectedLane =
                  layoutMode === "swimlane-track" && selectedTrackOfNode === lane.id;
                return (
                  <g key={`lane-${lane.id}`}>
                    {/* Subtle tinted swimlane box */}
                    <rect
                      x={lane.leftX}
                      y={lane.topY}
                      width={lane.rightX - lane.leftX}
                      height={lane.height}
                      rx={12}
                      fill={
                        isSelectedLane
                          ? dark
                            ? "rgba(255,255,255,0.055)"
                            : "rgba(79,70,229,0.055)"
                          : dark
                            ? "rgba(255,255,255,0.025)"
                            : "rgba(15,23,42,0.025)"
                      }
                      stroke={
                        isSelectedLane
                          ? lane.color
                          : dark
                            ? "rgba(148,163,184,0.16)"
                            : "rgba(148,163,184,0.28)"
                      }
                      strokeOpacity={isSelectedLane ? 0.55 : 1}
                      strokeWidth={isSelectedLane ? 1.6 : 1}
                    />
                    {/* Left color accent bar */}
                    <rect
                      x={lane.leftX}
                      y={lane.topY}
                      width={isSelectedLane ? 6 : 5}
                      height={lane.height}
                      rx={2.5}
                      fill={lane.color}
                      opacity={isSelectedLane ? 1 : 0.9}
                    />
                    {/* Lane header divider */}
                    <line
                      x1={lane.leftX + LAYOUT_CONSTANTS.LANE_HEADER_W}
                      y1={lane.topY + 10}
                      x2={lane.leftX + LAYOUT_CONSTANTS.LANE_HEADER_W}
                      y2={lane.bottomY - 10}
                      stroke={dark ? "rgba(148,163,184,0.14)" : "rgba(148,163,184,0.25)"}
                      strokeWidth={1}
                      strokeDasharray="3 4"
                    />
                    {/* Lane title */}
                    <text
                      x={lane.leftX + 18}
                      y={lane.topY + lane.height / 2 - (lane.subtitle ? 6 : -5)}
                      fontSize={14}
                      fontWeight={700}
                      fill={dark ? "#f1f5f9" : "#0f172a"}
                    >
                      {lane.label.length > 14 ? `${lane.label.slice(0, 13)}…` : lane.label}
                    </text>
                    {lane.subtitle && (
                      <text
                        x={lane.leftX + 18}
                        y={lane.topY + lane.height / 2 + 16}
                        fontSize={12}
                        fontWeight={600}
                        fill={lane.color}
                      >
                        {lane.subtitle}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Cytoscape Canvas */}
        <div ref={containerRef} className="relative z-10 w-full h-full" />

        {/* Synchronized Foreground Tag Pills Overlay (swimlane layouts) */}
        {isSwimlane && swimlaneLayout && graph && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none select-none z-20"
            aria-hidden="true"
          >
            <g ref={tagOverlayGroupRef}>
              {graph.nodes.map((n) => {
                if (n.type !== "node" || n.tags.length === 0) return null;
                const pos = swimlaneLayout.positions[n.id];
                if (!pos) return null;
                const isTagDimmed =
                  highlightTagIds.length > 0 &&
                  !nodeMatchesTagFilter(n.tags, highlightTagIds, tagMatchMode);
                const isChapterDimmed = dimmedNodeIds?.has(n.nodeId) ?? false;
                const pillOpacity = isTagDimmed ? 0.2 : isChapterDimmed ? 0.3 : 1;

                const maxShown = 3;
                const shown = n.tags.slice(0, maxShown);
                const overflow = n.tags.length - shown.length;
                const pillItems = [
                  ...shown.map((tagId) => ({
                    id: tagId,
                    text: `#${resolveTagLabel(tagId, evaluated?.doc.tag_defs)}`,
                    color: resolveTagColor(tagId, evaluated?.doc.tag_defs),
                  })),
                  ...(overflow > 0
                    ? [{ id: "__more", text: `+${overflow}`, color: "#64748b" }]
                    : []),
                ];

                const nw = LAYOUT_CONSTANTS.NODE_W;
                const nh = LAYOUT_CONSTANTS.NODE_H;
                const pillY = pos.y - nh / 2 - 9;
                let rightEdge = pos.x + nw / 2 - 4;

                const rects: Array<{
                  key: string;
                  x: number;
                  w: number;
                  text: string;
                  color: string;
                }> = [];
                for (let i = pillItems.length - 1; i >= 0; i--) {
                  const item = pillItems[i]!;
                  let visualLen = 0;
                  for (const ch of item.text) {
                    visualLen += ch.charCodeAt(0) > 255 ? 9 : 5.6;
                  }
                  const pw = Math.max(24, Math.round(visualLen + 10));
                  const px = rightEdge - pw;
                  rects.push({ key: item.id, x: px, w: pw, text: item.text, color: item.color });
                  rightEdge = px - 3;
                }

                return (
                  <g key={`tags-${n.id}`} opacity={pillOpacity}>
                    {rects.map((r) => (
                      <g key={r.key}>
                        <rect
                          x={r.x}
                          y={pillY}
                          width={r.w}
                          height={15}
                          rx={7.5}
                          fill={r.color}
                          stroke={dark ? "#0f1013" : "#f8fafc"}
                          strokeWidth={1.5}
                        />
                        <text
                          x={r.x + r.w / 2}
                          y={pillY + 10.5}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={700}
                          fill="#ffffff"
                        >
                          {r.text}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {isEmpty && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--muted)] pointer-events-none z-20">
            <p className="text-sm font-medium">当前过滤条件下没有可展示的节点</p>
            <p className="text-xs opacity-75">切换左侧轨道或关闭「健康诊断」模式查看完整进度拓扑</p>
          </div>
        )}

        {/* Top-right floating hover tooltip (migrated from saGraph) */}
        {tooltip && (
          <div
            data-testid="graph-tooltip"
            className="absolute top-3 right-3 max-w-sm px-3.5 py-2.5 rounded-lg
                       bg-[var(--surface)]/95 backdrop-blur border border-[var(--border)] shadow-xl
                       text-xs text-[var(--text)] pointer-events-none z-30 space-y-1.5"
          >
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: tooltip.trackColor ?? "var(--accent)" }}
              />
              <span className="text-[11px] text-[var(--muted)] truncate">
                {tooltip.trackName}
              </span>
              <span className="ml-auto font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[var(--muted)]">
                {tooltip.nodeId}
              </span>
            </div>
            <div className="font-semibold text-sm leading-snug">
              {tooltip.activeFocus ? "🎯 " : ""}
              {tooltip.label}
            </div>
            {tooltip.tags && tooltip.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {tooltip.tags.map((tagId) => {
                  const color = resolveTagColor(tagId, evaluated?.doc.tag_defs);
                  const label = resolveTagLabel(tagId, evaluated?.doc.tag_defs);
                  return (
                    <span
                      key={tagId}
                      className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold text-white"
                      style={{ backgroundColor: color }}
                    >
                      #{label}
                    </span>
                  );
                })}
              </div>
            )}
            {tooltip.state === "suspended" && (
              <div className="text-purple-400 font-medium">⏸ 当前已暂停</div>
            )}
            {tooltip.state === "ended" && (
              <div className="text-teal-400 font-medium">🏁 该课题方向已安全结题</div>
            )}
            {tooltip.state === "baseline" && (
              <div className="text-yellow-400 font-semibold">⭐ 已晋升为全局基线 / 全局目标工作</div>
            )}
            {tooltip.blockerSummary && (
              <div className="text-amber-400 font-medium">🔒 {tooltip.blockerSummary}</div>
            )}
            {tooltip.stopReason && (
              <div className="text-rose-400 leading-relaxed">🛑 {tooltip.stopReason}</div>
            )}
            {tooltip.humanNote && (
              <div className="text-sky-400 leading-relaxed">🧑 {tooltip.humanNote}</div>
            )}
            {tooltip.summary && (
              <div className="text-[var(--muted)] leading-relaxed line-clamp-3">
                {tooltip.summary}
              </div>
            )}
            {tooltip.unlocksCount > 0 && (
              <div className="text-indigo-400 font-medium">
                ⚡ 完成后直接解锁 {tooltip.unlocksCount} 个下游节点
              </div>
            )}
            {tooltip.spliceTitle && (
              <div className="text-cyan-400 font-medium pt-0.5 border-t border-[var(--border)]/70">
                ✂ 阶段切分点 →「{tooltip.spliceTitle}」({tooltip.spliceCount ?? 0} 项) · 点击可展开/切换
              </div>
            )}
          </div>
        )}

        {/* Bottom Floating Controls + Legend Bar */}
        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none z-20">
          {/* Legend */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 rounded-lg bg-[var(--surface)]/92 backdrop-blur border border-[var(--border)] shadow-md text-[11px] text-[var(--muted)]">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              已完成
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" />
              进行中
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-purple-500" />
              已暂停
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
              待确认
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" />
              可推进
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-600 border border-slate-400" />
              阻塞
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-600" />
              停点
            </span>
            <span className="h-3 w-px bg-[var(--border)]" />
            <span className="flex items-center gap-1">
              <span className="inline-block w-4 h-0.5 bg-indigo-500" />
              AND
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-4 h-0.5 border-t border-dashed border-slate-400" />
              OR
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-4 h-0.5 bg-rose-400" />
              NOT
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-4 h-0.5 border-t border-dotted border-teal-400" />
              启发/派生
            </span>
            <span className="h-3 w-px bg-[var(--border)]" />
            <a
              href={STATUSTREE_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="StatusTree GitHub 仓库"
              className="flex items-center gap-1 text-[var(--accent)] hover:underline font-medium no-underline"
            >
              <span>StatusTree</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {/* Canvas zoom/readable/fit/focus controls */}
          <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-lg bg-[var(--surface)]/92 backdrop-blur border border-[var(--border)] shadow-md">
            <button
              onClick={() => {
                const cy = cyRef.current;
                if (cy) {
                  cy.zoom({
                    level: cy.zoom() / 1.2,
                    renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
                  });
                }
              }}
              title="缩小"
              className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => runZoomToReadable()}
              title="当前缩放比例 — 点击一键放大至 100% 适读倍率"
              className="px-1.5 py-1 rounded hover:bg-[var(--surface-2)] font-mono text-[11px] text-[var(--muted)] hover:text-[var(--text)] min-w-[42px] text-center"
            >
              {zoomPct}%
            </button>
            <button
              onClick={() => {
                const cy = cyRef.current;
                if (cy) {
                  cy.zoom({
                    level: cy.zoom() * 1.2,
                    renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
                  });
                }
              }}
              title="放大"
              className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <span className="h-4 w-px bg-[var(--border)]" />
            <button
              onClick={() => runZoomToReadable()}
              title="一键放大到清晰可读倍率 (100%) 并定位到当前选中/焦点节点"
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded bg-[var(--accent)]/15 hover:bg-[var(--accent)]/25 text-[var(--accent)] transition-colors whitespace-nowrap"
            >
              <ScanSearch className="w-3.5 h-3.5" />
              <span>适读 100%</span>
            </button>
            <button
              onClick={() => {
                if (cyRef.current) fitViewport(cyRef.current, swimlaneLayout);
              }}
              title="缩小并适应完整拓扑图"
              className="flex items-center gap-1 px-2 py-1 text-xs rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>全览</span>
            </button>
            {evaluated && evaluated.stats.activeFocusIds.length > 0 && (
              <>
                <span className="h-4 w-px bg-[var(--border)]" />
                <button
                  onClick={() => {
                    const focusId = evaluated.stats.activeFocusIds[0]!;
                    const target = cyRef.current?.getElementById(toGraphNodeId(focusId));
                    if (cyRef.current && target && target.length > 0) {
                      cyRef.current.animate({
                        center: { eles: target },
                        zoom: 1.0,
                        duration: 260,
                      });
                    }
                  }}
                  title="定位到当前焦点 (YOU ARE HERE)"
                  className="flex items-center gap-1 px-2 py-1 text-xs rounded hover:bg-yellow-500/15 text-yellow-400 transition-colors whitespace-nowrap"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>焦点</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  },
);
