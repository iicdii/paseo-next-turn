# ADR-004: Paseo 9개 언어 지원과 대화 기반 결정론적 제안 언어 정책

## 상태

승인됨

- 날짜: 2026-12-18
- 정한 사람: 유지보수자
- 관련: [ADR-001](ADR-001-three-tier-harness-prediction-adapters.md), [ADR-002](ADR-002-ephemeral-subscription-and-interest-dedup.md), [ADR-003](ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md), [CIR-001](../cir/CIR-001-initial-implementation-and-spike-findings.md), [CIR-007](../cir/CIR-007-japanese-and-chinese-tier1-free-extraction.md), [아키텍처 사양서](../architecture.md)

## 맥락

Paseo 앱(`0.21.5+`)은 영어(`en`), 한국어(`ko`), 일본어(`ja`), 중국어 간체(`zh-CN`), 스페인어(`es`), 프랑스어(`fr`), 브라질 포르투갈어(`pt-BR`), 러시아어(`ru`), 아랍어(`ar`)의 9개 앱 언어를 제공하며, 플러그인 레지스트리는 다국어 매니페스트 `translations`와 `OVERVIEW*.md` 페이지를 지원한다.

UI 번역과 제안 문장 생성 언어 사이에는 다음 기술적 제약이 있다.

- 데몬의 `suggestion.watch` 구독은 에이전트 단위로 상태를 공유하므로 서버가 특정 기기의 앱 UI 로케일에 맞춰 문장을 생성하면 한국어 UI 데스크톱과 영어 UI 모바일이 같은 대화를 동시에 볼 때 "턴당 1회 생성" 원칙과 모순된다.
- 규칙 기반인 Tier 1(`extract-only`)에서 검증되지 않은 다국어 어미 변환이나 반말 고정 변환을 시도하면 존댓말 사용자의 어조가 깨지거나 타 언어에서 비문이 만들어진다. 또한 단일 문자 수 기준은 한국어·일본어·중국어의 짧은 자연문과 영어·러시아어의 긴 문장을 동시에 담아내지 못한다.
- 플러그인 UI 컴포넌트는 웹 CSS가 아니라 React Native 스타일 객체 위에서 렌더링되므로 아랍어(`ar`) RTL과 다국어 제안 텍스트의 양방향 정렬을 React Native 레이아웃 규칙으로 처리해야 한다.

### 선택지

#### A. 영어 고정 UI 또는 기기별 앱 UI 로케일에 맞춘 제안 생성

- 장점: 번역 리소스가 단순하거나 언어 판별 로직이 줄어든다.
- 단점: 비영어권 앱 UI와 어색하게 섞이고, 기기별 앱 로케일에 의존하면 다중 기기 단일 추론([ADR-002](ADR-002-ephemeral-subscription-and-interest-dedup.md))과 충돌하며 영어 UI에서 한국어로 대화하는 사용자의 맥락을 깨뜨린다.

#### B. 1차 생성 후 대상 언어로 2차 번역 LLM 호출 수행

- 장점: 생성과 번역을 분리할 수 있다.
- 단점: 지연과 토큰 비용이 두 배로 늘어 `2,500 ms` 자동 마감을 초과한다.

#### C. UI·매니페스트·고위험 필터 9개 언어 지원 + 앱 로케일을 배제한 대화 기반 결정론적 언어 판별 + Tier 1 `ko`/`en` 정밀 한정

- 장점: 모든 기기에서 동일한 결정론적 제안 언어가 보장되고, 2차 번역 호출 없이 사용자의 실제 대화 언어와 한국어 존댓말·반말 어조를 따르며, 검증되지 않은 언어의 깨진 규칙 추출을 방지한다.
- 단점: UI 키 변경 시 9개 언어 리소스와 매니페스트를 함께 관리해야 하고, 문자 체계별 코드 포인트 길이 기준과 9개 언어 고위험 어휘 목록을 갖춰야 한다.

## 결정

선택지 C를 채택한다. 다국어 리소스, 길이·안전 필터, 문서 동기화 규칙의 정본은 [`docs/architecture.md`](../architecture.md) 5절과 [`AGENTS.md`](../../AGENTS.md)에 둔다.

- **런타임 UI·매니페스트 9개 언어 및 React Native RTL 스타일:** `client/i18n-resources.ts`(`defineTranslations`)와 `paseo-plugin.json` `translations`에 9개 언어를 수록하고 단위 테스트(`test/i18n.test.ts`)로 키 완전성과 공급자 안내 문구를 검증한다. 컴포넌트 레이아웃은 `paddingStart`, `paddingEnd`, `marginStart`, `marginEnd` 논리 스타일을 사용하고, 제안 텍스트에는 `writingDirection: "auto"`를 적용해 앱 UI 언어와 제안 문장 언어가 달라도 양방향 정렬이 유지되게 한다.
- **앱 UI 로케일 폴백 제거 및 결정론적 생성 언어 순서:** 제안 생성 언어는 데몬에서 ① 설정 고정 언어 → ② 현재 대화의 가장 최근 사용자 자연어 발화(코드 펜스·인용·로그 제외)의 언어와 어조 → ③ 마지막 에이전트 답변의 자연어 언어 → ④ 무표시(`NONE`) 순으로 결정하며, 기기별 앱 UI 로케일은 사용하지 않는다. 번역용 2차 LLM 호출도 하지 않는다.
- **Tier 1(`extract-only`) `v0.1.0` 언어 한정과 어조 보존 (이후 [CIR-007](../cir/CIR-007-japanese-and-chinese-tier1-free-extraction.md)에서 `ja`·`zh-CN` 확장):** `v0.1.0`의 Tier 1은 한국어(`ko`, 존댓말·반말 종결 어미 구분 보존)와 영어(`en`)만 변환하고 나머지 언어에서는 무표시로 두었으며, 이후 문법적 무결성이 검증된 일본어(`ja`, 정중체·반말 구분 보존)와 중국어 간체(`zh-CN`)까지 4개 언어로 확장했다. 동사 굴절·접속법 변화가 필요한 5개 언어(`es`, `fr`, `pt-BR`, `ru`, `ar`)는 계속 무표시로 두어 Tier 2·Tier 3 AI 제안이 처리한다.
- **문자 체계별 코드 포인트 길이 및 9개 언어 안전 필터:** 길이는 유니코드 코드 포인트(`Array.from(text).length`) 기준으로 한글·CJK 주체 문장 `6~80자`, 기타 문자 체계 `12~140자`를 강제 상·하한으로 적용하며, 9개 언어 고위험 행동 승인 어휘와 명령어, 경로, URL, 따옴표로 감싼 자격증명 할당, 무의미 맞장구를 모두 차단한다.
- **공개 문서 문장 단위 동기화:** [`README.md`](../../README.md)와 [`README.ko.md`](../../README.ko.md)를 동기화하고, 레지스트리 상세 페이지인 [`OVERVIEW.md`](../../OVERVIEW.md), [`OVERVIEW.ko.md`](../../OVERVIEW.ko.md), [`OVERVIEW.ja.md`](../../OVERVIEW.ja.md), [`OVERVIEW.zh-CN.md`](../../OVERVIEW.zh-CN.md) 4종은 내부 파일 경로나 CLI 플래그, 금지 설치 명령어 없이 문장 단위로 동일하게 유지한다.

## 결과

- 좋아지는 점: 다중 기기 로케일 모순이 사라지고, 문자 체계별 길이 오탐과 한국어 존댓말·반말 불일치 없이 9개 언어 UI와 안전한 제안을 일관되게 제공한다.
- 감수하는 점: `v0.1.0`에서 한국어와 영어 외 언어 대화는 Tier 1 제안이 표시되지 않으며, 영어와 한국어 외 7개 언어 UI 번역은 원어민 감수 전임을 `OVERVIEW*.md`에 명시한다.
- 이어서 할 일: 향후 규칙 정확도가 검증된 언어에 한해 Tier 1 추출 패턴 확장을 검토하고 비영어·비한국어 UI 번역의 원어민 감수를 진행한다.
