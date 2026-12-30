[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

# Next Turn for Paseo

[![npm](https://img.shields.io/npm/v/paseo-next-turn?label=npm&color=blue)](https://www.npmjs.com/package/paseo-next-turn)
[![paseo plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fplugins.paseo.sh%2Fplugins%2Fiicdii%2Fnext-turn.json&query=%24.artifact.version&prefix=v&label=paseo%20plugin&color=blue&cacheSeconds=3600)](https://paseo.sh/plugins/iicdii/next-turn)
[![ci](https://img.shields.io/github/actions/workflow/status/iicdii/paseo-next-turn/ci.yml?branch=main&label=ci)](https://github.com/iicdii/paseo-next-turn/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/paseo-next-turn?label=license&color=blue)](LICENSE)

사용자가 다음에 보낼 만한 프롬프트를 예상해서 제안해 주는 Paseo 플러그인입니다. 사용자의 언어, 대화 맥락, 말투를 고려해서 제안하며, 대화 세션의 모델을 그대로 사용하도록 설계했습니다.

데스크톱과 웹에서는 비어 있는 메시지 입력창 안에 제안 문장을 바로 보여 줍니다. 모바일(iOS, Android)이나 문장이 길어 입력창에서 잘릴 때는 채팅 하단에 줄바꿈 카드로 보여 주며, `Tab` 키를 누르거나 카드를 누르면 자동 전송 없이 편집 가능한 초안으로 들어갑니다.

![입력창에 표시된 다음 프롬프트 제안](assets/screenshot-composer-ko.png)

![플러그인 설정 화면](assets/screenshot-settings-ko.png)

## 핵심 안전 원칙

Next Turn은 여러분의 불필요한 토큰이 낭비되지 않게 설계했습니다.

- **자동 전송 금지, 빈 입력창에만 초안 넣기:** 프롬프트 창이 비어 있을 때만 넣고, 제안을 채우기 직전에도 입력창이 비어 있는지 다시 확인해 새로 입력한 프롬프트를 덮어쓰지 않습니다.
- **무료 추출 먼저, AI 사용은 필요할 때만:** 지원 공급자 프로필의 기본값은 자동 제안입니다. 매 턴 무료 문장 추출을 먼저 시도한 뒤, 적절한 문장이 없을 때만 열린 대화에서 바로 제안하거나 일회성 요청을 보냅니다. 토큰을 아끼려면 설정 화면에서 공급자마다 '무료 문장 추출만'으로 바꾸거나 각 스위치를 끌 수 있습니다.
- **쓰던 모델 그대로, 진행 중인 대화는 안전하게:** 별도 API 키나 외부 서버를 쓰지 않고 지금 대화 중인 공급자와 모델 설정을 그대로 따릅니다. 설정이 불분명하면 다른 공급자나 모델로 넘어가지 않고 무료 추출만 실행하며, 플러그인을 다시 불러오거나 연결이 잠시 끊겨도 본래 대화 세션은 끊기지 않습니다.
- **대화 기록은 깨끗하게 유지:** 제안 문장은 화면에만 잠시 머물고 채팅 기록이나 세션 파일에 남지 않습니다. 일회성 요청으로 제안을 만들 때도 도구 실행, MCP 서버, 사용자·프로젝트 훅, 기록 저장을 모두 끕니다(단, CLI 자체의 조직 정책은 유지되며 다른 플러그인의 실행 설정은 적용되지 않습니다).
- **보고 있는 대화에서만 동작:** AI 제안은 대기 중인 메시지가 없는 현재 포커스된 빈 입력창에서만 실행합니다. 다른 탭에서 작업이 끝났거나 이미 끝나 있던 대화 탭의 빈 입력창에 포커스할 때는 '돌아온 대화도 제안 만들기'(기본 켜짐) 설정에 따라 한 번만 제안을 만들며, 보지 않는 탭에서 혼자 토큰을 쓰지 않습니다. 응답 지연이 반복되면 자동 요청을 잠시 멈추고, 최근 건너뛴 기록에도 대화 원문이나 환경변수는 남기지 않습니다.

## 제안 생성 3단계

| 단계 | 대상 공급자 | 동작 방식 |
| --- | --- | --- |
| **1. 무료 추출** | 모든 공급자 1차 시도 (Antigravity 전용, 토큰 절약 모드) | 추가 모델 호출 없이 답변 마지막 문단에서 다음 행동 제안을 바로 뽑아 초안으로 바꿉니다(`ko`, `en`, `ja`, `zh-CN` 지원, 한국어와 일본어 존댓말·반말 유지). |
| **2. 열린 대화** | Codex, 로컬 OpenCode (기본 켜짐, 공급자별 스위치 제공) | 이미 열려 있는 대화 세션과 프롬프트 캐시를 그대로 이어받아 빠르게 다음 프롬프트를 제안합니다. 외부 서버에 연결된 OpenCode에서는 건너뜁니다. |
| **3. 별도 요청** | Claude Code, 기본 Codex (기본 켜짐, 공급자별 스위치 제공) | 열린 대화를 재사용할 수 없을 때 최근 대화 발췌문(최대 4,000자)으로 도구 없는 일회성 요청을 보냅니다. 대화에 API 키나 비밀번호 같은 민감한 정보가 보이면 요청을 건너뜁니다. |

모든 단계의 제안은 길이와 안전 기준을 통과해야만 표시됩니다. Next Turn은 메시지를 자동 전송하지 않으므로 설정 줄 삭제, 테스트·명령 실행, 커밋·푸시, 재시작 같은 일상 개발 후속 지시는 사용자의 말투 그대로 자연스럽게 제안하되, API 키·비밀번호·개인키·토큰 같은 민감 정보 유출과 시스템 파괴형 원시 셸 페이로드(`rm -rf /`, 디스크 포맷, 원격 스크립트 파이프 실행 등)는 차단합니다.

## 사용 방법과 단축키

| 환경 | 조작 | 동작 |
| --- | --- | --- |
| 데스크톱, 웹 (빈 입력창, 기기별 설정 기본 켜짐) | `Tab` | 제안 문장을 빈 입력창 초안에 바로 채우기 (직접 입력하면 제안이 즉시 사라지며 `Escape` 키는 가로채지 않음) |
| 데스크톱, 웹 (단축키 및 Command Center) | `Mod+Alt+Enter` | 현재 제안을 빈 입력창에 채우기 |
| 데스크톱, 웹 (단축키 및 Command Center) | `Mod+Alt+Backspace` | 연결된 모든 기기에서 현재 제안 닫기 |
| 데스크톱, 웹 (단축키 및 Command Center) | `Mod+Alt+/` | 지금 바로 제안 초안 다시 요청하기 |
| 모바일(iOS, Android) 및 하단 폴백 카드 | 카드 탭 / 닫기 버튼 | 제안 문장을 빈 입력창에 채우거나 닫기 |

'Tab 키로 제안 바로 채우기' 설정은 지금 쓰는 컴퓨터와 브라우저에만 적용되며 다른 기기에는 동기화되지 않습니다. 꺼 두어도 입력창 제안 표시와 단축키는 그대로 쓸 수 있고, 한글 입력 조합 중이거나 자동완성·팝업·첨부 파일이 열려 있을 때는 `Tab`이 원래 동작으로 양보합니다.

Desktop과 Web은 기존 입력창과 Paseo 0.23의 Tiptap 편집기를 모두 지원합니다. 브라우저 편집기가 없는 환경에서는 Tab 대신 카드를 사용하세요. 공유 채팅에서는 해당 대화에 접근할 수 있어야 하며 진단은 데몬 관리자만 볼 수 있습니다. 별도 인증 정보를 쓰는 프로필은 독립 요청을 보내지 않습니다. Codex는 조건이 맞으면 열린 세션을 그대로 사용할 수 있습니다.

## 9개 언어 지원

플러그인 화면과 설정은 Paseo 앱의 9개 언어를 모두 지원합니다.

`en` · `ko` · `ja` · `zh-CN` · `es` · `fr` · `pt-BR` · `ru` · `ar`

- 무료 문장 추출은 한국어(`ko`), 영어(`en`), 일본어(`ja`), 중국어 간체(`zh-CN`)를 지원합니다.
- AI 제안 언어는 기본적으로 현재 대화의 언어와 말투를 그대로 따르며, 설정에서 원하는 언어로 고정할 수도 있습니다.

## 문서 안내

- 플러그인 요약 안내: [OVERVIEW.ko.md](OVERVIEW.ko.md) · [OVERVIEW.md](OVERVIEW.md) · [OVERVIEW.ja.md](OVERVIEW.ja.md) · [OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md)
- 상세 아키텍처 사양: [docs/architecture.md](docs/architecture.md)
- 설계 결정 및 변경 기록(ADR, CIR): [docs/README.md](docs/README.md)
- 기여 및 개발 규칙: [AGENTS.md](AGENTS.md)

## 개발

```bash
pnpm install
pnpm typecheck
pnpm test
paseo plugin install "$PWD"   # 최초 설치
paseo plugin reload next-turn
```

## 라이선스

[MIT](LICENSE)
