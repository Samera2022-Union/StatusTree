# StatusTree MCP 快速接入教程

StatusTree 内置标准 **Model Context Protocol (MCP)** `stdio` 服务（`statustree mcp [path/to/statustree.yaml]`），接入后 AI Agent 可以：
- **读取防失忆简报**：获取当前焦点、人类审阅批注、待确认红线、停点避坑记忆与上游实验结论；
- **直接回写进度**：更新状态、进度百分比、定量指标、绑定文段/图片/视频、新增分支节点并实时同步浏览器视图。

---

## 零、前置准备（只需执行一次）

```bash
git clone https://github.com/Samera2022-Union/StatusTree.git
cd StatusTree
pnpm install
pnpm build
pnpm link --global   # 注册全局命令 `statustree` 与简写 `st`
```

> **如果不执行 `pnpm link --global`**：把下方所有配置中的 `"command": "statustree"`、`args: ["mcp", ...]` 替换为：
> `"command": "node"`、`args: ["/你的路径/StatusTree/bin/statustree.js", "mcp", "/你的项目/statustree.yaml"]`。
>
> **动态发现项目进度图**：如果不传 `statustree.yaml` 路径，StatusTree 会从当前工作目录自动向上查找最近的 `statustree.yaml`，也支持通过环境变量 `STATUSTREE_FILE` 指定默认文件。

---

## 一、Google Antigravity 接入

配置文件位置：
- **全局生效**：`~/.gemini/config/mcp_config.json`
- **插件内打包**：`plugins/<plugin_name>/mcp_config.json`

写入配置：
```json
{
  "mcpServers": {
    "statustree": {
      "command": "statustree",
      "args": ["mcp", "/path/to/your/statustree.yaml"]
    }
  }
}
```

**验证方法**：重启或刷新后，点击 Antigravity 右上角 **Additional Options (`...`) → MCP Servers**，即可看到 `statustree` 已就绪并暴露 9 个工具与 2 个资源。

---

## 二、OpenAI Codex CLI（Codex）接入

配置文件位置：
- **用户全局**：`~/.codex/config.toml`
- **单仓库项目级**：`<repo>/.codex/config.toml`

### 方式 A：CLI 一键添加（推荐）
```bash
codex mcp add statustree -- statustree mcp /path/to/your/statustree.yaml
codex mcp list
```

### 方式 B：手动编辑 `config.toml`
```toml
[mcp_servers.statustree]
command = "statustree"
args = ["mcp", "/path/to/your/statustree.yaml"]
startup_timeout_sec = 10
```

---

## 三、Claude Code 接入

配置文件位置：
- **项目级共享（推荐，可随 Git 提交给组内同学）**：`<repo>/.mcp.json`
- **个人全局**：`~/.claude.json`

### 方式 A：CLI 一键添加（推荐）
```bash
# 仅当前项目生效（写入 .mcp.json）
claude mcp add --scope project statustree -- statustree mcp ./statustree.yaml

# 或全局生效
claude mcp add --scope user statustree -- statustree mcp /path/to/your/statustree.yaml

# 检查连接状态
claude mcp list
```

### 方式 B：手动创建 `.mcp.json`
```json
{
  "mcpServers": {
    "statustree": {
      "command": "statustree",
      "args": ["mcp", "./statustree.yaml"]
    }
  }
}
```

---

## 四、DeepSeek Harness (`dsh`) 接入

DeepSeek Harness 基于 Cordis 插件架构，使用官方内置插件 **`@deepseek-ai/dsh-mcp-client`** 接入本地 `stdio` MCP 服务。工具注册后在 Agent 中的命名空间为 `mcp__statustree__<toolName>`。

### 1. 编辑 Profile 补丁文件
默认 Web Profile 路径：`~/.dsh/profiles/web/cordis.patch.yml`（其他 profile 替换 `web` 为对应 profile 名）。

在文件内加入 `- insert:` 配置块：
```yaml
- insert:
    - id: mcp-statustree
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: statustree
        transport: stdio
        command: statustree
        args:
          - mcp
          - '/path/to/your/statustree.yaml'
```

> 如需动态指定路径而不写死在配置中，可借助 `dsh` 的 `!!js` 标签读取环境变量：
> ```yaml
>         env:
>           STATUSTREE_FILE: !!js process.env.STATUSTREE_FILE
> ```

### 2. 校验配置并启动
```bash
# 校验 YAML 与插件合并配置无语法错误
dsh --profile web --dump-config

# 启动 DeepSeek Harness
dsh web
```

---

## 五、Cursor / Windsurf / Cline / OpenCode 接入

- **Cursor**：在项目根目录 `.cursor/mcp.json` 或 `~/.cursor/mcp.json` 中写入：
  ```json
  {
    "mcpServers": {
      "statustree": {
        "command": "statustree",
        "args": ["mcp", "./statustree.yaml"]
      }
    }
  }
  ```
- **Windsurf / Cline**：在各自 MCP 设置 JSON 的 `mcpServers` 中使用相同块即可。

---

## 六、搭配 Agent Skill 实现全自动闭环

将仓库内置的 [`skill/statustree/SKILL.md`](../skill/statustree/SKILL.md) 复制到你的项目或全局 Skills 目录：
- Antigravity / Codex / 通用：`.agents/skills/statustree/SKILL.md`
- Claude Code：`.claude/skills/statustree/SKILL.md`

### MCP 工具与资源速查

| 类型 | 名称 | 用途 |
|---|---|---|
| Resource | `statustree://briefing` | 实时防失忆项目简报（Markdown） |
| Resource | `statustree://graph` | 完整派生进度拓扑 JSON |
| Tool | `get_progress_briefing` | 获取全局或单节点因果血缘简报（`focus_node`, `track`, `budget`） |
| Tool | `get_actionable_frontier` | 获取按关键路径与解锁数排序的可立即推进前沿 |
| Tool | `set_focus` | 移动 `🎯 YOU ARE HERE` 当前工作焦点 |
| Tool | `update_node` | 更新状态、进度、摘要、指标、停点、人类批注、产物及多媒体内容绑定 |
| Tool | `add_node` / `remove_node` | 新增分支节点或删除并清理下游依赖 |
| Tool | `check_health` | 运行环检测、断链检查与磁盘产物漂移检测 |
| Tool | `sync_agent_doc` | 自动更新 `AGENTS.md` / `CLAUDE.md` 内的实时进度块与 Mermaid 图 |
| Tool | `export_mermaid` | 直接输出可内嵌对话/报告的 Mermaid 拓扑图 |
