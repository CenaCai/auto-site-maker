# In-Editor Agent — 编辑器内的 AI 助手

把 AI 直接缝进 Primo 的可视化编辑器：用户在画布上能改的字段，助手也能改；助手改完的东西，用户还能接着手动改。**同一份数据，不是两个产品。**

`webim/` 是上一版"独立页面"的原型，已被本方案取代，保留作为生成器与工作区导出工具。

---

## 为什么不用独立页

| | 独立页（webim） | 编辑器内（本方案） |
|---|---|---|
| 数据 | 自建站点 JSON，导出成工作区 | 直接写 `page_sections` / `page_section_entries` |
| 用户在哪儿 | 跳到另一个页面 | 就在当前站点里对话 |
| 手动编辑 | 互不相干 | 与 AI 编辑共用同一批记录 |
| 上线 | 需 `primo push` | 编辑器原有的 Publish 直接生效 |

独立页的问题不是"不好用"，而是**它没有在改这个站点**——这正是你指出的那点。

---

## 架构

```
Primo 编辑器 (Svelte)
  └─ AgentDrawer.svelte        ← 右下角浮钮 + 抽屉
        │ POST /api/primo/agent/chat  (SSE, 带 PocketBase token)
        ▼
internal/agent.go (Go)
  ├─ 鉴权：e.Auth + site_role_assignments
  ├─ 读结构：pages → page_sections → site_symbol_fields → page_section_entries
  │          复用 buildSectionContent 还原成字段值
  ├─ 调模型：OpenAI 兼容（默认 DeepSeek），带 5 个工具
  └─ 写结构：复用 importPageSectionContentField（Primo 自己的导入器）
```

### 关键设计：写入不另起炉灶

字段值在 Primo 里是**扁平记录**：一个 repeater 的每一项、每个子字段各占一行 `page_section_entries`，用 `parent` / `index` 串起来。自己拼这套写入逻辑几乎必错。

所以后端直接调用 Primo 导入模块里的 `importPageSectionContentField`——CLI 导入走的就是它，是对的。Agent 只负责把"想改成什么"表达成 content map。

### 关键设计：补丁而非覆盖

`set_section_content` 传入的 content 会先与**当前内容合并**再整体重写。这样模型只说"把标题改短"时，不会连带清空该区块的图片和列表。

---

## 工具集

| 工具 | 作用 |
|---|---|
| `list_blocks` | 列出站点可用区块及字段，建页前必须先看 |
| `create_page` | 新建页面：页面记录 + 按顺序创建区块 + 写入内容 |
| `list_structure` | 读取当前站点页面与区块（含字段值），改动后用于确认 |
| `set_section_content` | 改某个区块的字段（部分字段，自动合并） |
| `add_section` | 在页面中插入区块 |
| `remove_section` | 删除区块 |
| `finish` | 结束并给总结 |

### 意图路由

system prompt 里区分两类意图，避免"随口一说就重建整站"：

- **建页**：「做一个落地页 / 加一页」→ 先 `list_blocks`，再 `create_page` 一次成型
- **改页**：「标题改短 / 加个区块」→ 只动提到的部分
- **意图不清** → 先追问一句

建页成功后后端推送 `page_created` 事件，抽屉里会出现「打开新页面 →」，用户不用回站点列表找。

刻意**没有**做：整站重写、跨站操作、主题/代码修改。这些风险高且不是"改素材控件"的诉求。

---

## 配置

```bash
PRIMO_AGENT_API_KEY=sk-...            # 必填，缺省时接口返回 503
PRIMO_AGENT_BASE_URL=https://api.deepseek.com/v1   # 可选
PRIMO_AGENT_MODEL=deepseek-chat                     # 可选
```

也接受 `DEEPSEEK_API_KEY` 作为回退。

---

## 构建与运行

本机无法编译（Smart App Control 拦截未签名的 Go 工具链；Docker 守护进程未起；WSL 被沙箱拉黑）。三条可用路径：

**A. 本机 Docker（推荐）**

```bash
cd auto-site-maker
docker build -t primo-agent .
docker run -d -p 8080:8080 -v primo-data:/app/pb_data \
  -e PRIMO_AGENT_API_KEY=sk-... \
  primo-agent
```

**B. GitHub Actions（无需本地工具链）**

仓库已带 `.github/workflows/build-image.yml`，push 到 `main` 后自动构建并推送到
`ghcr.io/cenacai/auto-site-maker:latest`：

```bash
docker run -d -p 8080:8080 -v primo-data:/app/pb_data \
  -e PRIMO_AGENT_API_KEY=sk-... \
  ghcr.io/cenacai/auto-site-maker:latest
```

**C. 有 Go 的机器**

```bash
npm ci && npx svelte-kit sync
npx vite --config common.config.js build
npx vite --config app.config.js build
go build -o primo .
./primo serve --http=127.0.0.1:8080
```

首次访问创建管理员账号 → 建站点 → 进编辑器 → 右下角「✦」。

---

## 状态

已在真实实例上完成端到端验证（Windows 构建，DeepSeek `deepseek-chat`，本地站点含 1 个 hero 区块）：

| 场景 | 结果 |
|---|---|
| `set_section_content` 改标题 | ✅ `我们的服务很好，欢迎咨询` → `把服务做扎实` |
| 部分字段更新不清空其他字段 | ✅ 同区块 `body` 保持原文不变 |
| `add_section` 新增 hero | ✅ 落库为 index=1 的第二个区块，内容正确写入 |
| `list_structure` / structure 事件 | ✅ 返回完整页面与字段值 |
| 无 token 调用 | ✅ 401 `需要登录` |
| 前端构建 | ✅ `vite build` 通过，抽屉已打包 |

过程中修掉的两个真实缺陷：

1. `required: null` —— 工具 schema 的空 `required` 被序列化成 `null`，DeepSeek 直接 400 拒绝整个请求。改为：无必填项时整个字段省略。
2. 块匹配用 `name` —— 稳定标识其实是 `folder`，已改为 `recordFolder()` 匹配并回退到 `name`。

仍未验证：抽屉在浏览器里的实际渲染与交互（需要人工打开编辑器中确认），以及生产环境 realtime 推送下的自动刷新。
