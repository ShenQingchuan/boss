---
name: manage-project-kanban
description: 管理可独立验收的产品需求、功能和用户可感知缺陷的交付状态。重构、架构迁移、依赖升级、性能优化、CI 与测试设施等内部工程工作不适用。
---

# manage-project-kanban 技能指南

本技能是一套面向软件项目的**产品交付看板工具**，基于**纯数据格式**存储在 `.agents/kanban/` 下，由 Boss Web 的 Kanban 子应用统一渲染与交互（项目目录内不再复制任何 HTML/JS/CSS 文件）。

---

## 零、准入边界：先判断，再建卡

### 可以进入 Kanban

- 能独立交付和验收的产品需求、新功能或需求变更；
- 用户可感知、可按产品行为验收的 Bug 或体验问题。

### 不得进入 Kanban

- 重构、架构迁移、依赖升级、内部性能优化；
- CI、测试设施、内部工具、可观测性和稳定性建设；
- 用户无感知的技术缺陷修复；
- 产品需求下面的前端、后端、测试、重构等实施子任务。

这些工作调用 `/manage-engineering`，记录在 `.agents/engineering/`。独立工程工作不建卡；产品需求下的工程单元只关联现有产品卡片，不复制产品状态。

**硬门槛：没有可独立验收的产品 spec，就不得进入 Kanban。** 缺少有效 `spec` 路径的卡片会被 Boss Web API 与看板校验拒绝。

**外部追踪的项目不使用本技能。** 如果 `AGENTS.md` 写明交付状态在 GitHub Project、Jira 等外部系统中维护，不要初始化 `.agents/kanban/`，也不要建卡；在 spec 中链接到对应 issue 即可，见 `/setup-project-for-agents` 的「外部追踪」模式。

---

## 一、初始化与打开看板

通过 `boss kanban` 一键初始化纯数据骨架并在 Boss Web 中打开：

```bash
# 初始化（若尚未存在）并注册项目到 Boss Web，自动打开浏览器
boss kanban --project-dir .

# 指定首次初始化的交付模式与在制上限
boss kanban --project-dir . --mode parallel --wip-limit 3

# 仅初始化 .agents/kanban/ 数据骨架，不启动服务或打开浏览器
boss kanban --project-dir . --init-only

# 指定 Boss Web 端口或不自动打开浏览器
boss kanban --project-dir . --port 3055 --no-open
```

看板由本地单端口 Boss Web 守护进程统一托管；需要停止守护进程时使用 `boss service stop web`（查看状态：`boss service status web`）。

---

## 二、纯数据目录结构（`.agents/kanban/`）

```text
.agents/kanban/
├── board.json          # 看板元数据、交付模式（serial / parallel）、WIP 上限与泳道配置
├── cards/              # 每张活跃产品卡片一个独立 Markdown 文件（Git 友好、零合并冲突）
│   ├── feat-001.md
│   └── fix-002.md
└── history.md          # 仅追加：已验收并归档的产品成果记录
```

### `board.json` Schema

```json
{
  "version": 1,
  "projectName": "work-with-agents",
  "mode": "serial",
  "wipLimit": 1,
  "lanes": [
    { "id": "backlog", "label": "待处理", "labelEn": "Backlog" },
    { "id": "todo", "label": "待开发", "labelEn": "Todo" },
    { "id": "in_progress", "label": "进行中", "labelEn": "In Progress" },
    { "id": "ready_for_review", "label": "待验收", "labelEn": "Ready for Review" }
  ]
}
```

- `mode`: `"serial"`（默认，`wipLimit = 1`）或 `"parallel"`（多 git worktree 并行，`wipLimit >= 2`）。
- 泳道 ID 固定为 `backlog`、`todo`、`in_progress`、`ready_for_review`。

### `cards/<id>.md` Schema

文件名必须与 frontmatter 的 `id` 完全一致，且匹配 `^(feat|fix)-\d{3,}$`：

```markdown
---
id: feat-001
title: 增加用户权限导出功能
lane: in_progress              # backlog | todo | in_progress | ready_for_review
spec: .agents/specs/permission-export/README.md
priority: high                 # high | medium | low（默认 medium）
assigned: AI                   # 可选
worktree: feat/permission-export  # 并行模式且 lane == in_progress 时必填；串行模式省略
order: 100                     # 可选：泳道内排序整数
created: 2026-12-28            # YYYY-MM-DD
updated: 2026-12-29            # YYYY-MM-DD
---

可选的简短交付备注或待确认事项（不复制 Spec 内容，不写技术实施步骤）。
```

**字段校验规则**：
1. `spec` **必填**，匹配 `^\.agents/specs/[a-z0-9][a-z0-9-]*/README\.md$` 且目标文件必须真实存在；
2. 移入 `in_progress` 前检查 `board.wipLimit`；
3. `parallel` 模式下 `in_progress` 卡片必须填写全局唯一的 `worktree` 分支名；移回 `todo`/`backlog` 或归档时清除 `worktree`；
4. 卡片抽屉会自动读取对应 Spec 的元数据、摘要、验收路径，以及所有声明了 `- 关联产品卡片：<cardId>` 的 `.agents/engineering/*/README.md` 工程单元。

---

## 三、四个泳道与交付模式

| 泳道 ID | 中文标签 | 适用阶段 |
| :--- | :--- | :--- |
| `backlog` | **待处理** | 已有关联合规 spec、尚未排期的产品成果。 |
| `todo` | **待开发** | 已明确验收标准并排好优先级、准备交付的产品成果。 |
| `in_progress` | **进行中** | 正在完整落地的产品成果；串行模式上限 1，并行模式不超过 `board.wipLimit`。 |
| `ready_for_review` | **待验收** | 已按 spec 完成全部实施与验证，等待产品验收的成果。 |

### 并行模式（多 worktree）

- 一卡一 worktree：`in_progress` 卡片带 `worktree` 字段，值为该 worktree 分支名；
- 看板只在**主工作区**（`git worktree list` 第一项）维护 `.agents/kanban/`，避免分支合并冲突；
- 卡片归档或退回 `todo` 时删除 `worktree` 字段；worktree 本身由用户决定是否删除。

---

## 四、标准流转步骤

1. **建卡**：按准入边界核实产品需求并确认 Spec 存在（否则先调用 `/create-spec`），推荐使用 `/create-issue-ticket` 创建 `.agents/kanban/cards/<id>.md`。
2. **开始交付**：确认未超 WIP 上限后，将 `lane` 改为 `in_progress`，填写 `assigned: AI`（并行模式补充 `worktree`）并更新 `updated`。复杂技术实施转交 `/manage-engineering`。
3. **完成自测**：确认 Spec 中的产品行为与验收路径全部满足、相关测试通过后，将 `lane` 改为 `ready_for_review`。
4. **验收归档**：用户确认通过后，删除 `.agents/kanban/cards/<id>.md`，并在 `.agents/kanban/history.md` 末尾追加记录：

```markdown
### [FEAT-001] 增加用户权限导出功能
- **完成时间**: 2026-12-29
- **产品规格**: `.agents/specs/permission-export/README.md`
- **确认结果**: 用户确认通过，功能正常
- **改动文件**: `src/services/export.ts`, `src/components/ExportBtn.vue`
```
