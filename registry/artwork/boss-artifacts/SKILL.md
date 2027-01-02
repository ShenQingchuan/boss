---
name: boss-artifacts
description: 在 Boss Web 中创建、编辑与评审五类交互式 Artifact（page、design、whiteboard、docs、slides），支持项目级与 Spec 级双层存储以及 Antigravity 评论回传。
---

# boss-artifacts 技能指南

本技能用于在 Boss Web 本地工作区中创建、管理与评审 **5 类交互式 Artifact**。所有产物以文件夹形式保存在项目仓库的 `.agents/` 下，支持浏览器实时编辑、批注评论以及通过 Antigravity 插件将「Send to agent」评论回传给当前会话。

---

## 一、支持的 5 类 Artifact

| 类型 (`type`) | 适用场景 | 核心存储格式 |
| :--- | :--- | :--- |
| `page` | 自由交互式 HTML 原型、工具页、微应用 | `index.html` + 静态资源 + `.artifact.json` |
| `design` | 高性能 WebGL2 UI 设计画布、多方案画板 | `project/canvas.json` + `.dc.html` 画板 |
| `whiteboard` | 架构图、流程图、草图白板（含 WASM 几何路由） | `db/<collection>/<doc>.json`（LiveStore 实时同步） |
| `docs` | 可批注的活文档（ProseMirror + Mermaid + KaTeX） | `doc/doc.json` |
| `slides` | 演示文稿、评审 Deck、导出 PPTX/PDF/HTML | `project/deck.json` + 画板页 |

所有类型共享 `_blobs/`（内容寻址附件）、`comments.json`（评论线程）、`history/`（快照历史）和 `.artifact.json`（清单元数据）。

---

## 二、双层存储规范

统一使用同一套 Artifact 包结构，按归属范围分两层存放：

```text
<项目根目录>/.agents/
├── artifacts/                       # 【项目级】跨 Spec 的通用资产、架构总览、演示文稿
│   └── <slug>/
└── specs/
    └── <spec-name>/
        └── artifacts/               # 【Spec 级】隶属某个产品 Spec 的原型、线框图、流程图
            └── <slug>/
```

- `<slug>` 使用小写字母、数字和连字符（如 `checkout-wireframe`、`arch-overview`）。
- Spec 级 Artifact 会自动出现在 Boss Web 的对应 Spec 详情页中；项目级与 Spec 级产物也会在 Artifacts 总览页统一展示，支持按范围与类型筛选。

---

## 三、CLI 打开与管理

```bash
# 注册项目并打开 Artifacts 总览（默认连接 http://127.0.0.1:3055，未启动时自动按需拉起 Boss Web）
boss artifacts --project-dir . [--port 3055]

# 直接定位到指定 Spec 及其 Spec 级 Artifacts
boss artifacts --project-dir . --spec permission-export

# 直接打开项目级 Artifact 或 Spec 级 Artifact
boss artifacts --project-dir . --open arch-overview
boss artifacts --project-dir . --spec permission-export --open checkout-wireframe

# 仅注册并打印 URL，不自动打开浏览器
boss artifacts --project-dir . --no-open

# 从 Boss Web 工作区列表移除（不删除项目文件）
boss artifacts unregister .
```

需要常驻守护或排查服务状态时使用：

```bash
boss service start web --port 3055
boss service status web
boss service logs web -n 50
```

---

## 四、Antigravity MCP 工具与评论回传

通过 `boss install-plugin` 安装 Antigravity 插件（`~/.gemini/config/plugins/boss`）后，Agent 可直接调用 `boss-artifacts` MCP 服务：

- `Artifact`：创建/发布、读取、列出、移动、打开、查看历史或执行类型动作（如 `docs` 的结构化更新）。
- `ArtifactData`：读写 `whiteboard` 与 `page` 的实时 DB 集合（`get`、`list`、`query`、`set`、`update`、`delete`、`batch`）。
- `ArtifactComments`：读取、回复、解决或重开评论线程（`read`、`reply`、`resolve`、`reopen`）。
- `ShowArtifact`：在 Antigravity 侧边栏（`aux_pane` / `global`）直接内嵌 Boss Web Artifacts 视图。

---

## 五、`page` HTML 状态持久化（`data-boss-state` / `window.bossState`）

Boss Web 为 `page` Artifact 默认开启 `capabilities.db = true`，并自动注入声明式状态持久化（写入 `<artifact>/db/state/default.json`）：

- **选项按钮 / 卡片 / Tab**：加 `data-boss-state="<key>" data-boss-value="<val>"`，点击自动落盘并同步 `data-boss-selected="true"` / `aria-pressed="true"` / `.is-boss-selected`。
- **表单控件**：`<input>` / `<select>` / `<textarea>` 加 `data-boss-state="<key>"`，自动恢复与防抖落盘。
- **脚本 API**：`window.bossState`（`ready` / `get` / `set` / `patch` / `onChange`），并派发 `boss:statechange` 事件；可通过 `<meta name="boss:state-doc" content="state/custom">` 覆盖默认文档路径。
- **Agent 实时读取**：调用 `ArtifactData { action: "get", artifactId: "...", collection: "state", docId: "default" }` 即可直接读到用户在 HTML 里的选择。

用户在 Boss Web 评论线程中点击 **Send to agent** 后，评论会经插件钩子 `boss-artifacts-comments`（`SessionStart` / `PreInvocation` / `Stop`）投递至当前 Antigravity 会话；Agent 处理完毕后调用 `ArtifactComments { action: "reply" }` 即可回显到浏览器。

> 插件仅暴露 MCP 与评论钩子，不会向 `~/.gemini/config/plugins/boss/` 写入 `skills/` 目录，保持单一入口路由与零平铺技能泄露。
