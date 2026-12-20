# ADR-005: Desktop/Web 네이티브 컴포저 `placeholder` 기본 표시와 `Tab` 전용 수락 및 카드 폴백

## 상태

승인됨

- 날짜: 2026-12-19
- 정한 사람: 유지보수자
- 관련: [ADR-002](ADR-002-ephemeral-subscription-and-interest-dedup.md), [ADR-003](ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md), [ADR-004](ADR-004-nine-locale-i18n-and-language-policy.md), [CIR-001](../cir/CIR-001-initial-implementation-and-spike-findings.md), [CIR-003](../cir/CIR-003-native-placeholder-and-tab-acceptance-fixes.md), [아키텍처 사양서](../architecture.md)

## 맥락

[ADR-003](ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md)에서는 네 플랫폼 모두에서 `addChatFooterItem` 카드를 기본 표면으로 항상 렌더링하고, Desktop과 Web에서는 카드 위의 `Tab` 배지와 유휴 상태 `Escape` 가로채기를 함께 제공했다. 그러나 출시 전 로컬 실사용 검증에서 다음 문제와 제약을 확인했다.

- Desktop과 Web에서는 사용자가 답변을 읽은 직후 시선과 커서가 빈 메시지 입력창에 머문다. 채팅 본문과 입력창 사이에 별도 푸터 카드가 매 턴 열리고 닫히면 세로 높이가 흔들리고 시선이 분산되며, 카드 안의 `Tab` 배지도 반복 노출될수록 불필요한 시각 요소가 된다.
- 유휴 상태에서만 `Escape`를 가로채더라도 Paseo 호스트에서 `Escape`는 팝오버 닫기, 포커스 복귀, 실행 중 에이전트 중단 등 호스트 고유 동작에 쓰인다. 플러그인이 입력창의 `Escape`를 소비하면 호스트 키보드 기대 동작과 충돌할 여지가 남는다.
- Paseo `0.21.5+` 플러그인 SDK는 아직 컴포저 `placeholder`를 제어하는 공식 클라이언트 API나 수식키 없는 단독 `Tab` 키바인딩을 제공하지 않는다. 반면 Desktop과 Web의 빈 컴포저는 네이티브 `textarea[data-composer-input]` 요소를 렌더링하므로, 노드별 소유권과 원본 속성을 추적하고 입력이나 전환 즉시 원복하면 React 내부 상태나 입력값(`.value`)을 건드리지 않고도 입력창 안에 제안을 바로 보여 줄 수 있다.
- 제안 문장이 입력창 너비와 높이를 넘어 잘리거나, 모바일(iOS, Android) 환경이거나, 분할 화면과 임베드 컴포저로 단일 입력창 매칭이 모호할 때는 문장 전체를 읽고 눌러서 넣을 수 있는 공식 `addChatFooterItem` 카드가 여전히 필요하다.

### 선택지

#### A. 기존 `ADR-003` 유지 (`addChatFooterItem` 카드 상시 표시 + `Tab` 배지 + 유휴 `Esc` 가로채기)

- 장점: 모든 플랫폼이 단일 푸터 카드 표면만 사용한다.
- 단점: Desktop과 Web에서 매 턴 하단 카드가 생겼다 사라지며 레이아웃 흔들림과 시선 분산을 유발하고, 유휴 `Escape` 가로채기가 호스트 기본 키 동선과 겹칠 수 있다.

#### B. Desktop/Web 네이티브 `textarea.placeholder` 기본 표시 + `Tab` 전용 수락(`Tab` 배지 및 `Esc` 가로채기 제거) + 모바일 및 매칭·표시 실패 시 `addChatFooterItem` 카드 폴백

- 장점: Desktop과 Web에서는 추가 카드 높이 없이 빈 입력창 커서 자리에서 제안을 바로 읽고 `Tab` 한 번으로 채울 수 있으며, 직접 타이핑을 시작하면 제안이 즉시 사라진다. 모든 `Escape`를 Paseo에 양보해 호스트 키 충돌을 없애면서도, 모바일과 긴 문장 잘림 또는 DOM 매칭 불일치 상황에서는 공식 `addChatFooterItem` 카드로 문장 전체와 수락 동선을 안전하게 보장한다.
- 단점: `client/dom/host.ts`에서 노드별 소유권(`PlaceholderBinding`), 원본 `placeholder` 보존 및 복원, 호스트 속성 갱신 감시(`MutationObserver`), 잘림(`scrollHeight`/`scrollWidth`) 감지, 비동기 수락 직전 재검증을 엄격히 관리해야 한다.

#### C. 호스트 React 내부(`__reactFiber$`) 또는 `textarea.value`를 직접 제어하고 푸터 카드를 완전히 제거

- 장점: 푸터 카드 컴포넌트를 유지할 필요가 없다.
- 단점: 비공개 React 내부 구조에 결합되어 호스트 업데이트 시 쉽게 깨지고, `textarea.value`를 직접 바꾸면 제어 컴포넌트 상태 불일치와 오전송 위험이 생기며, 모바일(iOS, Android)과 긴 문장 잘림 상황에서 대안 표면이 사라진다.

## 결정

선택지 B를 채택해 [ADR-003](ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md)을 대체한다. 세부 셀렉터 계약과 가드의 정본은 [`docs/architecture.md`](../architecture.md) 4절과 [`AGENTS.md`](../../AGENTS.md)에 둔다.

- **Desktop/Web 네이티브 `placeholder` 기본 표시와 소유권·원복 가드 (`client/dom/host.ts`):**
  - Desktop과 Web에서 현재 에이전트의 편집 가능한 빈 네이티브 `textarea[data-composer-input]`가 단일 가시 `workspace-pane-*` 안에서 선택된 에이전트 탭(`workspace-tab-agent_<id>[aria-selected="true"]`), 컴포저 트랙(`composer-track-scroll`), 단일 `message-input-root`와 1:1로 명확히 식별될 때만 `client/dom/host.ts`가 노드별 소유권(`PlaceholderBinding`, 단조 증가 `generation`)을 설정한다.
  - 소유권을 잡을 때 원본 `placeholder` 속성(`null`, 빈 문자열 `""`, 기존 안내 문구 구분 보존)을 기록한 뒤 제안 문장을 적용하며, 인라인 표시가 활성화된 에이전트에서는 `addChatFooterItem` 하단 카드를 숨긴다.
  - `MutationObserver`로 호스트의 `placeholder` 변경(언어 전환 등)을 감지해 원본 기록을 갱신하되, 자기 자신이 쓴 값에는 재반응하지 않고 `500 ms` 안에 3회 이상 덮어쓰기 경합이 발생하면 해당 제안에서는 즉시 원본으로 복원하고 하단 카드로 폴백한다.
  - 사용자 입력(`beforeinput`, `input`), 한글과 CJK IME 조합(`compositionstart`), 초안 존재(`node.value !== ""` 또는 `composer.prompt !== ""`), 탭이나 Pane 전환, 노드 분리 및 언마운트, 플러그인 리로드와 종료 시 즉시 소유권을 해제하고 원본 `placeholder`를 복원한다. 취소된 `beforeinput` 뒤에도 입력값이 비어 있으면 억제 상태를 해제해 인라인 표시를 복구한다.
- **모바일 및 매칭·표시 실패 시 `addChatFooterItem` 카드 폴백 (`client/footer-card.tsx`):**
  - iOS와 Android 모바일 앱에서는 기존 `addChatFooterItem` 줄바꿈 카드를 그대로 렌더링한다.
  - Desktop과 Web에서도 분할이나 임베드 레이아웃으로 단일 컴포저 매칭이 모호하거나, 적용한 `placeholder`가 입력창 영역에서 잘리는 경우(`scrollHeight > clientHeight + 1` 또는 `scrollWidth > clientWidth + 1`), 또는 호스트 속성 경합이 감지된 경우에는 원본 `placeholder`를 즉시 복원하고 `addChatFooterItem` 카드로 폴백한다.
- **`Tab` 전용 수락과 `Tab` 배지·`Esc` 가로채기 제거:**
  - 기기별 설정(`deviceSettings.tab`, 기본값 켜짐, 현재 컴퓨터와 브라우저에만 적용되며 다른 기기와 동기화하지 않음)은 빈 입력창에서의 `Tab` 키 수락 여부만 제어한다. `Tab` 설정을 꺼도 Desktop과 Web의 인라인 `placeholder` 제안 표시는 유지된다.
  - 카드의 `Tab` 배지는 제거한다. Desktop과 Web에서 폴백 카드가 열릴 때는 수락 버튼에 공식 `<Shortcut action="accept" />`만 표시하고, 모바일 카드에는 키보드 배지를 표시하지 않는다.
  - `Escape` 키 가로채기를 완전히 제거해 유휴 상태 여부를 불문하고 모든 `Escape` 이벤트를 Paseo 호스트에 양보한다. 제안 닫기는 공식 단축키(`Mod+Alt+Backspace`), Command Center의 `dismiss` 액션, 폴백 카드의 닫기 버튼으로 수행한다.
  - `Tab` 수락은 `suggestion.accept` 비동기 RPC 호출 전후로 동일 노드와 `generation`, DOM 및 SDK 포커스, 빈 초안, 동일 탭·Pane·워크스페이스 위치, 차단 팝업 및 현재 입력창의 가시 첨부 트레이 부재를 재검증해 왕복 지연 중 상태가 바뀌면 삽입을 취소한다.
- **비침습 하드 가드레일 유지:**
  - 모든 호스트 DOM 셀렉터는 `client/dom/host.ts` 한 곳에만 둔다.
  - 호스트 React 내부(`__reactFiber$`, `__reactProps$`) 탐색과 `textarea.value` 직접 변경은 금지하며, 텍스트 삽입은 항상 공식 `composer.insertText(text)`만 호출한다.

## 결과

- 좋아지는 점: Desktop과 Web에서 채팅 하단 레이아웃 흔들림이나 `Escape` 키 간섭 없이 입력창 커서 자리에서 제안을 읽고 `Tab`으로 즉시 채울 수 있으며, 긴 문장과 모바일 화면에서는 기존 줄바꿈 푸터 카드가 그대로 동작한다.
- 감수하는 점: 네이티브 `textarea.placeholder`의 원본 복원과 잘림·경합 감지를 위해 `client/dom/host.ts`의 소유권 생명주기 관리가 추가되며, 향후 Paseo SDK가 공식 컴포저 인라인 제안 API를 제공하면 해당 공식 API로 이관할 수 있다.
- 이어서 할 일: 실행 중인 Paseo Desktop과 Web, 모바일 폭 화면에서 인라인 `placeholder` 표시, 직접 타이핑 시 즉시 소거, 긴 문장 카드 폴백, `Tab` 수락 및 `Escape` 비개입 동작을 검증한다.
