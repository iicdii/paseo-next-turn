[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

# Next Turn for Paseo

[![npm](https://img.shields.io/npm/v/paseo-next-turn?label=npm&color=blue)](https://www.npmjs.com/package/paseo-next-turn)
[![paseo plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fplugins.paseo.sh%2Fplugins%2Fiicdii%2Fnext-turn.json&query=%24.artifact.version&prefix=v&label=paseo%20plugin&color=blue&cacheSeconds=3600)](https://paseo.sh/plugins/iicdii/next-turn)
[![ci](https://img.shields.io/github/actions/workflow/status/iicdii/paseo-next-turn/ci.yml?branch=main&label=ci)](https://github.com/iicdii/paseo-next-turn/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/paseo-next-turn?label=license&color=blue)](LICENSE)

A Paseo plugin that predicts and suggests the next prompt you might want to send. It follows your language, conversation context, and tone, using the model from your current chat session.

On Desktop and Web, suggestions appear directly inside the empty message box. On mobile (iOS and Android), or whenever a sentence is too long to fit in the input box, Next Turn shows a compact wrapping card above the turn status row. Press `Tab` or tap the card to drop the suggestion into your draft without ever sending it automatically.

![Next prompt suggestion inside the empty message box](assets/screenshot-composer-en.png)

![Next Turn plugin settings screen](assets/screenshot-settings-en.png)

## Core Principles

Next Turn is designed to avoid wasting your tokens.

- **Never auto-sends, only fills an empty input:** inserts text only when the prompt box is empty, and checks again right before inserting so anything you just started typing is never overwritten.
- **Free extraction first, AI only when needed:** automatic suggestions are on by default for supported providers. After each reply, Next Turn tries free local sentence extraction first, then reuses the open chat or sends a one-time request only if no clear sentence was found. To save tokens, switch any provider to "Free sentence extraction only" or turn individual switches off in Settings.
- **Keeps your current model and protects your live chat:** uses no separate API keys or external servers, following the provider and model from your active chat. If a setup is unclear, it falls back to free extraction instead of switching to another provider or model, and plugin reloads never interrupt a running conversation.
- **Leaves chat history clean:** suggestions stay in memory only while visible and are never saved to chat timelines or session files. One-time requests run with built-in tools, MCP servers, user and project hooks, and session history disabled (organization CLI policies still apply, and launch overrides from other plugins are not used).
- **Runs only on the chat you are looking at:** AI suggestions run only for the single focused chat with an empty input and no queued messages. If a reply finishes while you are on another tab, or when you focus an already-completed chat tab, "Suggest when I return to a chat" (on by default) creates one suggestion without spending tokens on unviewed tabs. Repeated timeouts pause automatic calls temporarily, and recent skip records never include conversation text or environment variables.

## How Suggestions Are Generated

| Stage | Supported Providers | How It Works |
| --- | --- | --- |
| **1. Free extraction** | First pass on every provider (sole mode for Antigravity and zero-token mode) | Pulls a clear next-step offer from the final paragraph of the reply with zero extra model calls (`en`, `ko`, `ja`, and `zh-CN`, preserving Korean and Japanese polite or casual speech). |
| **2. Open chat** | Codex, local OpenCode (on by default, toggleable per provider) | Reuses the live conversation and its prompt cache to suggest a follow-up quickly. Skipped automatically when OpenCode connects to an external server. |
| **3. Separate request** | Claude Code, default Codex (on by default, toggleable per provider) | When the open chat cannot be reused, sends a tool-free one-time request with a recent excerpt (up to 4,000 characters). Skipped automatically if API keys, passwords, or other secrets are detected. |

Every suggestion is checked for length and safety before it appears. Because Next Turn never auto-sends, everyday engineering follow-ups (deleting config lines, running tests or commands, committing, pushing, or restarting) are suggested naturally in your own tone, while leaked secrets (API keys, passwords, private keys, or tokens) and catastrophic destructive shell payloads (`rm -rf /`, disk format, or remote pipe-to-shell scripts) are blocked.

## Keys and Controls

| Surface | Action | Effect |
| --- | --- | --- |
| Desktop & Web (empty message box, per-device toggle on by default) | `Tab` | Insert the suggestion into the empty draft (typing clears the suggestion right away; `Escape` is never intercepted) |
| Desktop & Web (shortcut & Command Center) | `Mod+Alt+Enter` | Insert the current suggestion into the empty draft |
| Desktop & Web (shortcut & Command Center) | `Mod+Alt+Backspace` | Dismiss the current suggestion across connected devices |
| Desktop & Web (shortcut & Command Center) | `Mod+Alt+/` | Request a new suggestion draft right away |
| iOS, Android & bottom fallback card | Tap card / dismiss button | Insert the suggestion into the empty draft or dismiss it |

"Insert suggestions with Tab" applies only to your current computer and browser and does not sync across devices. Turning it off keeps inline suggestions and keyboard shortcuts active, and `Tab` yields automatically during IME composition or whenever autocomplete menus, popovers, modals, or attachments are open.

Desktop and Web support both the original message box and the Tiptap editor in Paseo 0.23. On clients without a browser editor, use the card instead of Tab. Shared chats require access to the conversation, and only daemon managers can view diagnostics. Profiles with separate credentials skip independent requests. Codex can still reuse an eligible open session.

## Supported Languages

The plugin UI and settings support all 9 Paseo app languages:

`en` · `ko` · `ja` · `zh-CN` · `es` · `fr` · `pt-BR` · `ru` · `ar`

- Free sentence extraction supports English (`en`), Korean (`ko`), Japanese (`ja`), and Simplified Chinese (`zh-CN`).
- AI suggestions automatically match the language and tone of the current conversation, or can be pinned to a specific language in Settings.

## Documentation

- Plugin overview: [OVERVIEW.md](OVERVIEW.md) · [OVERVIEW.ko.md](OVERVIEW.ko.md) · [OVERVIEW.ja.md](OVERVIEW.ja.md) · [OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md)
- Architecture specification: [docs/architecture.md](docs/architecture.md)
- Design decisions & change records (ADRs & CIRs): [docs/README.md](docs/README.md)
- Contributor & agent rules: [AGENTS.md](AGENTS.md)

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
paseo plugin install "$PWD"   # first time
paseo plugin reload next-turn
```

## License

[MIT](LICENSE)
