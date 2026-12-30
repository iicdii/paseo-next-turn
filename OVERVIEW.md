## What it does

Next Turn predicts and suggests one editable follow-up prompt right after an agent finishes a reply, matching your language, conversation context, and tone. On Desktop and Web it shows the suggestion directly inside the empty message box, and on iOS, Android, or long sentences that would clip, it shows a compact wrapping card at the bottom of the chat.

Press `Tab` in an empty focused message box on Desktop and Web, press `Mod+Alt+Enter`, or tap the card to drop the sentence into your draft so you can send it as-is or edit it first. Next Turn never sends messages automatically and never overwrites text you have already typed.

## How it works

Next Turn follows the provider and model from your current Paseo chat, running automatic suggestions on supported providers by default while letting you switch any provider to free sentence extraction only in Settings to save tokens.

- **1. Free extraction (first pass on all providers and zero-token mode):** checks the final paragraph of the reply and turns a clear single-step offer in English, Korean, Japanese, or Simplified Chinese into a draft at zero token cost, preserving Korean and Japanese polite or casual speech. Either-or questions, open-ended questions, plain status updates, and other languages produce no free extraction.
- **2. Open chat (Codex and local OpenCode, on by default):** reuses the live conversation and its prompt cache to suggest a follow-up quickly without interrupting the session. External-server OpenCode setups, Claude Code, and Antigravity do not use this mode, and Antigravity stays on free extraction only.
- **3. Separate request (Claude Code and default Codex, on by default):** sends one stateless request over a recent excerpt (up to 4,000 characters) only when free extraction found nothing and the open chat cannot be reused. Built-in tools, MCP servers, user and project hooks, notifications, and session history files are turned off.

Visible chats show free extraction suggestions, while AI suggestions run only on the single focused chat with an empty input and no queued messages. If a reply finishes while you are on another tab, or when you focus an already-completed chat tab, "Suggest when I return to a chat" (on by default) creates one suggestion without spending tokens on unviewed tabs. Starting to type cancels pending work right away, and repeated timeouts pause automatic requests temporarily. When multiple devices watch the same chat, at most one suggestion is generated per turn and accepting, dismissing, or rewinding clears it everywhere.

Desktop and Web support both the original message box and the Tiptap editor in Paseo 0.23. On clients without a browser editor, use the card instead of Tab. Shared chats require access to the conversation, and only daemon managers can view diagnostics. Profiles with separate credentials skip independent requests. Codex can still reuse an eligible open session.

## Languages

- The plugin UI and manifest support all nine Paseo app languages: English (`en`), Korean (`ko`), Japanese (`ja`), Simplified Chinese (`zh-CN`), Spanish (`es`), French (`fr`), Brazilian Portuguese (`pt-BR`), Russian (`ru`), and Arabic (`ar`).
- Free sentence extraction supports English (`en`), Korean (`ko`), Japanese (`ja`), and Simplified Chinese (`zh-CN`). AI suggestions default to `auto`, matching your pinned language in Settings, your latest message, or the reply language without a second translation call.

## Data and privacy

- Next Turn uses no external proxy servers and asks for no separate API keys. It uses your active Paseo provider configuration and falls back to free extraction whenever a setup is unclear, never switching to another provider, account, or model.
- Open-chat suggestions keep context inside the running session, while separate requests cap excerpts at 4,000 characters and exclude tool outputs, thinking blocks, and binary attachments. Separate requests are skipped completely if API keys, passwords, private keys, tokens, or credentialed URLs are detected, and every stage blocks leaked secrets and catastrophic destructive shell payloads.
- Suggestions stay only in daemon memory for the current turn and are never written to chat history or permanent agent metadata. Recent skip records show only timestamps, provider identifiers, reason labels, stage names, and latency in milliseconds, never environment variables or conversation text.

## Requirements and limits

- Paseo 0.21.5 or later is required on both the daemon and the app.
- Automatic mode is on by default, so reusing an open chat (Codex and local OpenCode) or sending a separate request (Claude Code and default Codex) may use tokens on your current provider account. To use zero extra tokens, switch any provider to free sentence extraction only or turn off individual switches in Settings.
- Reusing an open chat is skipped automatically if another plugin already wraps the launch, OpenCode uses an external server, or a standalone Node runtime is unavailable. Separate requests disable user and project hooks and tools, though organization CLI policies still apply and launch settings from other plugins do not apply.
- Default shortcuts are `Mod+Alt+Enter` to insert, `Mod+Alt+Backspace` to dismiss, and `Mod+Alt+/` to request a draft, all available in the Command Center.
- On Desktop and Web, suggestions appear inside the empty message box when the full sentence fits without clipping, and fall back to the bottom card otherwise. "Insert suggestions with Tab" is on by default for your current computer and browser only, never intercepts `Escape`, and yields automatically when modifier keys are held, during IME composition, or when popovers, modals, autocomplete menus, selected text, attachments, or fullscreen input are active. On iOS and Android, tap the bottom card to insert a suggestion.
- UI translations other than English and Korean have not yet been reviewed by native speakers.
