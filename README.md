<div align="center">

<img src="./assets/logo-256.png" alt="Boss logo" width="200" />

# Boss

**让 Agent 更有条理地调度技能。**

一个基于「渐进式披露」理念的个人 Agent 技能治理框架。
常驻上下文的只有一个技能路由器，其余技能用到才载入。
内置跨平台 CLI 工具 `boss`，一行命令完成全套安装与技能同步。

[为什么](#为什么需要它) · [工作原理](#工作原理) · [一键安装与快速开始](#一键安装与快速开始) · [CLI 使用指引](#cli-使用指引-boss) · [目录结构](#目录结构) · [上下文工程](#项目上下文工程-agent-friendly-context) · [Boss Web 工作台](#boss-web-工作台与-artifacts-studio) · [日常使用](#日常使用) · [Agent 指引](#agent-使用指引) · [设计原则](#设计原则)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Agent Skills](https://img.shields.io/badge/Agent_Skills-1_routed-informational.svg)](https://agentskills.io/specification)
[![Sync skills](https://github.com/ShenQingchuan/boss/actions/workflows/sync-skills.yml/badge.svg)](https://github.com/ShenQingchuan/boss/actions/workflows/sync-skills.yml)

</div>

---

## 为什么需要它

现在流行的 Skill 管理方式是**平铺**的：一个目录里躺几十个技能目录，Agent 一启动就把所有技能的 `description` 灌进系统提示。

后果很直接：

- **Token 白烧** —— 几十条技能描述常年占着上下文，而你绝大多数时间只用得上其中一两个。
- **注意力被稀释** —— 候选越多，模型越容易挑错人。
- **规则互相打架** —— 不同技能对同一件事说法不一致时，平铺结构没有任何优先级可言。
- **不敢多装** —— 于是你被迫做减法，宁可少装也不愿污染上下文。

这个仓库给出的答案是：**只暴露一个入口。**

### 不只是技能路由：一套完整的项目上下文工程方法论

把技能平铺塞进上下文会稀释注意力，放到真实的软件项目里，这个问题其实更严重——几千行的设计文档、口口相传的踩坑规矩、重构迁移的临时进度、产品需求的排期状态全都堆在一起，Agent 要么全盘盲扫烧干窗口，要么改着改着忘了验收边界。

所以 Boss 不止做「跨项目的技能路由器」，还把同一条第一性原理（**控制 Agent 注意力 + 渐进式披露**）延伸到了单个代码仓库内部，沉淀出一整套 **`agent-friendly-context`** 实践体系：用一份薄而稳的 `AGENTS.md` 做路标，在 `.agents/` 下按「生命周期 × 关注面」把稳定规约（`specs`）、工程实施（`engineering`）、产品交付（`kanban`）与项目约束/能力（`rules` / `skills`）彻底分层。让 Agent 每次干活只翻对应的抽屉，不盲扫、不串台。

具体设计与各层边界见下文 [项目上下文工程 agent-friendly-context](#项目上下文工程-agent-friendly-context)。

## 工作原理

三层，层层收窄，每一层只为下一层付一次代价。

- **① 常驻** —— Agent 默认只认识一个技能：`boss`。它自己只说一句话：「有技能树，先查再读」。成本恒定，约 40 tokens。
- **② 查阅** —— 任务明确时运行 `search_skills.py`，直接取得少量候选；任务不明确时运行 `list_skills.py`，先看顶层分类，再完整展开选定的子树。
- **③ 装载** —— 它按搜索结果或技能树输出的真实绝对路径读取 `SKILL.md`；文件里指向 `references/` 时再往下钻。

一次典型的根目录查阅输出：

```text
📦 boss（共 59 个技能）
  ├── 📂 artwork/（2 个技能） - 视觉创作与设计技能……
  ├── 📂 dev/（23 个技能） - 开发工具、项目规约、前端开发与测试。
  ├── 📂 office/（28 个技能） - 办公软件与协作平台能力。
  ├── 📂 workflow/（3 个技能） - 需求、任务、方案评审与交付管理。
  └── 📂 writing/（3 个技能） - 文档撰写、图表绘制与变更说明。
搜索：boss search-skills "<关键词>"；展开分类：boss list-skills <路径>
```

**关键点**：`registry/` 里的技能不会自动进入上下文。它们只有被路由器点名、并被显式读取时才会出现。

## 一键安装与快速开始

本框架提供了一键安装脚本，**自动配置环境变量、自动管理脚本权限、自动准备独立运行时并同步完整技能库，全程零手动 `chmod`**：

### 1. 克隆仓库

```bash
git clone git@github.com:ShenQingchuan/boss.git ~/.boss
cd ~/.boss
```

### 2. 一键安装 `boss` CLI

- **macOS / Linux**：`sh install.sh` *(自动配置 `~/.local/bin`、shell profile 并同步技能库，无需 sudo)*
- **Windows**：双击 `install.cmd` 或运行 `install.cmd` *(免管理员自动注册用户 PATH 并准备 Python 3.12)*

### 3. 验证就绪

```bash
boss list-skills
```

你的 Agent 默认**只感知到 `boss` 这一个入口技能**；`registry/` 下的所有技能对它保持静默，直到真正需要时由路由器按需展开。

### 各 Harness 技能目录投影与统一监控

`boss` 自身仓库独立存放于 `~/.boss`，不再占用公共的 `~/.agents/skills` 目录，避免第三方工具污染 Git 工作区。各 AI 客户端规范的技能目录统一由 `boss` 管理：

- **自动入口投影**（`~/.agents/skills`、`~/.claude/skills`）：保持为普通目录，仅在其中放入精准软链 `<skills_dir>/boss -> ~/.boss/boss`（Windows 自动回退目录联接，无需管理员）；若旧版曾把整个 `~/.claude/skills` 软链指向仓库根目录，会自动平滑升级为精准入口。
- **泄露监控**（`~/.gemini/config/skills`、`~/.pi/agent/skills`、`~/.codex/skills`、`~/.cursor/skills` 等）：由 `boss doctor` 统一巡检是否存在平铺技能泄露或失效软链。
- 目标入口存在冲突时先询问，确认后移至同级 `boss.backup-<时间>` 再建链接；无交互终端时不替换，只给出提示。

需要跳过询问时加参数：

```bash
sh install.sh --replace-skills
```

```powershell
.\install.ps1 -ReplaceSkills
```

已安装的环境可随时执行 `boss link-skills` 单独刷新投影（兼容旧命令 `boss link-claude-skills`）；若你的旧仓库还在 `~/.agents/skills`，执行 `boss migrate-home` 即可一键无痛迁至 `~/.boss` 并自动刷新全部路径。

安装脚本还会自动为本机已安装的 Claude Code（`~/.claude/settings.json`）与 Antigravity（`~/.gemini/config/hooks.json`）注入 `SessionStart` 钩子，并尝试为 Antigravity 安装 Boss 插件（`~/.gemini/config/plugins/boss`，提供 MCP 服务与评论回传钩子，与 `hooks.json` 键名隔离、互不冲突且不泄露平铺技能）；后续可随时执行 `boss install-hooks` 或 `boss install-plugin` 手动补装。

安装脚本会从 `config.example.json` 创建本机 `config.json`，并创建 `registry/.synced/` 与 `profiles/`。`config.json` 和私有 Profile 都被 Git 忽略，重复安装不会覆盖已有配置。

### Shell Tab 自动补全

安装脚本会自动配置 Tab 补全，支持子命令、常用参数和 `boss list-skills` 的技能分类目录：

- macOS / Linux：支持当前使用的 **zsh 或 Bash**
- Windows：支持 **PowerShell**

重新打开终端后生效，也可以在当前终端重新加载对应的 Shell 配置文件。已有安装需要补全功能时，重新执行对应平台的安装脚本即可：

```bash
sh install.sh
```

```powershell
.\install.ps1
```

补全脚本安装在用户目录的 `.local/share/boss/completions/`。所有安装脚本都可以重复执行：程序与补全脚本会更新到最新版，PATH 和 Shell 加载配置不会重复写入。

---

## CLI 使用指引 (`boss`)

框架提供自包含的 `boss` 命令，既方便人类日常打理，也是 Agent 调度的绝佳接口：

| 命令 | 职责说明 |
| :--- | :--- |
| `boss artifacts [--project-dir 路径] [--spec 名] [--open slug] [--no-open] [--port 3055]` | 注册项目并在 Boss Web 中打开 Artifacts 工作区（支持 `page`/`design`/`whiteboard`/`docs`/`slides` 与双层存储）；`unregister` 可移除工作区记录 |
| `boss kanban [--project-dir 路径] [--mode serial\|parallel] [--wip-limit N] [--init-only] [--no-open] [--port 3055]` | 初始化纯数据 `.agents/kanban/`（`board.json` + `cards/*.md` + `history.md`）并在 Boss Web 打开；停止守护进程请用 `boss service stop web` |
| `boss code [路径] [--port 6063]` | 启动网页版 VS Code（coderaft），自动打开浏览器并预装常用插件；同一目录重复调用只重新激活，不换端口；闲置 2 小时自动关闭 |
| `boss code stop [路径] [--port 6063]` | 停止当前项目记录的网页编辑器；显式传 `--port` 时也可按端口停止 |
| `boss list-skills [分类路径]` | 无参数时只显示顶层分类、递归技能数与分类说明；指定路径时完整展开该子树，展示技能描述与绝对入口路径 |
| `boss search-skills "<关键词>" [--limit 5]` | 搜索全部技能；可包含多个空白分隔的关键词，短英文词按整词匹配 |
| `boss show-skill <技能名>` | 按名字精确定位技能入口；技能文档中写的 `/技能名` 可直接传入 |
| `boss overview [Profile名] [--tree \| --json \| -i]` | 输出 Profile、激活状态与分类纵览；`--tree` 展开完整技能树，`--json` 输出结构化数据，`-i` 进入只读交互式浏览 |
| `boss list-profiles` | 列出默认 Profile 与 `profiles/` 下全部私有 Profile |
| `boss doctor [-s \| --skill] [--all] [--include-synced] [--strict]` | 综合自检：平铺技能泄露、客户端钩子、Antigravity Boss 插件与 Boss Web 健康状态；`-s`/`--skill` 检查技能规范与死链 |
| `boss install-hooks [--client all\|claude\|antigravity] [--check]` | 为本机已安装的 Claude Code / Antigravity 注入 `SessionStart` 钩子；`--check` 只检查不写入 |
| `boss install-plugin [--check \| --uninstall \| --force]` | 为 Antigravity 安装/检查/卸载 Boss 插件（`~/.gemini/config/plugins/boss`，提供 `boss-artifacts` MCP 与评论回传钩子） |
| `boss upgrade [--check]` | 升级 boss 框架：拉取 Git 更新并按变更自动重新安装或同步技能；`--check` 只检查不拉取 |
| `boss link-skills [--harness all\|agents\|claude] [--replace]` | 为各 Harness 技能目录投影单一入口软链 `boss -> ~/.boss/boss` |
| `boss migrate-home [--to ~/.boss] [--dry-run] [-y]` | 把旧路径（如 `~/.agents/skills`）下的 boss 仓库平滑迁至 `~/.boss` 并刷新全部路径 |
| `boss build-system-prompt [--replace-system-targets] [--no-link]` | 按 Profile 合成全局系统上下文到 `.local/SYSTEM.md`，并链接到 `config.json` 的 `systemTargets` |
| `boss sync-skills [--check] [--only-private]` | 同步默认 Profile 及已启用的私有 Profile，对齐指纹锁定 |
| `boss service <start\|stop\|restart\|status\|run\|logs\|uninstall> [all\|sync\|web]` | 管理跨平台用户态后台服务：定时技能同步（`sync`）与 Boss Web 守护服务（`web`，默认 `127.0.0.1:3055`） |
| `boss setup-runtime` | 一键部署/检查独立绿色沙盒引擎 (Node/Bun/uv/Python/rg，支持 `-s` 查看状态) |
| `boss bun [参数...]` | 使用 boss 内置 Bun 运行时，后续参数原样交给 Bun |
| `boss uv [参数...]` | 使用 boss 内置 uv 工具，后续参数原样交给 uv |
| `boss python [参数...]` | 使用 boss 内置 Python 运行时，后续参数原样交给 Python |
| `boss node [参数...]` | 使用 boss 内置 Node.js 运行时，后续参数原样交给 Node.js |
| `boss npm [参数...]` | 使用 boss 内置 npm 工具，后续参数原样交给 npm |

看板和编辑器的本机运行记录保存在 `.local/services.json`，后台定时同步服务的配置、状态与日志保存在 `.local/`，该目录已被 Git 忽略。后台进程不接管终端键盘输入，不会影响当前 Shell。

Skill 调用工具时统一使用以上命令，不需要关心 `.runtime` 的跨平台路径。例如：

```bash
boss node scripts/render.mjs input.mmd -o output.svg
boss npm ci --prefix registry/writing/draw-with-pele
boss uv run python main.py
boss python -m unittest discover -s tests -v
```

这些命令只使用仓库内的 `.runtime`，不会回退到系统工具。运行时目录缺失、目标工具未安装或没有执行权限时会直接报错，并提示运行 `boss setup-runtime` 修复；工具自身的退出码会原样保留。

---

## 目录结构

```text
.
├── config.example.json            ← 本机配置模板（Git 跟踪）
├── config.json                    ← 当前电脑启用的 Profile 与系统上下文链接位置（Git 忽略，安装时自动创建）
├── BOOTSTRAP.md                   ← 与 Agent 工具无关的 boss 用法引导，系统上下文的第一段（Git 跟踪）
├── SYSTEM.md                      ← 可选：默认 Profile 的全局系统上下文片段（Git 跟踪）
├── sources.json                   ← 默认 Profile 的上游清单（Git 跟踪）
├── sources.lock.json              ← 默认 Profile 的同步锁定状态（Git 跟踪）
├── registry/
│   ├── artwork/
│   │   └── boss-artifacts/        ← 原创技能：Boss Web 五类交互式 Artifact 创作与评审
│   ├── dev/                       ← 共享手写技能，直接按逻辑分类存放（Git 跟踪）
│   ├── workflow/                  ← 共享手写技能（Git 跟踪）
│   └── .synced/                   ← 默认 Profile 的下载产物（Git 整体忽略）
├── profiles/                      ← 本机私有 Profile（Git 整体忽略）
│   └── private/                   ← 示例：一个本机私有 Profile
│       ├── SYSTEM.md                  ← 可选：本机特有的全局系统上下文片段
│       ├── sources.json
│       ├── sources.lock.json
│       └── registry/
│           ├── skills/                ← 手写、未分类技能
│           └── .synced/skills/        ← 下载、未分类技能
├── install.sh                     ← macOS / Linux 免 chmod 一键安装脚本（含 studio/web 按需构建）
├── install.ps1                    ← Windows PowerShell 一键安装脚本（含 studio/web 按需构建）
├── install.cmd                    ← Windows 双击即装批处理脚本
├── .githooks/                     ← git pull 后自动重新安装、同步技能或重新合成系统上下文
├── plugins/
│   └── antigravity/               ← Antigravity Boss 插件模板（plugin.json、README.md；安装至 ~/.gemini/config/plugins/boss）
├── web/                           ← Boss Web 本地单端口守护服务与工作区 UI（dist/ 不入 Git，安装时自动构建）
│   ├── app/                       ← React 工作台前端（Astryx UI + Kubai Icons + 离线 JetBrains Mono）
│   ├── server/                    ← Node HTTP/WS API、MCP 服务与 Antigravity 评论钩子桥接
│   ├── shared/                    ← 前后端共享类型与纯数据契约
│   ├── cli/                       ← boss-artifacts CLI 桥接入口
│   └── scripts/build.mjs          ← esbuild + Vite 构建脚本（输出至 web/dist/）
├── studio/                        ← 裁剪版 Open-Artifacts 5 类编辑器与预编译 WASM 画布引擎（Apache-2.0）
│   ├── artifact-types/            ← page / design / whiteboard / docs / slides 类型定义与参考文档
│   ├── packages/                  ← 5 类编辑器、server-sdk、type-server 与预编译 wasm-canvas / wasm-wb-geom / wasm-export
│   └── scripts/build.mjs          ← 一键构建脚本（输出至 studio/dist/）
├── .local/                        ← 本机运行记录、工作区注册表、服务日志与合成的 SYSTEM.md（Git 忽略）
├── bin/
│   ├── boss                       ← 框架统一 CLI 入口
│   ├── boss_runtime.py            ← 沙盒工具定位、检查与参数透传
│   ├── boss_web_client.py         ← boss artifacts / boss kanban（纯数据脚手架与工作区打开）
│   ├── workspace_registry.py      ← 本机多项目工作区注册表（.local/workspaces.json）
│   ├── antigravity_plugin.py      ← boss install-plugin（Antigravity 插件安装与健康检查）
│   ├── boss_service_cli.py        ← 统一管理 sync 与 web 后台服务入口
│   ├── boss_code_service.py       ← 网页版 VS Code（coderaft）启动、复用与空闲回收
│   ├── service_common.py          ← 后台服务公共路径、PID 与状态工具
│   ├── service_sync_backends.py   ← sync 定时任务后端（launchd / systemd / schtasks）
│   ├── service_sync_runner.py     ← sync 后台执行器与日志轮转
│   ├── service_web_backends.py    ← Boss Web 常驻守护后端（launchd / systemd / schtasks）
│   ├── service_web_runner.py      ← Boss Web 进程拉起、端口探活与健康检查
│   ├── doctor.py                  ← 综合自检（泄露、钩子、Antigravity 插件、Web 服务、技能规范）
│   ├── client_hooks.py            ← Claude Code / Antigravity SessionStart 钩子注入与检查
│   ├── session_start_hook.py      ← 客户端会话开始前执行的轻量引导与泄露告警钩子
│   ├── skill_doctor.py            ← 技能规范与死链检查（由 boss doctor -s 调用）
│   ├── harness_skills.py          ← 统一管理各 Harness 技能目录的单一入口投影与泄露检测
│   ├── migrate_home.py            ← 从旧路径（~/.agents/skills）一键平滑迁移至 ~/.boss
│   ├── system_context.py          ← 合成全局系统上下文并链接到各工具
│   ├── sync_skills.py             ← 依赖同步与下载方法分派
│   ├── setup-runtime.sh           ← Unix 运行环境部署引擎
│   └── setup-runtime.ps1          ← Windows 运行环境部署引擎
├── boss/                          ← 唯一被 Agent 默认感知的入口技能
│   ├── SKILL.md                   ← 路由规则（刻意写得极短）
│   └── scripts/
│       ├── list_skills.py         ← 合并默认与已启用 Profile，展示概览或完整子树
│       ├── search_skills.py       ← 按多关键词搜索全部技能并输出少量候选
│       └── show_skill.py          ← 按技能名精确定位入口
└── .github/workflows/
    └── sync-skills.yml            ← 每 3 天自动同步默认 Profile
```

**`registry/` 下怎么分类随你，多少层都行。** 唯一的硬约束来自 [Agent Skills 规范](https://agentskills.io/specification)：**一个 skill 的最小单元是一个目录**，目录里至少有一个 `SKILL.md`。

`scripts/`、`references/`、`assets/` 这些是目录内部的约定，属于技能自己的私事。`list_skills.py` 据此工作——见到 `SKILL.md` 就认定这是一个完整技能，不再往里看，所以技能内部的文件名不会泄露到技能树上。

`boss list-skills` 的根视图只显示第一层分类及递归技能数；指定分类路径后会完整展开整棵子树，不再按技能数量折叠。为了让概览和搜索都能说明分类用途，把分类的一句话写在对应 Profile 的 `sources.json` 里，字段是 `categories`。键和 `install` 的 `to` 用同一套逻辑目录，不要带 Profile 名。值只写一句话。同步下来的目录会被覆盖，所以这句话不放进那些目录。

```json
"categories": {
  "dev/frontend": "前端技能：Vue、Vite、样式和测试的写法参考，以及对应的避坑规约。",
  "office/lark": "飞书开放能力，按审批、文档、日历、消息等产品拆开。"
}
```

Agent 的技能发现只认**仓库根目录下的第一层**。`bin/` 里没有 `SKILL.md`，`registry/` 也不是技能（它只是技能的上级分类），所以两者都不会被自动发现——这正是整个结构成立的原因。

手写技能和下载产物共享同一套逻辑分类。例如 `registry/dev/frontend/my-skill/` 与 `registry/.synced/dev/frontend/vue/` 会合并显示在 `dev/frontend/` 下；`.synced/` 只是存储细节，不会成为逻辑分类。同一逻辑技能路径出现冲突时，路由会直接报错。每个技能条目都会输出可直接读取的真实绝对路径，因此 router 主技能不需要理解这些存储映射。

### 本机配置与私有 Profile

顶层就是默认 Profile；`profiles/<name>/` 则使用完全相同的清单、锁文件和 `registry/` 结构。默认 Profile 始终加载，额外 Profile 由本机 `config.json` 启用。在技能树中，私有 Profile 以自身名称作为顶层命名空间，例如 `profiles/private/registry/dev/demo/` 显示为 `private/dev/demo/`，不会把内部分类提升到共享根目录。`registry/skills/` 和 `registry/.synced/skills/` 分别存放手写与下载的未分类技能；它们直接显示在所属 Profile 名称下，不额外增加 `skills/` 分类。如果需要更细的分类，可以使用 `dev/`、`workflow/` 等其他目录，手写与下载仍然分开放置：

```json
{
  "activeProfiles": ["private"]
}
```

私有技能清单只需放在 `profiles/private/sources.json`，其锁文件和下载目录由同步程序维护。其他电脑没有该目录且未启用该 Profile，就只同步和展示共享技能。

私有 Profile 也可以携带自己的下载器：在来源中声明 `method` 后，把实现放在 `profiles/private/bin/sync_<method>.py`，并导出 `sync_source()`。公开同步器只负责加载插件和写入统一锁文件，具体实现随私有 Profile 一起被 Git 忽略；默认 Profile 只允许内置的 Git 下载。

根目录 `.gitignore` 是人工维护的固定规则，程序不会改写：

```gitignore
/config.json
/profiles/
/registry/.synced/
```

因此 GitHub 只展示共享清单、共享锁文件和手写技能；本机配置、私有 Profile 与下载产物都不会进入远端。

### 全局系统上下文

各 Agent 工具都有一份全局系统提示，例如 pi 的 `~/.pi/agent/SYSTEM.md`、Claude Code 的 `~/.claude/CLAUDE.md`。每台机器想要的内容可能不同，所以它和技能一样按 Profile 组织：

1. `BOOTSTRAP.md`：boss 自己的用法引导，所有机器都一样；
2. 默认 Profile 的 `SYSTEM.md`：可以公开、各机器通用的规则（可选）；
3. 已启用私有 Profile 的 `SYSTEM.md`：按 `activeProfiles` 的顺序追加，放本机特有或不想公开的规则（可选）。

`boss build-system-prompt` 按上面的顺序合成 `.local/SYSTEM.md`，再把 `config.json` 里 `systemTargets` 列出的每个位置链接过去：

```json
{
  "activeProfiles": ["private"],
  "systemTargets": ["~/.pi/agent/SYSTEM.md", "~/.claude/CLAUDE.md"]
}
```

目标不存在就直接建链接；已有文件或指向别处的链接时先询问，确认后把原文件移到同级的 `*.backup-<时间>`（原链接指向的文件不动）。加 `--replace-system-targets` 跳过询问。Windows 上没有软链接权限时改用硬链接。

安装脚本会执行一次 `boss build-system-prompt`；`boss sync-skills` 结束后也会重新合成（只合成，不处理链接）。修改了某个 `SYSTEM.md` 后，手动运行一次 `boss build-system-prompt` 即可生效。

不能读取本地文件位置的工具（例如只能填一段全局说明的界面），写一句「请先读 `~/.boss/.local/SYSTEM.md`」即可。

---

## 项目上下文工程 agent-friendly-context

技能路由解决的是「跨项目怎么按需加载通用能力」，而 **`agent-friendly-context`**（位于 [`registry/dev/agent-friendly-context/`](./registry/dev/agent-friendly-context/)，配合 [`manage-project-kanban`](./registry/workflow/manage-project-kanban/)）解决的是另一个更常见的问题：**进了具体项目之后，怎么组织仓库里的文档和状态，才能让 Agent 干活稳、不幻觉、不乱改？**

### 核心理念：把人类知识与 AI 上下文按「生命周期 × 关注面」拆层

Agent 不是人脑，没有跨会话的长期记忆；但它也不是垃圾桶，把所有文档一股脑塞进对话，注意力立刻会被稀释，该遵守的边界反而看不见。

很多项目文档写得越多、Agent 越不好使，根源通常就两个：
- **没有路标，只能全盘盲扫** —— Agent 不知道该读哪份文件，要么漏掉关键约束，要么把半个仓库读进上下文。
- **混成一锅粥** —— 长期有效的产品契约、进行中的重构进度、零碎的编码规范和产品交付状态搅在同一篇文档里；需求早改了、迁移早做完了，旧进度还躺在文档里误导后面的 Agent。

`agent-friendly-context` 的解法很直接：**把人类知识与 AI 上下文解耦，按「生命周期（长期稳定 vs 临时过程）× 关注面（定义正确性 / 管理工程过程 / 追踪产品交付 / 限定行为边界）」拆成清晰的抽屉，坚持渐进式披露**——先看路牌，需要哪块知识再去翻哪个抽屉，用不到的绝不提前加载。

### 标准双层骨架

一个对 Agent 友好的项目，根目录保持极简的双层结构：

```text
<项目根目录>/
├── AGENTS.md                  # 门面路标：项目定调、验证闭环与抽屉索引（薄而稳）
└── .agents/                   # 按「生命周期 × 关注面」拆分的上下文抽屉
    ├── specs/                 # 稳定规约：一需求一目录，沉淀事实与验收契约
    ├── engineering/           # 工程实施：重构、迁移、技术改造与实施进度
    ├── kanban/                # 产品交付：可独立验收的产品成果看板（外部追踪模式不建）
    ├── rules/                 # 项目规约：编码规范、踩坑经验与行为红线
    ├── skills/                # 专有能力：本项目高频/特殊的独门工作流与脚本
    ├── docs/                  # 补充资料：背景参考与外部素材索引（按需查阅）
    └── artifacts/             # 跨 Spec 的项目级交互式原型与可视资产（可选）
```

### 核心层次与清晰边界

#### 1. `AGENTS.md` —— 上下文路标（薄而稳，绝不当百科全书）

绝大多数 Agent 工具会在**每一轮对话开启时全量加载**根目录的 `AGENTS.md`。它每多一行，每一轮对话都在为它付 Token、也在稀释模型注意力。

- **定位铁律**：它是「总机调度室与指路牌」，全文严格控制在 **50~100 行内**。
- **只放四样东西**：一两句话的项目定调、针对性单测与本地自启验证闭环（怎么起服务、怎么调接口验证、去哪看日志）、指向 `.agents/` 各抽屉的路由表、以及 2~3 条真正的破坏性高压红线（如禁止未经确认删库、禁止硬编码密钥）。
- **坚决踢出去的**：`npm install` 这类通用常识、长篇 API 接口文档（归 `specs/`）、琐碎代码格式偏好（归 `rules/` 或 linter）。多人多 Agent 协作久了容易「悄悄变胖」，需要定期瘦身。

#### 2. `.agents/specs/` —— 稳定事实与验收契约

Spec 定义**正确性**，是产品和系统长期有效的单一事实来源。

- **一需求一目录**：每个主题独立成目录（如 `.agents/specs/permission-export/README.md`），顶部支持 **YAML frontmatter** 记录结构化元信息（标题、状态、标签、外部 tracking 等）；同一需求下的交互式原型/设计图放在目录内 `artifacts/`，静态截图与接口样例放在 `assets/` 与 `examples/`。
- **回答好两个灵魂问题**：
  - **事从何来**：背景痛点是什么、解决谁的问题、核心北极星指标是什么；
  - **如何做事**：用户的 Happy Path 黄金主路径、关键异常边界、长期有效的模块边界与接口/数据契约、架构取舍记录，以及可落地的自测与验收路径（库与插件项目则聚焦 API 形态、兼容性与对外契约）。
- **硬边界**：只写长期稳定规约，**不写临时任务清单、实施进度或迁移步骤**。如果某条规约决策需要工程改造才能落地（如表结构迁移、存量回填），只在对应条款末尾挂一行指向 `.agents/engineering/` 的链接，做到双向关联、但不把过程细节抄进 Spec。

#### 3. `.agents/engineering/` —— 工程实施过程

Engineering 管理**技术工作的过程**，承接重构、架构迁移、依赖升级、性能优化、CI 与测试基建、用户无感知的技术缺陷修复，以及产品需求下较复杂的技术实施。

- **按「可独立闭环的工程目标」聚合**：每个工程目标一个编号目录（如 `001-unify-auth-flow/README.md`），聚合目标范围、工程全貌、技术方案与取舍、风险与回滚、验证结论。同一个工程目标下的前后步骤或跨模块改动直接续写原单元，不按提交或步骤拆碎。
- **改写当前事实，不堆工作日志**：推进时直接更新当前状态、剩余工作和阻塞点，不按时间流水账追加日记。
- **双向关联与收尾退出**：在头部写明「关联规格」和「关联产品卡片」；工程完成后，把稳定行为回写到 `specs/`、把长期约束沉淀到 `rules/`、把校验固化到测试，再将过程文档精简退出。

#### 4. `.agents/kanban/` —— 产品交付成果看板

Kanban 像 PM 看产研交付一样管理**产品结果**，而不是记录每天写了什么代码。

- **严格准入，硬门槛绑定 Spec**：只有能独立交付验收的产品需求、新功能或用户可感知缺陷才能建卡，且**每张卡必须绑定真实存在的有效产品 Spec**——没有 Spec 不得建卡。
- **与纯工程彻底隔离**：重构、迁移、依赖升级、CI 基建、以及产品需求拆出来的前端/后端/测试子任务，**一律不得进入 Kanban**，全部留在 `.agents/engineering/` 里管理并反向关联产品卡片。
- **控制在制、验收即归档**：四个泳道（`backlog` → `todo` → `in_progress` → `ready_for_review`），串行模式 `in_progress` 上限 1，多 git worktree 并行模式支持「一卡一 worktree」；产品验收通过后移出看板并追加到 `history.md`，保证看板只留未完成交付。
- **外部追踪模式**：团队如果已经用 GitHub Project、Jira、Linear 排期，就不在仓库里建 `.agents/kanban/`，只在 `AGENTS.md` 声明外部看板地址、在 Spec 里挂 issue 链接，避免双头维护。

#### 5. `.agents/rules/` & `.agents/skills/` —— 项目规约与专有能力

- **`.agents/rules/`（经验的轻量缓存）**：把团队踩过的坑、Code Review 默契固化成纯 Markdown 规则，不绑定特定 IDE。一文件一主题、篇幅控制在 **30~80 行**，核心写法是 **❌ BAD vs ✅ GOOD 代码对比 + 一句话讲清为什么**，让 Agent 3 秒内看懂边界并在变形场景下举一反三。
- **`.agents/skills/`（项目的肌肉记忆）**：把仓库里高频、繁琐或特殊的「独门操作套路」（如专属数据迁移校验、发布检查流程）封装成项目私有技能。只写本项目特异性步骤，不教通用编程常识；能用 `scripts/` 跑确定性脚本的，绝不让模型临场手搓。

### 一眼看懂：分层对照与协作闭环

| 层级 | 关注面 | 生命周期 | 核心边界（绝不放什么） | 配套技能 |
| :--- | :--- | :--- | :--- | :--- |
| `AGENTS.md` | 入口定调、验证闭环、抽屉路标 | 长期常驻（每轮必读） | 不放百科全书式文档、通用常识与琐碎代码风格 | `/manage-agents-md` |
| `.agents/specs/` | 产品行为、系统契约、验收标准 | 长期稳定（随产品演进） | 不放临时任务清单、实施进度与迁移步骤 | `/create-spec` |
| `.agents/engineering/` | 重构、迁移、技术方案与实施验证 | 阶段性（完成后回写并退出） | 不管产品排期，不复制 Spec 稳定契约 | `/manage-engineering` |
| `.agents/kanban/` | 可独立验收的产品交付状态 | 交付周期（验收即归档） | 不放无 Spec 事项、纯工程重构与技术子任务 | `/manage-project-kanban` |
| `.agents/rules/` | 编码规范、踩坑经验、行为约束 | 长期有效（过时即删） | 不写长篇宏观说教，一文件不杂糅多主题 | `/create-rule` |
| `.agents/skills/` | 项目专属工作流与自动化脚本 | 长期复用（随流程迭代） | 不教通用工具常识，能跑脚本不靠口头叮嘱 | `/create-skill` |
| `.agents/docs/` | 背景说明、参考资料、素材索引 | 按需查阅 | 不重复 Specs / Rules，不记工程进度或交付状态 | — |

四条主线的协作闭环：

```mermaid
flowchart TD
    Entry["AGENTS.md · 入口路标（常驻，50~100 行）"]

    Entry -->|"按需查阅"| Specs[".agents/specs/ · 稳定事实与验收契约"]
    Entry -->|"按需查阅"| Eng[".agents/engineering/ · 工程实施过程"]
    Entry -->|"按需查阅"| Kanban[".agents/kanban/ · 产品交付看板"]
    Entry -->|"按需查阅"| Guard[".agents/rules/ & skills/ · 项目红线与专有能力"]

    Kanban -->|"硬门槛：必须绑定有效 Spec"| Specs
    Specs <-->|"规约与改造双向关联 / 收尾回写"| Eng
    Eng -.->|"关联产品卡片（纯工程不建卡）"| Kanban
    Eng -.->|"沉淀长期红线与套路"| Guard
```

### 如何在你的项目里启用

装好 `boss` 后，进入任意项目目录让 Agent 调用 `/setup-project-for-agents`（或执行 `boss list-skills dev/agent-friendly-context` 查看整套技能），它会先探查仓库现状，帮你初始化 `AGENTS.md` 和 `.agents/` 骨架，并在后续日常开发里按需配合 `/create-spec`、`/manage-engineering`、`/manage-project-kanban`、`/create-rule`、`/create-skill`、`/manage-agents-md` 持续演进。

---

## Boss Web 工作台与 Artifacts Studio

为了让 `agent-friendly-context` 的产品规约、交付看板与交互式可视资产拥有统一的本地可视化工作台，Boss 内置了单端口常驻服务 **Boss Web**（默认地址 `http://127.0.0.1:3055`），通过 `boss service start web --port 3055` 或首次运行 `boss artifacts` / `boss kanban` 自动按需拉起。

- **单端口多项目工作台（Workspace Switcher）**：顶部提供项目级 Workspace Switcher 与 Finder 风格目录选择器，随时添加、切换或移除本地项目工作区，无需为每个仓库开不同端口。界面基于 **Meta Astryx UI**（`@astryxdesign/core`）+ **Cobalt Blue Kubai Icons**（`kubai-icons-react`）+ 离线内置 **JetBrains Mono** 字体，纯本地离线可用。
- **Specs 规约视图与双模式富文本编辑**：原生解析 `.agents/specs/<spec>/README.md` 顶部的 YAML frontmatter 元数据；集成 Meta Astryx **`@astryxdesign/richtext`** 提供 **WYSIWYG 所见即所得 / Markdown 源码**双模式无缝切换编辑；在同一页面聚合 Spec 级 `artifacts/` 与 Engineering、Kanban 的双向关联跳转。
- **Artifacts Studio（5 类精简版 Open-Artifacts）**：运行 `boss artifacts --project-dir .` 即可打开，采用双层存储——Spec 级 `.agents/specs/<spec>/artifacts/<slug>/` 与项目级 `.agents/artifacts/<slug>/`。完整保留并深度裁剪了 5 类交互式产物：**`page`**（HTML 交互原型）、**`design`**（WebGL2 UI 设计画布）、**`whiteboard`**（架构图/流程图白板）、**`docs`**（可批注活文档）、**`slides`**（演示文稿），内置预编译 WebGL2/WASM 画布引擎（`wasm-canvas`、`wasm-wb-geom`、`wasm-export`，零本地编译依赖），支持画布中英文（ZH/EN）实时同步以及可折叠 **Ask / Comments** 评论抽屉。
- **纯数据 Kanban 看板**：运行 `boss kanban --project-dir .` 仅在项目仓库初始化纯数据目录 `.agents/kanban/{board.json, cards/<id>.md, history.md}`，**彻底移除旧版 HTML/JS/CSS 样板文件（零 boilerplate 污染）**，由 Boss Web 统一提供拖拽泳道、WIP 限制与卡片详情查看。
- **Antigravity 插件集成**：运行 `boss install-plugin` 自动部署插件至 `~/.gemini/config/plugins/boss`，向 Antigravity 暴露 `boss-artifacts` MCP 工具集（`Artifact`、`ArtifactData`、`ArtifactComments`、`ShowArtifact`）以及 `boss-artifacts-comments` 评论回传钩子（用户在浏览器点击 *Send to agent* 后自动投递至当前对话）。插件与 `boss install-hooks` 写入 `~/.gemini/config/hooks.json` 的 `boss-session-start` 键名完全隔离、和平共存，且不生成 `skills/` 目录，严格维持零平铺技能泄露。

### 多台电脑同步与构建说明

`studio/dist/`、`web/dist/` 与两者的 `node_modules/` 均被 Git 忽略。在另一台电脑首次执行 `sh install.sh` / `.\install.ps1` 或日常执行 `boss upgrade` 时：

- 安装脚本会在 `boss setup-runtime` 准备完内置 `boss bun` 与 `boss node` 后，自动检查 `studio/` 与 `web/` 的构建产物；
- 若 `studio/dist/server/cli.mjs` 与 `web/dist/server.mjs` 已存在且晚于源码与 `package.json` / `bun.lock`，会直接**快速跳过**，几乎零耗时；
- 若缺少产物或上游源码有更新，会自动安装依赖并执行 `boss node scripts/build.mjs`；若当时处于离线环境导致拉包失败，也不会中断安装，只会打印明确的手动构建提示。

离线恢复后或二次开发时，也可以手动触发构建：

```bash
(cd ~/.boss/studio && boss bun install --registry=https://registry.npmjs.org && boss node scripts/build.mjs)
(cd ~/.boss/web && boss bun install --registry=https://registry.npmjs.org && boss node scripts/build.mjs)
```

---

## 日常使用

### 拉取仓库更新

最省事的方式是运行 `boss upgrade`：它会拉取本仓库的更新，并按下面的规则刷新本机，不依赖钩子是否启用。

安装脚本还会把本仓库的 Git 钩子目录设为 `.githooks/`。之后 `git pull`（合并或 `--rebase` 都可以）会按拉下来的变更自动刷新本机：

- 安装脚本、`bin/`、补全脚本、`boss/`、`plugins/`、`web/`、`studio/` 或钩子本身有变化：重新运行安装脚本（并按需增量构建 `studio/dist/` 与 `web/dist/`）；
- `sources.json` 或 `sources.lock.json` 变化：执行 `boss sync-skills`，因为下载产物不进 Git（同步后会顺带重新合成系统上下文）；
- 只有 `BOOTSTRAP.md` 或默认 Profile 的 `SYSTEM.md` 变化：执行 `boss build-system-prompt`；
- 其他变化：不做任何事。

临时跳过可以写 `BOSS_SKIP_HOOKS=1 git pull`。

如果安装前已经有生效的钩子目录（例如全局 `~/.gitconfig` 里的 `core.hooksPath`，或仓库自己的 `.git/hooks/`），安装脚本会把它记到本仓库的 `boss.chainedHooksPath`。`.githooks/` 里的每个钩子都先调用原有的同名钩子，再执行 boss 自己的逻辑；原钩子失败时直接以它的退出码结束，`pre-commit`、`commit-msg`、`pre-push` 等检查照常生效。

### 同步上游更新

```bash
boss sync-skills          # 更新默认与已启用 Profile 的 registry/.synced/
boss sync-skills --check  # 只检查全部已加载 Profile（有更新则退出码 1，不写文件）
```

也可以完全交给 CI：`.github/workflows/sync-skills.yml` 每 3 天自动跑一次，有变化就自动提交回 `main`，没变化就什么也不做。你只需要 `git pull`。

同步的可靠性来自三条设计：**幂等**（跑一百遍结果一样）、**可重复**（内容只取决于上游 commit 或技能版本，不取决于时间或机器）、**可无人值守**（CI 里也能跑）。

### 后台守护服务（`boss service`）

`boss service` 统一管理两类跨平台用户态后台服务（全程无需 `sudo` 或管理员权限）：

- **`sync`**：定时同步默认 Profile 与本机私有 Profile（GitHub Actions 只同步公开仓库默认 Profile）；
- **`web`**：常驻守护 **Boss Web** 工作台（默认监听 `http://127.0.0.1:3055`），为 `boss artifacts`、`boss kanban` 与 Antigravity MCP 提供单端口常驻后端。

```bash
boss service start sync             # 默认每天 09:00 自动同步默认 + 已启用的私有 Profile
boss service start sync --at 08:30  # 指定每天 08:30 同步（支持 --interval 6h / --only-private）
boss service start web --port 3055  # 启动 Boss Web 常驻守护服务（默认 127.0.0.1:3055）
boss service start all              # 一并启动 sync 与 web 后台服务
boss service status                 # 查看 sync 与 web 的运行状态、调度规则与健康摘要（支持 --json）
boss service logs web -n 50         # 查看 Boss Web 最近 50 行日志（或 sync 日志）
boss service restart web            # 重启 Boss Web 守护服务
boss service stop web               # 停止 Boss Web 守护服务（保留工作区记录与历史日志）
boss service uninstall [all|sync|web] # 彻底移除对应系统级后台服务与本地调度配置
```

跨平台后端自动适配：

- **macOS**：`launchd` LaunchAgent（`~/Library/LaunchAgents/com.shenqingchuan.boss.{sync,web}.plist`）
- **Linux**：`systemd --user`（`~/.config/systemd/user/boss-sync.{service,timer}` 与 `boss-web.service`，定时任务开启 `Persistent=true` 休眠/关机后自动补跑）
- **Windows**：Task Scheduler（任务名 `BossSkillSync` / `BossWebServer`，使用 UTF-16 XML 注册，优先使用 `pythonw.exe` 避免弹出黑窗）

服务的调度配置、并发锁、最近执行状态与日志（超过 2MB 自动轮转）统一存放在 `.local/` 下，不进入 Git。

### 新增一个技能或技能套件

Git 来源支持「单品挑选」与「整套镜像」两种引入方式：

#### 方式一：单点选品（Pick 模式，适合散装仓库）
上游仓库是个大杂烩，你只想要其中一两个技能时：
1. 在 `sources.json` 的 `sources` 里登记仓库（如果还没有）。
2. 在 `install` 里指定具体的相对路径：
   ```json
   { "skill": "productivity/grilling", "from": "mattpocock", "to": "workflow/grilling" }
   ```

#### 方式二：套件整包镜像（Suite 模式，适合官方套件库）
像 `larksuite/cli` 这种官方自成体系的完整能力套件，内部技能紧密联动且随版本动态演进，不需要逐个维护清单：
1. 在 `sources` 里登记套件仓库与 `skillsDir`。
2. 在 `install` 里使用通配符 `"*"`，并指定归属分类目录：
   ```json
   { "skill": "*", "from": "larksuite", "to": "office/lark" }
   ```
3. 跑一次 `boss sync-skills`，上游全部技能会自动同步到 `registry/.synced/office/lark/` 下。未来上游无论新增、更名还是废弃子技能，同步脚本都会自动对齐，零人工维护成本。

#### 方式三：仓库根目录即技能（Whole-repo 模式）
有些上游把整个仓库当成**一个**技能，`SKILL.md` 就放在根目录（如 `video-shotcraft`）。这种仓库没有 `skills/` 分层，`skillsDir` 和 `skill` 都写 `"."`：

```json
"video-shotcraft": { "repo": "https://github.com/Vincentwei1021/video-shotcraft", "ref": "main", "skillsDir": "." },
"install": [{ "skill": ".", "from": "video-shotcraft", "to": "artwork/video-shotcraft" }]
```

同步时会整仓克隆（`sparse-checkout` 只能勾选子目录，勾根目录会漏掉 `references/`、`assets/` 等），`.git`、`node_modules` 仍然会被排除。

### 移除一个技能或套件

把 `install` 里对应的那一行删掉，再跑一次同步脚本。脚本会连目录一起清理，让对应 Profile 的 `registry/.synced/` 始终等于清单。

## Agent 使用指引

> 这一节同时是 [`AGENTS.md`](./AGENTS.md) 的内容——本仓库的 README 就直接充当 Agent 的工作须知。
> 在其他项目里使用技能时，Agent 只需要读 [`BOOTSTRAP.md`](./BOOTSTRAP.md)，它会随系统上下文一起出现在各工具里。

### 运行时：需要技能时

1. 任务明确时跑 `boss search-skills "<能力关键词>"`。关键词由 Agent 自己提炼成空格分隔的短词，并同时给出中英文说法，例如「写单测」搜 `boss search-skills "单测 unit test vitest"`——搜索本身不做中文分词和翻译，这部分交给更擅长的 Agent；默认只看前 5 个候选，可用 `--limit` 调整。任务不明确时先跑 `boss list-skills` 查看顶层分类，再用 `boss list-skills <分类路径>` 完整展开。
2. 按描述挑最匹配的 **1 个**；确有互补需要时最多再加 1 个（例如「架构规约」配「API 参考」）。
3. **只**读选中技能目录下的 `SKILL.md`；其中若指向 `references/`、`reference/` 或 `scripts/`，再按需下钻；提到 `/技能名` 时用 `boss show-skill <技能名>` 定位。

硬性约束：

- 不要一次性读完 `registry/` 下所有 `SKILL.md`。
- 不要把 `registry/` 下的技能批量加载进上下文——这会直接毁掉这个仓库存在的意义。
- `registry/.synced/` 中由 `sources.json` 管理的目录是**产物**，不要手改；下次同步会原样覆盖。
- 本仓库原创技能需要 Bun、uv、Python、Node.js 或 npm 时，统一使用 `boss bun`、`boss uv`、`boss python`、`boss node`、`boss npm`；不要拼写 `.runtime` 路径，也不要回退到系统工具。未就绪先执行 `boss setup-runtime`。

### 修改时：要动这个仓库

| 你想做的事 | 推荐做法 |
| --- | --- |
| 新增 / 移除第三方技能 | 改 `sources.json` 后执行 `boss sync-skills` |
| 升级上游技能 | 跑 `boss sync-skills` |
| 本地新建原创技能 | 在 `registry/` 对应分类下新建即可，受 Git 自动跟踪保护 |
| 调整路由规则 | `boss/SKILL.md` |
| 调整技能概览或子树展示 | `boss/scripts/list_skills.py` |
| 调整 Profile 与技能纵览 | `bin/overview.py` |
| 调整技能搜索与排序 | `boss/scripts/search_skills.py` |
| 给分类目录写概览与搜索说明 | 对应 Profile 的 `sources.json` 里的 `categories` |
| 环境自检（平铺泄露与钩子状态） | 跑 `boss doctor` |
| 为客户端注入 SessionStart 钩子 | 跑 `boss install-hooks` |
| 安装/检查 Antigravity Boss 插件 | 跑 `boss install-plugin`（`--check` / `--uninstall`） |
| 打开项目 Artifacts 或纯数据看板 | 跑 `boss artifacts --project-dir .` / `boss kanban --project-dir .` |
| 管理本机定时同步与 Boss Web 服务 | 跑 `boss service start [all\|sync\|web]` |
| 新增或修改原创技能后自查 | 跑 `boss doctor -s`（或 `boss doctor --skill`） |
| 调整同步分派或 Git 下载 | `bin/sync_skills.py` |
| 部署绿色运行时沙盒 | 跑 `boss setup-runtime` |
| 调整自动同步节奏 | `.github/workflows/sync-skills.yml` |
| 调整给 Agent 的通用引导 | `BOOTSTRAP.md`，改完跑 `boss build-system-prompt` |
| 调整全局系统上下文 | 对应 Profile 的 `SYSTEM.md`，改完跑 `boss build-system-prompt` |
| 调整系统上下文的合成与链接 | `bin/system_context.py` |

`sources.lock.json` 由脚本自动生成，不要手改。它记录上游版本与每个技能目录的内容指纹，同步脚本靠它判断「有没有变」。

运行自动化测试：

```bash
python3 -m unittest discover -s tests -v
```

### 提交信息

遵循 [Conventional Commits](https://www.conventionalcommits.org/)：

```text
<type>(<scope>): <subject>

[optional body]
```

- `type`：`feat` / `fix` / `docs` / `chore` / `ci` / `refactor`
- `scope`：用目录或模块名，如 `router`、`sync`、`registry`
- `subject`：一句话说清「做了什么」，不加句号

示例：

```text
feat(sync): 支持按技能粒度校验内容指纹
docs(registry): 补充 antfu 与 vuejs-ai 的对照结论
chore(registry): 同步上游技能
```

## 设计原则

1. **单一入口** —— 路由器是唯一常驻上下文的技能。它的 `SKILL.md` 必须保持极短，任何一句多余的叮嘱都在收全体技能的税。
2. **渐进式披露** —— 描述 → `SKILL.md` → `references/`，三级递进。每一级只在上一级明确指向时才展开。
3. **产物与源头分离（依赖不入库 No-Vendoring）** —— 第三方技能统一下载到 `registry/.synced/`，就像前端项目的 `node_modules`。Git 仓库只维护声明（`sources.json`）、事实与指纹（`sources.lock.json`）以及 `registry/` 下的原创技能；忽略规则固定在目录边界上，不需要程序维护。
4. **共享与私有隔离** —— 顶层默认 Profile 对大家一致，`profiles/` 和 `config.json` 只保留在本机，私有能力不会进入公开仓库。
5. **幂等优先** —— 同步跑一百遍和跑一遍结果相同。CI 才可以放心定期跑，你也才敢随时手动跑。
6. **冲突先在安装前解决** —— 装之前先比对同一话题的几个上游，明确各自分工；装进来之后靠「最多 1+1」的规则避免同时加载。

## 参与贡献

这是一个高度个人化的技能库（比较 opinionated），服务于个人的工作习惯与 Agent 架构思考。

- **不接收 Pull Request**：本项目不合并外部代码 PR，请勿提交 Pull Request；
- **欢迎提 Issue**：如果你在使用过程中发现了 Bug、规则缺陷或有建设性的想法，非常欢迎在 [Issues](../../issues) 区讨论与反馈问题；
- **Feel free to Fork**：代码完全开源，欢迎自由 Fork 到你自己的账号下进行二次开发与个性化定制。

## 致谢

Boss Web、Artifacts Studio 与技能库得益于以下优秀的开源项目，版权归各自作者所有：

- [openartifactsai/open-artifacts](https://github.com/openartifactsai/open-artifacts) —— Open-Artifacts（Apache-2.0，`studio/` 裁剪保留其 5 类交互式 Artifact 编辑器与 WebGL2/WASM 画布引擎）
- [Meta Astryx](https://github.com/meta/astryx)（`@astryxdesign/core` & `@astryxdesign/richtext`）—— Boss Web 界面组件体系与所见即所得 / Markdown 双模式富文本编辑器
- [kubai087/kubai-icons](https://github.com/kubai087/kubai-icons)（`kubai-icons-react`）—— Kubai（Boss Web Cobalt Blue 图标体系）
- [antfu/skills](https://github.com/antfu/skills) —— Anthony Fu
- [vuejs-ai/skills](https://github.com/vuejs-ai/skills) —— vuejs-ai
- [mattpocock/skills](https://github.com/mattpocock/skills) —— Matt Pocock
- [larksuite/cli](https://github.com/larksuite/cli) —— Lark / Feishu
- [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) —— Vercel Labs
- [Vincentwei1021/video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) —— Wei Yihao
- [kubai087/vibedesign-skills](https://github.com/kubai087/vibedesign-skills) —— Kubai（[Vibe Design Tips](https://vibedesign.tips)）
- [thecuvii/skills](https://github.com/thecuvii/skills) —— Cuvii（[Notes by Cuvii](https://cuvii.dev/notes/zh/)）

## 许可

本仓库自身的代码（`boss/`、`bin/`、`web/` 与 `plugins/`）以 [MIT](./LICENSE) 授权。
`studio/` 衍生自 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)，保留其 [Apache-2.0](./studio/LICENSE) 许可证与 [NOTICE](./studio/NOTICE) 声明。
`registry/.synced/` 下的第三方技能保留其上游许可证，详见各技能目录。

<div align="center">

由 [@ShenQingchuan](https://github.com/ShenQingchuan) 维护

</div>
