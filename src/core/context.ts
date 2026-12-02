/**
 * AI Agent Feedback Engine ("反哺 AI Agent").
 *
 * Generates token-efficient, causally structured context briefings from the
 * evaluated progress topology so any AI agent immediately knows:
 * 1. Where the current work sits in the overall parallel project graph
 * 2. Verified upstream conclusions, quantitative metrics & exact artifact paths
 * 3. Active stop-points / negative results / methodology constraints (anti-amnesia)
 * 4. Human decisions & waiting-review guardrails (human -> graph -> agent loop)
 * 5. Highest-leverage actionable frontier (critical path + unlock count)
 * 6. Graph drift / stale-status alerts when artifacts on disk outpace the tree.
 */

import type { EvaluatedTree, NodeEvalView } from "./engine.js";
import type { ConflictRecord, DerivedState, MetricValue } from "./schema.js";
import { resolveSettings } from "./conflicts.js";

export type ContextBudget = "compact" | "standard" | "full";

export interface AgentContextOptions {
  budget?: ContextBudget;
  focusNodeId?: string;
  trackId?: string;
  tagId?: string;
}

export interface BriefNodeSummary {
  id: string;
  title: string;
  track: string;
  state: DerivedState;
  depth: number | null;
  progress?: number;
  owner?: string;
  tags?: string[];
  onCriticalPath: boolean;
  unlocksCount: number;
  summary?: string;
  nextAction?: string;
  stopReason?: string;
  humanNote?: string;
  blockerSummary?: string | null;
  metrics?: Record<string, MetricValue>;
  artifacts?: string[];
}

export interface AgentBriefing {
  project: {
    id: string;
    name: string;
    description?: string;
    rootDir?: string;
    revision: number;
    updatedAt?: string;
  };
  progress: {
    completed: number;
    ended: number;
    baseline: number;
    total: number;
    completionPercent: number;
    inProgress: number;
    suspended: number;
    waitingReview: number;
    ready: number;
    blocked: number;
    stopped: number;
    criticalPath: string[];
  };
  tracks: Array<{
    id: string;
    name: string;
    completed: number;
    total: number;
    completionPercent: number;
    activeCount: number;
  }>;
  activeFocus: BriefNodeSummary[];
  baselines: BriefNodeSummary[];
  humanDecisions: BriefNodeSummary[];
  stopPoints: BriefNodeSummary[];
  suspended: BriefNodeSummary[];
  waitingReview: BriefNodeSummary[];
  readyFrontier: BriefNodeSummary[];
  parallelActive: BriefNodeSummary[];
  openConflicts: ConflictRecord[];
  coordinatorHarness?: string;
  scopedNode?: {
    target: BriefNodeSummary;
    upstreamAncestors: BriefNodeSummary[];
    incomingInsights: Array<{
      from: string;
      fromTitle: string;
      type: string;
      label?: string;
      summary?: string;
      metrics?: Record<string, MetricValue>;
    }>;
    downstreamConsumers: BriefNodeSummary[];
    parallelSiblings: BriefNodeSummary[];
  };
  alerts: string[];
}

const STATE_EMOJI: Record<DerivedState, string> = {
  completed: "✅",
  ended: "🏁",
  baseline: "⭐",
  in_progress: "🔄",
  suspended: "⏸️",
  waiting_review: "⏳",
  ready: "⚡",
  blocked: "🔒",
  stopped: "🛑",
  deferred: "📦",
  invalid: "⚠️",
};

const STATE_ZH: Record<DerivedState, string> = {
  completed: "已完成",
  ended: "已结题",
  baseline: "全局基线",
  in_progress: "进行中",
  suspended: "已暂停",
  waiting_review: "待确认",
  ready: "可推进",
  blocked: "阻塞",
  stopped: "停点/终止",
  deferred: "搁置",
  invalid: "配置异常",
};

function toBriefNode(nv: NodeEvalView): BriefNodeSummary {
  return {
    id: nv.node.id,
    title: nv.node.title,
    track: nv.node.track,
    state: nv.derivedState,
    depth: nv.depth,
    progress: nv.node.progress,
    owner: nv.node.owner,
    tags: nv.effectiveTags.length > 0 ? nv.effectiveTags : undefined,
    onCriticalPath: nv.onCriticalPath,
    unlocksCount: nv.unlocksCount,
    summary: nv.node.summary,
    nextAction: nv.node.next_action,
    stopReason: nv.node.stop_reason,
    humanNote: nv.node.human_note,
    blockerSummary: nv.blockerSummary,
    metrics: nv.node.metrics,
    artifacts: nv.node.artifacts,
  };
}

function progressBar(ratio: number, width = 10): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return `[${"█".repeat(filled)}${"░".repeat(width - filled)}]`;
}

function formatMetricsInline(metrics?: Record<string, MetricValue>): string {
  if (!metrics) return "";
  const entries = Object.entries(metrics);
  if (entries.length === 0) return "";
  return entries.map(([k, v]) => `\`${k}=${v}\``).join(", ");
}

export function buildAgentBriefing(
  evaluated: EvaluatedTree,
  options: AgentContextOptions = {},
): AgentBriefing {
  const { focusNodeId, trackId, tagId } = options;

  const nodeViews = evaluated.orderedNodeIds
    .map((id) => evaluated.nodesById[id]!)
    .filter((nv) => {
      if (trackId && nv.node.track !== trackId) return false;
      if (tagId && !nv.effectiveTags.includes(tagId)) return false;
      return true;
    });

  const focusSet = new Set<string>([
    ...evaluated.stats.activeFocusIds,
    ...evaluated.stats.inProgressIds,
  ]);

  const activeFocus = nodeViews
    .filter((nv) => focusSet.has(nv.node.id))
    .sort((a, b) => {
      const fa = a.node.active_focus ? 0 : 1;
      const fb = b.node.active_focus ? 0 : 1;
      return fa - fb || (a.depth ?? 999) - (b.depth ?? 999);
    })
    .map(toBriefNode);

  const humanDecisions = nodeViews
    .filter(
      (nv) =>
        Boolean(nv.node.human_note?.trim()) ||
        (nv.node.reviews?.some((r) => !r.resolved) ?? false),
    )
    .map((nv) => {
      const b = toBriefNode(nv);
      const openReviews = (nv.node.reviews ?? []).filter((r) => !r.resolved);
      if (openReviews.length > 0) {
        const revText = openReviews
          .map((r) => `[${r.author}${r.role ? `/${r.role}` : ""}] ${r.text}`)
          .join(" ; ");
        b.humanNote = b.humanNote ? `${b.humanNote} | 审阅建议: ${revText}` : revText;
      }
      return b;
    });

  const stopPoints = nodeViews
    .filter(
      (nv) => nv.derivedState === "stopped" || Boolean(nv.node.stop_reason?.trim()),
    )
    .map(toBriefNode);

  const suspended = nodeViews
    .filter((nv) => nv.derivedState === "suspended")
    .map(toBriefNode);

  const waitingReview = nodeViews
    .filter((nv) => nv.derivedState === "waiting_review")
    .map(toBriefNode);

  const readyFrontier = evaluated.stats.readyFrontierIds
    .map((id) => evaluated.nodesById[id]!)
    .filter((nv) => {
      if (trackId && nv.node.track !== trackId) return false;
      if (tagId && !nv.effectiveTags.includes(tagId)) return false;
      return true;
    })
    .map(toBriefNode);

  const baselines = nodeViews
    .filter((nv) => nv.derivedState === "baseline")
    .map(toBriefNode);

  const parallelActive = nodeViews
    .filter(
      (nv) =>
        nv.derivedState === "in_progress" ||
        nv.derivedState === "baseline" ||
        nv.derivedState === "waiting_review" ||
        nv.node.active_focus,
    )
    .map(toBriefNode);

  // Build alerts
  const alerts: string[] = [];
  for (const cycle of evaluated.stats.cyclePaths) {
    alerts.push(`循环依赖 (Cycle): ${cycle.join(" -> ")} -> ${cycle[0]}`);
  }
  for (const id of evaluated.stats.warningNodeIds) {
    const nv = evaluated.nodesById[id]!;
    for (const w of nv.warnings) {
      if (w.kind === "missing_reference") {
        alerts.push(`节点 \`${id}\` 引用了不存在的节点 \`${w.refId}\``);
      } else if (w.kind === "self_reference") {
        alerts.push(`节点 \`${id}\` 存在自引用依赖`);
      } else if (w.kind === "prereq_reopened") {
        alerts.push(
          `节点 \`${id}\` 已完成，但其前置 \`${w.prereqId}\` 当前未完成（可能需要复核）`,
        );
      } else if (w.kind === "prereq_unsatisfied_while_active") {
        alerts.push(
          `节点 \`${id}\` 已处于 ${STATE_ZH[nv.derivedState]}，但前置 ${w.prereqIds.map((p) => `\`${p}\``).join(", ")} 尚未满足`,
        );
      } else if (w.kind === "ended_has_active_downstream") {
        alerts.push(
          `已结题节点 \`${id}\` 下游仍存在未结束/新延伸节点 ${w.activeNodeIds.map((nid) => `\`${nid}\``).join(", ")}（请确认所有下游均为 completed/stopped/ended，或将 \`${id}\` 改回其他状态）`,
        );
      } else if (w.kind === "missing_artifact") {
        alerts.push(`节点 \`${id}\` 关联的产物文件不存在: \`${w.path}\``);
      } else if (w.kind === "stale_vs_artifact") {
        alerts.push(
          `状态可能过期: 节点 \`${id}\` 的产物 \`${w.path}\` 修改于 ${w.artifactMtime}，晚于节点更新时间，请核对并用 \`st set ${id}\` 同步状态`,
        );
      }
    }
  }

  let scopedNode: AgentBriefing["scopedNode"];
  if (focusNodeId) {
    const targetView = evaluated.nodesById[focusNodeId];
    if (!targetView) {
      throw new Error(`Node "${focusNodeId}" not found in StatusTree`);
    }
    const upstreamAncestors = targetView.upstreamClosure
      .map((id) => evaluated.nodesById[id]!)
      .sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0))
      .map(toBriefNode);

    const incomingInsights = targetView.softIn.map((edge) => {
      const src = evaluated.nodesById[edge.from]!;
      return {
        from: edge.from,
        fromTitle: src.node.title,
        type: edge.type,
        label: edge.label,
        summary: src.node.summary,
        metrics: src.node.metrics,
      };
    });

    const downstreamConsumers = targetView.downstreamClosure
      .map((id) => evaluated.nodesById[id]!)
      .sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0))
      .map(toBriefNode);

    const relatedSet = new Set([
      focusNodeId,
      ...targetView.upstreamClosure,
      ...targetView.downstreamClosure,
    ]);
    const parallelSiblings = evaluated.orderedNodeIds
      .map((id) => evaluated.nodesById[id]!)
      .filter(
        (nv) =>
          !relatedSet.has(nv.node.id) &&
          (nv.derivedState === "in_progress" ||
            nv.derivedState === "waiting_review" ||
            nv.node.active_focus),
      )
      .map(toBriefNode);

    scopedNode = {
      target: toBriefNode(targetView),
      upstreamAncestors,
      incomingInsights,
      downstreamConsumers,
      parallelSiblings,
    };
  }

  const openConflicts = (evaluated.doc.conflicts ?? []).filter((c) => c.status === "open");
  const resolvedSettings = resolveSettings(evaluated.doc);
  const coordinatorHarness =
    resolvedSettings.concurrency.conflict_resolution_mode === "coordinator_harness"
      ? resolvedSettings.concurrency.coordinator_harness
      : undefined;

  return {
    project: {
      id: evaluated.doc.project.id,
      name: evaluated.doc.project.name,
      description: evaluated.doc.project.description,
      rootDir: evaluated.doc.project.root_dir,
      revision: evaluated.doc.revision,
      updatedAt: evaluated.doc.project.updated_at,
    },
    progress: {
      completed: evaluated.stats.counts.completed,
      ended: evaluated.stats.counts.ended,
      baseline: evaluated.stats.counts.baseline,
      total: evaluated.stats.total,
      completionPercent: Math.round(evaluated.stats.completionRatio * 100),
      inProgress: evaluated.stats.counts.in_progress,
      suspended: evaluated.stats.counts.suspended,
      waitingReview: evaluated.stats.counts.waiting_review,
      ready: evaluated.stats.counts.ready,
      blocked: evaluated.stats.counts.blocked,
      stopped: evaluated.stats.counts.stopped,
      criticalPath: evaluated.stats.criticalPath,
    },
    tracks: evaluated.tracks.map((tv) => ({
      id: tv.track.id,
      name: tv.track.name,
      completed: tv.counts.completed + tv.counts.ended,
      total: tv.total,
      completionPercent: Math.round(tv.completionRatio * 100),
      activeCount: tv.activeCount,
    })),
    activeFocus,
    baselines,
    humanDecisions,
    stopPoints,
    suspended,
    waitingReview,
    readyFrontier,
    parallelActive,
    openConflicts,
    coordinatorHarness,
    scopedNode,
    alerts,
  };
}

export function formatBriefingMarkdown(
  briefing: AgentBriefing,
  budget: ContextBudget = "standard",
): string {
  const lines: string[] = [];
  const p = briefing.progress;

  lines.push(`# StatusTree Context Briefing — ${briefing.project.name}`);
  lines.push(
    `> 总进度 **${p.completed + p.ended}/${p.total} (${p.completionPercent}%)** | 全局基线 **${p.baseline}** | 已结题 **${p.ended}** | 进行中 **${p.inProgress}** | 已暂停 **${p.suspended}** | 待确认 **${p.waitingReview}** | 可推进 **${p.ready}** | 阻塞 **${p.blocked}** | 停点 **${p.stopped}** | rev \`#${briefing.project.revision}\``,
  );
  if (briefing.project.rootDir) {
    lines.push(`> 项目根目录: \`${briefing.project.rootDir}\``);
  }
  lines.push("");

  // 0. Multi-Agent Concurrency Conflicts (Highest priority safety banner!)
  if (briefing.openConflicts.length > 0) {
    lines.push(`## ⚔️ 多 Agent 并发冲突待合并 (${briefing.openConflicts.length} 处)`);
    if (briefing.coordinatorHarness) {
      lines.push(
        `> **指派顶层协调者 (Coordinator Harness)**: \`${briefing.coordinatorHarness}\` — 请协调者调用 \`list_conflicts\` 与 \`resolve_conflict\` 完成语义合并；**其他 Harness 请勿强行覆盖冲突节点**。`,
      );
    } else {
      lines.push(
        `> 检测到多个 Harness 同时修改了相同节点字段。请人类在 Web 端「冲突合并」界面手动合并，或在设置中指派顶层 Coordinator / 配置 AI 模型合并。`,
      );
    }
    for (const c of briefing.openConflicts) {
      const fNames = c.fields.map((f) => `\`${f.field}\``).join(", ");
      lines.push(
        `- **${c.node_title}** (\`${c.node_id}\`, conflict=\`${c.id}\`): \`${c.current_actor}\` vs \`${c.incoming_actor}\` 冲突字段 ${fNames}`,
      );
    }
    lines.push("");
  }

  // 1. Parallel Track Progress Map
  lines.push("## 1. 并行轨道全景 (Parallel Tracks)");
  for (const t of briefing.tracks) {
    const bar = progressBar(t.completionPercent / 100, 10);
    const activeBadge = t.activeCount > 0 ? ` · ${t.activeCount} 项活跃` : "";
    lines.push(
      `- **${t.name}** (\`${t.id}\`): \`${bar}\` ${t.completed}/${t.total} (${t.completionPercent}%)${activeBadge}`,
    );
  }
  if (p.criticalPath.length > 0) {
    lines.push(`- **当前关键路径**: ${p.criticalPath.map((id) => `\`${id}\``).join(" → ")}`);
  }
  lines.push("");

  // If scoped to a specific node, lead with deep causal context!
  if (briefing.scopedNode) {
    const sc = briefing.scopedNode;
    const t = sc.target;
    lines.push(`## 2. 定向任务上下文 (Target Node: \`${t.id}\`)`);
    lines.push(
      `- **节点**: ${STATE_EMOJI[t.state]} **${t.title}** (\`${t.id}\`, 轨道 \`${t.track}\`, 层级 \`L${t.depth ?? "?"}\`, 状态 \`${STATE_ZH[t.state]}\`${t.progress !== undefined ? ` ${t.progress}%` : ""})`,
    );
    if (t.summary) lines.push(`- **现状摘要**: ${t.summary}`);
    if (t.nextAction) lines.push(`- **下一步动作**: ${t.nextAction}`);
    if (t.blockerSummary) lines.push(`- **当前阻塞**: ${t.blockerSummary}`);
    if (t.stopReason) lines.push(`- **停点/约束**: ${t.stopReason}`);
    if (t.humanNote) lines.push(`- **🧑 人类决策/批注**: ${t.humanNote}`);
    const mStr = formatMetricsInline(t.metrics);
    if (mStr) lines.push(`- **已有指标**: ${mStr}`);
    if (t.artifacts && t.artifacts.length > 0) {
      lines.push(`- **直接关联文件**: ${t.artifacts.map((a) => `\`${a}\``).join(", ")}`);
    }
    lines.push("");

    if (sc.upstreamAncestors.length > 0) {
      lines.push("### 2.1 上游已验证结论与必读文件 (Causal Upstream)");
      for (const anc of sc.upstreamAncestors) {
        const metrics = formatMetricsInline(anc.metrics);
        lines.push(
          `- ${STATE_EMOJI[anc.state]} **${anc.title}** (\`${anc.id}\`, ${STATE_ZH[anc.state]}): ${anc.summary ?? "(无摘要)"}${metrics ? ` | 指标: ${metrics}` : ""}`,
        );
        if (anc.stopReason) {
          lines.push(`  - 🛑 停点/警示: ${anc.stopReason}`);
        }
        if (budget !== "compact" && anc.artifacts && anc.artifacts.length > 0) {
          lines.push(`  - 产物: ${anc.artifacts.map((a) => `\`${a}\``).join(", ")}`);
        }
      }
      lines.push("");
    }

    if (sc.incomingInsights.length > 0) {
      lines.push("### 2.2 跨分支方法论启发 / 关联线索 (Soft Lineage)");
      for (const ins of sc.incomingInsights) {
        const metrics = formatMetricsInline(ins.metrics);
        lines.push(
          `- **${ins.fromTitle}** (\`${ins.from}\`) --[${ins.label ?? ins.type}]--> \`${t.id}\`: ${ins.summary ?? ""}${metrics ? ` | ${metrics}` : ""}`,
        );
      }
      lines.push("");
    }

    if (sc.downstreamConsumers.length > 0) {
      lines.push("### 2.3 下游依赖本节点的后续工作 (Downstream Impact)");
      for (const dn of sc.downstreamConsumers) {
        lines.push(
          `- ${STATE_EMOJI[dn.state]} **${dn.title}** (\`${dn.id}\`, 轨道 \`${dn.track}\`, ${STATE_ZH[dn.state]})${dn.nextAction ? ` — 预期: ${dn.nextAction}` : ""}`,
        );
      }
      lines.push("");
    }

    if (sc.parallelSiblings.length > 0) {
      lines.push("### 2.4 同期并行推进中的其他分支 (Concurrent Branches — 注意避免冲突)");
      for (const sib of sc.parallelSiblings) {
        lines.push(
          `- ${STATE_EMOJI[sib.state]} **${sib.title}** (\`${sib.id}\`, \`${sib.track}\`, ${STATE_ZH[sib.state]})${sib.summary ? `: ${sib.summary}` : ""}`,
        );
      }
      lines.push("");
    }
  } else {
    // Global Briefing
    lines.push("## 2. 当前焦点 — YOU ARE HERE");
    if (briefing.activeFocus.length === 0) {
      lines.push("- *(当前未标记 active_focus 或 in_progress 节点，可从下方「可立即推进」中选择并用 `st focus <id>` 设定焦点)*");
    } else {
      for (const n of briefing.activeFocus) {
        const prog = n.progress !== undefined ? ` (${n.progress}%)` : "";
        lines.push(
          `- 🎯 ${STATE_EMOJI[n.state]} **${n.title}** (\`${n.id}\`, \`${n.track}\`, L${n.depth ?? "?"}${prog}${n.onCriticalPath ? ", 关键路径" : ""})`,
        );
        if (n.summary) lines.push(`  - 现状: ${n.summary}`);
        if (n.nextAction) lines.push(`  - 下一步: ${n.nextAction}`);
        if (n.humanNote) lines.push(`  - 🧑 人类批注: ${n.humanNote}`);
        if (budget !== "compact" && n.artifacts && n.artifacts.length > 0) {
          lines.push(`  - 必读文件: ${n.artifacts.map((a) => `\`${a}\``).join(", ")}`);
        }
      }
    }
    lines.push("");
  }

  // 3. Human Decisions (if any)
  if (briefing.humanDecisions.length > 0) {
    lines.push("## 3. 人类审阅批注与决策 (Human → Agent Feedback)");
    for (const n of briefing.humanDecisions) {
      lines.push(`- **${n.title}** (\`${n.id}\`): ${n.humanNote}`);
    }
    lines.push("");
  }

  // 4. Waiting on Human / External Approval (Guardrails!)
  if (briefing.waitingReview.length > 0) {
    lines.push("## 4. 等待人类/外部确认（⚠️ 未获批前请勿擅自向下执行）");
    for (const n of briefing.waitingReview) {
      lines.push(
        `- ⏳ **${n.title}** (\`${n.id}\`, \`${n.track}\`${n.owner ? `, 审核方: ${n.owner}` : ""}): ${n.summary ?? n.nextAction ?? "等待确认"}`,
      );
      if (budget === "full" && n.nextAction) {
        lines.push(`  - 获批后动作: ${n.nextAction}`);
      }
    }
    lines.push("");
  }

  // Suspended / Paused branches
  if (briefing.suspended.length > 0) {
    lines.push("## ⏸️ 已暂停任务 (Suspended — 恢复执行前请核对暂停原因与上下文)");
    for (const n of briefing.suspended) {
      const prog = n.progress !== undefined ? `, ${n.progress}%` : "";
      lines.push(
        `- ⏸️ **${n.title}** (\`${n.id}\`, \`${n.track}\`${prog}): ${n.summary ?? n.nextAction ?? "已暂停"}`,
      );
      if (budget !== "compact" && n.summary && n.nextAction) {
        lines.push(`  - 恢复后动作: ${n.nextAction}`);
      }
      if (n.humanNote) {
        lines.push(`  - 🧑 人类批注: ${n.humanNote}`);
      }
    }
    lines.push("");
  }

  // 5. Stop-points & Lessons Learned (Anti-Mistake Constraints!)
  if (briefing.stopPoints.length > 0) {
    lines.push("## 5. 关键停点、反例与硬约束 (Stop-Points & Lessons — 切勿重复踩坑)");
    for (const n of briefing.stopPoints) {
      const mStr = formatMetricsInline(n.metrics);
      lines.push(
        `- 🛑 **${n.title}** (\`${n.id}\`): ${n.stopReason ?? n.summary ?? "已触发停点"}${mStr ? ` | ${mStr}` : ""}`,
      );
    }
    lines.push("");
  }

  // 6. Actionable Frontier
  lines.push("## 6. 当前可立即推进前沿 (Actionable Ready Frontier)");
  if (briefing.readyFrontier.length === 0) {
    lines.push("- *(当前没有处于 Ready 状态的待启动节点)*");
  } else {
    const limit = budget === "compact" ? 5 : budget === "standard" ? 8 : 50;
    for (const n of briefing.readyFrontier.slice(0, limit)) {
      const badges = [
        n.onCriticalPath ? "关键路径" : null,
        n.unlocksCount > 0 ? `完成后解锁 ${n.unlocksCount} 项` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      lines.push(
        `- ⚡ **${n.title}** (\`${n.id}\`, \`${n.track}\`${badges ? ` — ${badges}` : ""})${n.nextAction ? `: ${n.nextAction}` : n.summary ? `: ${n.summary}` : ""}`,
      );
    }
  }
  lines.push("");

  // 7. Alerts & Agent Write-Back Protocol
  if (briefing.alerts.length > 0) {
    lines.push("## 7. 拓扑健康与同步告警 (Health & Drift Alerts)");
    for (const a of briefing.alerts) {
      lines.push(`- ⚠️ ${a}`);
    }
    lines.push("");
  }

  lines.push("## Agent 协同回写协议");
  lines.push(
    "- 开始某节点前：`st focus <id>` 并标记 `st set <id> --status in_progress`",
  );
  lines.push(
    "- 完成实验/代码、晋升全局基线、课题结题、暂停任务或触发停点时：立即回写 `st set <id> --status completed|baseline|ended|suspended|stopped|waiting_review --summary \"...\" --metric k=v --artifact path`（或调用 MCP `update_node`）",
  );

  return lines.join("\n");
}
