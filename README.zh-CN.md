[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

# Next Turn for Paseo

[![npm](https://img.shields.io/npm/v/paseo-next-turn?label=npm&color=blue)](https://www.npmjs.com/package/paseo-next-turn)
[![paseo plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fplugins.paseo.sh%2Fplugins%2Fiicdii%2Fnext-turn.json&query=%24.artifact.version&prefix=v&label=paseo%20plugin&color=blue&cacheSeconds=3600)](https://paseo.sh/plugins/iicdii/next-turn)
[![ci](https://img.shields.io/github/actions/workflow/status/iicdii/paseo-next-turn/ci.yml?branch=main&label=ci)](https://github.com/iicdii/paseo-next-turn/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/paseo-next-turn?label=license&color=blue)](LICENSE)

一个用于预测并建议下一条可能发送的提示词的 Paseo 插件。它会结合你的语言、对话上下文与语气生成建议，并直接沿用当前对话会话所选的模型。

在桌面端和网页端，建议会直接显示在空白消息输入框内。在移动端（iOS 和 Android）或句子较长超出输入框显示范围时，Next Turn 会在回合状态行上方展示支持自动换行的紧凑卡片。按下 `Tab` 或点击卡片即可将建议填入草稿，绝不会自动发送。

![空白消息输入框内显示的下一条提示词建议](assets/screenshot-composer-zh-CN.png)

![Next Turn 插件设置页面](assets/screenshot-settings-zh-CN.png)

## 核心原则

Next Turn 致力于避免浪费不必要的令牌。

- **绝不自动发送，仅填入空白输入框：** 只在输入框为空时填入文本，并在写入前再次检查输入框是否仍为空，确保不会覆盖你刚刚开始输入的内容。
- **优先免费提取，按需调用 AI：** 受支持的提供商默认开启自动建议。每次回复结束后，Next Turn 会先尝试本地免费句子提取，仅在未找到清晰建议句时才复用当前对话或发送一次性请求。想节省令牌时，可在设置中将任意提供商切换为“仅免费提取句子”或关闭对应开关。
- **沿用当前模型，保护运行中的会话：** 无需额外 API 密钥或外部服务器，直接沿用当前对话的提供商和模型配置。当配置不明确时自动回退至免费提取，绝不切换到其他提供商或模型；重载插件也不会中断正在进行的对话。
- **保持聊天记录整洁：** 建议内容仅在可见期间驻留于内存，绝不写入聊天时间线或会话文件。使用一次性请求时，会关闭内置工具、MCP 服务器、用户与项目钩子以及会话历史保存（CLI 自身的组织策略依然有效，其他插件的启动覆写不生效）。
- **仅作用于你正在查看的对话：** AI 建议仅在无排队消息且输入框为空的当前聚焦对话中运行。如果回复在你查看其他标签页时完成，或当你聚焦到已结束的对话标签页时，“返回对话时也提供建议”（默认开启）会只生成一次建议，不在未查看的标签页上消耗令牌。连续超时会暂时暂停自动调用，近期跳过记录也绝不包含对话原文或环境变量。

## 建议生成的三个阶段

| 阶段 | 支持的提供商 | 工作方式 |
| --- | --- | --- |
| **1. 免费提取** | 所有提供商的首轮尝试（Antigravity 专用与零令牌模式） | 不发起额外模型调用，直接从回复最后一段提取清晰的下一步建议并转为草稿（支持 `en`、`ko`、`ja`、`zh-CN`，并保留韩语和日语的敬语或日常口语语气）。 |
| **2. 当前对话** | Codex、本地 OpenCode（默认开启，可按提供商单独开关） | 直接复用正在运行的对话会话及其提示词缓存，快速生成后续建议。当 OpenCode 连接至外部服务器时自动跳过。 |
| **3. 单独请求** | Claude Code、默认 Codex（默认开启，可按提供商单独开关） | 无法复用当前对话时，截取最近对话摘录（最多 4,000 个字符）发送一次无工具的单次请求。检测到 API 密钥、密码或其他敏感信息时自动跳过。 |

每条建议在显示前都会经过长度与安全校验。由于 Next Turn 从不自动发送，删除配置行、运行测试或命令、提交与推送、重启服务等日常工程后续指令会按你的语气自然建议；同时会拦截敏感信息泄露（API 密钥、密码、私钥或令牌）以及破坏性原始 Shell 载荷（如 `rm -rf /`、磁盘格式化或远程管道脚本执行）。

## 快捷键与操作

| 平台与界面 | 操作 | 效果 |
| --- | --- | --- |
| 桌面端与网页端（空白输入框，按设备默认开启） | `Tab` | 将建议直接填入空白草稿（开始输入会立即清除建议，绝不拦截 `Escape`） |
| 桌面端与网页端（快捷键与 Command Center） | `Mod+Alt+Enter` | 将当前建议填入空白草稿 |
| 桌面端与网页端（快捷键与 Command Center） | `Mod+Alt+Backspace` | 在所有已连接设备上关闭当前建议 |
| 桌面端与网页端（快捷键与 Command Center） | `Mod+Alt+/` | 立即请求新的建议草稿 |
| iOS、Android 及底部回退卡片 | 点击卡片 / 关闭按钮 | 将建议填入空白草稿或关闭 |

“按 Tab 填入建议”设置仅适用于当前电脑和浏览器，不会跨设备同步。关闭后仍可保留输入框内联建议与快捷键；在输入法组字期间，或自动补全菜单、弹层、模态框、附件打开时，`Tab` 会自动让出给原生行为。

桌面版和网页版均支持原有输入框和 Paseo 0.23 的 Tiptap 编辑器。没有浏览器编辑器时，请使用卡片代替 Tab。共享聊天需要相应的会话访问权限，只有守护进程管理员可以查看诊断信息。使用独立凭据的配置不会发起单独请求。符合条件时，Codex 仍可复用已打开的会话。

## 支持语言

插件界面与设置支持 Paseo 应用的全部 9 种语言：

`en` · `ko` · `ja` · `zh-CN` · `es` · `fr` · `pt-BR` · `ru` · `ar`

- 免费句子提取支持英语（`en`）、韩语（`ko`）、日语（`ja`）和简体中文（`zh-CN`）。
- AI 建议默认自动匹配当前对话的语言和语气，也可以在设置中固定为指定语言。

## 文档导航

- 插件简介：[OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md) · [OVERVIEW.md](OVERVIEW.md) · [OVERVIEW.ko.md](OVERVIEW.ko.md) · [OVERVIEW.ja.md](OVERVIEW.ja.md)
- 架构规范：[docs/architecture.md](docs/architecture.md)
- 设计决策与变更记录（ADR 与 CIR）：[docs/README.md](docs/README.md)
- 贡献者与智能体规范：[AGENTS.md](AGENTS.md)

## 本地开发

```bash
pnpm install
pnpm typecheck
pnpm test
paseo plugin install "$PWD"   # 首次安装
paseo plugin reload next-turn
```

## 许可证

[MIT](LICENSE)
