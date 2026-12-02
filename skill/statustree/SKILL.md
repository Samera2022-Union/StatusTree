---
name: statustree
description: >
  Maintain and query a project's live topology progress graph (statustree.yaml).
  Use at the start of any multi-track research or engineering session to recover exact
  overall progress, active focus, stop-points, human decisions, and ready frontier;
  and update nodes immediately whenever experiments finish, stall, or spawn new branches.
---

# StatusTree — AI Agent Progress Topology Workflow

When working in a repository or research directory that contains `statustree.yaml` (or when managing multi-branch parallel work):

## 1. Before Writing Code or Running Experiments (Anti-Amnesia Check)

Run one of the following **first**:
- If the `statustree` MCP server is connected:
  - Call `get_progress_briefing()` for the whole project, or `get_progress_briefing(focus_node="<node-id>")` for the specific node you are about to work on.
- Or via shell CLI:
  ```bash
  st context
  st context --node <target-node-id>
  ```

Always check these sections before acting:
1. **Waiting on Human / External Approval (`waiting_review`)**: Never bypass a human review gate (e.g., advisor sign-off on an experiment plan) unless the user explicitly approves it or has recorded approval in `human_note`.
2. **Suspended / Paused Tasks (`suspended`)**: Respect paused branches—check their `summary`, `next_action`, and `human_note` before resuming work.
3. **Stop-Points & Lessons Learned (`stopped` / `stop_reason`)**: Respect prior negative findings, methodological traps, and stop-points—never repeat refuted experiments.
4. **Human Decisions (`human_note`)**: Treat `human_note` entries as direct steering instructions written by the user via the visual UI.

## 2. While Working (Keep "YOU ARE HERE" Live)

When starting work on a node:
```bash
st focus <node-id>
st set <node-id> --status in_progress --progress 20
```
(Or MCP `set_focus` + `update_node`.)

## 3. After Completing a Step, Hitting a Stop-Point, or Spawning a Branch

Update `statustree.yaml` immediately (never leave the graph stale):
```bash
# Completed with quantitative metrics & artifact links
st set <node-id> \
  --status completed \
  --summary "Concise verified result (keep facts separate from hypotheses)" \
  --metric MAE=0.0433 --metric latency=1.03x \
  --artifact path/to/report.md --artifact path/to/figure.png

# Promoted to global objective / new baseline work (independent non-completed state, highlighted in gold)
st set <node-id> \
  --status baseline \
  --progress 40 \
  --summary "Promoted as new global baseline for subsequent experiments"

# Concluded an entire research direction safely (applied on the topic's origin node;
# engine verifies all downstream/spawned nodes are completed, stopped, or ended)
st set <origin-node-id> \
  --status ended \
  --summary "Final wrap-up conclusion for the entire direction"

# Paused / temporarily suspended (preserves existing progress & clears active_focus)
st set <node-id> \
  --status suspended \
  --summary "Reason for pausing and current checkpoint" \
  --next "Condition or first step to resume"

# Triggered a stop-point or negative finding
st set <node-id> \
  --status stopped \
  --stop-reason "Exact cause of failure / methodological constraint" \
  --next "Proposed revision or decision needed"

# Ready for human / advisor review
st set <node-id> \
  --status waiting_review \
  --summary "One-page plan and derivation ready for sign-off" \
  --artifact path/to/plan.md
```

When a discovery spawns a new branch or follow-up experiment:
```bash
st add <new-slug-id> \
  --track <track-id> \
  --title "Short descriptive title" \
  --kind experiment \
  --depends "<parent-id>" \
  --next "First concrete step"
```

## 4. Presenting Progress to Humans & Syncing Docs

- Launch live interactive topology UI: `st serve`
- Export a single-file offline interactive HTML progress map to share:
  ```bash
  st export --format html --out progress-map.html
  ```
- Keep `AGENTS.md` / `CLAUDE.md` / `PROGRESS.md` synchronized with live progress + Mermaid diagram:
  ```bash
  st sync-doc AGENTS.md
  ```
- Verify graph health & detect stale nodes whose artifacts changed on disk:
  ```bash
  st doctor
  ```
