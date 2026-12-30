# 문서 안내

`paseo-next-turn`의 설계, 결정, 변경 의도를 기록하는 문서 디렉터리다. 현재 공개 배포 버전은 `v0.1.5`이다.

## 문서 종류와 작성 기준

| 종류 | 위치 | 작성 시점 |
| --- | --- | --- |
| 아키텍처 | [`architecture.md`](architecture.md) | 현재 모듈 구성, 라우트 해석, 3-Tier 예측 어댑터(로컬 추출, 인-세션 `launchWrap` 브리지, 단발 격리 헬퍼), 구독과 RPC 스키마, 런타임 경계, Step 1 실측 결과의 정본을 확인할 때 읽고 구조가 바뀌면 갱신한다. |
| ADR (Architecture Decision Record) | `docs/adr/` | 아키텍처, 인-세션 브리지 및 하네스 격리 방식, 구독 프로토콜, DOM 경계, 다국어 정책처럼 대안을 비교해 방향을 정하는 결정을 내릴 때 작성한다. |
| CIR (Change Intent Record) | `docs/cir/` | 사용자나 시스템 관점의 동작이 추가되거나 바뀌는 변경을 구현할 때 의도, 기대 동작, 제약 사항, 결정 요약을 남긴다. |

## 번호와 파일명 규칙

- 템플릿은 000번을 사용한다.
  - ADR 템플릿: [`adr/ADR-000-template.md`](adr/ADR-000-template.md)
  - CIR 템플릿: [`cir/CIR-000-template.md`](cir/CIR-000-template.md)
- 새 문서는 세 자리 일련번호와 영문 케밥 케이스 슬러그를 붙여 만든다.
  - 예: `docs/adr/ADR-005-short-title.md`, `docs/cir/CIR-002-short-title.md`
- 기존 결정을 바꿀 때는 기존 ADR을 삭제하지 않고 상태를 `대체됨 (ADR-NNN으로 대체)`로 표시한 뒤 새 ADR을 추가한다.
- 공개 저장소이므로 모든 문서에 사내 정보, 개인 실명, 로컬 머신 절대 경로, 도구 고유 임시 경로, 비공개 링크, 내부 세션 메모를 넣지 않는다. 작성자는 역할(예: `유지보수자`)로 적고 관련 링크는 GitHub 이슈나 PR, 저장소 내 문서를 사용한다.

## 아키텍처

- [아키텍처 사양서](architecture.md)

## ADR 목록

| 번호 | 제목 | 상태 | 날짜 |
| --- | --- | --- | --- |
| [ADR-001](adr/ADR-001-three-tier-harness-prediction-adapters.md) | 인-세션 `launchWrap` 브리지 기반 3-Tier 예측 어댑터와 업스트림 무중단 전환 전략 | 승인됨 | 2026-12-18 |
| [ADR-002](adr/ADR-002-ephemeral-subscription-and-interest-dedup.md) | 비영구 관심 구독 스트림과 가시성·포커스 분리 및 취소 제어 | 승인됨 | 2026-12-18 |
| [ADR-003](adr/ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md) | `addChatFooterItem` 기본 표면과 격리된 Desktop/Web 비침습 `Tab` 레이어 | 대체됨 (ADR-005로 대체) | 2026-12-18 |
| [ADR-004](adr/ADR-004-nine-locale-i18n-and-language-policy.md) | Paseo 9개 언어 지원과 대화 기반 결정론적 제안 언어 정책 | 승인됨 | 2026-12-18 |
| [ADR-005](adr/ADR-005-native-composer-placeholder-and-tab-only-desktop-ux.md) | Desktop/Web 네이티브 컴포저 `placeholder` 기본 표시와 `Tab` 전용 수락 및 카드 폴백 | 승인됨 | 2026-12-19 |

## CIR 목록

| 번호 | 제목 | 날짜 |
| --- | --- | --- |
| [CIR-001](cir/CIR-001-initial-implementation-and-spike-findings.md) | v0.1.0 초기 런타임 구현 및 Step 1 하네스 실측 반영 | 2026-12-18 |
| [CIR-002](cir/CIR-002-suggestion-lifecycle.md) | 제안 기동과 수락 및 취소 처리 | 2026-12-18 |
| [CIR-003](cir/CIR-003-native-placeholder-and-tab-acceptance-fixes.md) | Desktop/Web 네이티브 `placeholder` 전환과 `Tab` 수락 매칭·경합 보강 | 2026-12-19 |
| [CIR-004](cir/CIR-004-tier3-path-focus-ordering-and-diagnostic-clarity.md) | 격리 헬퍼 절대 경로 허용, 인과 순번 포커스 확인, 다국어 진단 세분화 및 추출·안전 필터 보강 | 2026-12-21 |
| [CIR-005](cir/CIR-005-codex-native-turn-bridge-and-safety-lane-architecture.md) | 네이티브 턴 대조, 미실행 시 단일 헬퍼 폴백, 9개 언어 안전 필터와 구독 호환 | 2026-12-22 |
| [CIR-006](cir/CIR-006-codex-level-draft-autocomplete-windows-bridge-and-history-focus.md) | Codex 수준 초안 자동완성 필터, Windows `.cmd`·Microsoft Store 브리지 호환성 및 기존 완료 탭 포커스 제안 | 2026-12-22 |
| [CIR-007](cir/CIR-007-japanese-and-chinese-tier1-free-extraction.md) | Tier 1 무과금 로컬 추출의 일본어·중국어 간체 확장 및 어조 보존 | 2026-12-24 |
| [CIR-008](cir/CIR-008-paseo-023-composer-security-and-multi-account-compatibility.md) | Paseo 0.23 입력창, 구독 권한 및 다중 계정 호환성 | 2026-12-30 |
