# Web IM — 浏览器内 AI 对话建站

> **状态：P1 原型，已被 `AGENT.md` 中的「编辑器内 Agent」取代。**
> 本文描述的是独立页面方案：它生成的是新站点工作区，而不是修改当前站点。
> 若你要的是"在编辑器里改现有站点的素材控件"，请看根目录 `AGENT.md`。
> 本模块仍有价值：站点生成、工作区导出、单文件 HTML 导出。

给没有终端环境的运营人员一个入口：在网页里描述需求，AI 直接产出可上线的站点，并导出成 Primo 工作区。

不改动 Primo 源码，独立进程运行，上游升级零冲突。

---

## 为什么是独立模块

Primo 官方没有网页内的 AI 生成入口。它的 AI 路径是「本地文件工作区 + 你自带的 agent（Claude Code / Cursor）+ `primo push`」，要求使用者有终端。

本模块补齐这一段：**把 AI 编排搬到浏览器侧**，产物仍是 Primo 认的 workspace 格式，最后由 `primo push` 上线。

```
浏览器对话 ──► Web IM 服务 (Node) ──► 站点 JSON
                                        ├──► 实时预览 (HTML)
                                        └──► Primo 工作区 (zip) ──► primo push ──► 上线
```

分层原则：**Web IM 只负责「生成」，不负责「发布」**。发布复用 Primo CLI，避免重复实现它的 Svelte 编译与静态产物管理。

---

## 快速开始

```bash
cd webim
node server.mjs
```

打开 http://127.0.0.1:8790

无需任何依赖（Node ≥ 20，零 npm 包）。

### 接入真实模型

未配置密钥时进入**离线演示模式**：用本地规则生成器产出同结构的站点，方便先看链路。

配置后即真实 AI 生成（任何 OpenAI 兼容端点）：

```bash
export WEBIM_LLM_API_KEY=sk-xxx
export WEBIM_LLM_BASE_URL=https://api.deepseek.com/v1   # 默认
export WEBIM_LLM_MODEL=deepseek-chat                    # 默认
node server.mjs
```

或复制 `.env.example` 后按需注入。

---

## 从生成到上线

```bash
# 1. 在网页里对话生成，点「导出 Primo 工作区」得到 primo-workspace.zip
# 2. 解压并校验
unzip primo-workspace.zip -d sites/my-site
primo validate -d sites/my-site

# 3. 推送到 Primo 实例并发布
primo push https://your-primo.example.com --publish
```

导出产物已通过 `primo validate`（0 error）与 `primo build`（可编译出静态站点）。

---

## 嵌入 Primo 后台

在 Primo 站点的 Head HTML 或后台模板中加入一行：

```html
<script src="http://127.0.0.1:8790/widget.js" defer></script>
```

右下角会出现「AI 建站」浮窗。可通过 `window.WEBIM_BASE` 指定服务地址。

---

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | 对话界面 |
| GET | `/health` | 健康检查，返回当前模式（llm / demo） |
| POST | `/api/chat` | 对话，SSE 流式返回 `start` / `tool` / `site` / `text` / `error` / `done` |
| GET | `/api/site` | 当前站点 JSON + 结构摘要 |
| GET | `/preview` | 渲染后的完整 HTML（预览用） |
| GET | `/api/export.html` | 单文件 HTML 下载（自包含，可直接托管） |
| GET | `/api/export.zip` | Primo 工作区 zip |
| GET | `/api/workspace` | 工作区文件列表（JSON，便于调试） |
| POST | `/api/upload` | 上传素材，返回 `/uploads/<file>` 可访问地址 |
| POST | `/api/reset` | 重置站点 |

---

## 目录结构

```
webim/
├── server.mjs            # HTTP 服务 + SSE + 上传
├── lib/
│   ├── blocks.mjs        # 块定义：字段 / Svelte 组件 / HTML 渲染（单一事实源）
│   ├── site.mjs          # 站点模型、字段裁剪、主题预设
│   ├── llm.mjs           # OpenAI 兼容工具调用循环
│   ├── demo.mjs          # 离线生成器（无密钥时）
│   ├── render.mjs        # 站点 → 独立 HTML
│   ├── workspace.mjs     # 站点 → Primo 工作区文件
│   └── zip.mjs           # 零依赖 ZIP 打包
├── public/
│   ├── index.html        # 对话界面
│   └── widget.js         # 可嵌入后台的浮窗
└── data/                 # 站点状态与上传素材（不入库）
```

---

## 块的扩展方式

`lib/blocks.mjs` 是单一事实源。新增一个块只改一处，三件事自动生效：

1. 给 LLM 的字段目录（工具 schema 与 system prompt）
2. 浏览器预览的 HTML 渲染
3. 导出 Primo 工作区的 `config.yaml` / `fields.yaml` / `content.yaml` / `component.svelte`

当前内置 8 个块：navbar、hero、features、gallery、text、cta、contact、footer。

---

## 设计约束（刻意的取舍）

| 决定 | 原因 |
|---|---|
| AI 只产出字段值，不产出 Svelte 代码 | 代码生成不可校验、易碎；字段值可 schema 校验、可重试 |
| 未知字段一律丢弃（`coerceBlock`） | LLM 幻觉不会污染产物 |
| 不做流式 token，改为「每步一个事件」 | 工具调用的增量 JSON 拼装易错；分步事件对用户更可读 |
| 不内嵌发布能力 | 发布是 Primo CLI 的职责，重复实现会分叉 |
| 主题变量写进 `site/head.svelte` | 块组件使用 `var(--primary)`，不定义则线上无色 |

---

## 已验证

- 对话 → 8 个块逐步生成，SSE 事件顺序正确
- 导出工作区：`primo validate` → **All validations passed**
- 导出工作区：`primo build` → 成功编译 1 个页面 + 7 个 symbol bundle
- 单文件 HTML 导出：自包含、无运行时依赖

未验证（需真实环境）：真实模型下的生成质量、与 Primo 实例的 `primo push` 联调。
