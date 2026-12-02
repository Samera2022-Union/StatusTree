# StatusTree

[![License: MIT](https://img.shields.io/badge/License-MIT-indigo.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-emerald.svg)](https://nodejs.org/)
[![GitHub](https://img.shields.io/badge/GitHub-Samera2022--Union%2FStatusTree-181717?logo=github)](https://github.com/Samera2022-Union/StatusTree)

> **面向并行科研与复杂工程项目的拓扑进度图工具** —— 泳道正交理线可视化给人类看，结构化防失忆简报 + MCP 工具链反哺给 AI Agent。

在多线并行的科研或开发项目中，人类与 AI Agent 经常遇到同一个痛点：
- 多条实验线/开发线同时推进，时间一长记不清**当前工作在整体进度中处于什么位置**；
- 某些分支触发了**停点 / 负结果**，某些分支在**等导师或同事确认**，新开的 AI Agent 会话反应不过来，容易越过审批门或重复踩已知坑。

**StatusTree** 以项目内单一可读的 `statustree.yaml` 为真源，打通 **Human ↔ 拓扑进度图 ↔ AI Agent** 双向闭环。

---

## 核心特性

### 1. 泳道分组 + 正交总线「理线器」（告别蜘蛛网）
- **4 种排布规则随切**：
  - **泳道理线 · 按轨道（默认）**：每条并行研究/开发线独占一条带色标的横向泳道，X 轴按因果拓扑层级 `Stage L0..LN` 严格对齐。
  - **状态泳道 · 按进度**：按「进行中/焦点 → 已暂停 → 待确认 → 可推进 → 停点/异常 → 阻塞 → 已完成」分组切片。
  - **紧凑拓扑 · LR / 纵向树 · TB**：经典 Dagre 拓扑视图。
- **VLSI Left-Edge 通道布线**：在泳道间预留专属水平「理线走廊」与列间竖向线槽，长跨度线与跨轨道线自动按 `11px` 间隔圆角 90° 走线，**绝不穿透任何节点卡片或逻辑网关**。
- **「理线降噪」按需亮线**：默认淡化跨泳道长线与软关联线；悬停或点击任意节点，其完整上下游因果线束瞬间高亮。

### 2. 表达力完备的 DAG 依赖与科研进度语义
- **嵌套布尔依赖表达式 (`DepExpr`)**：支持 `AND` / `OR` / `NOT` 任意嵌套与显式网关节点，并支持 `:settled`（上游完成或触发停点均可解锁后续修订分支）。
- **软血缘关联 (`relations`)**：除硬依赖外，支持 `informs`（启发）、`spawns`（派生新课题）、`refutes`（证伪）、`supersedes`（替代）。
- **9 存储态 × 11 派生态 + 焦点信标**：`completed`、`ended`（已结题/作用于课题起始节点，自动校验所有下游节点均为 `completed`/`stopped`/`ended` 且无新延伸）、`baseline`（⭐ 全局基线/已晋升为全局目标的新基线工作，独立非完成态，金色高亮区分）、`in_progress`、`suspended`（已暂停/保留进度待恢复）、`waiting_review`、`ready`（自动计算解锁下游数）、`blocked`（自动生成阻塞原因）、`stopped`（停点/反例）、`deferred`、`invalid`，以及 **`active_focus`（🎯 YOU ARE HERE）**。
- **自动拓扑诊断 (`st doctor`)**：Kahn+DFS 循环依赖检测、悬空引用检查、关键路径提取、以及磁盘产物文件缺失/过期漂移告警。

### 3. 三分页右侧工作台 + 两层自由展示（内容与多媒体绑定）
右侧节点面板按使用角色严格隔离为三个独立 Tab，彻底告别混杂的文本框与表单干扰：
- **📖 展示（纯只读阅读视图）**：发给导师或同学查看时零编辑框干扰。作者可按节点自由配置两层展示规则：
  1. **第一层（`display_mode`）**：选择 `structured`（结构化状态/指标/进展卡片）或 `markdown`（直接编译渲染自由 Markdown 文档，支持 GFM 表格与 KaTeX 数学公式，来源可为 `markdown_file` 或内联 `markdown` 正文）。
  2. **第二层（`content_presentation`）**：选择 `inline`（在右侧边栏直接展开编译后 MD、文段、图片与视频播放器）或 `compact`（精简为点击展开列表，点击任意文件即在弹窗内无缝预览）。对观看者完全屏蔽底层是单文件内嵌还是外链 `./assets/` 打包的差异。
- **💬 建议（独立审阅批注）**：审阅者在看完内容后专门填写修改意见与批复；在线模式实时写入 `statustree.yaml` 并自动反哺 AI Agent，离线 HTML 快照自动暂存浏览器并支持一键复制 Markdown 或导出 `.json` 发回作者。
- **🤖 编辑 / 反哺（作者与 AI Agent 控制）**：集中管理状态流转、焦点信标、两层展示开关、`human_note` / `next_action` / `stop_reason` 决策约束、定量指标与绑定文件。

每个节点均可通过 `markdown_file`、`contents` 与 `artifacts` 绑定任意内容：
- **内联文段 / 推导摘录 (`text`)**：支持 Markdown + LaTeX 公式渲染与文件行号切片（`excerpt: { start_line, end_line }`）。
- **多媒体媒介**：原生支持 **图片**（PNG/JPG/WebP/SVG 缩略图 + 全屏灯箱）、**视频**（MP4/WebM/MOV 原生播放与 Range 拖拽）、**音频**（MP3/WAV/OGG）与 **PDF** 在线预览。

针对跨机分享提供 **两种 HTML 打包策略**（Web 右上角 **`导出 ▾`** 与 CLI 同步支持）：
1. **单文件独立 HTML（`--format html`）**：将绑定文本、图片与短视频（默认单文件 ≤15MB）**直接内嵌进单个 `.html` 文件**，发微信/飞书/邮件后双击浏览器 100% 离线查看全部文字与视频。
2. **完整离线目录包 / ZIP（`--format bundle` / `--format zip`）**：生成轻量的 `index.html` + `./assets/` 媒体目录（并自动生成防 `file://` CORS 的 `text-cache.js`），**无文件体积上限**，适合包含大量高清视频与完整报告的项目，解压后双击 `index.html` 即可离线浏览。

同时支持一键导出：
- **高清图片 (`.png`, 2× Retina)** & **无损矢量图 (`.svg`)**（完整含泳道、阶段列标、正交理线、图例与 GitHub 署名）
- **格式化 Markdown 报告 (`.md`)**、**格式化 JSON (`.json` / `.source.json`)** 与 **Mermaid 代码**。

#### 自由 Markdown 节点 & `contents` 绑定示例
```yaml
  - id: task2-plan
    track: mainline
    title: 隐藏落差场景变体方案与推导
    status: waiting_review
    display_mode: markdown            # 第一层：自由 Markdown 文档展示（也可选 structured）
    content_presentation: inline      # 第二层：右边栏直接展开（也可选 compact 点击查看）
    markdown_file: work/reports/plan.md
    contents:
      - title: 试生成异常视频（半空掉头）
        path: clips/step0_clip_107.mp4
        caption: 第 56 帧续写起点处球在 1.27m 半空凭空掉头向上
      - title: 对比示意图
        path: figures/schematics.png
```

### 4. 双向「反哺 AI Agent」闭环
- **防失忆上下文简报 (`st context`)**：一键输出全局进度、🎯 当前焦点、🧑 人类审阅批注 (`human_note`)、⏳ 待确认红线 (`waiting_review`)、🛑 停点避坑记忆 (`stop_reason`) 与 ⚡ 可推进前沿；支持 `--node <id>` 精准提取某节点的上游结论+指标+必读文件。
- **原生 MCP Server (`st mcp`)**：Claude Code / Antigravity / Cursor / Codex 可直接读写进度图，人类在 Web 端填写的审阅批注与状态变更通过 `statustree.yaml` 实时反哺给 Agent。
- **文档锚点自动同步 (`st sync-doc AGENTS.md`)**：在 `AGENTS.md` / `CLAUDE.md` / `README.md` 自动维护 `<!-- STATUSTREE:START/END -->` 实时进度块。
- **开箱即用 Agent Skill**：附带 [`skill/statustree/SKILL.md`](skill/statustree/SKILL.md)。

### 5. 多 Agent / 多 Harness 并发写入与冲突合并
当多个 Harness（如 Antigravity、Claude Code、Codex、DeepSeek Harness）同时挂载同一份 `statustree.yaml` 时：
- **无冲突 3-Way 自动合并**：跨进程原子文件锁 + 版本快照环，**不同节点**或**同一节点的不重叠字段**（包括定量指标不同 key、新增附件）自动合并，零冲突打扰。
- **同节点同字段冲突队列**：双方改到同一字段且取值分歧时，绝不静默覆盖，自动记入冲突队列并在 Web 顶栏与 `st context` 中警示。
- **三种解决机制（右上角 `⚙ 设置` 中配置）**：
  1. **手动逐字段合并**：Web 端「冲突合并器」并排对比 Base / Current / Incoming，逐字段挑选或手动编辑融合。
  2. **指派顶层协调者 (`coordinator_harness`)**：指定某个 Harness 为最高仲裁者，通过 MCP `list_conflicts` / `resolve_conflict` 统一语义合并，其他 Harness 自动收到只读保护提示。
  3. **自定义 AI 模型供应商 (`ai_provider`)**：在设置中一键选用 DeepSeek / OpenAI / Gemini / Anthropic / Ollama 或自定义 OpenAI 兼容接口（API Key 仅独立保存在本机 `~/.statustree/secrets.json` `0600`，绝不写入项目 YAML 或导出泄露），一键生成语义合并方案与理由。

---

## 30 秒快速上手（推荐给组内同学）

### 安装
需要 Node.js `>= 20` 与 `pnpm`（或 `npm`）：

```bash
git clone https://github.com/Samera2022-Union/StatusTree.git
cd StatusTree
pnpm install
pnpm build

# 可选：全局注册 `st` 和 `statustree` 命令
pnpm link --global
```

### 1. 先看内置示例（科研 / 工程双模板）
```bash
# 科研多线并行模板
st serve examples/research-template.statustree.yaml

# 或软件工程并行模板
st serve examples/engineering-template.statustree.yaml
```
打开浏览器访问 `http://127.0.0.1:4310` 即可交互体验（如未执行 `pnpm link --global`，将 `st` 替换为 `node bin/statustree.js`）。

### 2. 在自己的项目中初始化
```bash
# 初始化科研模板（默认，也支持 --template engineering 或 --template basic）
st init /path/to/your/project --name "我的研究课题" --template research

# 启动实时可视化服务（自动监听文件变更并 SSE 实时刷新 + 变更动态高亮）
st serve /path/to/your/project/statustree.yaml

# 或启动本地监视客户端：盯住任意导出 HTML 快照或 statustree.yaml，变动时发桌面通知 + 终端/看板 Diff
st watch progress-inline.html            # 监视导出 HTML（接收端零侵入，无需改原文件）
st watch statustree.yaml --no-web        # 纯终端彩色变更流 + 系统桌面弹窗提醒
```

---

## 常用 CLI 命令

```bash
# 查看项目状态与防失忆简报
st status
st context                                # 全局 AI Agent 简报
st context --node <node-id>               # 定向节点因果血缘简报
st next                                   # 按关键路径与解锁杠杆推荐下一步

# 修改与维护进度图（人或 AI Agent 均可调用）
st focus <node-id>                        # 移动 🎯 YOU ARE HERE 当前焦点
st set <node-id> --status in_progress --progress 50
st set <node-id> --status suspended --summary "暂缓执行，优先处理阻塞主线" --next "待算力释放后从 50% 恢复"
st set <node-id> --status completed \
  --summary "验证通过，主指标提升 31%" \
  --metric MAE=0.043 --metric latency=1.03x \
  --artifact reports/exp2_report.md
st set <node-id> --status stopped --stop-reason "样本量不足导致假阳性 25%，需改 n=6"
st add exp3-ablation --track diagnostics --title "消融实验" --depends "exp1 AND (exp2a OR exp2b)"

# 健康诊断与文档同步
st doctor                                 # 检环、悬空引用、缺失/过期产物告警
st sync-doc AGENTS.md                     # 同步实时进度摘要与 Mermaid 到 AGENTS.md

# 多格式跨机导出
st export --format html --out progress-inline.html     # 模式二：单文件 HTML（文本/图片/短视频全内嵌）
st export --format bundle --out ./progress-bundle      # 模式一A：HTML + ./assets/ 离线目录包
st export --format zip --out progress-bundle.zip       # 模式一B：HTML + ./assets/ 便携 ZIP 包
st export --format svg --out progress-map.svg          # 无损矢量图（支持 --light / --group-by status）
st export --format md --out progress-report.md         # 格式化 Markdown 报告
st export --format json --out progress-snapshot.json   # 格式化 JSON 快照（或 --format json-source）
st export --format mermaid --out topology.mmd          # Mermaid 流程图
```

---

## 接入 AI Agent（主流 Harness MCP 快速教程 + Skill）

完整逐平台图文步骤见 **[`docs/MCP_SETUP.md`](docs/MCP_SETUP.md)**（Web 界面点击 **`Agent 反哺 → MCP 快速接入`** 也可按当前项目路径一键复制）：

| Harness | 配置文件 / 命令 |
|---|---|
| **Google Antigravity** | `~/.gemini/config/mcp_config.json` 添加 `mcpServers.statustree`（`command: "statustree"`, `args: ["mcp", "<yaml>"]`） |
| **OpenAI Codex CLI** | `codex mcp add statustree -- statustree mcp <yaml>` 或写入 `~/.codex/config.toml` 的 `[mcp_servers.statustree]` |
| **Claude Code** | `claude mcp add --scope project statustree -- statustree mcp ./statustree.yaml` 或写入 `.mcp.json` |
| **DeepSeek Harness (`dsh`)** | `~/.dsh/profiles/web/cordis.patch.yml` 中使用 `@deepseek-ai/dsh-mcp-client`（`transport: stdio`, `serverName: statustree`） |
| **Cursor / Windsurf / Cline** | `.cursor/mcp.json` 标准 `mcpServers` JSON |

> 附带 [`skill/statustree/SKILL.md`](skill/statustree/SKILL.md)，复制到 `.agents/skills/statustree/` 后 Agent 将自动遵循「开工读 `context` → 设 `focus` → 完工/停点回写 `set`」闭环。

---

## 开发与测试

```bash
pnpm typecheck    # TypeScript 严格类型检查
pnpm test         # Vitest 核心引擎与正交理线碰撞单测
pnpm build        # 构建 Web UI + CLI/MCP 产物
```

## License

[MIT](LICENSE) · Repository: [https://github.com/Samera2022-Union/StatusTree](https://github.com/Samera2022-Union/StatusTree)
