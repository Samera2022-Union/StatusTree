import React, { useState } from "react";
import {
  X,
  Settings,
  Download,
  GitMerge,
  Bot,
  Save,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Trash2,
} from "lucide-react";
import {
  saveSettingsApi,
  testAiProviderApi,
  type ContentPresentation,
  type DisplayMode,
  type ProviderSecretStatus,
  type ResolvedStatusTreeSettings,
} from "../api.js";
import { AI_PROVIDER_PRESETS, KNOWN_HARNESSES } from "../../core/conflicts.js";
import type {
  AiProviderPresetId,
  AiProviderProtocol,
  ConflictResolutionMode,
  ExportPackageMode,
  SpliceExportMode,
} from "../../core/schema.js";

interface SettingsModalProps {
  initialSettings: ResolvedStatusTreeSettings;
  initialSecretStatus?: ProviderSecretStatus;
  onClose: () => void;
  onSaved: () => void;
  onToast: (msg: string) => void;
}

type SettingsTab = "export" | "concurrency" | "provider";

export function SettingsModal({
  initialSettings,
  initialSecretStatus,
  onClose,
  onSaved,
  onToast,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("export");

  // Tab 1: Export & Default Display
  const [defaultPackageMode, setDefaultPackageMode] = useState<ExportPackageMode>(
    initialSettings.export.default_package_mode,
  );
  const [defaultSpliceExportMode, setDefaultSpliceExportMode] = useState<SpliceExportMode>(
    initialSettings.export.default_splice_export_mode,
  );
  const [maxInlineMb, setMaxInlineMb] = useState<number>(
    initialSettings.export.max_inline_file_mb,
  );
  const [defaultDisplayMode, setDefaultDisplayMode] = useState<DisplayMode>(
    initialSettings.export.default_display_mode,
  );
  const [defaultPresentation, setDefaultPresentation] = useState<ContentPresentation>(
    initialSettings.export.default_content_presentation,
  );

  // Tab 2: Multi-Agent Concurrency & Conflict Resolution
  const [autoMerge, setAutoMerge] = useState<boolean>(
    initialSettings.concurrency.auto_merge_non_overlapping,
  );
  const [conflictMode, setConflictMode] = useState<ConflictResolutionMode>(
    initialSettings.concurrency.conflict_resolution_mode,
  );
  const [coordinatorHarness, setCoordinatorHarness] = useState<string>(
    initialSettings.concurrency.coordinator_harness,
  );
  const [aiAutoApply, setAiAutoApply] = useState<boolean>(
    initialSettings.concurrency.ai_auto_apply,
  );

  // Tab 3: AI Model Provider
  const [preset, setPreset] = useState<AiProviderPresetId>(initialSettings.ai_provider.preset);
  const [protocol, setProtocol] = useState<AiProviderProtocol>(
    initialSettings.ai_provider.protocol,
  );
  const [baseUrl, setBaseUrl] = useState<string>(initialSettings.ai_provider.base_url);
  const [model, setModel] = useState<string>(initialSettings.ai_provider.model);
  const [apiKeyEnv, setApiKeyEnv] = useState<string>(initialSettings.ai_provider.api_key_env);
  const [temperature, setTemperature] = useState<number>(
    initialSettings.ai_provider.temperature,
  );
  const [localApiKeyInput, setLocalApiKeyInput] = useState("");
  const [clearLocalKey, setClearLocalKey] = useState(false);
  const [secretStatus, setSecretStatus] = useState<ProviderSecretStatus | undefined>(
    initialSecretStatus,
  );

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  function applyPreset(presetId: AiProviderPresetId) {
    const p = AI_PROVIDER_PRESETS.find((x) => x.id === presetId);
    setPreset(presetId);
    if (p) {
      setProtocol(p.protocol);
      setBaseUrl(p.base_url);
      setModel(p.model);
      setApiKeyEnv(p.api_key_env);
    }
    setTestResult(null);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await saveSettingsApi({
        settings: {
          export: {
            default_package_mode: defaultPackageMode,
            default_splice_export_mode: defaultSpliceExportMode,
            max_inline_file_mb: Math.max(1, Math.min(200, Number(maxInlineMb) || 15)),
            default_display_mode: defaultDisplayMode,
            default_content_presentation: defaultPresentation,
          },
          concurrency: {
            auto_merge_non_overlapping: autoMerge,
            conflict_resolution_mode: conflictMode,
            coordinator_harness: coordinatorHarness.trim() || "antigravity",
            ai_auto_apply: aiAutoApply,
          },
          ai_provider: {
            preset,
            protocol,
            base_url: baseUrl.trim(),
            model: model.trim(),
            api_key_env: apiKeyEnv.trim(),
            temperature: Number(temperature) || 0.1,
          },
        },
        localApiKey: localApiKeyInput.trim() || undefined,
        clearLocalApiKey: clearLocalKey,
      });
      setSecretStatus(res.secretStatus);
      setLocalApiKeyInput("");
      setClearLocalKey(false);
      onSaved();
      onToast("已保存设置至 statustree.yaml（本机密钥已独立安全隔离）");
      onClose();
    } catch (e) {
      onToast(`保存失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleTestProvider() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiProviderApi({
        ai_provider: {
          preset,
          protocol,
          base_url: baseUrl.trim(),
          model: model.trim(),
          api_key_env: apiKeyEnv.trim(),
          temperature,
        },
        localApiKey: localApiKeyInput.trim() || undefined,
      });
      setTestResult({
        ok: true,
        message: `连通成功 (${res.model} · ${res.latencyMs}ms): "${res.reply}"`,
      });
    } catch (e) {
      setTestResult({
        ok: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center shrink-0">
            <Settings className="w-4 h-4" />
          </div>
          <div className="flex-1">
            <h2 className="text-sm font-bold text-[var(--text)]">StatusTree 设置</h2>
            <p className="text-[11px] text-[var(--muted)]">
              配置默认导出方式、多 Agent 并发冲突协调策略与 AI 合并模型供应商
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Tab Switcher */}
        <div className="px-4 pt-2 border-b border-[var(--border)] bg-[var(--surface-2)]/35 grid grid-cols-3 gap-1 text-xs shrink-0">
          <button
            onClick={() => setTab("export")}
            className={`py-2 px-2 rounded-t-md border-b-2 font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === "export"
                ? "border-[var(--accent)] text-[var(--text)] bg-[var(--surface)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出与默认展示</span>
          </button>
          <button
            onClick={() => setTab("concurrency")}
            className={`py-2 px-2 rounded-t-md border-b-2 font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === "concurrency"
                ? "border-amber-400 text-[var(--text)] bg-[var(--surface)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <GitMerge className="w-3.5 h-3.5" />
            <span>多 Agent 冲突协调</span>
          </button>
          <button
            onClick={() => setTab("provider")}
            className={`py-2 px-2 rounded-t-md border-b-2 font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === "provider"
                ? "border-sky-400 text-[var(--text)] bg-[var(--surface)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>AI 模型供应商</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* TAB 1: EXPORT & DISPLAY DEFAULTS */}
          {tab === "export" && (
            <>
              <section className="space-y-2.5">
                <div className="font-semibold text-[var(--text)]">默认 HTML 导出打包方式</div>
                <p className="text-[11px] text-[var(--muted)]">
                  决定右上角导出菜单的首推项与 CLI `st export` 的默认格式；观看者无需关心此底层实现。
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDefaultPackageMode("inline")}
                    className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                      defaultPackageMode === "inline"
                        ? "bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--text)]"
                        : "border-[var(--border)] bg-[var(--surface-2)]/40 text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <div className="font-semibold text-xs">单文件内嵌 (.html)</div>
                    <div className="text-[11px] opacity-80">
                      文本、Markdown、图片与短视频全内嵌进单个 HTML，发给别人双击直开。
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDefaultPackageMode("bundle")}
                    className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                      defaultPackageMode === "bundle"
                        ? "bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--text)]"
                        : "border-[var(--border)] bg-[var(--surface-2)]/40 text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <div className="font-semibold text-xs">外链离线包 (.zip · HTML + assets/)</div>
                    <div className="text-[11px] opacity-80">
                      HTML 保持轻量并外链同目录 `./assets/`，适合大体积视频与全量科研报告。
                    </div>
                  </button>
                </div>
              </section>

              <section className="space-y-2.5">
                <div className="font-semibold text-[var(--text)]">阶段切分 / 拼接图默认导出形式</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDefaultSpliceExportMode("single_html")}
                    className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                      defaultSpliceExportMode === "single_html"
                        ? "bg-cyan-500/15 border-cyan-400 text-[var(--text)]"
                        : "border-[var(--border)] bg-[var(--surface-2)]/40 text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <div className="font-semibold text-xs">单 HTML 动态展开 / 淡化</div>
                    <div className="text-[11px] opacity-80">
                      保留在同一 HTML 内，点击切分点即时展开后续图，并可隐藏/淡化/同显旧图。
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDefaultSpliceExportMode("multi_html")}
                    className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                      defaultSpliceExportMode === "multi_html"
                        ? "bg-cyan-500/15 border-cyan-400 text-[var(--text)]"
                        : "border-[var(--border)] bg-[var(--surface-2)]/40 text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <div className="font-semibold text-xs">多 HTML 分页跳转包 (.zip)</div>
                    <div className="text-[11px] opacity-80">
                      按切分点拆分为多个联动 HTML（共用 assets/），点节点跨页跳转更轻量。
                    </div>
                  </button>
                </div>
              </section>

              <section className="space-y-1.5">
                <label className="font-semibold text-[var(--text)] block">
                  单文件 HTML 内嵌单媒体体积上限 (MB)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={maxInlineMb}
                    onChange={(e) => setMaxInlineMb(Number(e.target.value))}
                    className="w-28 rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                  <span className="text-[11px] text-[var(--muted)]">
                    超出上限的视频/文件在单文件模式会跳过内嵌，此时建议切到外链离线包 (.zip)。
                  </span>
                </div>
              </section>

              <div className="border-t border-[var(--border)] pt-4 space-y-3">
                <div className="font-semibold text-[var(--text)]">新建节点默认两层展示规则</div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-[var(--muted)]">第一层：默认节点格式</div>
                    <select
                      value={defaultDisplayMode}
                      onChange={(e) => setDefaultDisplayMode(e.target.value as DisplayMode)}
                      className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
                    >
                      <option value="structured">结构化节点状态 (structured)</option>
                      <option value="markdown">自由 Markdown 文档 (markdown)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-[var(--muted)]">第二层：右边栏展开策略</div>
                    <select
                      value={defaultPresentation}
                      onChange={(e) =>
                        setDefaultPresentation(e.target.value as ContentPresentation)
                      }
                      className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
                    >
                      <option value="compact">精简列表，点击查看 (compact)</option>
                      <option value="inline">右边栏直接展开全部内容 (inline)</option>
                    </select>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* TAB 2: MULTI-AGENT CONCURRENCY & CONFLICT RESOLUTION */}
          {tab === "concurrency" && (
            <>
              <section className="p-3.5 rounded-lg bg-[var(--surface-2)]/50 border border-[var(--border)] flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-semibold text-[var(--text)]">
                    自动 3-Way 无冲突合并（强烈推荐开启）
                  </div>
                  <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                    当多个 Harness 并发编辑<strong>不同节点</strong>，或同时编辑<strong>同一节点的不重叠字段</strong>（例如 A 改指标、B 添报告文件）时，自动合并写入且不触发冲突；仅当双方修改同一节点的同一字段产生分歧时才进入冲突队列。
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoMerge}
                  onChange={(e) => setAutoMerge(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-[var(--accent)] shrink-0 cursor-pointer"
                />
              </section>

              <section className="space-y-2.5">
                <div className="font-semibold text-[var(--text)]">
                  发生同节点同字段冲突时的解决方式
                </div>

                <div className="space-y-2">
                  <label
                    className={`block p-3 rounded-lg border cursor-pointer transition-colors ${
                      conflictMode === "manual"
                        ? "bg-amber-500/10 border-amber-400/60"
                        : "border-[var(--border)] bg-[var(--surface-2)]/35 hover:bg-[var(--surface-2)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="conflictMode"
                        checked={conflictMode === "manual"}
                        onChange={() => setConflictMode("manual")}
                        className="accent-amber-400"
                      />
                      <span className="font-semibold text-[var(--text)]">
                        方式一：人类手动逐字段冲突合并 (Manual)
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] mt-1 ml-5">
                      保留当前与传入双方改动并记录在冲突队列，顶栏高亮提示，由人类在「冲突合并器」中逐字段挑选或手动编辑融合。
                    </p>
                  </label>

                  <label
                    className={`block p-3 rounded-lg border cursor-pointer transition-colors ${
                      conflictMode === "coordinator_harness"
                        ? "bg-indigo-500/12 border-indigo-400/60"
                        : "border-[var(--border)] bg-[var(--surface-2)]/35 hover:bg-[var(--surface-2)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="conflictMode"
                        checked={conflictMode === "coordinator_harness"}
                        onChange={() => setConflictMode("coordinator_harness")}
                        className="accent-indigo-400"
                      />
                      <span className="font-semibold text-[var(--text)]">
                        方式二 A：指派顶层协调者 Harness (Coordinator)
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] mt-1 ml-5">
                      将指定 Harness 设为最高冲突仲裁者：冲突会通过 `st context` 与 MCP `list_conflicts` 定向派发给该 Coordinator，由其调用 `resolve_conflict` 完成语义合并；其他 Harness 自动收到只读保护提示。
                    </p>
                  </label>

                  <label
                    className={`block p-3 rounded-lg border cursor-pointer transition-colors ${
                      conflictMode === "ai_provider"
                        ? "bg-sky-500/12 border-sky-400/60"
                        : "border-[var(--border)] bg-[var(--surface-2)]/35 hover:bg-[var(--surface-2)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="conflictMode"
                        checked={conflictMode === "ai_provider"}
                        onChange={() => setConflictMode("ai_provider")}
                        className="accent-sky-400"
                      />
                      <span className="font-semibold text-[var(--text)]">
                        方式二 B：调用自定义 AI 模型供应商智能合并 (AI Provider)
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] mt-1 ml-5">
                      直接调用你在「AI 模型供应商」页配置的 LLM，结合 Base / Current / Incoming 上下文生成语义合并方案与解释。
                    </p>
                  </label>
                </div>
              </section>

              {conflictMode === "coordinator_harness" && (
                <section className="p-3.5 rounded-lg bg-indigo-500/10 border border-indigo-400/35 space-y-2.5">
                  <div className="font-semibold text-indigo-300">
                    指定顶层 Coordinator Harness
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {KNOWN_HARNESSES.map((h) => (
                      <button
                        type="button"
                        key={h.id}
                        onClick={() => setCoordinatorHarness(h.id)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] transition-colors ${
                          coordinatorHarness === h.id
                            ? "bg-indigo-500/25 border-indigo-400 text-white font-medium"
                            : "border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] hover:text-[var(--text)]"
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                  <input
                    value={coordinatorHarness}
                    onChange={(e) => setCoordinatorHarness(e.target.value)}
                    placeholder="或输入自定义 Harness 标识（需与 MCP STATUSTREE_HARNESS 一致）"
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                </section>
              )}

              {conflictMode === "ai_provider" && (
                <section className="p-3.5 rounded-lg bg-sky-500/10 border border-sky-400/35 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiAutoApply}
                      onChange={(e) => setAiAutoApply(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-sky-400"
                    />
                    <div>
                      <div className="font-semibold text-sky-300">
                        检测到冲突时自动应用 AI 合并结果（无人值守模式）
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">
                        若取消勾选（推荐），冲突发生时会自动预先生成 AI 合并草案并附带理由，等待你在「冲突合并器」中一键确认。
                      </div>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => setTab("provider")}
                    className="text-[11px] text-sky-400 hover:underline flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" />
                    前往配置 AI 模型供应商 →
                  </button>
                </section>
              )}
            </>
          )}

          {/* TAB 3: AI MODEL PROVIDER */}
          {tab === "provider" && (
            <>
              <section className="space-y-2">
                <div className="font-semibold text-[var(--text)]">快捷选择模型供应商预设</div>
                <div className="grid grid-cols-3 gap-2">
                  {AI_PROVIDER_PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => applyPreset(p.id)}
                      className={`p-2.5 rounded-lg border text-left transition-colors ${
                        preset === p.id
                          ? "bg-sky-500/15 border-sky-400 text-[var(--text)]"
                          : "border-[var(--border)] bg-[var(--surface-2)]/40 text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      <div className="font-semibold text-xs">{p.name}</div>
                      <div className="text-[10px] font-mono opacity-75 truncate mt-0.5">
                        {p.model}
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              <section className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">接口协议 (Protocol)</span>
                  <select
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as AiProviderProtocol)}
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5"
                  >
                    <option value="openai_compatible">OpenAI Compatible (/chat/completions)</option>
                    <option value="anthropic">Anthropic Messages (/v1/messages)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">模型名称 (Model)</span>
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="例如: deepseek-chat / gpt-4o-mini"
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                </label>

                <label className="col-span-2 space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">API Base URL</span>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.deepseek.com/v1"
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">
                    API Key 环境变量名（推荐，安全写入 YAML）
                  </span>
                  <input
                    value={apiKeyEnv}
                    onChange={(e) => setApiKeyEnv(e.target.value)}
                    placeholder="如 DEEPSEEK_API_KEY"
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">Temperature (0–1)</span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))}
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                </label>
              </section>

              {/* Secure Local-Only API Key Input */}
              <section className="p-3.5 rounded-lg bg-emerald-500/8 border border-emerald-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    本机私有 API Key（可选，独立加密隔离）
                  </span>
                  {secretStatus?.hasSecret && !clearLocalKey && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                      {secretStatus.source === "env"
                        ? `环境变量 ${secretStatus.envName}: ${secretStatus.masked}`
                        : `本机已配置: ${secretStatus.masked}`}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={localApiKeyInput}
                    onChange={(e) => {
                      setLocalApiKeyInput(e.target.value);
                      if (e.target.value) setClearLocalKey(false);
                    }}
                    placeholder={
                      secretStatus?.hasSecret
                        ? "留空保持现有密钥不变，或粘贴新 Key 覆盖..."
                        : "粘贴 API Key（如 sk-...），Ollama 本地模型可留空"
                    }
                    className="flex-1 rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 font-mono"
                  />
                  {secretStatus?.source === "local_file" && !clearLocalKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearLocalKey(true);
                        setLocalApiKeyInput("");
                      }}
                      className="px-2.5 py-1.5 rounded-md border border-rose-500/40 text-rose-400 hover:bg-rose-500/15 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      清除
                    </button>
                  )}
                </div>

                <p className="text-[10px] text-[var(--muted)] leading-relaxed">
                  安全承诺：明文 API Key <strong>仅保存在本机 <code>~/.statustree/secrets.json</code> (0600 权限)</strong>，绝不写入项目 <code>statustree.yaml</code>，也绝不会随 HTML/JSON 导出或 Git 提交泄露。
                </p>
              </section>

              {/* Connectivity Test */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleTestProvider()}
                  disabled={testing}
                  className="px-3 py-1.5 rounded-md border border-sky-400/50 bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 font-medium flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {testing ? "正在测试连通性..." : "测试模型连通性"}
                </button>
                {testResult && (
                  <span
                    className={`text-[11px] flex items-center gap-1 flex-1 truncate ${
                      testResult.ok ? "text-emerald-400" : "text-rose-400"
                    }`}
                    title={testResult.message}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{testResult.message}</span>
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)]/30 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)]"
          >
            取消
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="px-4 py-1.5 rounded-md bg-[var(--accent)] hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "保存中..." : "保存设置"}
          </button>
        </div>
      </div>
    </div>
  );
}
