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
| `list_structure` | 读取当前站点页面与区块（含字段值），改动后用于确认 |
| `set_section_content` | 改某个区块的字段（部分字段，自动合并） |
| `add_section` | 在页面中插入区块 |
| `remove_section` | 删除区块 |
| `finish` | 结束并给总结 |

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

已验证：

- 前端含 `AgentDrawer` 后 `vite build` 通过（Svelte 5 编译 + 类型解析）。
- Go 侧所有被调用的内部函数签名逐一比对过源码（`contentFieldScopes`、`importPageSectionContentField`、`buildSectionContent`、`isSiteDeveloper` 等）。

**未验证（重要）**：`go build` 未能在本机执行，因此 Go 代码没有经过编译器检验。首次 CI 构建可能暴露少量编译错误——这是当前唯一未闭环的环节。
