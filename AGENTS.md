# AGENTS.md

## Overview

`paseo-next-turn` is a public Paseo plugin (plugin ID `next-turn`, minimum Paseo `>=0.21.5`, current version `v0.1.5`). Right after an assistant turn completes, it suggests one concise, editable follow-up draft matching the conversation context and the user's language and tone.

- Displays suggestions inline via the empty composer (`textarea` `placeholder` or Tiptap `aria-placeholder`) on Desktop and Web (hiding the footer card while inline), falls back to a cross-platform compact wrapping card above turn status via `addChatFooterItem` on iOS, Android, and clipped or ambiguous Desktop/Web layouts, and inserts text into an empty composer draft (`insertText`) without ever auto-sending.
- Defaults every provider profile to automatic suggestions (`mode: "auto"`, `bridge: true`, `helper: true`): tries zero-cost `en`/`ko`/`ja`/`zh-CN` local extraction first (`Tier 1`, `extract-only`, `300 ms`), then runs an official `agent.open.before` (`PluginLaunchWrap`) in-session bridge (`Tier 2`, `6,500 ms` on Spike-verified Codex and local OpenCode v2) or an isolated single-turn helper fallback (`Tier 3`, `12,000 ms` on Claude Code and default Codex; Antigravity remains `Tier 1` only), while letting users switch any profile to `extract-only` to save tokens.
- Registers official modifier shortcuts (`Mod+Alt+Enter` accept, `Mod+Alt+Backspace` dismiss, `Mod+Alt+/` request) and a per-device, guarded `Tab`-only accept keyboard layer (`deviceSettings.tab`, on by default per computer/browser and not synced across devices; `Escape` is never intercepted and always left to Paseo) on Desktop and Web while an empty composer is focused.
- Keep runtime `dependencies` empty in `package.json` so users install cleanly without an npm shrinkwrap lockfile.

## Commands

Use `pnpm` for all local development:

```bash
pnpm install
pnpm typecheck
pnpm test
```

Local installation into a running Paseo daemon:

```bash
paseo plugin install "$PWD"   # first time
paseo plugin reload next-turn
```

## Directory Layout

- `.github/workflows/`: CI (`ci.yml`) and tag-verified npm OIDC Trusted Publishing workflow (`release.yml`).
- `assets/`: finalized plugin icons (`assets/icon.png`, `assets/icon.svg`, `assets/glyph.svg`) and localized product screenshots (`assets/screenshot-composer-{en,ko,ja,zh-CN}.png`, `assets/screenshot-settings-{en,ko,ja,zh-CN}.png`).
- `docs/`: architecture specification, ADRs (`ADR-001`..`ADR-005`, with `ADR-003` superseded by `ADR-005`), and CIRs (`CIR-001`..`CIR-008`) (see [docs/README.md](docs/README.md)).
- `index.client.tsx`: client runtime entry. Guards `client.addChatFooterItem`, registers the mobile/fallback footer card, visible-tab pill beacon (`addComposerPillItem`), settings screen, actions (`accept`, `dismiss`, `request`), keybindings (`Mod+Alt+Enter`, `Mod+Alt+Backspace`, `Mod+Alt+/`), Command Center items, translations, and the Desktop/Web inline `placeholder` and `Tab` layer.
- `index.server.ts`: daemon subprocess entry. Registers settings, `agent.open.before` (`PluginLaunchWrap` for `in-session-bridge`), `agent.turn.before`, `agent.turn.after`, and `agent.close.after` hooks, standalone Node probe, local bridge IPC server, RPC handlers (`suggestion.accept`, `suggestion.dismiss`, `suggestion.request`, `suggestion.release`, `suggestion.presence`, `suggestion.diagnostics`), and the lease-free `suggestion.watch` (`{ agentId, viewerId?, seq?, leaseMs?, clientVersion? }`) interest subscription.
- `shared/`: runtime-neutral Zod contracts (`contracts.ts`, including `SkipReason` for backwards-compatible watch streams and extended `DiagnosticReason` for localized diagnostics), Tier 3 fallback 4,000-code-point context selector with pre-truncation high-confidence secret skip and low-confidence masking (`context.ts`), Tier 1 `extract-only` (`en`/`ko`/`ja`/`zh-CN`) parser (`extract.ts`), and Codex-level draft quality, Korean/Japanese politeness detection, secret, and catastrophic shell payload filters (`filter.ts`).
- `client/`: client-only visibility/focus tracking and 3-minute activity lease renewed by user activity, turn completion, and manual requests with monotonic `seq` and causal `focusSeq` confirmation (`visibility.ts`, `store.ts`), per-host `WeakMap` suggestion store (`store.ts`) for inline ownership state, async `Tab` claim re-verification, and `addAction` `run(context)` handlers, `launchWrap`-aware provider option resolver (`provider-options.ts`), mobile/fallback footer card (`footer-card.tsx`, without `Tab` badges), settings UI (`settings.tsx`), icon definitions (`icons.ts` verified against `assets/glyph.svg`), and i18n (`i18n.ts`, `i18n-resources.ts`).
- `client/dom/host.ts`: browser DOM module holding all observed Paseo host `data-testid` selectors, 15-second throttled user activity detection, guarded textarea and Tiptap hint binding and restoration (`PlaceholderBinding` + `MutationObserver`), `Tab`-only acceptance guards (never intercepting `Escape`), and the single versioned `globalThis` DOM/keyboard coordinator (`COORDINATOR_VERSION = 5`) for Desktop and Web.
- `server/`: daemon-only route/config resolver (`route.ts` via `paseo.config.get()` and `paseo.providers.snapshot()`, allowing standard platform-verified executable paths including Windows `.exe`/`.cmd` for `claude` and `codex` in `canHelp`), interest coordinator (`coordinator.ts` with lease-free `watch`, monotonic `seq`/`focusSeq`/explicit `expired` focus confirmation, free Tier 1 evaluation on unfocused tabs, focus-triggered one-time inference on returned or pre-existing completed tabs via `onSwitch: true` without an elapsed-time cutoff, `1.5s` disconnect grace timer, live timeline rewind invalidation, multi-device deduplication, and pre-spawn circuit breaker), and 4-fold guarded session ledger recovery (`ledger.ts`).
- `server/bridge/`: transparent passthrough `agent.open.before` `PluginLaunchWrap` bridge script generator (`cli.ts`) and daemon local IPC channel + standalone Node runtime verifier (`ipc.ts`) reusing live harness sessions on Codex (`thread/sample`) and local OpenCode v2 (`POST /api/session/:sessionID/generate`).
- `server/adapters/`: common prediction adapter interface (`types.ts`, designed for zero-downtime swap to future Paseo/ACP host-native suggestion APIs), Tier 1 `en`/`ko`/`ja`/`zh-CN` local extractor (`extract-only.ts`), Tier 2 in-session launch-wrap bridge (`in-session-bridge.ts`), and Tier 3 isolated helper runners (`helper.ts`, `claude-helper.ts`, `codex-helper.ts`).
- `test/`: 12 `node --test` suites covering runtime boundaries, contracts, bridge multiplexing/reload, context hygiene, coordinator lifecycle, helper isolation, host DOM `placeholder`/`Tab` guards, icons, i18n, and ledger recovery (`*.test.ts`).

## Runtime Boundaries and Hard Constraints

- **`shared/` isolation**: modules under `shared/` may import only `@getpaseo/plugin` root exports, `zod`, and other `shared/` modules. Never import React, React Native, Node APIs, `@getpaseo/plugin/client`, or `@getpaseo/plugin/server` (including type-only and transitive imports).
- **No DOM lib in `tsconfig.json`**: do not add `"DOM"` to `compilerOptions.lib` and do not add `/// <reference lib="dom" />`. Client code also runs on React Native (iOS/Android). Guard every browser-only path with `isWeb()` from `client/dom/host.ts`.
- **Lowercase SDK identifiers**: RPC and subscription names share one namespace and must match `/^[a-z][a-z0-9._-]*$/` (`suggestion.accept`, `suggestion.dismiss`, `suggestion.request`, `suggestion.release`, `suggestion.presence`, `suggestion.diagnostics`, `suggestion.watch`). Action IDs passed to `addAction` (`accept`, `dismiss`, `request`) are automatically namespaced by Paseo; never use camelCase uppercase characters in RPC names or prepend the plugin ID (`next-turn`) to action IDs.
- **Official config route resolution**: resolve custom provider `extends` chains, `command`, `env`, and `launchWrap` capability exclusively via `paseo.config.get()` and `paseo.providers.snapshot()`. Never read `~/.paseo/config.json` directly from disk, exclude custom external-server OpenCode configs where `wrap` cannot apply, fail closed to `extract-only` when route or model identity is ambiguous, and never include config `env` values or raw conversation text in logs, diagnostics, or subscription payloads.
- **In-session bridge safety invariants**:
  1. **Fail-open primary stream protection**: never close or break the main Paseo-to-harness stdio pipe when the plugin reloads, local IPC disconnects, or a bridge parser encounters an error; immediately keep pure transparent passthrough running so the live agent session is 100% protected, skip `wrap` cleanly when a verified standalone Node binary is unavailable (Paseo strips `ELECTRON_RUN_AS_NODE`) or the target binary cannot be resolved, and launch Windows `.cmd`/`.bat` shims safely via verbatim-escaped `cmd.exe /d /s /c` with `NoDefaultCurrentDirectoryInExePath=1` and `windowsHide: true` (also supporting Microsoft Store Codex Desktop binaries).
  2. **Conflict-free `wrap` coexistence**: Paseo permits one `wrap` per agent launch, so `agent.open.before` must always check `if (request.wrap || request.background || request.purpose === "history") return;` first and respect per-provider `bridge` on/off settings.
  3. **Zero-downtime host-native migration**: keep all Tier 2 bridge logic behind the common adapter boundary (`server/adapters/types.ts`) so `launchWrap` can be retired immediately once Paseo core or ACP exposes an official host-native suggestion API.
- **Single selector contract**: keep all Paseo host DOM selectors exclusively in `client/dom/host.ts`. Do not scatter host selectors across other modules.
- **No React internals traversal or direct `.value` mutation**: never traverse `__reactFiber$` or `__reactProps$` on host DOM nodes and never mutate `textarea.value` directly (always insert drafts via official `composer.insertText`). Map split panes to `agentId` strictly through observed host `data-testid` attributes in `client/dom/host.ts` (verifying a unique visible `workspace-pane-*`, selected agent tab, composer track, single `message-input-root`, and editable empty `textarea[data-composer-input]` or `[data-prompt-editor]` intersecting the visible viewport and clipping ancestors), and degrade cleanly to the `addChatFooterItem` fallback card and modifier shortcuts whenever a selector match is ambiguous or the suggestion clips.
- **Guarded Desktop/Web composer `placeholder` binding**: `client/dom/host.ts` may temporarily replace `placeholder` or `aria-placeholder` only on Desktop and Web when the current agent's editable empty textarea or Tiptap editor is unambiguously identified, under per-node ownership (`PlaceholderBinding`), exact original attribute recording (`null`, `""`, or string) with `MutationObserver` tracking, and immediate restoration on user input (`beforeinput`, `input`, IME `compositionstart`), tab/pane switch, clipping, host contention, unmount, or plugin reload, hiding the `addChatFooterItem` card only while inline display succeeds and falling back to the card on iOS/Android or any match/clip failure. Never intercept `Escape` (all `Escape` presses belong to Paseo; dismissal uses `Mod+Alt+Backspace`, Command Center, or the fallback card button), and keep React internals access and direct `.value` mutation strictly forbidden.
- **No permanent timeline or metadata pollution**: never store transient suggestions in `timeline.append` or `agent.setMetadata`, and never spawn Paseo background helper agents that create permanent agent records. Stream ephemeral suggestion snapshots exclusively through `defineSubscription` (`suggestion.watch`) in daemon memory.
- **Subprocess lifecycle**: always spawn and cancel daemon-managed helper CLI, Node verification, or cleanup commands via `spawnProcess` and `terminateProcess` from `@getpaseo/plugin/server` (never raw `node:child_process` `spawn`), and pass untrusted Tier 3 fallback conversation context via `stdin` rather than CLI `argv`.
- **Clean teardown**: restore any active native `placeholder` bindings and release all timers, event listeners, `MutationObserver` instances, `AbortController` instances, local bridge IPC listeners (while leaving live `server/bridge/` wrappers in fail-open passthrough), Tier 3 helper processes, and the `globalThis` multi-host coordinator on reload or shutdown. Clean any recorded session IDs from the daemon-data ledger only through the 4-fold safety guard (strict UUID format, ledger membership, non-overlap with all Paseo agent `sessionId`s across all pages, and single-match `--dry-run` pre-check), and never recursively delete user data directories directly.

## Paseo 0.23 compatibility (CIR-008)

- Develop with SDK 0.23.2 and guard newer fields for hosts back to 0.21.5. Use an absolute `server.dataDir` or the legacy fallback when absent. Never migrate existing files or start automatic ledger recovery.
- Require workspace write or daemon management for suggestions, management for diagnostics, and live agent access even for managers. Bind scoped viewers to account and origin session. Check packet order and optional `watchSeq` before modifying leases. Retain retired attempts across session close.
- Observe through the daemon or live watches only. Transfer ownership immediately and discard old generations. Recheck access before reads, per-viewer ready delivery, claims and paid dispatch. Require live focus for paid work and reject pending turns. Stop retries on denial.
- Keep route and settings eligibility in `shared/provider.ts`. Account-specific settings and environment overrides block independent helpers. Preserve image-only boundaries and infer tone from the latest text author's own messages.
- Use the primary editor only for inline display and Tab. Recheck explicit claims across the RPC, including stable scope and focus for unrecognized editors. Hide the Tab setting without a DOM.

## Prediction and compatibility (CIR-005, CIR-006)

- Codex requires IPC protocol 2. Observe native turns passively. Compare the last assistant message ID when available and require a match on resume. Never use a host turn ID for sampling. Keep protocol 1 OpenCode compatible.
- Carry one reservation and the original start time across Tier 2 and Tier 3. Only an unspent failure other than a stale turn permits fallback. Require at least 2,500 ms remaining.
- Keep draft validation at Codex autocomplete level: single-line, trimmed, no outer wrapping quotes or code fences, block leaked secrets (`sensitive`) and catastrophic destructive raw shell payloads (`catastrophicCommand`), and mirror the user's natural language, tone, and casual shorthand without auto-sending.
- Enforce 6–192 weighted units (CJK 2, other 1), at most 96 pure CJK or 160 other code points and 280 UTF-16 units. Downgrade incompatible ready events only for legacy `< v2` viewers, including replay.

## Translations

- UI copy lives in `client/i18n-resources.ts` across all 9 Paseo app languages: `en`, `ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`.
- Manifest metadata in `paseo-plugin.json` includes `translations` (`name` and `description`) for the 8 non-English canonical locales (`ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`).
- Whenever you add, rename, or change a UI text key or manifest string, update all 9 languages together and ensure `pnpm test` passes (including `defineTranslations` validation).

## Documentation

- Record architectural or design decisions as ADRs under `docs/adr/`, and record behavior-changing implementation work as CIRs under `docs/cir/`. See [docs/README.md](docs/README.md) for naming, templates, and guidelines.
- Always update [README.md](README.md), [README.ko.md](README.ko.md), [README.ja.md](README.ja.md), and [README.zh-CN.md](README.zh-CN.md) together so all four stay in sync.
- [OVERVIEW.md](OVERVIEW.md), [OVERVIEW.ko.md](OVERVIEW.ko.md), [OVERVIEW.ja.md](OVERVIEW.ja.md), and [OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md) are Paseo plugin registry listing pages. Keep all four synchronized sentence by sentence, never include `paseo plugin add`, `npm install`, or `npm i` anywhere in `OVERVIEW.md` or `OVERVIEW.*.md`, and leave out badges, changelogs, internal file paths, unverified CLI flags, and marketing language.

## Release

- Never run `npm publish` locally. Releases bump `version` in `package.json`, push a `vX.Y.Z` tag, and publish a GitHub Release so `.github/workflows/release.yml` verifies the tag, runs typecheck and tests, and publishes to npm via OIDC Trusted Publishing.

## Public Repository Rules

This is a public open-source repository. Never commit internal company information, personal names, local machine paths, tool-specific private artifact directories, private URLs, internal model codenames, or private session notes.
