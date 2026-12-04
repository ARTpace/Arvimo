# 测试基线（2026-12-04）

本文是改动安全网的基准账本：记录这套测试在本机的真实状态。之后的改动**不要求全绿**（当前环境做不到），只要求**不新增失败**。

## 运行条件

| 项 | 值 |
| --- | --- |
| 分支 / 提交 | `baseline/20261204` · `d947439`（迁移前快照） |
| Node | v22.23.2 |
| 平台 | Windows |
| 命令 | 在 `apps/assetvault` 下：`node --test --test-reporter=tap test/library*.test.js` |
| 原始日志 | `artifacts/logs/test-baseline-20261204.log`（946 KB，已被 `.gitignore` 忽略，仅本机保留） |

## 结果汇总

- 测试文件 **375** 个，用例 **2254** 个
- 通过 **2157**，失败 **95**（通过率 95.7%）
- 失败分布在 **55** 个文件；其中 93 例能定位到具体文件，2 例为文件级失败

## 失败原因分类

| 原因 | 例数 | 判断 | 处理建议 |
| --- | --- | --- | --- |
| `MutationObserver is not defined` | 9 | 测试环境债：linkedom 没有该 API，模块初始化时直接用了全局 | 加 shim 或改成注入，单独一次提交 |
| `spawnSync openssl ENOENT` | 4 | 本机没装 openssl，TLS 夹具相关 | 机器问题，不是代码问题 |
| `cardGroups` / `$` / `libraryGridCache` / `listPager` is not defined | 8 | 测试依赖宿主页面注入的全局对象 | 改显式 import 或注入 |
| `Test timeout` / `启动超时` | 4 | 启动、端口类；可能是本机端口占用或阈值过紧 | 先重跑确认是否偶发 |
| 其余断言失败 | 70 | 业务断言或契约过时，未逐个判定 | 碰到哪个修哪个，不在迁移前批量清理 |

## 判据（每轮都按这个执行）

1. 改动涉及的模块，其测试文件必须全部通过；
2. 下文清单里的失败可以留着，**清单外新增任何一个失败，视为本次改动有问题**；
3. 修既有失败要单独提交，并同步更新本文的计数与清单；
4. 每轮改完把新日志放 `artifacts/logs/`，用一条命令对比总数：

```
Select-String -Path artifacts/logs/<新日志> '^# (tests|pass|fail)'
```

## 失败文件清单（≥2 例）

| 文件 | 失败数 |
| --- | --- |
| library-search-island.test.js | 9 |
| library-proxy-security.test.js | 5 |
| library-xhs-personal.test.js | 3 |
| library-category-order.test.js | 3 |
| library-card-scope.test.js | 3 |
| library-xhs-video.test.js | 3 |
| library-xhs-note-collection.test.js | 3 |
| library-search-clear-and-author.test.js | 2 |
| library-thumb-cache.test.js | 2 |
| library-grid-stability.test.js | 2 |
| library-preview-sidebar.test.js | 2 |
| library-picture-interaction.test.js | 2 |
| library-loading.test.js | 2 |
| library-listen-port.test.js | 2 |
| library-layout-slim.test.js | 2 |
| library-route-performance.test.js | 2 |
| library-format-registry.test.js | 2 |
| library-interaction-motion.test.js | 2 |
| library-accounts.test.js | 2 |
| library-ai-breakdown-button.test.js | 2 |
| library-discovery-followups.test.js | 2 |
| library-downloads.test.js | 2 |
| library-board-contract.test.js | 2 |

## 失败文件清单（1 例）

library-ai-hunt-extensions、library-artwork-preview、library-browser-login-queue、library-content-kind-tabs、library-data-dir、library-display-preference、library-download-enqueue、library-favorite-targets、library-feed-cache、library-filter-dock、library-first-paint、library-flickr、library-format-query、library-gallery-interaction、library-history-manual-only、library-image-live-card、library-import-eagle、library-import-preflight-api、library-lan-authorization、library-mode-tab-label-width、library-personal-content-api、library-picture-performance、library-picture-search-submit、library-preview-marmoset-controls、library-preview-stage、library-progress、library-release-package、library-remote-thumb-fallback、library-startup、library-storage-db、library-unified-settings、library-video-search（均为 `.test.js`）。

## 使用方式

- 全量复跑：见上表命令，约 5 分钟。
- 单点验证：`node --test test/<文件名>`，只跑改动相关的那一个。
- 对比结论只看两件事：**你改的模块是否全绿**、**总数是否仍是 2254 / 2157 / 95**（用例数变化需说明原因）。

## 已知与近期改动无关的既有问题

- 搜索岛 `library-search-island.test.js` 的 9 例在 HEAD 版本上同样失败（缺 `MutationObserver`、`Element.animate`），与进度槽位并排的改动无关，属测试环境债。
