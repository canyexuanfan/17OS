# 第三方开源许可与致谢 · Third-Party Notices & Acknowledgements

本文件列出了 **十七°OS (`17° OS`)** 桌面客户端安装包、官方签名插件以及设计演进过程中所使用或致谢的第三方开源组件与社区项目。

This document lists the third-party open-source components bundled with **17° OS (`十七°OS`)** installers and official signed plugins, as well as open-source community projects acknowledged for design inspiration.

---

## 1. 桌面运行时与打包工具 · Desktop Runtime & Packaging

### Electron
- **Project**: https://github.com/electron/electron
- **License**: MIT License
- **Notice**: Copyright (c) Electron contributors / GitHub Inc. Complete runtime license notices are distributed alongside the application binary in `runtime/LICENSE`.

### Chromium
- **Project**: https://www.chromium.org/
- **License**: BSD 3-Clause License (and component licenses)
- **Notice**: Copyright The Chromium Authors. Complete third-party notices for Chromium are distributed alongside the application binary in `runtime/LICENSES.chromium.html`.

### Node.js
- **Project**: https://github.com/nodejs/node
- **License**: MIT License
- **Notice**: Copyright OpenJS Foundation and Node.js contributors.

### NSIS (Nullsoft Scriptable Install System)
- **Project**: https://nsis.sourceforge.io/
- **License**: zlib/libpng License
- **Usage**: Used to compile the Windows x64 installer wrapper (`packaging/windows/desktop-setup.nsi`).

---

## 2. 官方插件中集成的第三方开源组件 · Components Bundled in Official Plugins

### xterm.js (`@xterm/xterm`)
- **Project**: https://github.com/xtermjs/xterm.js
- **License**: MIT License
- **Usage**: Bundled inside the official `shiqi.terminal` plugin (`XTERM-LICENSE.txt` is also packaged directly inside the `.s17plugin` archive).
- **Copyright**:
  ```text
  Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
  Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
  Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)
  ```

### Lobe Icons (`@lobehub/icons`)
- **Project**: https://github.com/lobehub/lobe-icons
- **License**: MIT License
- **Usage**: Monochrome SVG brand glyph paths referenced in `shiqi.agent-hub` for displaying supported AI Agent identities.
- **Copyright**: Copyright (c) LobeHub.

---

## 3. 开源社区项目致谢 · Community Acknowledgements & Design References

**十七°OS** 的极简宿主内核与各官方插件均为独立架构与原生实现。在多 Agent 适配、会话管理、用量统计与工作区交互的设计演进过程中，我们参考并致谢以下优秀开源项目的设计思路：

- **DeepSeek Harness (`@deepseek-ai/dsh`)** — 会话路径后缀展示、本地日期分组与用量计费分级思路参考。
- **CodePilot** — 本地 Claude Code / Codex 历史会话目录结构解析与预览体验参考。
- **claudecodeui** — 多关键词搜索匹配与会话列表检索交互参考。
- **cc-switch** — 零 `innerHTML` 安全搜索高亮片段渲染思路参考。
- **Orca** — 按 Agent 实际能力过滤权限档位与安全降级交互参考。
- **Goose** — 本地多步任务队列与工具执行反馈体验参考。

---

## 4. MIT 许可全文 · Standard MIT License Text

适用于上述采用 MIT 许可的第三方组件（Applicable to MIT-licensed components listed above）：

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
