import React, { useEffect, useState } from "react";
import {
  X,
  GitMerge,
  Bot,
  Copy,
  Check,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Settings,
} from "lucide-react";
import {
  requestAiConflictMergeApi,
  resolveConflictApi,
  type ConflictRecord,
  type EvaluatedTree,
  type ResolvedStatusTreeSettings,
} from "../api.js";
import {
  CONFLICT_FIELD_LABELS,
  formatCoordinatorPrompt,
  formatFieldValueForDisplay,
} from "../../core/conflicts.js";

interface ConflictResolverModalProps {
  evaluated: EvaluatedTree;
  settings: ResolvedStatusTreeSettings;
  initialConflictId?: string | null;
  onClose: () => void;
  onResolved: () => void;
  onOpenSettings: () => void;
  onToast: (msg: string) => void;
}

type FieldChoice = "current" | "incoming" | "custom";

const ENUM_OPTIONS: Record<string, string[]> = {
  status: ["planned", "in_progress", "waiting_review", "completed", "stopped", "deferred"],
  priority: ["critical", "high", "normal", "low"],
  display_mode: ["structured", "markdown"],
  content_presentation: ["inline", "compact"],
};

const JSON_FIELDS = new Set(["metrics", "artifacts", "contents", "tags", "relations"]);

function serializeForEditor(field: string, value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

function parseFromEditor(field: string, text: string): unknown {
  if (field === "progress") {
    const n = Number(text);
    return Number.isFinite(n) ? n : undefined;
  }
  if (field === "active_focus") {
    return text.trim().toLowerCase() === "true";
  }
  if (JSON_FIELDS.has(field)) {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    return JSON.parse(trimmed);
  }
  return text;
}

export function ConflictResolverModal({
  evaluated,
  settings,
  initialConflictId,
  onClose,
  onResolved,
  onOpenSettings,
  onToast,
}: ConflictResolverModalProps) {
  const openConflicts = (evaluated.doc.conflicts ?? []).filter((c) => c.status === "open");
  const [selectedId, setSelectedId] = useState<string>(
    initialConflictId && openConflicts.some((c) => c.id === initialConflictId)
      ? initialConflictId
      : openConflicts[0]?.id ?? "",
  );

  const conflict: ConflictRecord | undefined =
    openConflicts.find((c) => c.id === selectedId) ?? openConflicts[0];

  const [choices, setChoices] = useState<Record<string, FieldChoice>>({});
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});
  const [resolutionNote, setResolutionNote] = useState("");
  const [aiRationale, setAiRationale] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedCoord, setCopiedCoord] = useState(false);

  // Reset per-field state whenever active conflict changes
  useEffect(() => {
    if (!conflict) return;
    const nextChoices: Record<string, FieldChoice> = {};
    const nextTexts: Record<string, string> = {};

    const aiDraft = conflict.ai_suggestion?.merged_values;
    for (const f of conflict.fields) {
      if (aiDraft && f.field in aiDraft) {
        nextChoices[f.field] = "custom";
        nextTexts[f.field] = serializeForEditor(f.field, aiDraft[f.field]);
      } else {
        nextChoices[f.field] = "current";
        nextTexts[f.field] = serializeForEditor(f.field, f.current);
      }
    }
    setChoices(nextChoices);
    setCustomTexts(nextTexts);
    setAiRationale(conflict.ai_suggestion?.rationale ?? null);
    setResolutionNote(conflict.ai_suggestion?.rationale ?? "");
  }, [conflict?.id, conflict?.ai_suggestion?.generated_at]);

  if (!conflict) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-md rounded-xl bg-[var(--surface)] border border-[var(--border)] p-6 text-center space-y-3">
          <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
          <div className="text-sm font-bold text-[var(--text)]">当前没有未解决的并发冲突</div>
          <p className="text-xs text-[var(--muted)]">
            所有 Harness 的进度修改已同步一致。你可以在「设置」中配置顶层 Coordinator 或自定义 AI 合并模型。
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="px-3 py-1.5 rounded-md border border-[var(--border)] text-xs text-[var(--text)] hover:border-[var(--accent)]"
            >
              打开冲突策略设置
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-md bg-[var(--accent)] text-white text-xs font-medium"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    );
  }

  function applyBulkChoice(side: "current" | "incoming") {
    if (!conflict) return;
    const nextChoices: Record<string, FieldChoice> = {};
    const nextTexts: Record<string, string> = {};
    for (const f of conflict.fields) {
      nextChoices[f.field] = side;
      nextTexts[f.field] = serializeForEditor(f.field, side === "current" ? f.current : f.incoming);
    }
    setChoices(nextChoices);
    setCustomTexts(nextTexts);
  }

  async function handleRequestAiMerge() {
    if (!conflict) return;
    setAiBusy(true);
    try {
      const { suggestion } = await requestAiConflictMergeApi(conflict.id);
      const nextChoices: Record<string, FieldChoice> = {};
      const nextTexts: Record<string, string> = {};
      for (const f of conflict.fields) {
        const val =
          f.field in suggestion.merged_values ? suggestion.merged_values[f.field] : f.current;
        nextChoices[f.field] = "custom";
        nextTexts[f.field] = serializeForEditor(f.field, val);
      }
      setChoices(nextChoices);
      setCustomTexts(nextTexts);
      setAiRationale(suggestion.rationale);
      setResolutionNote(`AI (${suggestion.model}): ${suggestion.rationale}`);
      onToast(`🤖 ${suggestion.model} 已生成语义合并方案，请审阅后点击应用`);
    } catch (e) {
      onToast(`AI 合并失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setAiBusy(false);
    }
  }

  async function handleCopyCoordinatorPrompt() {
    if (!conflict) return;
    const prompt = formatCoordinatorPrompt(evaluated.doc, conflict);
    await navigator.clipboard.writeText(prompt);
    setCopiedCoord(true);
    onToast(
      `已复制冲突协调指令，可直接粘贴给顶层 Coordinator (${conflict.assigned_coordinator || settings.concurrency.coordinator_harness})`,
    );
    setTimeout(() => setCopiedCoord(false), 2000);
  }

  async function handleApplyResolution() {
    if (!conflict) return;
    const mergedFields: Record<string, unknown> = {};
    try {
      for (const f of conflict.fields) {
        const ch = choices[f.field] ?? "current";
        if (ch === "current") mergedFields[f.field] = f.current;
        else if (ch === "incoming") mergedFields[f.field] = f.incoming;
        else mergedFields[f.field] = parseFromEditor(f.field, customTexts[f.field] ?? "");
      }
    } catch (e) {
      onToast(`JSON 字段格式解析失败: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }

    setSubmitting(true);
    try {
      await resolveConflictApi(conflict.id, {
        mergedFields,
        resolvedBy: "human-web",
        resolutionNote: resolutionNote.trim() || "手动冲突合并",
      });
      onToast(`✅ 已解决节点「${conflict.node_title}」的并发冲突`);
      onResolved();
      if (openConflicts.length <= 1) {
        onClose();
      }
    } catch (e) {
      onToast(`应用合并失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSubmitting(false);
    }
  }

  const coordinatorName =
    conflict.assigned_coordinator || settings.concurrency.coordinator_harness;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[90vh] rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <GitMerge className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
              <span>多 Agent 并发冲突合并器</span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                {openConflicts.length} 处待处理
              </span>
            </div>
            <div className="text-[11px] text-[var(--muted)]">
              支持逐字段手动融合、调用自定义 AI 模型智能合并，或交由顶层 Coordinator ({coordinatorName}) 统一仲裁
            </div>
          </div>

          <button
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="px-2.5 py-1 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1"
          >
            <Settings className="w-3.5 h-3.5" />
            协调策略设置
          </button>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Split Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Conflict Queue Sidebar (when >1) */}
          {openConflicts.length > 1 && (
            <div className="w-56 border-r border-[var(--border)] bg-[var(--surface-2)]/30 overflow-y-auto p-2 space-y-1.5 shrink-0">
              {openConflicts.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${
                    c.id === conflict.id
                      ? "bg-[var(--surface)] border-amber-400/60 text-[var(--text)]"
                      : "border-transparent hover:bg-[var(--surface-2)] text-[var(--muted)]"
                  }`}
                >
                  <div className="font-semibold truncate">{c.node_title}</div>
                  <div className="text-[10px] font-mono opacity-80 truncate mt-0.5">
                    {c.current_actor} vs {c.incoming_actor}
                  </div>
                  <div className="text-[10px] text-amber-400 mt-0.5">
                    {c.fields.length} 个冲突字段
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Right Diff Workbench */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {/* Conflict Context Header */}
            <div className="p-3.5 rounded-lg bg-[var(--surface-2)]/60 border border-[var(--border)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-sm font-bold text-[var(--text)]">
                    {conflict.node_title}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg)] text-[var(--muted)]">
                    {conflict.node_id}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    当前: {conflict.current_actor} (rev #{conflict.current_revision})
                  </span>
                  <span className="text-[var(--muted)]">vs</span>
                  <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    传入: {conflict.incoming_actor} (基于 rev #{conflict.base_revision})
                  </span>
                </div>
              </div>

              {conflict.auto_merged_fields && conflict.auto_merged_fields.length > 0 && (
                <div className="text-[11px] text-emerald-400">
                  ✓ 其他不重叠字段已自动无冲突合并：{conflict.auto_merged_fields.join(", ")}
                </div>
              )}

              {/* Quick Merge & Coordinator Toolbar */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => applyBulkChoice("current")}
                  className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-medium"
                >
                  全部采用当前 ({conflict.current_actor})
                </button>
                <button
                  type="button"
                  onClick={() => applyBulkChoice("incoming")}
                  className="px-2.5 py-1 rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-medium"
                >
                  全部采用传入 ({conflict.incoming_actor})
                </button>

                <span className="h-4 w-px bg-[var(--border)] mx-0.5" />

                <button
                  type="button"
                  onClick={() => void handleRequestAiMerge()}
                  disabled={aiBusy}
                  className="px-3 py-1 rounded-md bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/50 text-purple-200 font-medium flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiBusy
                    ? "AI 模型合并中..."
                    : `AI 模型合并 (${settings.ai_provider.model})`}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyCoordinatorPrompt()}
                  className="px-3 py-1 rounded-md bg-[var(--bg)] hover:bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] flex items-center gap-1.5"
                >
                  {copiedCoord ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[var(--muted)]" />
                  )}
                  {copiedCoord
                    ? "已复制给 Coordinator"
                    : `交给 Coordinator (${coordinatorName})`}
                </button>
              </div>
            </div>

            {/* AI Merge Rationale Callout */}
            {aiRationale && (
              <div className="p-3 rounded-lg bg-purple-500/12 border border-purple-400/35 text-purple-200 flex items-start gap-2">
                <Bot className="w-4 h-4 shrink-0 mt-0.5 text-purple-300" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-xs">
                    AI 合并说明（已自动填入下方编辑框，可直接审阅微调）
                  </div>
                  <div className="text-[11px] opacity-90 leading-relaxed">{aiRationale}</div>
                </div>
              </div>
            )}

            {/* Field-by-Field 3-Way Diff Cards */}
            <div className="space-y-3">
              {conflict.fields.map((f) => {
                const choice = choices[f.field] ?? "current";
                const label = CONFLICT_FIELD_LABELS[f.field] ?? f.field;
                const enumOpts = ENUM_OPTIONS[f.field];

                return (
                  <div
                    key={f.field}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)]/55 overflow-hidden"
                  >
                    {/* Field Header + Strategy Selector */}
                    <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--surface-2)]/50 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text)]">{label}</span>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            ["current", `采用当前 (${conflict.current_actor})`, "emerald"],
                            ["incoming", `采用传入 (${conflict.incoming_actor})`, "sky"],
                            ["custom", "手动编辑融合", "purple"],
                          ] as const
                        ).map(([val, text, col]) => (
                          <button
                            type="button"
                            key={val}
                            onClick={() => {
                              setChoices((prev) => ({ ...prev, [f.field]: val }));
                              if (val === "current") {
                                setCustomTexts((prev) => ({
                                  ...prev,
                                  [f.field]: serializeForEditor(f.field, f.current),
                                }));
                              } else if (val === "incoming") {
                                setCustomTexts((prev) => ({
                                  ...prev,
                                  [f.field]: serializeForEditor(f.field, f.incoming),
                                }));
                              }
                            }}
                            className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                              choice === val
                                ? col === "emerald"
                                  ? "bg-emerald-500/20 border-emerald-400 text-emerald-300 font-medium"
                                  : col === "sky"
                                    ? "bg-sky-500/20 border-sky-400 text-sky-300 font-medium"
                                    : "bg-purple-500/20 border-purple-400 text-purple-200 font-medium"
                                : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                            }`}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 3-Column Comparison: Base / Current / Incoming */}
                    <div className="grid grid-cols-3 divide-x divide-[var(--border)]">
                      <div className="p-3 space-y-1 bg-[var(--bg)]/40">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                          共同基准 (Base #{conflict.base_revision})
                        </div>
                        <pre className="text-[11px] font-mono text-[var(--muted)] whitespace-pre-wrap break-words leading-relaxed">
                          {formatFieldValueForDisplay(f.field, f.base)}
                        </pre>
                      </div>

                      <div
                        className={`p-3 space-y-1 ${
                          choice === "current" ? "bg-emerald-500/8" : ""
                        }`}
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                          当前已落盘 ({conflict.current_actor})
                        </div>
                        <pre className="text-[11px] font-mono text-[var(--text)] whitespace-pre-wrap break-words leading-relaxed">
                          {formatFieldValueForDisplay(f.field, f.current)}
                        </pre>
                      </div>

                      <div
                        className={`p-3 space-y-1 ${
                          choice === "incoming" ? "bg-sky-500/8" : ""
                        }`}
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                          并发传入 ({conflict.incoming_actor})
                        </div>
                        <pre className="text-[11px] font-mono text-[var(--text)] whitespace-pre-wrap break-words leading-relaxed">
                          {formatFieldValueForDisplay(f.field, f.incoming)}
                        </pre>
                      </div>
                    </div>

                    {/* Custom / AI-Merged Result Editor */}
                    {choice === "custom" && (
                      <div className="p-3 border-t border-[var(--border)] bg-purple-500/6 space-y-1.5">
                        <div className="text-[10px] font-semibold text-purple-300">
                          最终合并结果（可自由编辑{JSON_FIELDS.has(f.field) ? " JSON" : ""}）：
                        </div>
                        {enumOpts ? (
                          <select
                            value={customTexts[f.field] ?? ""}
                            onChange={(e) =>
                              setCustomTexts((prev) => ({ ...prev, [f.field]: e.target.value }))
                            }
                            className="w-full rounded bg-[var(--bg)] border border-purple-400/50 px-2.5 py-1.5 text-xs"
                          >
                            {enumOpts.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <textarea
                            value={customTexts[f.field] ?? ""}
                            onChange={(e) =>
                              setCustomTexts((prev) => ({ ...prev, [f.field]: e.target.value }))
                            }
                            rows={JSON_FIELDS.has(f.field) ? 4 : 3}
                            className="w-full rounded bg-[var(--bg)] border border-purple-400/50 px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-purple-400"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)]/35 flex items-center gap-3">
          <input
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            placeholder="可选：填写合并备注（记录为什么如此合并）..."
            className="flex-1 rounded-md bg-[var(--bg)] border border-[var(--border)] px-3 py-1.5 text-xs"
          />
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)]"
          >
            稍后处理
          </button>
          <button
            onClick={() => void handleApplyResolution()}
            disabled={submitting}
            className="px-4 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? "正在应用..." : "应用合并并解决冲突"}
          </button>
        </div>
      </div>
    </div>
  );
}
