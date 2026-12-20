# ADR-002: 비영구 관심 구독 스트림과 가시성·포커스 분리 및 취소 제어

## 상태

승인됨

- 날짜: 2026-12-18
- 정한 사람: 유지보수자
- 관련: [ADR-001](ADR-001-three-tier-harness-prediction-adapters.md), [ADR-003](ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md), [CIR-001](../cir/CIR-001-initial-implementation-and-spike-findings.md), [아키텍처 사양서](../architecture.md)

## 맥락

다음 턴 제안은 직전 답변이 끝난 직후 사용자가 입력을 시작하기 전까지만 유효한 일시적(ephemeral) 상태다. 한 데몬에 Desktop, Web, 모바일 기기가 동시에 접속해 같은 대화를 볼 수 있고, 분할 Pane에 여러 에이전트가 함께 열려 있거나 사용자가 화면을 켜 둔 채 자리를 비울 수도 있다.

Paseo `0.21.5+` SDK 계약과 `0.21.6` 런타임 동작을 검증해 다음 제약 조건을 확인했다.

- `timeline.append`나 `agent.setMetadata`에 임시 제안을 쓰면 영구 대화 이력과 메타데이터가 오염된다.
- RPC와 구독 이름은 소문자 규칙(`/^[a-z][a-z0-9._-]*$/`)을 따르고 이름 공간을 공유한다.
- 화면에 없는 워크스페이스도 레이아웃의 `activeTabId` 상태를 그대로 유지하므로 레이아웃 값만 보면 오탐 과금이 발생할 수 있다. 반면 `addComposerPillItem`은 화면에 보이는 에이전트 탭마다 `workspaceId`, `agentId`와 함께 마운트되고, `useComposers({ focused: true })`는 현재 활성 워크스페이스의 포커스된 단일 컴포저만 가리킨다.
- 구독 연결은 사용자 이탈뿐 아니라 일시적인 네트워크 끊김이나 플러그인 리로드에도 종료되며, 재연결 시 과거 이벤트가 자동 재생되지 않는다. 또한 메시지 대기열(`queue.held` 또는 `queue.items`)이나 권한 대기(`pendingPermissions`)가 있을 때 추론을 실행하거나, 마감 초과가 반복될 때 계속 호출하면 버려지는 과금이 발생한다.

### 선택지

#### A. `timeline.append` 또는 `agent.setMetadata`를 통한 영구 상태 공유

- 장점: 별도 인메모리 코디네이터 없이 모든 기기에 동기화된다.
- 단점: 일시적인 제안이 영구 대화 기록을 오염시키고 플러그인 제거 후에도 흔적이 남는다.

#### B. 클라이언트 마운트 시마다 단발 RPC로 개별 추론 요청

- 장점: 서버에 구독 스트림을 둘 필요가 없다.
- 단점: 다중 기기 중복 과금을 막거나 한 기기의 수락과 닫기를 다른 기기 화면에 즉시 반영하기 어렵고, 화면 밖 탭 마운트 오탐에 취약하다.

#### C. 소문자 `suggestion.watch` 인메모리 구독 + 가시성(Tier 1)과 포커스(Tier 2, Tier 3) 분리 + 유령 과금 차단 코디네이터

- 장점: 영구 저장소를 건드리지 않으면서 보이는 탭 전체에는 무과금 Tier 1을 제공하고, 비용이 드는 Tier 2 및 Tier 3 추론은 최근 사용자 활동이 있는 포커스된 단일 대화로만 제한하며, 다중 기기 동기화와 일시 연결 끊김 복원, 실행 전 서킷 브레이커까지 일관되게 보장한다.
- 단점: 클라이언트에서 `client.subscribe` 조건부 연결과 `viewerId`별 활동 리스 보고를 관리하고, 서버에서 `epoch`, `turnSeq`, `1.5초` 연결 유예, 타임라인 되감기 관찰, 운영 한도 상태 기계를 유지해야 한다.

## 결정

선택지 C를 채택한다. 구독 스키마와 코디네이터 규칙의 정본은 [`docs/architecture.md`](../architecture.md) 3절에 둔다.

- **소문자 구독 및 RPC 계약:** 구독은 `suggestion.watch`(`{ agentId, viewerId? }`)로 두고, RPC는 `suggestion.accept`, `suggestion.dismiss`, `suggestion.request`, `suggestion.release`, `suggestion.presence`(`{ agentId, viewerId, focused, leaseMs }`), `suggestion.diagnostics`(최근 최대 10건의 `{ at, reason, tier?, latencyMs? }`, 환경변수와 대화 원문 `0`건)로 정의한다. 클라이언트는 가시성 조건이 참일 때만 `client.subscribe`로 연결한다.
- **스냅샷 즉시 푸시 및 실시간 무효화:** 구독 진입 직후 현재 스냅샷(없으면 `idle`)을 1회 푸시하고, `turnId`와 단조 순번 `turnSeq`로 턴당 최대 1회만 실행한다. 새 턴 시작(`agent.turn.before`)뿐 아니라 시청자가 연결된 동안 에이전트 및 타임라인 실시간 구독에서 `rewind`, `replacement`, `subscription_restored`, `error` 또는 공급자, 세션, 모델 변경이 감지되면 즉시 진행 중인 작업을 취소하고 `epoch`를 올려 `cleared`를 발행한다. `accept`와 `dismiss`는 `(agentId, epoch, suggestionId)`가 현재 `ready` 스냅샷과 일치할 때만 전이한다.
- **가시성(Visible)과 포커스(Focused) 분리 및 비동기 탭 복귀:** `addComposerPillItem` 비콘과 워크스페이스 레이아웃 및 `AppState === "active"`를 통과한 빈 입력창 탭에는 Tier 1(`extract-only`)을 표시하며, 플러그인 로드 전에 이미 끝나 있던 기존 대화 탭을 열 때도 무과금 Tier 1만 1회 자동 평가한다(과거 세션의 유료 AI 추론은 자동 실행하지 않으며 수동 요청 시에만 허용). 자동 Tier 2 및 Tier 3 모델 추론은 단일 포커스 컴포저이면서 `suggestion.presence`로 보고된 `3분`(`180,000 ms`) 활동 리스(사용자 활동 `15초` 스로틀, 턴 완료 직후 갱신, 수동 요청 직전 갱신으로 유지)가 살아 있는 시청자(`liveFocused`)가 있을 때만 시작한다. 다른 탭을 보는 동안 끝난 대화는 보지 않은 탭에서 호출하지 않고, `onSwitch`('돌아온 대화도 제안 만들기', 기본값 `true`, 경과 시간 제한 없음)가 켜져 있을 때 나중에 돌아와 포커스하면 아직 제안이 없는 완료 턴에 한해 딱 1회 생성한다(같은 턴 중복 호출 차단).
- **유령 과금 차단과 연결 유예 권한 분리:** 실행 전 `80 ms` 디바운스 뒤 `activeTurn`, `pendingPermissions`, `queue.list()`(`held` 및 `items`)를 확인한다. 타이핑 시작이나 명시적 이탈은 `suggestion.release` RPC로 즉시 취소하고, 단순 연결 종료는 `1.5초` 유예 타이머를 두어 진행 중인 작업만 유지한다(유예 중인 시청자는 신규 유료 추론을 승인하지 못한다). 호스트 동시 `2`개, 프로필 동시 `1`개(취소 시에도 어댑터 종료 시점까지 슬롯 유지), `10분`당 `12`회, 속도 제한 최소 `5분` 휴지, 연속 타임아웃 `3`회(또는 최근 `10`회 중 `4`회 이상) 시 `10분` 자동 호출 차단 서킷 브레이커를 적용한다.

## 결과

- 좋아지는 점: 영구 대화록 오염이 `0`건으로 유지되고, 백그라운드 워크스페이스, 보류 중이거나 쌓여 있는 메시지 대기열, 자리를 비운 창, 일시적 연결 끊김, 타임라인 되감기로 인한 유령 과금과 이전 제안 오노출이 차단된다.
- 감수하는 점: 데몬 재시작이나 모든 시청자 연결 해제 후에는 놓친 되감기를 재생하지 않도록 인메모리 준비 상태와 최초 목표 캐시를 초기화한다.
- 이어서 할 일: 출시 전 로컬 실사용 검증에서 다중 탭 전환과 재연결 시나리오를 점검한다.
