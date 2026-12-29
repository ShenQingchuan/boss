---
name: create-issue-ticket
description: 快速记录关联产品 spec 的功能、需求或用户可感知缺陷卡片（写入 .agents/kanban/cards/<id>.md）。内部重构、性能优化、依赖升级、技术待办不建卡，转交 manage-engineering。
---

# create-issue-ticket 技能指南

本技能用于把用户随口提到的**产品需求、功能想法或用户可感知缺陷**快速记录到 `.agents/kanban/cards/<id>.md` 产品交付卡片中。它不是通用任务收集器。

---

## 一、先过分流与 spec 两道门

### 1. 判断是否属于产品成果

- 新功能、需求变更、用户可感知的 Bug 或体验问题：可以继续建卡；
- 重构、性能优化、依赖升级、架构迁移、CI、测试设施和内部技术待办：不要建卡，调用 `/manage-engineering`；
- 某个产品需求下面的技术子任务：只写入对应 engineering 单元，不另建产品卡片。

### 2. 检查产品 spec

每张卡必须关联真实存在、包含验收标准的产品 spec：

```text
.agents/specs/<spec-name>/README.md
```

如果尚无产品 spec，先调用 `/create-spec` 补齐。不得编造路径，不得将纯技术设计当作产品验收 spec。

### 3. 检查交付追踪模式

如果 `AGENTS.md` 写明交付状态在 GitHub Project、Jira 等外部系统维护，不要建本地卡片：整理 issue 标题和正文草稿交给用户，用户明确同意后才代为创建；创建后在 spec frontmatter 的 `tracking` 数组中补上链接。

---

## 二、标准操作步骤

### 第一步：检查看板数据目录

检查 `.agents/kanban/board.json` 与 `.agents/kanban/cards/`：

- 如果尚未初始化，先运行 `boss kanban --project-dir . --init-only`（或调用 `/manage-project-kanban`）初始化纯数据骨架；
- 不要在项目里新建 `TODO.md`、`issues/xxx.md` 等零碎待办文件，也不要复制任何 HTML/JS/CSS 文件。

### 第二步：自动取唯一编号

扫描 `.agents/kanban/cards/` 与 `.agents/kanban/history.md` 中已有编号，按类型递增：

- 新功能或产品需求：`feat-001`、`feat-002`（匹配 `^feat-\d{3,}$`）；
- 用户可感知问题或缺陷：`fix-001`、`fix-002`（匹配 `^fix-\d{3,}$`）。

不要使用 `refactor`、`perf`、`chore` 或通用 `task` 前缀；这些类型不应进入产品看板。

### 第三步：提炼标题与优先级

- 用 15 字以内的大白话描述可验收的产品结果；
- `priority` 使用小写：`high` / `medium`（默认）/ `low`；
- 默认 `lane: backlog`；用户明确要求立即排期时设为 `lane: todo`。

### 第四步：写入 `.agents/kanban/cards/<id>.md`

```markdown
---
id: fix-004
title: 登录页手机号校验报错缺失
lane: backlog
spec: .agents/specs/login-validation/README.md
priority: high
created: 2026-12-29
updated: 2026-12-29
---

可选的一两句产品背景或待确认事项（不复制 Spec，不写技术实施步骤）。
```

Boss Web 会实时监听文件变更并自动校验 `spec` 是否存在；缺少有效 `spec` 的卡片会被拦截或标记错误。

### 第五步：一句话汇报

> “已记到产品看板待处理栏：`.agents/kanban/cards/fix-004.md`（登录页手机号校验报错缺失）。”

如果分流到了工程实施，则改为说明 engineering 单元路径，不要声称已经建卡。

---

## 三、常见触发与分流

- “记个 bug：手机端点开菜单会闪退” → 核实产品 spec 后创建 `fix-XXX.md`；
- “/create-issue-ticket 夜间模式下边框看不清” → 核实产品 spec 后创建 `fix-XXX.md`；
- “有个新想法，后面做个一键导出表格功能” → 先建产品 spec，再创建 `feat-XXX.md`；
- “把这个接口的重试次数改成 3 次” → 内部技术调整，进入 engineering；
- “顺手把认证模块重构掉” → 进入 engineering，不建 Kanban 卡片。
