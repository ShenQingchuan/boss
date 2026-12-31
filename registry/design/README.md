# design

产品与界面设计大类：沉淀**Cuvii 界面设计理论**、**CJK 排版工程基线**、**界面质感技巧**与**全局设计精修工作流**。

---

## 与相邻大类的边界

| 顶层分类 | 定位与职责 | 典型技能 |
| :--- | :--- | :--- |
| **`design/`** | 产品与界面设计决策：字体排版、控件交互、界面文案、质感技巧，以及全局设计方向与界面精修工作流 | `typography`、`controls`、`wording`、`cjk-css-typography`、`kubai-design-tips`、`impeccable` |
| **`dev/frontend/`** | 前端工程实现：Vue、Vite、UnoCSS、测试规约与调试排错；仅保留轻量设计种子入口 `web-design-guide` 负责向 `design/` 路由 | `vue`、`vite`、`vitest`、`web-design-guide` |
| **`artwork/`** | 视觉资产、交互交付物与动态媒体创作：图标创作、交互演示产物、视频分镜与动态视觉 | `design-playful-app-icons`、`video-shotcraft`、`boss-artifacts` |

---

## 现有技能分工表

| 子目录 | 技能名 | 来源 | 核心职责与使用时机 |
| :--- | :--- | :--- | :--- |
| `design/` | `kubai-design-tips` | 上游同步（`kubai087/vibedesign-skills`） | [Vibe Design Tips](https://vibedesign.tips) 全部界面设计规则与动效技巧：按症状诊断质感问题、做产品 UI 审查，或按期号 / 名称落位具体参数与交互效果 |
| `design/` | `cjk-css-typography` | 手写维护 | CJK 现代 CSS 工程基线与跨浏览器避坑：行首禁则、BudouX、Safari 日文 `text-wrap: pretty` 缺陷、代码块重置、`@font-face` 字重区间映射等（与 `typography` 互补） |
| `design/cuvii-design-theory/` | `typography` | 上游同步（`thecuvii/skills`） | Cuvii 界面字体排版设计规则：场景分层、亲密性替代分隔线、密集 UI 字阶、行宽/行高/字距与版面灰度、x-height 对齐、`tabular-nums`、CJK 混排与无 CLS 字体加载 |
| `design/cuvii-design-theory/` | `controls` | 上游同步（`thecuvii/skills`） | Cuvii 交互控件行为准则：语义元素选型、触控/桌面点击热区、`:focus-visible` 与弹窗焦点管理、移动端键盘与 iOS 缩放策略、表单校验时机、防抖动与加载态 |
| `design/cuvii-design-theory/` | `wording` | 上游同步（`thecuvii/skills`） | Cuvii 产品界面文案准则：按钮动词匹配代码行为、报错给下一步、确认弹窗 vs 撤销策略、状态流文案与中文/CJK 本地化细则 |
| `design/craft/` | `impeccable` | 上游同步（`pbakaus/impeccable`） | 完整的前端界面设计、视觉审计与多轮界面打磨命令流 |
| `design/craft/` | `better-microcopy` | 上游同步（`rileycx/better-microcopy`） | 偏向英文界面决策事实核查的文案精修（Scope / Access / Commitment / State），与 `wording` 侧重行为动词和中文本地化形成互补 |

### 与前端设计种子入口的联动

`dev/frontend/web-design-guide` 作为前端开发场景的轻量**设计种子入口**，负责在动手写页面前完成业务锚定三问、两步 Design Plan、AI 模板风反模式警示与基础文案底线，并通过技能路由按需引导 Agent 使用 `boss show-skill` 装载本目录下的专项技能（遵守「最多 1+1」原则，不一次性批量读入）。

---

## `design/cuvii-design-theory/` 收录说明

本目录对应 [thecuvii/skills](https://github.com/thecuvii/skills)（源自 [Notes by Cuvii](https://cuvii.dev/notes/zh/)），通过 `sources.json` 自动同步维护，仅挑选其中的**界面设计类**技能（`code-review` 属于代码审查范畴，不收入本目录）：

- **已接入**：`typography`（字体排版）、`controls`（交互控件行为）、`wording`（产品界面文案）
- **后续演进**：随着 `thecuvii/skills` 持续发布 Token、色彩、图标、布局、信息架构、反馈、动效等专题技能，直接往 `sources.json` 的 `design/cuvii-design-theory/` 下追加同步项即可。
