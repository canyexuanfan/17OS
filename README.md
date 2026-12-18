# 十七°OS (17° OS)

> **面向专业化 Agent 的模块化操作系统，自由组合专属于你的专业 Agent 工作台。**  
> **The Modular OS for Specialized Agents. Build a workspace tailored to your own specialized agents.**

[![License](https://img.shields.io/badge/License-Apache--2.0-0f766a.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D22.16.0-339933.svg)](package.json)
[![Contract](https://img.shields.io/badge/Plugin_Contract-v1-172624.svg)](plugins/sdk/contribution-contract.mjs)

---

## 简介 · Overview

**十七°OS (`17° OS`)** 是一个极简、高隔离、按需装配的模块化桌面宿主内核。

- **纯粹的极简核心（Pure Minimal Kernel）**：核心宿主仅负责窗口壳层、安全沙箱边界、五个标准挂载槽（左栏、顶栏标签、主区分栏、右栏、底栏）、权限授予与原子撤权、外观令牌投射以及版本升级/回滚事务。**不在内核内置任何业务插件或市场前端**（首屏全部 Renderer JS `< 40 KiB` gzip）。
- **一切皆独立签名插件（Everything as a Signed Plugin）**：包括插件市场与皮肤市场（`shiqi.marketplace`）、主题皮肤、专业领域 Agent 与工作区面板，均以独立的 Ed25519 数字签名包（`.s17plugin`）按需安装、沙箱化装载、热切换或一键卸载退回纯核心。
- **内置多源镜像容灾（Multi-Mirror Catalog & Package Failover）**：官方目录源（`plugins/marketplace/source.json` 与 `skin-source.json`）原生支持配置多个国内外 HTTPS 镜像地址（`catalogUrls` 与 `packageBaseUrls`，如 GitHub Releases + 官方网站源）。单线路波动或超时时自动无缝故障切换，且所有镜像载荷均强制通过同一把内置 Ed25519 公钥、SHA-256 摘要及防重放序列水位校验。
- **零权限皮肤契约（Zero-Permission Skin Contract v1）**：主题皮肤仅交付受验证的 7 槽色彩令牌，不运行任何脚本、不申请系统权限，强制通过 7 组 WCAG 2.1 AA（`>= 4.5:1`）对比度校验，支持运行中实时热切换、热升级与失联自动恢复默认暖白基线。

---

## 仓库目录结构 · Repository Layout

```text
17OS/
├── host/                       # 极简桌面宿主（Electron Main / Preload / 轻量 Renderer Shell）
│   └── renderer/               # 起始台、自适应滚动侧栏、多区域分栏 Dock、命令面板与核心设置
├── native/                     # 原生 Windows 启动器与原子安装/回滚事务组件（Rust / C#）
├── packaging/                  # Windows 安装向导与品牌图标资源
├── plugins/
│   ├── sdk/                    # 核心协议与验签层（Core Protocol & Verification Layer: 打包、Ed25519 签名、v1 贡献点与皮肤契约）
│   └── marketplace/            # 官方/第三方目录验签器与多源镜像下载器（独立市场 UI 与官方插件通过签名包分发）
├── tools/                      # 工作区脚本、Windows/POSIX 打包与在线目录校验工具
└── test/                       # 宿主契约、多源镜像容灾、皮肤对比度、首屏体积预算与回滚测试套件
```

> **关于 `plugins/sdk/` 的说明**：当前随核心仓库开源的 `plugins/sdk/` 是宿主与打包器共用的**底层协议与验签内核层**（涵盖 `.s17plugin` 确定性归档、Ed25519 签名验签、`s17.desktop.contribution/1` 声明式挂载协商与 `S17SKN01` 皮肤规范）。面向复杂第三方业务插件的独立高级运行时 npm SDK 将在后续版本单独发布。

---

## 快速开始 · Quick Start

### 环境要求 · Prerequisites

- **Node.js** `>= 22.16.0`
- **操作系统**：Windows 10 / 11 x64（开发模式亦可在 macOS / Linux 下运行宿主与契约测试）

### 安装与启动 · Install & Run

```bash
# 1. 安装依赖
npm install

# 2. 启动十七°OS 极简核心
npm start

# 3. 运行契约与回归测试套件
npm test
```

在 Windows PowerShell 下也可以使用受管工作区脚本（自动将临时文件与构建缓存收敛到项目 `.workspace/` 目录内）：

```powershell
.\tools\workspace.ps1 install
.\tools\workspace.ps1 start
.\tools\workspace.ps1 test
```

启动极简核心后，前往 **「设置 → 关于和更新」** 点击 **「安装插件市场」**，即可从官方签名源下载并启用独立的插件市场与皮肤市场（`shiqi.marketplace`）。

---

## 多源镜像配置 · Multi-Mirror Source Configuration

`plugins/marketplace/source.json` 与 `plugins/marketplace/skin-source.json` 支持同时内置多个国内外 HTTPS 镜像地址，兼顾不同网络环境下的可用性：

```json
{
  "catalogUrl": "https://github.com/canyexuanfan/17OS/releases/download/market-catalog/catalog.json",
  "catalogUrls": [
    "https://github.com/canyexuanfan/17OS/releases/download/market-catalog/catalog.json",
    "https://raw.githubusercontent.com/canyexuanfan/17OS/market/catalog.json"
  ],
  "packageBaseUrls": [
    "https://github.com/canyexuanfan/17OS/releases/download/{tag}/"
  ],
  "catalogKeys": {
    "17os-market-202612": "Q/H3gSRJzj0QscAhJQO7xlDCi2t3ht4IzbOk0xwA9Pw="
  },
  "trustedPublishers": [
    "canyexuanfan/17OS"
  ]
}
```

后续自建官网或 CDN 镜像时，只需将官网的 `catalog.json` 地址与包目录前缀追加至 `catalogUrls` / `packageBaseUrls` 即可实现零代码多源自动回退。

---

## 官方插件与开源许可 · Official Plugins & License

- **极简宿主内核（开源）**：本仓库包含的桌面宿主核心、原生启动与事务安装器、以及底层协议与验签内核层采用 [Apache License 2.0](LICENSE) 开源许可。
- **官方插件与扩展（闭源分发）**：官方出品的所有业务插件（含插件市场 UI、对话与会话、Agent 接入管理中心、全模态模型中心、凭据保险箱、基础运行环境、Git 版本管理、资源与任务诊断等）均为**闭源（Proprietary）专有软件**，仅以 Ed25519 数字签名的 `.s17plugin` 安装包形式分发给用户使用，不在公开仓库提供源代码。
- **接入规范**：第三方插件与主题皮肤接入规范请以官方网站公开文档及 `plugins/sdk/` 协议定义为准。
- **第三方开源许可与致谢**：桌面运行时（Electron / Chromium / Node.js / NSIS）、官方插件内集成的第三方开源组件（如 xterm.js、@lobehub/icons）以及社区开源项目致谢详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
