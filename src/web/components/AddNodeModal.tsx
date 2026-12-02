import React, { useState } from "react";
import { X, Plus } from "lucide-react";
import {
  createNodeApi,
  type EvaluatedTree,
  type NodeKind,
  type NodeStatus,
  type Priority,
} from "../api.js";
import { parseDepExprString } from "../../core/deps.js";

interface AddNodeModalProps {
  evaluated: EvaluatedTree;
  defaultTrackId?: string | null;
  onClose: () => void;
  onCreated: (newId: string) => void;
  onToast: (msg: string) => void;
}

export function AddNodeModal({
  evaluated,
  defaultTrackId,
  onClose,
  onCreated,
  onToast,
}: AddNodeModalProps) {
  const tracks = evaluated.doc.tracks;
  const [id, setId] = useState("");
  const [title, setTitle] = useState("");
  const [track, setTrack] = useState(
    defaultTrackId ?? evaluated.doc.project.default_track ?? tracks[0]?.id ?? "",
  );
  const [kind, setKind] = useState<NodeKind>("task");
  const [status, setStatus] = useState<NodeStatus>("planned");
  const [priority, setPriority] = useState<Priority>("normal");
  const [owner, setOwner] = useState("local-agent");
  const [tagsText, setTagsText] = useState("");
  const [dependsExpr, setDependsExpr] = useState("");
  const [summary, setSummary] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function appendDepToken(token: string) {
    setDependsExpr((prev) => {
      const t = prev.trim();
      if (!t) return token;
      if (t.endsWith("AND") || t.endsWith("OR") || t.endsWith("NOT") || t.endsWith("(")) {
        return `${t} ${token}`;
      }
      return `${t} AND ${token}`;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanId = id.trim();
    const cleanTitle = title.trim();
    if (!cleanId || !cleanTitle) {
      setError("节点 ID 和标题不能为空");
      return;
    }
    try {
      const parsedDeps = dependsExpr.trim() ? parseDepExprString(dependsExpr.trim()) : null;
      setSubmitting(true);
      const parsedTags = tagsText
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await createNodeApi({
        id: cleanId,
        track,
        title: cleanTitle,
        kind,
        status,
        priority,
        owner: owner.trim() || undefined,
        tags: parsedTags.length > 0 ? parsedTags : undefined,
        summary: summary.trim() || undefined,
        next_action: nextAction.trim() || undefined,
        depends_on: parsedDeps,
      });
      onToast(`已添加节点「${cleanTitle}」(${cleanId})`);
      onCreated(cleanId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[var(--accent)]" />
            添加进度节点
          </h3>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--surface-2)] text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-500/15 border border-rose-500/40 text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[var(--muted)]">节点 ID (slug) *</span>
              <input
                value={id}
                onChange={(e) => setId(e.target.value)}
                placeholder="例如: exp5-continual-matrix"
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--muted)]">所属并行轨道 *</span>
              <select
                value={track}
                onChange={(e) => setTrack(e.target.value)}
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
              >
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.id})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[var(--muted)]">节点标题 *</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：实验 5：四定律串行增量遗忘矩阵"
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
            />
          </label>

          <div className="grid grid-cols-4 gap-2">
            <label className="space-y-1">
              <span className="text-[var(--muted)]">类型</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as NodeKind)}
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2 py-1.5"
              >
                <option value="task">task</option>
                <option value="experiment">experiment</option>
                <option value="milestone">milestone</option>
                <option value="decision">decision</option>
                <option value="idea">idea</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[var(--muted)]">初始状态</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as NodeStatus)}
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2 py-1.5"
              >
                <option value="planned">计划 (planned)</option>
                <option value="in_progress">进行中</option>
                <option value="baseline">⭐ 全局基线 (baseline)</option>
                <option value="suspended">已暂停 (suspended)</option>
                <option value="waiting_review">待确认</option>
                <option value="completed">已完成</option>
                <option value="ended">已结题 (ended)</option>
                <option value="stopped">停点</option>
                <option value="deferred">搁置 (deferred)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[var(--muted)]">优先级</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2 py-1.5"
              >
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="normal">normal</option>
                <option value="low">low</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[var(--muted)]">审核方</span>
              <input
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2 py-1.5"
              />
            </label>
          </div>

          {/* Tags */}
          <div className="space-y-1.5">
            <span className="text-[var(--muted)]">
              标签 / 归属线路 (逗号或空格分隔，例如：我, 学长, 子课题B)
            </span>
            <input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="例如: 我, 课题B"
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
            />
            {evaluated.stats.tagSummary.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {evaluated.stats.tagSummary.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    onClick={() =>
                      setTagsText((prev) => {
                        const existing = prev
                          .split(/[,，\s]+/)
                          .map((s) => s.trim())
                          .filter(Boolean);
                        if (existing.includes(t.id)) return prev;
                        return [...existing, t.id].join(", ");
                      })
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-[10px] hover:border-[var(--accent)]"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: t.color }}
                    />
                    + {t.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* DepExpr Builder */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted)]">
                前置依赖表达式 (支持 AND / OR / NOT / :settled)
              </span>
              <div className="flex items-center gap-1">
                {["AND", "OR", "NOT", "(", ")"].map((op) => (
                  <button
                    type="button"
                    key={op}
                    onClick={() => setDependsExpr((p) => (p ? `${p} ${op}` : op))}
                    className="px-1.5 py-0.5 rounded bg-[var(--surface-2)] border border-[var(--border)] font-mono text-[10px] hover:border-[var(--accent)]"
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>
            <input
              value={dependsExpr}
              onChange={(e) => setDependsExpr(e.target.value)}
              placeholder="例如: exp4-spatialjet-unified 或 task1-power:settled AND (a OR b)"
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
            />
            <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pt-0.5">
              {evaluated.orderedNodeIds.slice(-12).map((nid) => (
                <button
                  type="button"
                  key={nid}
                  onClick={() => appendDepToken(nid)}
                  className="px-1.5 py-0.5 rounded bg-[var(--surface-2)] hover:bg-[var(--accent)]/20 text-[10px] font-mono text-[var(--muted)] hover:text-[var(--text)]"
                >
                  + {nid}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[var(--muted)]">摘要 / 目标</span>
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={2}
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[var(--muted)]">下一步具体动作 (Next Action)</span>
            <input
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
            />
          </label>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-md bg-[var(--accent)] hover:opacity-90 text-white font-medium"
            >
              {submitting ? "创建中..." : "创建节点"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
