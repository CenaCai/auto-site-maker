# NOTICE — 上游归属与本仓库新增内容

## 上游项目

本仓库的 `primocms/primo` 全部源码来自：

- 仓库：https://github.com/primocms/primo
- 同步基线：`b7538843acdfa645f47f63a395637d453b1c6d69`（2026-11-08，Merge PR #1377）
- 协议：MIT（见 `LICENSE`）

上游版权归 Primo 及其贡献者所有。本仓库对上游代码**未做任何修改**，以便未来与上游保持可对比、可合并。

## 本仓库新增

| 路径 | 说明 |
|---|---|
| `webim/` | 浏览器内 AI 对话建站模块（新增，非上游代码） |

`webim/` 是独立进程，通过 HTTP 与 Primo 协作，不改动 Primo 的 Go 后端与 Svelte 前端。这样上游升级时不会产生冲突。

## 上游同步说明

本仓库以**快照**方式引入上游（未携带 4,577 条上游提交历史）。原因：当前网络链路拉取完整 blob 成本过高。

如需获得完整 fork 历史，二选一：

1. **推荐**：在 GitHub 网页上 Fork `primocms/primo`，再把 `webim/` 目录复制过去；
2. 本地补全历史：

```bash
git remote add upstream git@github.com:primocms/primo.git
git fetch upstream main --unshallow   # 首次会拉取全部历史与文件，耗时较长
git merge --allow-unrelated-histories upstream/main
```

后续跟随上游更新：

```bash
git fetch upstream main
git merge upstream/main    # webim/ 为独立目录，不会与上游冲突
```
