/**
 * Exporters for cross-machine human sharing & AI agent doc sync:
 * - Mermaid flowchart (embeddable in README.md / AGENTS.md / Markdown reports)
 * - Full formatted Markdown progress report
 * - Clean formatted JSON snapshot (with generator metadata)
 * - Pure vector SVG topology diagram (swimlanes + stage headers + orthogonal PCB bus router + legend + GitHub attribution)
 * - Standalone single-file interactive HTML progress map (with GitHub link & embedded offline viewer)
 * - AGENTS.md / PROGRESS.md auto-sync block (`<!-- STATUSTREE:START/END -->`)
 */

import { buildAgentBriefing, formatBriefingMarkdown } from "./context.js";
import type { EvaluatedTree } from "./engine.js";
import { buildGraphViewModel } from "./graphView.js";
import {
  computeSwimlaneLayout,
  LAYOUT_CONSTANTS,
  type SwimlaneGroupBy,
} from "./layout.js";
import {
  resolveTagColor,
  resolveTagLabel,
  serializeStatusTreeDoc,
  type ContentKind,
  type DerivedState,
} from "./schema.js";

export type HtmlPackageMode = "inline" | "bundle";

export interface ExportedAssetEntry {
  path: string;
  kind: ContentKind;
  mimeType: string;
  sizeBytes: number;
  mode: "inline" | "external" | "omitted";
  text?: string;
  truncated?: boolean;
  /** Data URI in inline mode, or relative `./assets/...` URL in bundle mode */
  url?: string;
  /** Relative path inside bundle directory when mode === "external" */
  bundlePath?: string;
  omittedReason?: string;
}

export const STATUSTREE_VERSION = "0.1.0";
export const STATUSTREE_GITHUB_URL = "https://github.com/Samera2022-Union/StatusTree";
/** Official StatusTree website URL (currently pointing to the GitHub repository) */
export const STATUSTREE_HOMEPAGE_URL = STATUSTREE_GITHUB_URL;

const SYNC_START = "<!-- STATUSTREE:START -->";
const SYNC_END = "<!-- STATUSTREE:END -->";

const STATE_LABEL: Record<DerivedState, string> = {
  completed: "已完成",
  ended: "已结题",
  baseline: "全局基线",
  in_progress: "进行中",
  suspended: "已暂停",
  waiting_review: "待确认",
  ready: "可推进",
  blocked: "阻塞",
  stopped: "停点",
  deferred: "搁置",
  invalid: "异常",
};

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
  invalid: "⚠ 异常",
};

function sanitizeMermaidId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_]/g, "_");
}

function escapeMermaidText(text: string): string {
  return text.replace(/"/g, "'").replace(/\n/g, " ");
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * CJK-aware text wrapper for SVG node cards.
 */
function wrapLabel(text: string, maxWidthUnits = 14.5, maxLines = 2): string[] {
  const lines: string[] = [];
  let cur = "";
  let units = 0;

  const charWidth = (ch: string) => {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x2e80) return 1.0; // CJK / emoji wide
    if (ch === " ") return 0.35;
    return 0.56;
  };

  for (const ch of text) {
    const w = charWidth(ch);
    if (units + w > maxWidthUnits && cur.length > 0) {
      if (lines.length + 1 >= maxLines) {
        cur = cur.slice(0, Math.max(1, cur.length - 1)) + "…";
        lines.push(cur);
        return lines;
      }
      lines.push(cur);
      cur = ch === " " ? "" : ch;
      units = ch === " " ? 0 : w;
    } else {
      cur += ch;
      units += w;
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines;
}

/**
 * Convert an orthogonal polyline into a smooth SVG path with circular-feeling rounded corners.
 */
function buildRoundedSvgPath(
  pts: Array<{ x: number; y: number }>,
  radius = 8,
): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  if (pts.length === 2) {
    return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)} L ${pts[1]!.x.toFixed(1)} ${pts[1]!.y.toFixed(1)}`;
  }

  let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const next = pts[i + 1]!;
    const v1x = cur.x - prev.x;
    const v1y = cur.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);
    const v2x = next.x - cur.x;
    const v2y = next.y - cur.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 0.5 || len2 < 0.5) {
      d += ` L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = cur.x - (v1x / len1) * r;
    const p1y = cur.y - (v1y / len1) * r;
    const p2x = cur.x + (v2x / len2) * r;
    const p2y = cur.y + (v2y / len2) * r;

    d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1]!;
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

/**
 * Export clean, formatted JSON containing both source schema and evaluated
 * progress analytics so recipients or external tools can inspect or re-import it.
 */
export function exportFormattedJson(
  evaluated: EvaluatedTree,
  options: { mode?: "snapshot" | "source" } = {},
): string {
  const mode = options.mode ?? "snapshot";
  if (mode === "source") {
    return JSON.stringify(
      {
        ...serializeStatusTreeDoc(evaluated.doc),
        generator: {
          name: "StatusTree",
          version: STATUSTREE_VERSION,
          repository: STATUSTREE_GITHUB_URL,
          exported_at: new Date().toISOString(),
        },
      },
      null,
      2,
    ) + "\n";
  }

  const briefing = buildAgentBriefing(evaluated, { budget: "full" });
  return JSON.stringify(
    {
      generator: {
        name: "StatusTree",
        version: STATUSTREE_VERSION,
        repository: STATUSTREE_GITHUB_URL,
        exported_at: new Date().toISOString(),
      },
      source: serializeStatusTreeDoc(evaluated.doc),
      summary: {
        stats: evaluated.stats,
        tracks: evaluated.tracks.map((t) => ({
          id: t.track.id,
          name: t.track.name,
          color: t.track.color,
          total: t.total,
          completionRatio: Number(t.completionRatio.toFixed(4)),
          counts: t.counts,
        })),
        briefing,
      },
      nodes: evaluated.orderedNodeIds.map((id) => {
        const nv = evaluated.nodesById[id]!;
        return {
          id,
          track: nv.node.track,
          title: nv.node.title,
          kind: nv.node.kind,
          status: nv.node.status,
          derivedState: nv.derivedState,
          depth: nv.depth,
          onCriticalPath: nv.onCriticalPath,
          activeFocus: Boolean(nv.node.active_focus),
          progress: nv.node.progress,
          owner: nv.node.owner,
          summary: nv.node.summary,
          nextAction: nv.node.next_action,
          stopReason: nv.node.stop_reason,
          humanNote: nv.node.human_note,
          blockerSummary: nv.blockerSummary,
          unlocksCount: nv.unlocksCount,
          unlocksNodeIds: nv.unlocksNodeIds,
          metrics: nv.node.metrics,
          artifacts: nv.node.artifacts,
          predecessors: nv.predecessors,
          successors: nv.successors,
          warnings: nv.warnings,
        };
      }),
    },
    null,
    2,
  ) + "\n";
}

/**
 * Export the topology graph as a clean Mermaid flowchart with full state colors
 * and explicit AND/OR/NOT gates migrated from saGraph.
 */
export function exportMermaid(
  evaluated: EvaluatedTree,
  options: {
    direction?: "LR" | "TD";
    trackId?: string | null;
    includeSoftEdges?: boolean;
  } = {},
): string {
  const { direction = "LR", trackId = null, includeSoftEdges = true } = options;
  const gvm = buildGraphViewModel(evaluated, {
    trackId,
    includeSoftEdges,
  });

  const lines: string[] = [];
  lines.push(`flowchart ${direction}`);
  lines.push("");

  const tracksById = new Map(evaluated.doc.tracks.map((t) => [t.id, t]));
  const nodesByTrack = new Map<string, typeof gvm.nodes>();
  const gateNodes: typeof gvm.nodes = [];

  for (const n of gvm.nodes) {
    if (n.type === "gate") {
      gateNodes.push(n);
    } else {
      const list = nodesByTrack.get(n.trackId) ?? [];
      list.push(n);
      nodesByTrack.set(n.trackId, list);
    }
  }

  for (const [tId, tNodes] of nodesByTrack.entries()) {
    const track = tracksById.get(tId);
    const subId = `track_${sanitizeMermaidId(tId)}`;
    const subName = escapeMermaidText(track?.name ?? tId);
    lines.push(`  subgraph ${subId}["${subName}"]`);
    for (const n of tNodes) {
      if (n.type !== "node") continue;
      const mId = sanitizeMermaidId(n.id);
      const focusPrefix = `${n.activeFocus ? "🎯 " : ""}${n.state === "baseline" ? "⭐ " : ""}`;
      const progSuffix =
        (n.state === "in_progress" || n.state === "baseline" || n.state === "suspended") &&
        n.progress !== undefined
          ? ` (${n.progress}%)`
          : "";
      const tagsSuffix =
        n.tags.length > 0 ? ` [${n.tags.map((t) => `#${t}`).join(" ")}]` : "";
      const label = escapeMermaidText(
        `${focusPrefix}${n.label}${progSuffix}${tagsSuffix}`,
      );
      lines.push(`    ${mId}["${label}"]`);
    }
    lines.push("  end");
  }

  for (const g of gateNodes) {
    if (g.type !== "gate") continue;
    const mId = sanitizeMermaidId(g.id);
    if (g.gateKind === "and") {
      lines.push(`  ${mId}{{"AND"}}`);
    } else if (g.gateKind === "or") {
      lines.push(`  ${mId}(("OR"))`);
    } else {
      lines.push(`  ${mId}(("NOT"))`);
    }
  }

  lines.push("");

  for (const e of gvm.edges) {
    const from = sanitizeMermaidId(e.from);
    const to = sanitizeMermaidId(e.to);
    if (e.soft) {
      const lbl = e.label ? `|${escapeMermaidText(e.label)}|` : "";
      lines.push(`  ${from} -.->${lbl} ${to}`);
    } else if (e.edgeType === "or") {
      lines.push(`  ${from} -.-> ${to}`);
    } else if (e.edgeType === "not") {
      lines.push(`  ${from} --x ${to}`);
    } else if (e.edgeType === "settled") {
      lines.push(`  ${from} -->|settled| ${to}`);
    } else {
      lines.push(`  ${from} --> ${to}`);
    }
  }

  lines.push("");
  lines.push(
    "  classDef completed fill:#10B981,stroke:#059669,color:#FFFFFF,stroke-width:2px;",
  );
  lines.push(
    "  classDef ended fill:#0D9488,stroke:#2DD4BF,color:#FFFFFF,stroke-width:2.5px;",
  );
  lines.push(
    "  classDef baseline fill:#CA8A04,stroke:#FACC15,color:#FFFFFF,stroke-width:3.5px;",
  );
  lines.push(
    "  classDef in_progress fill:#0EA5E9,stroke:#0284C7,color:#FFFFFF,stroke-width:2.5px;",
  );
  lines.push(
    "  classDef suspended fill:#7E22CE,stroke:#A855F7,color:#FFFFFF,stroke-width:2px,stroke-dasharray: 5 3;",
  );
  lines.push(
    "  classDef waiting_review fill:#F59E0B,stroke:#D97706,color:#111827,stroke-width:2px;",
  );
  lines.push(
    "  classDef ready fill:#4F46E5,stroke:#4338CA,color:#FFFFFF,stroke-width:2px;",
  );
  lines.push(
    "  classDef blocked fill:#1F2937,stroke:#4B5563,color:#E5E7EB,stroke-width:1.5px;",
  );
  lines.push(
    "  classDef stopped fill:#E11D48,stroke:#BE123C,color:#FFFFFF,stroke-width:2px;",
  );
  lines.push(
    "  classDef deferred fill:#374151,stroke:#6B7280,color:#9CA3AF,stroke-dasharray: 4 3;",
  );
  lines.push(
    "  classDef invalid fill:#EA580C,stroke:#C2410C,color:#FFFFFF,stroke-dasharray: 5 3;",
  );
  lines.push("  classDef focus stroke:#FDE047,stroke-width:4px;");
  lines.push("  classDef gate fill:#1A1B1F,stroke:#6366F1,color:#818CF8;");

  for (const n of gvm.nodes) {
    const mId = sanitizeMermaidId(n.id);
    if (n.type === "gate") {
      lines.push(`  class ${mId} gate;`);
    } else {
      lines.push(`  class ${mId} ${n.state};`);
      if (n.activeFocus) {
        lines.push(`  class ${mId} focus;`);
      }
    }
  }

  return lines.join("\n");
}

/**
 * Full human-readable formatted Markdown progress report combining executive
 * briefing, Mermaid topology diagram, complete node table, metrics, and GitHub footer.
 */
export function exportMarkdownReport(evaluated: EvaluatedTree): string {
  const briefing = buildAgentBriefing(evaluated, { budget: "full" });
  const lines: string[] = [];

  lines.push(formatBriefingMarkdown(briefing, "full"));
  lines.push("");
  lines.push("## 拓扑进度图 (Mermaid)");
  lines.push("");
  lines.push("```mermaid");
  lines.push(exportMermaid(evaluated, { direction: "LR" }));
  lines.push("```");
  lines.push("");
  lines.push("## 全部节点状态与指标明细");
  lines.push("");
  lines.push("| 节点 ID | 轨道 | 标题 | 状态 | 层级 | 核心指标 | 摘要 / 停点 / 下一步 |");
  lines.push("|---|---|---|---|---|---|---|");

  for (const id of evaluated.orderedNodeIds) {
    const nv = evaluated.nodesById[id]!;
    const metricsText = nv.node.metrics
      ? Object.entries(nv.node.metrics)
          .map(([k, v]) => `\`${k}=${v}\``)
          .join("<br/>")
      : "—";
    const detail = (
      nv.node.stop_reason
        ? `🛑 ${nv.node.stop_reason}`
        : nv.node.summary ?? nv.node.next_action ?? "—"
    )
      .replace(/\|/g, "\\|")
      .replace(/\n/g, " ");
    lines.push(
      `| \`${id}\` | \`${nv.node.track}\` | ${nv.node.active_focus ? "🎯 " : ""}${nv.node.title} | ${STATE_LABEL[nv.derivedState]} | L${nv.depth ?? "?"} | ${metricsText} | ${detail} |`,
    );
  }

  lines.push("");
  lines.push("---");
  lines.push(
    `> Exported at \`${new Date().toISOString()}\` · Powered by [StatusTree](${STATUSTREE_GITHUB_URL})`,
  );

  return lines.join("\n") + "\n";
}

/**
 * Export a publication-ready standalone vector SVG of the Swimlane + Orthogonal
 * Cable Organizer topology (works identically in headless CLI and in Browser -> PNG rasterization!).
 */
export function exportSvg(
  evaluated: EvaluatedTree,
  options: {
    groupBy?: SwimlaneGroupBy;
    trackId?: string | null;
    includeSoftEdges?: boolean;
    dark?: boolean;
    calmCrossLane?: boolean;
  } = {},
): string {
  const {
    groupBy = "track",
    trackId = null,
    includeSoftEdges = true,
    dark = true,
    calmCrossLane = false,
  } = options;

  const gvm = buildGraphViewModel(evaluated, { trackId, includeSoftEdges });
  const layout = computeSwimlaneLayout(evaluated, gvm, { groupBy });

  const headerH = 74;
  const footerH = 48;
  const pad = 24;
  const contentW = Math.max(820, layout.bounds.maxX - layout.bounds.minX + pad * 2);
  const contentH = Math.max(240, layout.bounds.maxY - layout.bounds.minY);
  const totalW = Math.round(contentW);
  const totalH = Math.round(headerH + contentH + footerH);
  const offsetX = pad - layout.bounds.minX;
  const offsetY = headerH - layout.bounds.minY;

  const pal = dark
    ? {
        bg: "#0f1013",
        surface: "#17191e",
        border: "#2a2e38",
        text: "#f1f5f9",
        muted: "#94a3b8",
        dot: "rgba(148,163,184,0.13)",
        laneFill: "rgba(255,255,255,0.025)",
        laneStroke: "rgba(148,163,184,0.18)",
        guide: "rgba(148,163,184,0.08)",
        state: {
          completed: { bg: "#065f46", border: "#34d399", fg: "#ffffff" },
          ended: { bg: "#134e4a", border: "#2dd4bf", fg: "#f0fdfa" },
          baseline: { bg: "#713f12", border: "#facc15", fg: "#fef9c3" },
          in_progress: { bg: "#075985", border: "#38bdf8", fg: "#ffffff" },
          suspended: { bg: "#3b1d5e", border: "#c084fc", fg: "#f3e8ff" },
          waiting_review: { bg: "#78350f", border: "#fbbf24", fg: "#fef3c7" },
          ready: { bg: "#3730a3", border: "#818cf8", fg: "#ffffff" },
          blocked: { bg: "#1a1d24", border: "#4b5563", fg: "#cbd5e1" },
          stopped: { bg: "#881337", border: "#fb7185", fg: "#ffffff" },
          deferred: { bg: "#181a20", border: "#475569", fg: "#94a3b8" },
          invalid: { bg: "#9a3412", border: "#fb923c", fg: "#ffffff" },
        },
        edge: {
          direct: "#7c8aa5",
          and: "#6366f1",
          or: "#94a3b8",
          not: "#f87171",
          settled: "#fb7185",
          informs: "#2dd4bf",
          spawns: "#c084fc",
          refutes: "#f43f5e",
          supersedes: "#f59e0b",
        },
        focusBorder: "#fde047",
      }
    : {
        bg: "#f8fafc",
        surface: "#ffffff",
        border: "#cbd5e1",
        text: "#0f172a",
        muted: "#64748b",
        dot: "rgba(100,116,139,0.18)",
        laneFill: "rgba(15,23,42,0.025)",
        laneStroke: "rgba(148,163,184,0.3)",
        guide: "rgba(100,116,139,0.12)",
        state: {
          completed: { bg: "#10b981", border: "#059669", fg: "#ffffff" },
          ended: { bg: "#0d9488", border: "#0f766e", fg: "#ffffff" },
          baseline: { bg: "#ca8a04", border: "#854d0e", fg: "#ffffff" },
          in_progress: { bg: "#0284c7", border: "#0369a1", fg: "#ffffff" },
          suspended: { bg: "#f3e8ff", border: "#9333ea", fg: "#581c87" },
          waiting_review: { bg: "#fef3c7", border: "#d97706", fg: "#78350f" },
          ready: { bg: "#4f46e5", border: "#4338ca", fg: "#ffffff" },
          blocked: { bg: "#e2e8f0", border: "#94a3b8", fg: "#334155" },
          stopped: { bg: "#e11d48", border: "#be123c", fg: "#ffffff" },
          deferred: { bg: "#f1f5f9", border: "#cbd5e1", fg: "#64748b" },
          invalid: { bg: "#ea580c", border: "#c2410c", fg: "#ffffff" },
        },
        edge: {
          direct: "#64748b",
          and: "#4f46e5",
          or: "#94a3b8",
          not: "#ef4444",
          settled: "#e11d48",
          informs: "#0d9488",
          spawns: "#9333ea",
          refutes: "#e11d48",
          supersedes: "#d97706",
        },
        focusBorder: "#eab308",
      };

  const fontSans =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  const fontMono = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">`,
  );

  // Defs: dot grid pattern + colored arrow markers
  out.push("<defs>");
  out.push(
    `  <pattern id="st-dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${pal.dot}"/></pattern>`,
  );
  for (const [edgeKey, color] of Object.entries(pal.edge)) {
    if (edgeKey === "not") {
      out.push(
        `  <marker id="mk-${edgeKey}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto"><line x1="7" y1="1" x2="7" y2="9" stroke="${color}" stroke-width="2.2"/></marker>`,
      );
    } else if (
      edgeKey === "informs" ||
      edgeKey === "spawns" ||
      edgeKey === "refutes" ||
      edgeKey === "supersedes"
    ) {
      out.push(
        `  <marker id="mk-${edgeKey}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 1 1.5 L 8.5 5 L 1 8.5" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>`,
      );
    } else {
      out.push(
        `  <marker id="mk-${edgeKey}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="${color}"/></marker>`,
      );
    }
  }
  out.push("</defs>");

  // Background + dot pattern
  out.push(`<rect width="${totalW}" height="${totalH}" fill="${pal.bg}"/>`);
  out.push(`<rect width="${totalW}" height="${totalH}" fill="url(#st-dots)"/>`);

  // Header Banner
  const pct = Math.round(evaluated.stats.completionRatio * 100);
  const st = evaluated.stats;
  out.push(
    `<rect x="0" y="0" width="${totalW}" height="${headerH}" fill="${pal.surface}"/>`,
  );
  out.push(
    `<line x1="0" y1="${headerH}" x2="${totalW}" y2="${headerH}" stroke="${pal.border}" stroke-width="1"/>`,
  );
  // Brand icon (clickable to StatusTree homepage) + title
  out.push(
    `<a href="${STATUSTREE_HOMEPAGE_URL}" target="_blank" rel="noopener noreferrer">`,
  );
  out.push(
    `  <rect x="24" y="20" width="28" height="28" rx="6" fill="#6366f1"/>`,
  );
  out.push(
    `  <text x="38" y="39" text-anchor="middle" font-family="${fontSans}" font-size="14" font-weight="800" fill="#ffffff">S</text>`,
  );
  out.push(`</a>`);
  out.push(
    `<text x="64" y="33" font-family="${fontSans}" font-size="16" font-weight="700" fill="${pal.text}">${escapeXml(evaluated.doc.project.name)}</text>`,
  );
  out.push(
    `<text x="64" y="52" font-family="${fontSans}" font-size="11.5" fill="${pal.muted}">总进度 ${st.counts.completed + st.counts.ended}/${st.total} (${pct}%) · 全局基线 ${st.counts.baseline} · 已结题 ${st.counts.ended} · 进行中 ${st.counts.in_progress} · 已暂停 ${st.counts.suspended} · 待确认 ${st.counts.waiting_review} · 可推进 ${st.counts.ready} · 停点 ${st.counts.stopped} · rev #${evaluated.doc.revision}</text>`,
  );

  // Header right progress bar
  const barW = 220;
  const barX = totalW - barW - 24;
  const barY = 30;
  out.push(
    `<rect x="${barX}" y="${barY}" width="${barW}" height="10" rx="5" fill="${dark ? "#242832" : "#e2e8f0"}"/>`,
  );
  if (st.total > 0) {
    let bx = barX;
    const segs: Array<[number, string]> = [
      [st.counts.completed, "#10b981"],
      [st.counts.ended, "#0d9488"],
      [st.counts.baseline, "#facc15"],
      [st.counts.in_progress, "#0ea5e9"],
      [st.counts.suspended, "#a855f7"],
      [st.counts.waiting_review, "#f59e0b"],
      [st.counts.ready, "#6366f1"],
      [st.counts.stopped, "#e11d48"],
    ];
    for (const [cnt, col] of segs) {
      if (cnt <= 0) continue;
      const w = (cnt / st.total) * barW;
      out.push(
        `<rect x="${bx.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="10" rx="3" fill="${col}"/>`,
      );
      bx += w;
    }
  }
  out.push(
    `<text x="${totalW - 24}" y="55" text-anchor="end" font-family="${fontMono}" font-size="10.5" fill="${pal.muted}">Exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC</text>`,
  );

  // Main Graph World Group
  out.push(`<g transform="translate(${offsetX.toFixed(1)}, ${offsetY.toFixed(1)})">`);

  // 1. Stage column vertical guides & pills
  for (const col of layout.columns) {
    out.push(
      `  <line x1="${col.centerX}" y1="36" x2="${col.centerX}" y2="${layout.bounds.maxY}" stroke="${pal.guide}" stroke-width="1" stroke-dasharray="4 6"/>`,
    );
    out.push(
      `  <rect x="${col.centerX - 42}" y="10" width="84" height="22" rx="11" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1"/>`,
    );
    out.push(
      `  <text x="${col.centerX}" y="25" text-anchor="middle" font-family="${fontMono}" font-size="11" font-weight="700" fill="${pal.muted}">${escapeXml(col.depthLabel)}</text>`,
    );
  }

  // 2. Swimlane horizontal bands
  for (const lane of layout.lanes) {
    out.push(
      `  <rect x="${lane.leftX}" y="${lane.topY}" width="${lane.rightX - lane.leftX}" height="${lane.height}" rx="12" fill="${pal.laneFill}" stroke="${pal.laneStroke}" stroke-width="1"/>`,
    );
    out.push(
      `  <rect x="${lane.leftX}" y="${lane.topY}" width="5" height="${lane.height}" rx="2.5" fill="${lane.color}"/>`,
    );
    out.push(
      `  <line x1="${lane.leftX + LAYOUT_CONSTANTS.LANE_HEADER_W}" y1="${lane.topY + 10}" x2="${lane.leftX + LAYOUT_CONSTANTS.LANE_HEADER_W}" y2="${lane.bottomY - 10}" stroke="${pal.laneStroke}" stroke-width="1" stroke-dasharray="3 4"/>`,
    );
    const laneTitle = lane.label.length > 14 ? `${lane.label.slice(0, 13)}…` : lane.label;
    out.push(
      `  <text x="${lane.leftX + 18}" y="${lane.topY + lane.height / 2 - (lane.subtitle ? 6 : -5)}" font-family="${fontSans}" font-size="13.5" font-weight="700" fill="${pal.text}">${escapeXml(laneTitle)}</text>`,
    );
    if (lane.subtitle) {
      out.push(
        `  <text x="${lane.leftX + 18}" y="${lane.topY + lane.height / 2 + 15}" font-family="${fontSans}" font-size="11.5" font-weight="600" fill="${lane.color}">${escapeXml(lane.subtitle)}</text>`,
      );
    }
  }

  // 3. Routed Edges (using exact ports + rounded orthogonal PCB waypoints)
  const nodeMap = new Map(gvm.nodes.map((n) => [n.id, n]));
  const parsePortY = (ep: string, h: number) => {
    const parts = ep.split(/\s+/);
    const pctStr = parts[1] ?? "0%";
    const num = parseFloat(pctStr);
    return Number.isFinite(num) ? (num / 100) * h : 0;
  };

  for (const e of gvm.edges) {
    const geo = layout.edges[e.id];
    const srcPos = layout.positions[e.from];
    const dstPos = layout.positions[e.to];
    const srcVm = nodeMap.get(e.from);
    const dstVm = nodeMap.get(e.to);
    if (!geo || !srcPos || !dstPos || !srcVm || !dstVm) continue;

    const sw = srcVm.type === "gate" ? LAYOUT_CONSTANTS.GATE_W : LAYOUT_CONSTANTS.NODE_W;
    const sh = srcVm.type === "gate" ? LAYOUT_CONSTANTS.GATE_H : LAYOUT_CONSTANTS.NODE_H;
    const dw = dstVm.type === "gate" ? LAYOUT_CONSTANTS.GATE_W : LAYOUT_CONSTANTS.NODE_W;
    const dh = dstVm.type === "gate" ? LAYOUT_CONSTANTS.GATE_H : LAYOUT_CONSTANTS.NODE_H;

    const startPt = {
      x: srcPos.x + sw / 2,
      y: srcPos.y + parsePortY(geo.sourceEndpoint, sh),
    };
    const endPt = {
      x: dstPos.x - dw / 2,
      y: dstPos.y + parsePortY(geo.targetEndpoint, dh),
    };

    const pts = [startPt, ...geo.waypoints, endPt];
    const pathD = buildRoundedSvgPath(pts, 8);
    const stroke = pal.edge[e.edgeType] ?? pal.edge.direct;
    const dash = e.soft
      ? 'stroke-dasharray="3 4"'
      : e.edgeType === "or"
        ? 'stroke-dasharray="6 3"'
        : e.edgeType === "settled"
          ? 'stroke-dasharray="7 4"'
          : "";
    const opacity =
      calmCrossLane && (e.soft || geo.crossLane)
        ? 0.32
        : e.soft
          ? 0.65
          : geo.crossLane
            ? 0.62
            : 0.85;

    out.push(
      `  <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="${e.edgeType === "not" ? 2.1 : 1.7}" ${dash} opacity="${opacity}" marker-end="url(#mk-${e.edgeType})"/>`,
    );

    // Optional edge label placed cleanly along the longest horizontal segment
    if (e.label && (!calmCrossLane || !e.soft)) {
      let bestMid = { x: (startPt.x + endPt.x) / 2, y: (startPt.y + endPt.y) / 2 };
      let bestLen = -1;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const horiz = Math.abs(a.y - b.y) < 2;
        const len = Math.hypot(b.x - a.x, b.y - a.y) * (horiz ? 1.5 : 0.4);
        if (len > bestLen) {
          bestLen = len;
          bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }
      }
      const lblW = Math.max(36, e.label.length * 10 + 10);
      out.push(
        `  <rect x="${(bestMid.x - lblW / 2).toFixed(1)}" y="${(bestMid.y - 8).toFixed(1)}" width="${lblW}" height="15" rx="4" fill="${pal.bg}" opacity="0.92"/>`,
      );
      out.push(
        `  <text x="${bestMid.x.toFixed(1)}" y="${(bestMid.y + 3).toFixed(1)}" text-anchor="middle" font-family="${fontSans}" font-size="9" font-weight="600" fill="${stroke}">${escapeXml(e.label)}</text>`,
      );
    }
  }

  // 4. Nodes & Gates
  for (const n of gvm.nodes) {
    const pos = layout.positions[n.id];
    if (!pos) continue;

    if (n.type === "gate") {
      const gw = n.gateKind === "and" ? LAYOUT_CONSTANTS.GATE_W : 38;
      const gh = LAYOUT_CONSTANTS.GATE_H;
      const borderCol =
        n.gateKind === "and"
          ? pal.edge.and
          : n.gateKind === "not"
            ? pal.edge.not
            : pal.edge.or;
      const fillCol = n.gateKind === "not" ? pal.edge.not : pal.surface;
      const textCol = n.gateKind === "not" ? "#ffffff" : borderCol;
      if (n.gateKind === "and") {
        out.push(
          `  <rect x="${pos.x - gw / 2}" y="${pos.y - gh / 2}" width="${gw}" height="${gh}" rx="5" fill="${fillCol}" stroke="${borderCol}" stroke-width="1.8"/>`,
        );
      } else {
        out.push(
          `  <ellipse cx="${pos.x}" cy="${pos.y}" rx="${gw / 2}" ry="${gh / 2}" fill="${fillCol}" stroke="${borderCol}" stroke-width="1.8"/>`,
        );
      }
      out.push(
        `  <text x="${pos.x}" y="${pos.y + 3.5}" text-anchor="middle" font-family="${fontMono}" font-size="9.5" font-weight="700" fill="${textCol}">${n.label}</text>`,
      );
      continue;
    }

    const nw = LAYOUT_CONSTANTS.NODE_W;
    const nh = LAYOUT_CONSTANTS.NODE_H;
    const stCol = n.external
      ? { bg: pal.surface, border: pal.muted, fg: pal.muted }
      : pal.state[n.state];
    const borderCol = n.activeFocus ? pal.focusBorder : stCol.border;
    const strokeW = n.activeFocus || n.state === "baseline" ? 3 : 1.8;
    const dash =
      n.external || n.state === "suspended" || n.state === "deferred" || n.state === "invalid"
        ? 'stroke-dasharray="5 3"'
        : "";

    if (n.activeFocus || (n.state === "baseline" && !n.external)) {
      const haloColor = n.activeFocus ? pal.focusBorder : "#facc15";
      out.push(
        `  <rect x="${pos.x - nw / 2 - 4}" y="${pos.y - nh / 2 - 4}" width="${nw + 8}" height="${nh + 8}" rx="12" fill="none" stroke="${haloColor}" stroke-width="2.2" opacity="0.42"/>`,
      );
    }

    out.push(
      `  <rect x="${pos.x - nw / 2}" y="${pos.y - nh / 2}" width="${nw}" height="${nh}" rx="8" fill="${stCol.bg}" stroke="${borderCol}" stroke-width="${strokeW}" ${dash} opacity="${n.external ? 0.72 : 1}"/>`,
    );

    const titleLines = wrapLabel(
      `${n.activeFocus ? "🎯 " : ""}${n.state === "baseline" ? "⭐ " : ""}${n.label}`,
      15,
      2,
    );
    const badge =
      n.state === "in_progress" && n.progress !== undefined
        ? `● 进行中 ${n.progress}%`
        : n.state === "baseline" && n.progress !== undefined
          ? `⭐ 全局基线 ${n.progress}%`
          : n.state === "suspended" && n.progress !== undefined
            ? `⏸ 已暂停 ${n.progress}%`
            : n.state === "ready" && n.unlocksCount > 0
              ? `⚡ 可推进 · 解锁 ${n.unlocksCount}`
              : STATE_BADGE[n.state];

    if (titleLines.length === 1) {
      out.push(
        `  <text x="${pos.x}" y="${pos.y - 4}" text-anchor="middle" font-family="${fontSans}" font-size="11" font-weight="700" fill="${stCol.fg}">${escapeXml(titleLines[0]!)}</text>`,
      );
      out.push(
        `  <text x="${pos.x}" y="${pos.y + 14}" text-anchor="middle" font-family="${fontSans}" font-size="9.5" font-weight="500" fill="${stCol.fg}" opacity="0.88">${escapeXml(badge)}</text>`,
      );
    } else {
      out.push(
        `  <text x="${pos.x}" y="${pos.y - 10}" text-anchor="middle" font-family="${fontSans}" font-size="10.5" font-weight="700" fill="${stCol.fg}">${escapeXml(titleLines[0]!)}</text>`,
      );
      out.push(
        `  <text x="${pos.x}" y="${pos.y + 3.5}" text-anchor="middle" font-family="${fontSans}" font-size="10.5" font-weight="700" fill="${stCol.fg}">${escapeXml(titleLines[1]!)}</text>`,
      );
      out.push(
        `  <text x="${pos.x}" y="${pos.y + 18}" text-anchor="middle" font-family="${fontSans}" font-size="9.2" font-weight="500" fill="${stCol.fg}" opacity="0.88">${escapeXml(badge)}</text>`,
      );
    }

    // Color-coded tag pills anchored along the top-right edge of the node card
    if (n.tags.length > 0) {
      const maxShown = 3;
      const shown = n.tags.slice(0, maxShown);
      const overflow = n.tags.length - shown.length;
      const pillItems = [
        ...shown.map((tagId) => ({
          text: `#${resolveTagLabel(tagId, evaluated.doc.tag_defs)}`,
          color: resolveTagColor(tagId, evaluated.doc.tag_defs),
        })),
        ...(overflow > 0 ? [{ text: `+${overflow}`, color: "#64748b" }] : []),
      ];
      let rightEdge = pos.x + nw / 2 - 4;
      const pillY = pos.y - nh / 2 - 9;
      for (let i = pillItems.length - 1; i >= 0; i--) {
        const item = pillItems[i]!;
        let visualLen = 0;
        for (const ch of item.text) {
          visualLen += ch.charCodeAt(0) > 255 ? 9 : 5.6;
        }
        const pw = Math.max(24, Math.round(visualLen + 10));
        const px = rightEdge - pw;
        out.push(
          `  <rect x="${px.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pw}" height="15" rx="7.5" fill="${item.color}" stroke="${pal.bg}" stroke-width="1.5"/>`,
        );
        out.push(
          `  <text x="${(px + pw / 2).toFixed(1)}" y="${(pillY + 10.5).toFixed(1)}" text-anchor="middle" font-family="${fontSans}" font-size="8.5" font-weight="700" fill="#ffffff">${escapeXml(item.text)}</text>`,
        );
        rightEdge = px - 3;
      }
    }
  }

  out.push("</g>");

  // Footer Bar: Legend + GitHub Attribution
  const fy = totalH - footerH;
  out.push(
    `<rect x="0" y="${fy}" width="${totalW}" height="${footerH}" fill="${pal.surface}"/>`,
  );
  out.push(
    `<line x1="0" y1="${fy}" x2="${totalW}" y2="${fy}" stroke="${pal.border}" stroke-width="1"/>`,
  );

  const legendItems: Array<[string, string]> = [
    ["已完成", "#10b981"],
    ["进行中", "#0ea5e9"],
    ["已暂停", "#a855f7"],
    ["待确认", "#f59e0b"],
    ["可推进", "#6366f1"],
    ["阻塞", "#64748b"],
    ["停点", "#e11d48"],
  ];
  let lx = 24;
  for (const [label, col] of legendItems) {
    out.push(
      `<rect x="${lx}" y="${fy + 18}" width="10" height="10" rx="2" fill="${col}"/>`,
    );
    out.push(
      `<text x="${lx + 15}" y="${fy + 27}" font-family="${fontSans}" font-size="11" fill="${pal.muted}">${label}</text>`,
    );
    lx += 62;
  }

  // Clickable GitHub Attribution on right side of footer
  out.push(
    `<a href="${STATUSTREE_GITHUB_URL}" target="_blank" rel="noopener noreferrer">`,
  );
  out.push(
    `  <text x="${totalW - 24}" y="${fy + 28}" text-anchor="end" font-family="${fontMono}" font-size="11" font-weight="600" fill="#818cf8">Powered by StatusTree · ${STATUSTREE_GITHUB_URL.replace("https://", "")}</text>`,
  );
  out.push("</a>");

  out.push("</svg>");
  return out.join("\n");
}

/**
 * Render a compact auto-synced section suitable for embedding inside
 * `AGENTS.md`, `CLAUDE.md`, or `README.md`.
 */
export function renderDocSyncBlock(evaluated: EvaluatedTree): string {
  const briefing = buildAgentBriefing(evaluated, { budget: "compact" });
  const md = formatBriefingMarkdown(briefing, "compact");
  const mermaid = exportMermaid(evaluated, { direction: "LR", includeSoftEdges: false });

  return [
    SYNC_START,
    `<!-- Auto-generated by StatusTree (${STATUSTREE_GITHUB_URL}) rev #${evaluated.doc.revision}. Do not hand-edit inside this block. -->`,
    "",
    md,
    "",
    "<details>",
    "<summary>查看拓扑进度图 (Mermaid)</summary>",
    "",
    "```mermaid",
    mermaid,
    "```",
    "",
    "</details>",
    SYNC_END,
  ].join("\n");
}

export function applyDocSyncBlock(
  existingContent: string,
  evaluated: EvaluatedTree,
): string {
  const block = renderDocSyncBlock(evaluated);
  const startIdx = existingContent.indexOf(SYNC_START);
  const endIdx = existingContent.indexOf(SYNC_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return (
      existingContent.slice(0, startIdx) +
      block +
      existingContent.slice(endIdx + SYNC_END.length)
    );
  }

  const trimmed = existingContent.trimEnd();
  if (!trimmed) return block + "\n";
  return `${trimmed}\n\n${block}\n`;
}

export interface MultiHtmlPageEntry {
  index: number | "all";
  title: string;
  filename: string;
  anchorNodeId?: string | null;
  parentChapterIndex?: number | null;
  nodeCount: number;
}

export interface MultiHtmlPageContext {
  currentChapterIndex: number | "all";
  pages: MultiHtmlPageEntry[];
}

export interface StandaloneHtmlOptions {
  packageMode?: HtmlPackageMode;
  assets?: Record<string, ExportedAssetEntry>;
  textCacheScriptSrc?: string;
  multiHtmlContext?: MultiHtmlPageContext;
}

/**
 * Build a standalone, offline-ready HTML report embedding the evaluated
 * StatusTree payload + GitHub attribution + bound content/multimedia manifest.
 *
 * - `packageMode: "inline"` (single HTML file): text & binary multimedia (images,
 *   videos, audio, PDFs) are embedded directly in `assets`.
 * - `packageMode: "bundle"` (HTML + `assets/` folder / ZIP): binary media & files
 *   link via relative `./assets/...` paths and text previews load via `text-cache.js`
 *   so double-clicking `index.html` over `file://` works with zero CORS issues.
 */
export function buildStandaloneHtml(
  evaluated: EvaluatedTree,
  inlinedWebApp?: { html: string },
  options: StandaloneHtmlOptions = {},
): string {
  const briefing = buildAgentBriefing(evaluated, { budget: "standard" });
  const briefingMarkdown = formatBriefingMarkdown(briefing, "standard");
  const mermaid = exportMermaid(evaluated, { direction: "LR" });
  const packageMode: HtmlPackageMode = options.packageMode ?? "inline";

  const payload = {
    embedded: true,
    packageMode,
    multiHtmlContext: options.multiHtmlContext,
    repositoryUrl: STATUSTREE_GITHUB_URL,
    version: STATUSTREE_VERSION,
    evaluated,
    briefing,
    briefingMarkdown,
    mermaid,
    assets: options.assets ?? {},
    exportedAt: new Date().toISOString(),
  };

  const safeJson = JSON.stringify(payload).replace(/<\/script/gi, "<\\/script");
  const tags: string[] = [
    `<!-- Generated by StatusTree v${STATUSTREE_VERSION} (${STATUSTREE_GITHUB_URL}) | mode=${packageMode} -->`,
    `<meta name="generator" content="StatusTree (${STATUSTREE_GITHUB_URL})" />`,
    `<link rel="author" href="${STATUSTREE_GITHUB_URL}" />`,
  ];
  if (options.textCacheScriptSrc) {
    tags.push(`<script src="${options.textCacheScriptSrc}"></script>`);
  }
  tags.push(`<script>window.__STATUSTREE_EMBEDDED__ = ${safeJson};</script>`);
  const metaTags = tags.join("\n");

  if (inlinedWebApp) {
    const headCloseIdx = inlinedWebApp.html.lastIndexOf("</head>");
    if (headCloseIdx !== -1) {
      return (
        inlinedWebApp.html.slice(0, headCloseIdx) +
        `${metaTags}\n` +
        inlinedWebApp.html.slice(headCloseIdx)
      );
    }
    return `${metaTags}\n${inlinedWebApp.html}`;
  }

  const title = evaluated.doc.project.name.replace(/</g, "&lt;");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>StatusTree — ${title}</title>
${metaTags}
<style>
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; background: #0f1013; color: #e5e7eb; padding: 24px; }
  pre { background: #17191e; border: 1px solid #2a2e38; border-radius: 8px; padding: 16px; overflow: auto; white-space: pre-wrap; }
  a { color: #818cf8; text-decoration: none; }
  a:hover { text-decoration: underline; }
  h1 { margin-top: 0; font-size: 20px; }
  .hint { color: #9ca3af; font-size: 13px; margin-bottom: 16px; }
  footer { margin-top: 20px; font-size: 12px; color: #9ca3af; }
</style>
</head>
<body>
  <h1><a href="${STATUSTREE_HOMEPAGE_URL}" target="_blank" rel="noopener noreferrer">StatusTree</a> — ${title}</h1>
  <p class="hint">Tip: Run <code>pnpm build</code> first so standalone HTML exports embed the full interactive topology viewer.</p>
  <pre id="briefing"></pre>
  <footer>Powered by <a href="${STATUSTREE_GITHUB_URL}" target="_blank" rel="noopener noreferrer">StatusTree (${STATUSTREE_GITHUB_URL})</a></footer>
  <script>
    document.getElementById("briefing").textContent = window.__STATUSTREE_EMBEDDED__.briefingMarkdown;
  </script>
</body>
</html>`;
}
