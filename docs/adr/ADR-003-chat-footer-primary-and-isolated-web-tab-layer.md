# ADR-003: `addChatFooterItem` 기본 표면과 격리된 Desktop/Web 비침습 `Tab` 레이어

> 이 문서의 결정은 [ADR-005](ADR-005-native-composer-placeholder-and-tab-only-desktop-ux.md)로 대체되었다. 아래 본문은 초기 설계 기록으로 보존한다.

## 상태

대체됨 (ADR-005로 대체)

- 날짜: 2026-12-18
- 정한 사람: 유지보수자
- 관련: [ADR-002](ADR-002-ephemeral-subscription-and-interest-dedup.md), [ADR-004](ADR-004-nine-locale-i18n-and-language-policy.md), [ADR-005](ADR-005-native-composer-placeholder-and-tab-only-desktop-ux.md), [CIR-001](../cir/CIR-001-initial-implementation-and-spike-findings.md), [아키텍처 사양서](../architecture.md)

## 맥락

제안된 한 문장 초안은 Desktop, Web, iOS, Android 어디서나 문장 끝까지 읽고 한 번의 조작으로 빈 입력창에 넣을 수 있어야 하며, 데스크톱과 웹에서는 포커스된 빈 입력창에서 `Tab` 한 번으로 초안을 채우는 키보드 동선이 유용하다.

Paseo `0.21.5+` 클라이언트 확장점과 `0.21.6` Desktop 렌더러 번들을 점검해 다음 사실을 확인했다.

- Paseo 공식 키바인딩(`addKeybinding`)에서 `Mod`, `Cmd`, `Ctrl`, `Alt` 수식키가 없는 단일 키 바인딩은 텍스트 입력 필드에 포커스가 있을 때 동작하지 않으므로 단독 `Tab` 수락을 공식 키바인딩으로 등록할 수 없다.
- 호스트 기본 단축키 조사에서 `Shift+Tab`은 입력 모드 전환(`paseo/message-input.mode-cycle`), `Escape`는 실행 중 에이전트 중단(`paseo/agent.interrupt`), `Ctrl+Tab` 및 `Ctrl+Shift+Tab`은 워크스페이스 전환에 쓰이며 옵션 선택 핸들러도 `Tab`과 `Enter`를 소비한다. 반면 `Mod+Alt+Enter`, `Mod+Alt+Backspace`, `Mod+Alt+/`는 호스트 기본 바인딩과 겹치지 않는다.
- `addAction`은 Paseo가 플러그인 네임스페이스를 자동으로 붙이며, `useActionHandler`는 screen, panel, popover 안에서만 보장되므로 채팅 푸터 밖에서도 동작하려면 액션 정의의 `run(context)`와 클라이언트 스토어를 써야 한다.
- 호스트 `textarea`의 `placeholder`를 제안 문장으로 덮어쓰면 긴 문장이 잘리고 React 리렌더 및 스크린리더 접근성과 충돌한다. 또한 웹 마크업의 탭, Pane, 컴포저 식별자는 관찰된 `data-testid` 속성이므로 엄격한 9단계 가드를 모두 통과할 때만 키를 소비하고, 지금 사용 중인 PC와 브라우저에만 적용되어 다른 기기에 동기화되지 않는 기기별 설정(`deviceSettings.tab`, 기본값 켜짐)으로 언제든 끌 수 있어야 한다.

### 선택지

#### A. 호스트 `textarea`의 `placeholder`를 직접 변조하고 `__reactFiber$`로 내부 상태 제어

- 장점: 입력창 커서 자리에 고스트 텍스트처럼 보이게 할 수 있다.
- 단점: 긴 문장이 잘리고 React 리렌더 및 접근성과 충돌하며, 비공개 내부 구조에 결합되어 앱 업데이트 시 쉽게 깨지고 모바일에서는 작동하지 않는다.

#### B. `addChatFooterItem` 카드 클릭과 수식키 단축키만 제공하고 `Tab` 수락은 제외

- 장점: 관찰된 호스트 DOM `data-testid`에 의존하지 않는다.
- 단점: 빈 입력창에서 `Tab` 한 번으로 초안을 채우는 데스크톱과 웹의 빠른 키보드 동선을 원하는 사용자에게 선택지를 제공할 수 없다.

#### C. `addChatFooterItem` 컴팩트 줄바꿈 카드를 전 플랫폼 정본으로 두고, 기기별 설정(기본 켜짐, 기기 간 비동기화)과 9단계 가드가 적용된 `client/dom/host.ts` 비침습 `Tab`/`Esc` 레이어를 결합

- 장점: 4개 플랫폼 모두에서 문장 전체를 읽고 안전하게 삽입할 수 있으면서, Desktop과 Web에서는 설치 직후 오작동 없는 `Tab` 수락과 `Esc` 닫기 동선을 제공하고 원치 않는 환경에서는 현재 PC나 브라우저에만 국한해 끌 수 있다. 호스트 마크업이 바뀌어도 카드 탭/클릭과 공식 수식키 단축키로 자연스럽게 폴백한다.
- 단점: `client/dom/host.ts`에 동일 Pane 소속 검증, 2D 뷰포트 및 스크롤 조상 교차 확인, 수식키·IME·팝업·첨부 트레이 가드, 버전 관리 `globalThis` 코디네이터를 구현해야 한다.

## 결정

선택지 C를 채택한다. 세부 가드 목록과 액션 배선의 정본은 [`docs/architecture.md`](../architecture.md) 4절과 [`AGENTS.md`](../../AGENTS.md)에 둔다.

- **전 플랫폼 정본 카드와 지연 입력 보호:** `if (!client.addChatFooterItem) return () => {};` 가드 뒤에서 줄바꿈을 허용하는 컴팩트 푸터 카드를 렌더링한다. 수락 시 RPC 호출 전후 모두 최신 `composer.prompt === ""`를 재확인해 네트워크 왕복 중 사용자가 타이핑을 시작했으면 삽입을 중단하고, 비어 있을 때만 `composer.insertText(text)`와 `composer.focus()`를 호출한다. `Tab` 배지는 정밀 포인터(`matchMedia("(pointer: fine)")`)가 확인되고 기기별 `Tab` 토글이 켜진 Desktop과 Web에서만 표시하며, 그 외 웹 환경에서는 `<Shortcut action="accept" />`를 표시한다.
- **공식 액션, Command Center, 수식키 단축키:** `addAction`에 접두사 없는 `accept`(`Mod+Alt+Enter`), `dismiss`(`Mod+Alt+Backspace`), `request`(`Mod+Alt+/`)를 등록하고 Command Center 항목과 함께 클라이언트 스토어(`WeakMap<PluginClientContext, Store>`)의 `run` 핸들러에 연결한다.
- **관찰된 단일 셀렉터 계약과 9단계 가드 (`client/dom/host.ts`):** `placeholder` 변조와 `__reactFiber$` 순회를 금지한다. 버전이 부여된 `globalThis` 코디네이터(`COORDINATOR_VERSION = 2`)가 다중 호스트 리스너 단일화를 담당하고 스토어가 동일 에이전트 이중 마운트 소유권을 1개로 조정한다. 키 이벤트는 ① 수식키 미입력(`!shiftKey && !ctrlKey && !altKey && !metaKey`, `!defaultPrevented`, `!repeat`) ② 실제 포커스된 편집 가능한 빈 `TEXTAREA[data-composer-input]`(선택 영역 없음, 문서 비숨김) ③ 입력창, 선택된 단일 탭(`workspace-tab-agent_<id>[aria-selected="true"]`), 제안 카드(`next-turn-card-<id>`)의 **동일 `workspace-pane-*` 직접 소속** ④ 제안 카드의 2D 뷰포트 및 모든 스크롤·클리핑 조상 교차 노출과 가시성 ⑤ 유휴 상태 `Esc` 닫기 및 실행 중 턴(`activeTurn`)의 호스트 `Esc` 인터럽트 양보 ⑥ 한글·CJK IME 조합 중 및 조합 종료 후 `50 ms` 유예 ⑦ 렌더링된 `#overlay-root` 자식 또는 `[aria-modal="true"]`, `[role="listbox"]`, `[role="menu"]` 팝업 열림 시 양보 ⑧ 현재 Pane의 `[data-testid="composer-attachment-tray"]` 첨부 칩 존재 시 `Tab` 양보 ⑨ 기기별 설정(`deviceSettings.tab`, **기본값 켜짐**, 지금 사용 중인 PC와 브라우저에만 적용되며 다른 기기에는 동기화되지 않음) 활성화 여부를 모두 통과할 때만 소비한다.

## 결과

- 좋아지는 점: 모바일과 데스크톱 모두 공식 확장점 위에서 안전하게 동작하며, 9단계 가드와 기기별 독립 토글 덕분에 기본 켜짐 상태에서도 호스트 옵션 선택기, `Shift+Tab`, 화면 밖 스크롤, `<AgentChat />` 임베드, 한글 IME, 첨부 칩과 충돌하지 않는다.
- 감수하는 점: 관찰된 `data-testid` 마크업이 향후 Paseo 버전에서 바뀌면 `client/dom/host.ts` 갱신이 필요하며, 갱신 전에도 카드 클릭과 `Mod+Alt+*` 단축키는 그대로 작동한다.
- 이어서 할 일: 출시 전 로컬 실사용 검증에서 Desktop과 Web의 기본 `Tab` 수락과 기기별 토글 해제 동선 및 공식 단축키 동작을 확인한다.
