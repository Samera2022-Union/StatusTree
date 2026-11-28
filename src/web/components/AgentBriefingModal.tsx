import React, { useEffect, useState } from "react";
import { X, Copy, Check, Bot, Terminal, FileCode } from "lucide-react";
import { fetchBriefing, type ContextBudget, type EvaluatedTree } from "../api.js";

interface AgentBriefingModalProps {
  evaluated: EvaluatedTree;
  filePath?: string;
  selectedNodeId: string | null;
  mermaid: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type HarnessId = "antigravity" | "codex" | "claude-code" | "deepseek" | "cursor";

export function AgentBriefingModal({
  evaluated,
  filePath,
  selectedNodeId,
  mermaid,
  onClose,
  onToast,
}: AgentBriefingModalProps) {
  const [tab, setTab] = useState<"briefing" | "mcp" | "mermaid">("briefing");
  const [harness, setHarness] = useState<HarnessId>("antigravity");
  const [budget, setBudget] = useState<ContextBudget>("standard");
  const [scopeNode, setScopeNode] = useState<string>(selectedNodeId ?? "");
  const [markdown, setMarkdown] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchBriefing({
      node: scopeNode || undefined,
      budget,
    })
      .then((res) => {
        if (active) setMarkdown(res.markdown);
      })
      .catch((e) => {
        if (active) setMarkdown(`Error: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [budget, scopeNode, evaluated.doc.revision]);

  const resolvedFile = filePath ?? "/path/to/your/statustree.yaml";

  const harnessConfigs: Record<
    HarnessId,
    { label: string; configPath: string; note: string; snippet: string }
  > = {
    antigravity: {
      label: "Antigravity",
      configPath: "~/.gemini/config/mcp_config.json",
      note: "配置后可在 Antigravity 右上角 Additional Options (...) → MCP Servers 中查看 statustree 的 9 个工具。",
      snippet: JSON.stringify(
        {
          mcpServers: {
            statustree: {
              command: "statustree",
              args: ["mcp", resolvedFile],
            },
          },
        },
        null,
        2,
      ),
    },
    codex: {
      label: "Codex CLI",
      configPath: "~/.codex/config.toml（或项目内 .codex/config.toml）",
      note: "支持一条命令 `codex mcp add` 直接写入，或手动粘贴下方 TOML 到 config.toml。",
      snippet: `# 方式 1：命令行一键接入
codex mcp add statustree -- statustree mcp "${resolvedFile}"
codex mcp list

# 方式 2：写入 ~/.codex/config.toml
[mcp_servers.statustree]
command = "statustree"
args = ["mcp", "${resolvedFile}"]
startup_timeout_sec = 10`,
    },
    "claude-code": {
      label: "Claude Code",
      configPath: "项目根目录 .mcp.json（团队共享）或 ~/.claude.json",
      note: "推荐直接运行 `claude mcp add`；如希望组内克隆仓库即自动生效，可将 JSON 写入项目根目录 `.mcp.json`。",
      snippet: `# 方式 1：命令行一键接入（项目级）
claude mcp add --scope project statustree -- statustree mcp "${resolvedFile}"

# 方式 2：写入项目根目录 .mcp.json
{
  "mcpServers": {
    "statustree": {
      "command": "statustree",
      "args": ["mcp", "${resolvedFile}"]
    }
  }
}`,
    },
    deepseek: {
      label: "DeepSeek Harness (dsh)",
      configPath: "~/.dsh/profiles/<profile>/cordis.patch.yml（默认 web）",
      note: "DeepSeek Harness 通过内置插件 `@deepseek-ai/dsh-mcp-client` 接入 stdio MCP，工具命名空间为 `mcp__statustree__<toolName>`。",
      snippet: `# 1. 在 ~/.dsh/profiles/web/cordis.patch.yml 中追加：
- insert:
    - id: mcp-statustree
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: statustree
        transport: stdio
        command: statustree
        args:
          - mcp
          - '${resolvedFile}'

# 2. 校验配置并启动
dsh --profile web --dump-config
dsh web`,
    },
    cursor: {
      label: "Cursor / 通用",
      configPath: ".cursor/mcp.json（Cursor）或各客户端标准 mcpServers 配置",
      note: "如未执行 `pnpm link --global`，可将 command 改为 `node`、args 改为 `[\"<StatusTree路径>/bin/statustree.js\", \"mcp\", \"<yaml路径>\"]`。",
      snippet: JSON.stringify(
        {
          mcpServers: {
            statustree: {
              command: "statustree",
              args: ["mcp", resolvedFile],
            },
          },
        },
        null,
        2,
      ),
    },
  };

  const activeHarness = harnessConfigs[harness];

  const cliSnippet = `# 1. Agent 启动或切换任务时：注入防失忆上下文简报
st context "${resolvedFile}"
st context "${resolvedFile}" --node ${scopeNode || evaluated.stats.activeFocusIds[0] || "<node-id>"}

# 2. Agent 推进/完成实验或触发停点时：原子回写并实时刷新浏览器
st focus <node-id> "${resolvedFile}"
st set <node-id> "${resolvedFile}" --status completed --summary "实测结论..." --metric MAE=0.043 --artifact path/to/report.md

# 3. 同步实时进度图到 AGENTS.md / CLAUDE.md
st sync-doc AGENTS.md "${resolvedFile}"

# 4. 跨机分享：单文件内嵌 HTML / 便携目录包 / ZIP / 矢量图 / Markdown / JSON
st export "${resolvedFile}" --format html --out progress-inline.html
st export "${resolvedFile}" --format zip --out progress-bundle.zip
st export "${resolvedFile}" --format svg --out progress-map.svg`;

  async function copyCurrent() {
    const text =
      tab === "briefing"
        ? markdown
        : tab === "mcp"
          ? activeHarness.snippet
          : "```mermaid\n" + mermaid + "\n```";
    await navigator.clipboard.writeText(text);
    setCopied(true);
    onToast(tab === "mcp" ? `已复制 ${activeHarness.label} MCP 配置` : "已复制到剪贴板");
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[86vh] rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-center gap-3">
          <Bot className="w-5 h-5 text-[var(--accent)]" />
          <div className="flex-1">
            <h3 className="text-sm font-bold text-[var(--text)]">
              AI Agent 反哺中心 — 上下文注入 & 主流 Harness MCP 快速接入
            </h3>
            <p className="text-[11px] text-[var(--muted)]">
              将拓扑位置、定量指标、停点红线与人类审阅批注直接反哺给 Antigravity / Codex / Claude Code / DeepSeek Harness
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-[var(--surface-2)] text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2 border-b border-[var(--border)] flex items-center gap-2 text-xs">
          <button
            onClick={() => setTab("briefing")}
            className={`px-3 py-2 border-b-2 font-medium transition-colors flex items-center gap-1.5 ${
              tab === "briefing"
                ? "border-[var(--accent)] text-[var(--text)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            防失忆上下文简报
          </button>
          <button
            onClick={() => setTab("mcp")}
            className={`px-3 py-2 border-b-2 font-medium transition-colors flex items-center gap-1.5 ${
              tab === "mcp"
                ? "border-[var(--accent)] text-[var(--text)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            MCP 快速接入 (5 大 Harness)
          </button>
          <button
            onClick={() => setTab("mermaid")}
            className={`px-3 py-2 border-b-2 font-medium transition-colors flex items-center gap-1.5 ${
              tab === "mermaid"
                ? "border-[var(--accent)] text-[var(--text)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            Mermaid 导出
          </button>

          <button
            onClick={copyCurrent}
            className="ml-auto mb-1.5 px-3 py-1 rounded-md bg-[var(--accent)] hover:opacity-90 text-white text-xs font-medium flex items-center gap-1.5"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "已复制" : "一键复制"}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === "briefing" && (
            <>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 text-[var(--muted)]">
                  <span>作用域:</span>
                  <select
                    value={scopeNode}
                    onChange={(e) => setScopeNode(e.target.value)}
                    className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
                  >
                    <option value="">全局项目简报 (All Parallel Tracks)</option>
                    {evaluated.orderedNodeIds.map((id) => (
                      <option key={id} value={id}>
                        定向节点: {id} — {evaluated.nodesById[id]!.node.title}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center gap-1 ml-auto">
                  <span className="text-[var(--muted)] mr-1">Token 预算:</span>
                  {(["compact", "standard", "full"] as ContextBudget[]).map((b) => (
                    <button
                      key={b}
                      onClick={() => setBudget(b)}
                      className={`px-2 py-1 rounded border text-xs ${
                        budget === b
                          ? "bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--accent)] font-medium"
                          : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              <pre className="p-3.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs font-mono text-[var(--text)] whitespace-pre-wrap leading-relaxed overflow-x-auto">
                {loading ? "生成上下文简报中..." : markdown}
              </pre>
            </>
          )}

          {tab === "mcp" && (
            <div className="space-y-4 text-xs">
              {/* Harness Selector Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(harnessConfigs) as HarnessId[]).map((hid) => (
                  <button
                    key={hid}
                    onClick={() => setHarness(hid)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      harness === hid
                        ? "bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--accent)]"
                        : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    {harnessConfigs[hid].label}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text)]">
                    配置文件位置：<code className="text-[var(--accent)]">{activeHarness.configPath}</code>
                  </span>
                </div>
                <p className="text-[var(--muted)] leading-relaxed">{activeHarness.note}</p>
                <pre className="p-3.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] font-mono overflow-x-auto leading-relaxed">
                  {activeHarness.snippet}
                </pre>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-[var(--border)]">
                <div className="font-semibold text-[var(--text)]">
                  通用 CLI 命令行集成（无需 MCP 也可直接配合任意终端 Agent）
                </div>
                <pre className="p-3.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] font-mono overflow-x-auto leading-relaxed">
                  {cliSnippet}
                </pre>
              </div>
            </div>
          )}

          {tab === "mermaid" && (
            <pre className="p-3.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs font-mono text-[var(--text)] whitespace-pre overflow-x-auto">
              {mermaid}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
