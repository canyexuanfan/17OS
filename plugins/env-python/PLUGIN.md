# Python 基础环境 (`shiqi.env.python`)

跨平台（Windows / macOS / Linux · x64 & arm64）自动探测、隔离垫片与免管理员受管部署的 **Python + `uv` 基础运行环境插件**，在「设置 → 运行环境」标签下与 `Node.js 环境`、`Git 基础环境` 无缝合并呈现。

## 核心特性

- **深度识别并过滤系统空壳假桩**：自动扫描系统 `PATH`、Windows `PythonCore` 与 `Uninstall` 注册表、`py -0p`、Anaconda / Miniconda / Miniforge、`pyenv`、Homebrew 及非系统盘目录；严格过滤 Windows `Microsoft\WindowsApps\python.exe` 微软商店空壳桩与未安装 CLT 时的 macOS `/usr/bin/python3` 弹窗桩。
- **免管理员多源静默补齐 `uv` 与便携版 CPython**：本机缺失 `uv` 或合格 Python（`>= 3.10`）时，自动优选国内高速镜像并回退官方源下载 SHA-256 锁定的官方 `uv` 独立归档，按需在插件数据目录内部署隔离便携版 CPython `3.12`。
- **100% 数据目录隔离**：所有 `UV_TOOL_DIR`、`UV_TOOL_BIN_DIR`、`UV_PYTHON_INSTALL_DIR`、`UV_CACHE_DIR`、`PIP_CACHE_DIR` 与 PyPI 国内镜像源配置均严格限定于十七°OS 插件数据目录内，不写 C 盘、不篡改操作系统全局环境变量。
- **跨插件能力导出（`service:runner`）**：导出 `python.describe`、`python.ensure`、`python.verify`、`python.runUvTool` 及标准后台任务协议 `tasks.v1.list` / `tasks.v1.cancel`，供 `Agent 接入与管理中心` 一键隔离安装 `Kimi Code CLI`、`Aider` 等 Python 生态 Agent，并由 `资源与任务` 插件统一观测与安全取消。
