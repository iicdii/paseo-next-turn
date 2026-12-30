# 아키텍처

이 문서는 `paseo-next-turn`(플러그인 ID `next-turn`, 표시 이름 `Next Turn`, 현재 버전 `v0.1.5`)의 제품 경계, 라우트 해석, 3-Tier 하네스 예측 어댑터, 비영구 관심 구독 프로토콜, 클라이언트 UX 및 DOM 경계, 문맥 선별과 다국어 설계, Step 1 실측 결과 및 출시 검증 기준의 정본을 정의한다. 주요 설계 결정과 변경 의도는 [문서 안내](README.md)의 ADR 및 CIR 목록에 기록한다.

## 1. 제품 경계와 핵심 원칙

### 대상 환경과 버전 가드

- 패키지 이름: `paseo-next-turn` (`v0.1.5`)
- 플러그인 ID: `next-turn`
- 최소 Paseo 버전: `>=0.21.5` (`agent.open.before`의 `PluginLaunchWrap`, `paseo.providers.snapshot()`, `paseo.config.get()`, `addChatFooterItem`, `addComposerPillItem`, `defineSubscription`, `defineTranslations`, `useComposers`, `addAction`, `addKeybinding`, `addCommandCenterItem` 계약 기준)
- 방어적 런타임 가드: 모바일 앱 배포 지연이나 구버전 클라이언트 접속에 대비해 `index.client.tsx` 진입부에서 `if (!client.addChatFooterItem) return () => {};`로 기여 API 존재 여부를 먼저 확인한다.
- 런타임 `dependencies`: `0`개 유지 (`@getpaseo/plugin`, `zod`, TypeScript 및 테스트 의존성은 모두 `devDependencies`에 두어 잠금 파일 충돌 없이 설치되게 유지)
- 아이콘 에셋 동기화: `assets/icon.png`, `assets/icon.svg`, `assets/glyph.svg`가 패키지에 포함된다. 클라이언트 번들은 `client/`와 `shared/` 밖의 파일을 직접 가져올 수 없으므로 `client/icons.ts`에 글리프 벡터 상수를 두고, `test/icons.test.ts`에서 `assets/glyph.svg`와 `client/icons.ts`의 SVG 문자열 일치를 검증한다.

### Paseo 0.23.0–0.23.2 호환 경계 ([CIR-008](cir/CIR-008-paseo-023-composer-security-and-multi-account-compatibility.md))

- 개발 SDK는 `@getpaseo/plugin@0.23.2`다. 구버전에서는 선택 필드가 없어도 동작한다. 브리지와 헬퍼는 `server.dataDir`을 우선하고, 없으면 공백을 제거한 `PASEO_HOME` 또는 기본 홈 아래 `data/next-turn`을 쓴다. 최종 경로가 절대 경로일 때만 시작한다. 기존 데이터는 그대로 두고 원장 자동 회수는 실행하지 않는다. 원장 검사기는 실행·저장·이전 세션 ID를 모두 수집하고 잘린 목록, 잘못된 커서, 취소를 거부한다.
- 제안 구독과 조작에는 `workspace.write` 또는 `daemon.manage`가 필요하고 진단은 `daemon.manage`로 한정한다. 관리 권한이 있어도 채팅 접근을 확인한다. 범위가 지정된 호스트에서는 계정과 연결 세션으로 구독 소유권을 확인하며 익명 수동 요청을 거부한다. 공유 초안 수락·닫기는 계정과 채팅 접근이 필요하다. 해제만 자기 구독과 유효한 순번으로 허용한다.
- Paseo 0.21.5–0.22.4에서는 구독들이 같은 플러그인 API 객체를 공유한다. 관찰 소유자가 나가면 같은 객체를 쓰는 다른 구독에 소유권만 넘겨 관찰 세대와 진행 중인 유료 작업을 유지한다. 마지막 연결이 끊겨도 1.5초 동안 관찰과 준비된 제안을 유지한다. 이때 새 뷰어 ID로 재연결하면 기존 관찰을 이어받고 접근 확인 후 제안을 재생한다. 유예가 모두 끝나거나 마지막 구독을 명시적으로 해제하면 관찰을 중단하고 작업과 캐시를 정리한다.
- Paseo 0.23 이상에서는 데몬의 `server.paseo`로 관찰하고 호출자 범위 API로 각 구독의 접근을 검증한다. 데몬 API 없이 구독별 API를 쓸 때 다른 API 객체로 넘겨야 하면 즉시 관찰을 다시 연결하고 이전 세대의 결과를 버린다. 이때 마지막 활성 구독이 사라지면 유예 중에도 관찰을 중단하고 작업·목표·준비된 제안을 지운다. 일회성 RPC의 API는 관찰에 쓰지 않는다.
- 무료 추출의 300ms 예산 안에서는 대화 읽기 직전에 한 번 접근을 확인한다. 초기 재생과 실시간 배달 모두 제안 본문을 보내기 전에 구독자별 접근 및 최신 이벤트를 다시 확인한다. 유료 경로 선택, 실행, 폴백, IPC 전송과 프로세스 시작 전에도 포커스와 접근을 재검증한다. 일시적 오류는 해당 배달이나 실행을 차단하고 다음 턴에 다시 검사한다. 권한 거절이나 에이전트 부재가 확인되면 해당 구독만 분리한다.
- 클라이언트는 스토어별 ID에 증가하는 시도 번호를 붙인다. 서버는 기반 ID별 최대 은퇴 번호와 비표준 ID를 세션 종료 후에도 기억한다. `watchSeq`는 구독 시작 순번이며 제공되면 반드시 일치해야 한다. 개통 전 원격 종료는 준비 결과를 기다린다. 권한 거절은 종료하고 일반 실패는 1초 후 재시도한다. 기존 이벤트 뒤의 idle 또는 epoch·turnSeq 역행은 새 구독으로 복구한다.
- 프로필 상속 전체와 전역 환경, 인증 방식, 비밀 상태, 로그인 명령을 공통 검사한다. 기본 프로필에도 표시되는 문자열 `managedDirPath`는 안내용이다. 실제 경로 선택은 `values.configDir`, `values.codexHome`과 상속 설정으로 판별한다. 미지 설정이나 계정 전환 키가 있으면 Tier 3를 막되 가능한 Codex Tier 2는 유지한다. 설정 조회가 불가능한 사용자 정의 프로필은 확인된 래핑 기능만 표시한다.
- `nextTurnPending`은 읽기·유료 실행·수락을 막는다. 이미지 전용 발화는 턴과 캐시 경계에 남기고 텍스트 표본에서는 제외한다. 언어는 전체 텍스트와 답변으로 결정하고 말투와 축약어는 마지막 텍스트의 작성자 ID가 있으면 그 작성자로 제한한다.
- Tiptap의 가상 요소는 동일한 폭·글꼴·줄바꿈의 숨긴 노드로 측정하고 즉시 제거한다. 글꼴 로드 후 다시 측정한다. 인라인과 Tab은 명확한 기본 입력창에만 적용한다. 인식한 입력이 0개이면 명시적 수락에 한해 같은 패널·범위와 포커스, 편집 이력, 차단 요소 부재를 재검증한다. DOM이 없는 GPUI에서는 기기별 Tab 설정을 보존하고 스위치를 숨긴다.

### 목표

에이전트의 답변 턴이 정상 완료(`agent.turn.after`의 `outcome.kind === "completed"`)된 직후, 현재 대화 맥락과 최근 사용자 발화의 언어 및 말투(한국어와 일본어 존댓말·반말 포함)를 이어받아 다음에 보낼 만한 자연스러운 한 문장 초안 1개를 제안한다. Desktop과 Web에서는 단일 활성 입력창이 명확히 식별되고 문장이 잘리지 않을 때 기존 입력창의 `placeholder` 또는 Tiptap의 `aria-placeholder`에 제안을 바로 표시하고(인라인 표시 중 하단 카드는 숨김), iOS와 Android 모바일 앱이나 긴 문장 잘림·복합 레이아웃 매칭 불일치 시에는 채팅 하단 턴 상태 바로 위에 줄바꿈을 허용하는 컴팩트 카드(`addChatFooterItem`)로 폴백한다. Desktop과 Web 빈 입력창의 `Tab` 키(현재 PC와 브라우저에서 기본 켜짐), 공식 수식키 단축키(`Mod+Alt+Enter`), 또는 모바일·폴백 카드 탭/클릭으로 컴포저 초안(`insertText`)에 넣는다.

### 절대 하지 않는 일 (Hard Guardrails)

- **외부 전송 및 임의 폴백 금지:** 별도 API 키 입력이나 외부 프록시 서버 전송을 하지 않는다. `paseo.config.get()`과 `paseo.providers.snapshot()` 기반 라우트 해석이 실패하면 다른 공급자나 다른 로그인 계정, 지정하지 않은 경량 모델로 넘어가는 대신 비용 없는 로컬 추출(`extract-only`)로 닫힌다(fail-closed).
- **자동 전송 금지:** `send`를 절대 호출하지 않는다. 오직 비어 있는 입력창에 편집 가능한 초안만 삽입한다.
- **기존 초안 보호:** 사용자가 이미 입력 중인 텍스트나 수락 RPC 왕복 도중 새로 입력한 텍스트를 덮어쓰지 않는다.
- **영구 데이터 오염 금지:** 영구 타임라인(`timeline.append`), 영구 에이전트 메타데이터(`agent.setMetadata`), 영구 레코드를 남기는 Paseo 백그라운드 에이전트에 임시 제안을 기록하지 않는다.
- **메인 세션 스트림 보호와 정직한 격리 경계:**
  - Tier 2 인-세션 브리지(`in-session-bridge`, `agent.open.before` `PluginLaunchWrap`)는 **Fail-open 메인 스트림 보호**를 최우선 불변식으로 둔다. 플러그인이 리로드되거나 브리지와 데몬 사이의 로컬 IPC 소켓이 끊겨도 Paseo와 하네스 간 메인 stdio 파이프는 절대 닫지 않고 투명 패스스루를 유지하며, 다른 플러그인이 이미 `request.wrap`을 점유한 에이전트에는 개입하지 않는다.
  - 브리지를 쓸 수 없는 환경의 보조 폴백인 Tier 3 단발 격리 헬퍼(`isolated-helper`)는 내장 도구, MCP 서버, 디스크 세션 대화록 파일, 사용자 및 프로젝트 훅을 끈다. 다만 CLI가 강제하는 조직 관리 정책(Managed policy) 훅은 우회할 수 없고, 다른 Paseo 플러그인이 `agent.open.before` 훅에서 동적으로 주입하는 환경변수나 래퍼(`wrap`)는 별도 헬퍼 프로세스에 적용되지 않는다는 한계를 문서와 설정 화면에 명시한다.
- **자동 기본값, 토큰 절약 선택지, 유령 과금 차단:** 공급자 프로필의 기본값은 자동 제안(`mode: "auto"`, `bridge: true`, `helper: true`)으로, 매 턴 무과금 로컬 추출(`extract-only`)을 먼저 시도한 뒤 자격 있는 공급자에서만 Tier 2 인-세션 브리지나 Tier 3 격리 헬퍼를 실행한다. 토큰을 아끼고 싶은 사용자는 설정에서 프로필마다 `extract-only`('무료 문장 추출만')로 전환하거나 브리지·헬퍼를 끌 수 있으며, Antigravity 등 미지원 공급자는 무과금 로컬 추출 전용으로 동작한다. 자동 Tier 2 및 Tier 3 모델 추론은 3분 활동 리스(사용자 활동 15초 스로틀, 턴 완료, 수동 요청 직전 포커스 갱신으로 유지)가 살아 있는 포커스된 단일 대화(빈 입력창, 메시지 대기열 및 권한 대기 없음)에서만 실행한다. 포커스되지 않은 화면 내 가시 탭에서는 무료 Tier 1 추출만 1회 평가해 토큰을 쓰지 않으며, 이미 끝나 있던 기존 대화 탭이나 다른 탭에 있는 동안 완료된 대화 탭의 빈 입력창에 포커스하면 `onSwitch`('돌아온 대화도 제안 만들기', 기본 켜짐)에 따라 턴당 최대 1회만 AI 제안을 생성한다(`onSwitch`가 꺼져 있으면 기존 탭은 `history_only`로 건너뛴다). 모든 모델 추론 경로는 확정 표시 마감을 넘기면 폐기하고 타임아웃이 반복되면 **실행 전 서킷 브레이커**가 호출 자체를 중지한다.

### 디렉터리 구조

```text
.github/
  workflows/
    ci.yml               타입 검사, node --test 스위트, npm pack 검증 워크플로
    release.yml          태그-버전 대조 및 OIDC Trusted Publishing 릴리스 워크플로
assets/
  icon.png               플러그인 대표 아이콘 (래스터)
  icon.svg               플러그인 대표 아이콘 (벡터)
  glyph.svg              단색 UI 글리프 원본 (client/icons.ts 일치 테스트 기준)
docs/
  README.md              문서 체계 안내 및 ADR·CIR 색인
  architecture.md        정본 아키텍처 사양서
  adr/                   아키텍처 결정 기록 (ADR-000 템플릿, ADR-001 ~ ADR-005; ADR-003은 ADR-005로 대체)
  cir/                   변경 의도 기록 (CIR-000 템플릿, CIR-001 ~ CIR-008)
paseo-plugin.json        매니페스트 (id "next-turn", Paseo >=0.21.5, 8개 비영어 번역)
package.json             패키지 설정 (name "paseo-next-turn", v0.1.5, pnpm, dependencies 0개)
tsconfig.json            모바일 호환 컴파일러 설정 (lib ["ES2023"], "DOM" 미포함)
OVERVIEW.md              레지스트리 상세 페이지 (OVERVIEW.ko.md, OVERVIEW.ja.md, OVERVIEW.zh-CN.md 문장 단위 동기화)
index.client.tsx         클라이언트 엔트리 (API 가드, 폴백 푸터 카드, 비콘, 액션·단축키, 설정, Web 인라인 placeholder·Tab)
index.server.ts          데몬 엔트리 (설정, agent.open/turn/close 훅, 브리지 IPC, suggestion.* RPC·구독)
shared/
  provider.ts            서버와 설정 화면의 프로필 상속 및 계정 격리 판별
  contracts.ts           설정 스키마, suggestion.watch 구독 및 suggestion.* RPC 계약
  context.ts             Tier 3 폴백용 4,000 코드 포인트 문맥 선별기, 최초 목표 캐시, 시크릿 스킵·마스킹
  extract.ts             Tier 1 로컬 후속 문장 추출기 (en, ko·ja 존댓말·반말 보존, zh-CN 지원)
  filter.ts              문자 체계별 가중 길이 예산, 한국어·일본어 어조 감지, 시크릿 및 파괴형 셸 페이로드 필터
client/
  i18n.ts                defineTranslations 호출
  i18n-resources.ts      Paseo 9개 언어 UI 번역 리소스
  icons.ts               UI 아이콘 상수 (assets/glyph.svg와 일치 테스트로 고정)
  provider-options.ts    paseo.providers.snapshot()/config.get() 기반 프로필별 브리지·헬퍼 노출 판정기
  store.ts               호스트별 WeakMap 제안 스토어 (인라인 소유권·세대 수락 재검증, 단조 순번·인과 focusSeq 추적, 액션 실행)
  visibility.ts          가시성 비콘(addComposerPillItem), 포커스 판정, 사용자 활동 기반 3분 활동 리스 보고
  footer-card.tsx        모바일 및 Desktop/Web 폴백용 addChatFooterItem 줄바꿈 허용 컴팩트 제안 카드
  settings.tsx           addSettingsScreen 프로필별 모드·브리지·헬퍼 토글, 언어, 기기별 Tab, 안전 진단
  dom/
    host.ts              관찰된 호스트 data-testid 단일 셀렉터 계약, 15초 스로틀 활동 감지, 네이티브 placeholder 소유권·복원, Tab 전용 가드, globalThis 코디네이터
server/
  route.ts               paseo.config.get() 및 paseo.providers.snapshot() 기반 엄격 라우트 해석기
  coordinator.ts         관심 구독 집계, 기존 대화 Tier 1 1회 평가 및 탭 복귀(onSwitch) 추론, 1.5s 연결 유예, 실시간 되감기 관찰, 서킷 브레이커
  ledger.ts              데몬 데이터 폴더 내 보조 세션 원장 기록 및 4중 가드 회수기
  bridge/
    cli.ts               agent.open.before PluginLaunchWrap 투명 패스스루 브리지 스크립트 생성기
    ipc.ts               독립 Node 프로브, Windows 스크립트 검사, 소유자 전용 로컬 IPC 서버
  adapters/
    types.ts             공통 예측 어댑터 인터페이스 (향후 Paseo/ACP 네이티브 API 무중단 교체 경계)
    extract-only.ts      Tier 1 로컬 추출 어댑터 (en, ko, ja, zh-CN)
    in-session-bridge.ts Tier 2 인-세션 launchWrap 브리지 어댑터 (Codex, OpenCode v2)
    helper.ts            Tier 3 격리 헬퍼 공통 실행기 (고정 빈 작업 폴더, 프로필 잠금, 429 파싱)
    claude-helper.ts     Tier 3 Claude Code stdin 단발 격리 폴백 어댑터
    codex-helper.ts      Tier 3 Codex ephemeral read-only 단발 격리 폴백 어댑터
test/
  *.test.ts              12개 스위트 node --test 단위·계약·브리지·DOM·경계·다국어 테스트
```

---

## 2. 3-Tier 멀티 하네스 예측 아키텍처와 라우트 해석

예측 실행 계층은 **"전 공급자 Tier 1 무과금 로컬 추출 1차 실행(토큰 절약 시 단독 선택 가능) + Step 1 실측 통과 하네스의 Tier 2 인-세션 `launchWrap` 브리지 기본 활성화(Codex, OpenCode v2) + Tier 3 단발 격리 헬퍼 폴백 기본 활성화(Claude Code, 기본 Codex) → 향후 Paseo 업스트림 네이티브 API 출시 시 무중단 전환"** 구조로 동작한다([ADR-001](adr/ADR-001-three-tier-harness-prediction-adapters.md), [CIR-001](cir/CIR-001-initial-implementation-and-spike-findings.md)).

### 2.1 라우트 해석, 커스텀 공급자 검증, 독립 Node 프로브

1. **`paseo.config.get()` 및 `paseo.providers.snapshot()` 공식 설정 해석 (`~/.paseo/config.json` 직접 파일 읽기 금지):**
   - `server/route.ts`는 `paseo.config.get()`으로 현재 에이전트의 `provider` 항목과 `extends` 체인을 추적해 기반 하네스(`codex`, `claude`, `opencode`, `antigravity`)를 식별하고, `paseo.providers.snapshot()`에서 단일 활성 공급자 항목과 `launchWrap === true` 여부를 확인한다.
   - **엄격한 스키마 및 외부 서버 제외:** 순환 상속, 비활성 공급자, 알 수 없는 커스텀 필드(`.strict()` 위반), 외부 서버에 붙는 OpenCode 설정(`PASEO_OPENCODE_SERVER_URL`, `PASEO_OPENCODE_SERVER_PASSWORD`, 외부 URL·`attach` 플래그), 커스텀 데이터 디렉터리(`--app-data-dir`, `--app_data_dir`, `APP_DATA_DIR`)를 지정한 Antigravity 설정은 즉시 `null`을 반환해 `extract-only`로 닫힌다.
   - **Tier 2(`canBridge`)와 Tier 3(`canHelp`) 자격 분리:**
     - `canBridge(route)`: `route.launchWrap === true`이면서 `route.base`가 `"codex"` 또는 `"opencode"`일 때만 참이다. Tier 2는 Paseo가 조립한 원본 실행 명령과 환경을 그대로 감싸므로 세션 모델 상속(`allowSessionModel: true`)과 `options`, `params`, `model_provider`가 있는 프로필도 안전하게 지원한다.
     - `canHelp(route, platform)`: `route.base`가 `"claude"` 또는 `"codex"`이고 명시적 모델(`"default"`, `"auto"` 제외)이 확정되었으며, 임의 래퍼 스크립트나 상대 경로, `.`/`..` 세그먼트, 추가 `args`, `options`, `params`, 커스텀 Codex 프로필(`model_provider` 포함)이 없는 기본 명령어 이름 또는 플랫폼별(`darwin`, `linux`, `win32`) 정규 절대 경로 표준 실행 파일(`claude`, `codex`, Windows의 `.exe` 및 `.cmd`)일 때만 참이다. 단독 헬퍼 프로세스가 재현할 수 없는 커스텀 실행 구성은 Tier 3로 열지 않는다.
   - **환경변수 비노출 원칙:** 병합된 `env`와 `envOverrides`는 비공개 `route.launch()` 클로저 내부에만 보관해 `JSON.stringify(route)`, 로그, 설정 진단, 구독 이벤트에 절대 노출되지 않는다.
2. **Paseo Desktop 독립 Node 런타임 프로브 및 Windows 실행 경로 해석 (`server/bridge/ipc.ts`, `server/bridge/cli.ts`):**
   - Paseo 데몬과 Desktop 앱은 자식 프로세스를 띄우기 전에 `ELECTRON_RUN_AS_NODE`를 제거하므로 Electron 실행 파일을 `wrap[0]`에 넣을 수 없다. `nodeResolver`는 `Path` 및 Windows 표준 Node 설치 경로(`ProgramFiles\nodejs`, `LOCALAPPDATA\Programs\nodejs`, `Volta`, `NVM_SYMLINK`, `scoop`)를 포함한 후보 바이너리를 `ELECTRON_RUN_AS_NODE`가 제거된 환경에서 1회 프로브해 순수 Node 런타임임이 검증된 절대 경로만 캐시해 재사용한다.
   - Windows에서는 복사된 환경변수 객체의 키 대소문자(`Path`, `Pathext`, `LocalAppData`, `ComSpec`)를 구분하지 않고 조회하며, `.exe`/`.com` 실행 파일과 npm/pnpm `.cmd`/`.bat` 심(`cmd.exe /d /s /c` verbatim 인자 이스케이프, `NoDefaultCurrentDirectoryInExePath=1`, `windowsHide: true`), Microsoft Store Codex 패키지(`%LOCALAPPDATA%\Packages\OpenAI.Codex_*\LocalCache\Local\OpenAI\Codex\bin\codex.exe`)를 모두 지원한다.
3. **하위 프로세스 생명주기 (`spawnProcess` / `terminateProcess`):**
   - 데몬이 직접 실행하는 모든 보조 프로세스(독립 Node 프로브, Tier 3 격리 헬퍼, 원장 세션 정리 명령)는 `@getpaseo/plugin/server`의 `spawnProcess`와 `terminateProcess`만 사용한다(`test/boundaries.test.ts`로 강제).

### 2.2 Tier 1: 비용 없는 로컬 추출 (`extract-only`, 전 공급자 1차 경로 및 토큰 절약 모드)

- 모든 공급자에서 매 턴 가장 먼저 실행되는 무과금 경로이자, 설정에서 `mode: "extract-only"`('무료 문장 추출만')를 고르거나 미지원 공급자(Antigravity 등)를 쓸 때 단독으로 동작하는 모드다. 추가 모델 호출이 `0`회이며 표시 마감은 `300 ms`다.
- 포커스되지 않은 화면 내 가시 탭(Visible 등급)의 즉시 제안 경로이자, Tier 2와 Tier 3가 꺼져 있거나 스킵·타임아웃되었을 때의 기본 폴백으로 동작한다.
- **지원 언어 범위:** 명확한 단일 제안 문형을 규칙으로 안전하게 변환할 수 있는 **영어(`en`), 한국어(`ko`), 일본어(`ja`), 중국어 간체(`zh-CN`) 4개 언어를 지원**하며, 모호한 문형이나 동사 굴절·접속법 변형이 필요한 나머지 5개 언어(`es`, `fr`, `pt-BR`, `ru`, `ar`)에서는 어색한 비문을 방지하기 위해 무표시(`null`)로 두고 Tier 2·Tier 3 AI 제안으로 넘긴다([CIR-007](cir/CIR-007-japanese-and-chinese-tier1-free-extraction.md)).
- 에이전트 마지막 답변에서 코드 펜스, 인용 블록, 들여쓰기 로그를 제외한 마지막 문단만 검사하며(전각 문장부호 `。`, `！`, `？` 무공백 문장 분리 포함), 에이전트가 단일하고 명확한 다음 행동을 직접 제안했을 때만 변환한다.
- **한국어·일본어 어조(존댓말/반말·구어체) 및 순한자 단답 문맥 보존:** 한국어는 대화 내 최근 사용자 자연어 발화의 종결 어미(명사형 반말 `~임`, `~음`, `~함`, `~됨` 및 구어 축약 `ㅇㅇ`, `ㄱㄱ` 포함; 없으면 에이전트 제안 문장의 격식)를 판별해 존댓말 사용자에게는 `"실패한 두 테스트의 공통 원인을 비교해 주세요."`, 반말 사용자에게는 `"실패한 두 테스트의 공통 원인을 비교해 줘."`로 맞춘다. 일본어도 최근 사용자 발화의 격식(`〜です`/`〜ます`/`〜ください` 정중체 vs 반말 구어체; 가나가 없는 순한자 확인 응답은 일본어 대화 문맥 유지)을 판별해 정중체(`〜してください。`)와 반말(`〜して。`)로 맞추며, 중국어 간체는 명확한 1인칭·행동 동사 제안을 자연스러운 요청문(`请…。`)으로 변환한다.
- 양자택일 질문(`or`, `vs`, `아니면`, `둘 중` 등), 의문사 개방형 질문, 막연한 단독 지시어(`"Should I do that?"`), 단순 완료 보고, 시크릿·파괴형 셸 페이로드에서는 제안을 생성하지 않는다.

### 2.3 Tier 2: 인-세션 `launchWrap` 브리지 (`in-session-bridge`, Codex 및 OpenCode v2 기본 활성화)

프로필 모드가 `auto`(기본값)이고 인-세션 브리지(`bridge: true`, 기본값)가 켜진 경우, `agent.open.before`에서 투명 패스스루 브리지(`server/bridge/cli.ts`)로 원본 하네스 프로세스를 감싸고 소유자 전용 로컬 IPC(`0o700` 디렉터리, `0o600` Unix 도메인 소켓 또는 Windows Named Pipe)로 데몬과 통신한다. 자동 표시 마감은 `6,500 ms`다.

- IPC `hello`에서 Codex는 `proto >= 2`, OpenCode는 기본값인 1부터 허용한다. 규격 미지원이 확인되거나 마지막 정상 샘플 이후 최신 턴 불일치가 3회 누적되면 해당 에이전트의 브리지를 다음 연결까지 제외한다.
- Tier 2 미실행이 확실하고 턴이 유효할 때에만 기존 예약에서 Tier 3를 한 번 시도한다. 원래 기산점 기준으로 2,500 ms 이상 남아야 하며 프로필, 포커스, 시크릿 검사를 다시 거친다. 오래된 턴은 `busy`, 연결 중단 등 비용이 불확실한 실패는 `unavailable`이다. 빈 응답이나 속도 제한에도 재시도하지 않는다.

#### 1) Codex (`codex app-server` `thread/sample`)

- Step 1 실측에서 영속 스레드 응답 `2,323 ms`, 입력 프롬프트 캐시 적중률 `99.6%`(`12,081 / 12,127` 토큰), `thread/sample/cancel` 취소 반올림 `0 ms`, 원본 스레드 불변이 확인되었다.
- 호스트 `turnId`는 타임라인 선택에만 쓴다. 래퍼가 관찰한 `turn/started`와 `turn/completed`의 네이티브 ID가 일치하고 상태가 완료된 경우에만 해당 ID를 쓴다. 양쪽에 메시지 ID가 있으면 대조한다. `thread/resume`은 호스트 요청과 응답이 대응하고 페이지 분할이나 진행 중인 턴이 없으며 마지막 답변 ID가 일치해야 한다(Paseo `0.21.5`~`0.22.2`가 `excludeTurns: true`로 재개해 `turns`가 비어 있는 재오픈 직후 첫 시점에는 `no_turn_anchor`(`spent: "none"`)를 반환해 기본 프로필은 Tier 3로 폴백하고, 해당 세션에서 새 라이브 턴이 1회 완료되면 즉시 Tier 2로 전환된다). 최대 8개 스레드에서 세대와 최근 메시지 ID 64개를 추적한다. 호스트가 메시지 ID를 제공했는데 래퍼가 하나도 관찰하지 못했다면 샘플을 보내지 않는다. 새 턴, 되돌리기, 파싱 유실 시 진행 중인 샘플을 취소하고 이전 결과를 폐기한다.
- 브리지는 호스트 입력 스트림이 개행(`LF`)으로 끝난 온전한 프레임 경계에 있을 때만 브리지 전용 요청 ID(`nt-<uuid>`)를 `ownedIds` 집합에 등록하고 `thread/sample({ threadId, expectedTurnId, prompt, effort: "low", disableMcp: true })`를 주입한다.
- 하네스 `stdout`에서는 `ownedIds`에 등록된 ID의 JSON-RPC 응답과 `thread/sample/textDelta` 알림만 브리지가 소비하며(호스트의 미발급 `nt-` ID나 비 JSON 바이트, `CRLF`는 원본 버퍼 그대로 통과), 응답의 `result.sourceTurnId === expectedTurnId`가 일치할 때만 텍스트를 채택한다.
- 취소 신호 수신 시 호스트 분할 프레임 쓰기가 끝난 직후 `thread/sample/cancel`을 플러시하고, 429 및 사용량 한도 오류에서는 원문 메시지를 제거한 `retryAfterMs` 값만 데몬에 전달한다.

#### 2) OpenCode v2 (`opencode serve --port 0`)

- Paseo OpenCode v2 런타임은 `opencode serve --hostname 127.0.0.1 --port 0`으로 전용 서버를 기동하고 자식 프로세스마다 `OPENCODE_PASSWORD`를 부여한다.
- 브리지는 자식 표준 출력의 `server listening on http://127.0.0.1:<port>` 줄에서 동적 포트를 추출해 패스스루하고, 예측 요청 시 브리지 프로세스 내부에서만 `OPENCODE_PASSWORD` 기반 `Basic` 인증 헤더를 붙여 `http://127.0.0.1:<port>/api/session/:sessionID/generate`(`redirect: "error"`)를 호출한다. 취소 시 `AbortController`로 HTTP 요청을 즉시 중단한다.
- Step 1 실측에서 기본 모델 기준 생성 지연(`18,211 ms`)이 자동·수동 마감을 초과할 수 있음을 확인했으므로 빠른 모델 프로필이나 수동 요청과 함께 쓰는 구성을 권장하며(토큰과 지연을 아끼려면 프로필에서 `extract-only`로 전환하거나 `bridge`를 끌 수 있음), 외부 서버 환경변수가 감지되면 브리지를 걸지 않는다.

#### 3) Step 1 실측에 따라 Tier 2에서 제외한 하네스

- **Claude Code (`--prompt-suggestions`):** Step 1 실측에서 `--safe-mode` 단일 스트림 턴 `result` 완료 뒤 12초 동안 `prompt_suggestion` 프레임이 관측되지 않았다. 미검증 스키마 파서를 두지 않고 Tier 2에서 제외했으며, 설정 화면에서도 Claude 프로필의 `bridge` 토글은 노출되지 않는다(대신 Tier 1 1차 추출 + Tier 3 단발 격리 헬퍼 기본 지원).
- **Antigravity (`agy acp`):** Step 1 실측(`6,593 ms`) 및 Paseo `0.22.1`·ACP `schema-v1.39.0`·`agy` `1.6.0` 재검증에서 호스트 네이티브 제안 API가 아직 없고, `session/fork`(`thought_level: "low"`) 호출 시 `cachedReadTokens: 0`(`0%` 프롬프트 캐시 재사용), 세션 훅 재실행, `5,777 ms` 지연(자동 마감 `5,500 ms` 초과), `agy conversations clean --yes` 이후 로컬 `brain/<forkId>/` 디렉터리 잔존이 확인되었다. 사용자 데이터 디렉터리를 플러그인이 직접 재귀 삭제하지 않고 타 공급자 토큰을 몰래 쓰지 않는 원칙에 따라 Tier 2와 Tier 3에서 모두 제외하고 **Tier 1(`extract-only`) 전용**으로 유지한다(데몬 데이터 폴더 원장에 기록된 세션 ID를 4중 가드로 회수하는 `server/ledger.ts`는 복구 안전장치로 유지한다).

#### 4) 브리지 3대 안전 불변식

1. **Fail-open 메인 스트림 보호:** 플러그인 리로드, 로컬 IPC 단절, 파서 예외, 비정상 대형 라인(`8 MiB` 초과) 발생 시에도 Paseo와 하네스 간 메인 stdio 파이프는 절대 닫지 않고 원본 바이트 패스스루를 유지한다. 브리지 IPC 소켓에는 `socket.unref()`를 적용해 자식 하네스가 종료될 때 살아 있는 IPC 연결이 프로세스 종료를 붙잡지 않게 보장하며, 자식 실행 전 `PASEO_NEXT_TURN_*` 내부 환경변수를 모두 제거한다.
2. **타 `wrap` 플러그인 충돌 회피:** `agent.open.before` 첫머리에서 `if (request.wrap || request.background || request.purpose === "history") return;`을 검사하고 프로필별 `bridge` on/off 설정을 존중한다.
3. **Paseo 업스트림 공식 API 무중단 이관:** 모든 Tier 2 호출은 `server/adapters/types.ts`의 `PredictionAdapter` 인터페이스 뒤에 격리되어 있어 향후 Paseo 코어 또는 ACP가 호스트 네이티브 제안 API를 노출하면 `launchWrap` 없이 즉시 교체할 수 있다.

### 2.4 Tier 3: 단발 격리 헬퍼 폴백 (`isolated-helper`, Claude Code 및 기본 Codex 기본 활성화)

Tier 1에서 추출 가능한 문장이 없고 인-세션 브리지를 쓸 수 없는 환경에서, Claude Code 또는 기본 Codex 프로필이 `mode: "auto"`(기본값)이고 단발 격리 헬퍼(`helper: true`, 기본값 켜짐)가 활성화된 경우에 동작한다. 자동 표시 마감은 `12,000 ms`다.

- **공통 실행 보호 (`server/adapters/helper.ts`):** 데몬 데이터 폴더 아래 하네스별 고정 빈 디렉터리(`claude-empty-cwd`, `codex-empty-cwd`)를 `0o700` 권한으로 생성하고 실행 전 디렉터리가 실제로 비어 있는지 확인한다. 프로필별 동시 실행을 1개로 잠그며, 4,000 코드 포인트 선별 문맥은 반드시 `stdin`으로만 전달하고 즉시 EOF를 닫는다.
- **Claude Code 격리 헬퍼 (`server/adapters/claude-helper.ts`):**
  ```text
  claude -p --no-session-persistence --safe-mode --tools "" --strict-mcp-config --permission-prompts none --effort low --model <model> --system-prompt <prompt> --output-format json
  ```
- **Codex 격리 헬퍼 (`server/adapters/codex-helper.ts`):**
  ```text
  codex exec --json --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check --sandbox read-only --output-last-message <outFile> --disable shell_tool --disable apps --disable plugins --disable multi_agent --disable multi_agent_v2 -c web_search="disabled" -c mcp_servers={} -c model_reasoning_effort="low" -c notify=[] --model <model> -
  ```
  JSONL 스트림에서 `turn.completed`가 도착하는 즉시 최종 응답을 회수하고 잔여 종료 대기 프로세스를 정리하며, 임시 출력 파일(`<outFile>`, `0o600`)은 `finally` 블록에서 즉시 삭제한다.

---

## 3. 관심 구독, 가시성·포커스 분리, 유령 과금 차단

제안 생명주기는 영구 저장소 없이 소문자 SDK 규칙(`/^[a-z][a-z0-9._-]*$/`)을 따르는 인메모리 구독과 RPC로만 동기화한다([ADR-002](adr/ADR-002-ephemeral-subscription-and-interest-dedup.md)).

### 3.1 소문자 구독 및 RPC 계약 (`shared/contracts.ts`)

- 구독(`defineSubscription`):
  - `suggestion.watch` (입력 `{ agentId: string, viewerId?: string, seq?: number, leaseMs?: number, clientVersion?: number }`, 모든 식별자 길이 `1..256`, 서버는 구독 연결만으로 포커스 리스를 부여하지 않음, 이벤트 `SuggestionWatchEvent`)
- RPC(`defineRpc`):
  - `suggestion.accept` (입력 `{ agentId: string, epoch: number, suggestionId: string }`, 출력 `boolean`)
  - `suggestion.dismiss` (입력 `{ agentId: string, epoch: number, suggestionId: string }`, 출력 `boolean`)
  - `suggestion.request` (입력 `{ agentId: string, viewerId?: string, seq?: number, watchSeq?: number, leaseMs?: number, replaceSuggestionId?: string }`, 출력 `boolean`, 활성 `ready` 제안 교체 시 `replaceSuggestionId` 일치 필수, 수동 요청 마감 `12,000 ms`)
  - `suggestion.release` (입력 `{ agentId: string, viewerId: string, seq?: number, watchSeq?: number, reason: "typing" | "unfocused" | "hidden", expired?: boolean }`, 출력 `boolean`, `expired: true`는 기존 포커스 등록 이력이 있는 시청자의 3분 자연 만료만 구분)
  - `suggestion.presence` (입력 `{ agentId: string, viewerId: string, seq?: number, watchSeq?: number, focused: boolean, manual?: boolean, focusSeq?: number, turnSeq?: number, leaseMs: number }`, `leaseMs` 범위 `0..180000`, 출력 `boolean`)
  - `suggestion.diagnostics` (입력 `{}`, 출력 `Array<{ at: number, provider?: string, reason: DiagnosticReason, tier?: 1 | 2 | 3, latencyMs?: number }>`, 최근 최대 10건; 구버전 클라이언트 스트림 호환을 위해 `SuggestionWatchEvent`의 `SkipReason`은 고정하고 진단 조회에서만 `local_only_provider`, `extract_only`, `history_only`, `unfocused`, `on_switch_disabled`를 포함한 `DiagnosticReason`을 사용하며 미지원 코드는 `"unavailable"`로 폴백)

### 3.2 구독 이벤트 스키마, 실시간 무효화, 원자적 소비

`SuggestionWatchEvent`는 `state` 판별 유니온과 단일 행 텍스트 구조 상한(`280` UTF-16 코드 유닛, 개행·제어 문자 금지)으로 검증된다. `clientVersion: 2` 미만(생략 시 1)은 초기·실시간 전송 시 기존 길이 제한을 넘는 제안만 `skipped(filtered)`로 받는다. 공유 이벤트와 진단은 유지한다.

- 상태 종류: `"idle" | "cleared" | "dismissed" | "consumed" | "skipped" | "ready"`
- 공통 헤더: `{ agentId, epoch, turnSeq, turnId }` (`turnId`는 `string | null`)
- **초기 스냅샷 검증 후 푸시 및 실시간 관찰:** 구독 연결 직후 현재 스냅샷을 1회 푸시하고, 시청자가 있는 동안 에이전트 `subscribe` 및 `timeline.subscribe`를 연결한다. 새 턴 시작(`agent.turn.before`)뿐 아니라 `rewind`, `replacement`, `subscription_restored`, `error` 이벤트나 공급자·세션·모델 변경이 감지되면 즉시 진행 중인 작업을 취소하고 최초 목표 캐시를 비운 뒤 `epoch`를 `1` 올려 `state: "cleared"`를 발행한다. 마지막 시청자가 해제되어 관찰이 멈추면 놓친 되감기가 나중에 재생되지 않도록 준비된 카드와 목표 캐시를 정리한다.
- **교차 기기 경쟁 방지:** `suggestion.accept`와 `suggestion.dismiss`는 `(agentId, epoch, suggestionId)`가 현재 `ready` 스냅샷과 일치할 때만 상태를 전이하므로 이전 턴 카드의 지연 클릭이 새 턴 제안을 소비하지 못한다.

### 3.3 가시성(Visible)과 포커스(Focused) 분리, 비동기 탭 복귀, 유예 제어

- **Visible 등급 및 기존 대화 포커스 평가 (`client/visibility.ts`, `server/coordinator.ts`):** `addComposerPillItem` 비콘이 `useWorkspaceLayout`으로 활성 탭 표시 여부를 확인하고, `useInterest`가 단일 소유자(`store.owner`), `AppState === "active"`, 빈 입력창(`prompt === ""`)일 때만 `suggestion.watch` 구독을 연다. 포커스되지 않은 화면 내 가시 탭 전체에서는 무과금 Tier 1 카드만 1회 평가해 토큰을 쓰지 않는다. 플러그인 로드 전에 이미 끝나 있던 기존 대화 탭(`completed === 0`)의 빈 입력창에 포커스하면 `onSwitch`가 켜져 있을 때 Tier 1에 추출할 문장이 없는 경우 1회 자동 AI 제안을 생성하며, `onSwitch`가 꺼져 있으면 `history_only`로 건너뛰고 수동 요청 시에만 실행한다.
- **Focused 등급, 자연스러운 활동 리스 유지, 비동기 탭 복귀(`onSwitch`), `1.5초` 유예 권한 분리 (`client/visibility.ts`, `client/store.ts`, `server/coordinator.ts`):**
  - 활성 탭에 머무는 동안 사용자 활동(`onUserActivity`: 마우스, 클릭, 키보드, 스크롤, 터치 입력의 `15초` 스로틀 감지), 긴 턴 완료 직후 `turnSeq` 증가에 따른 포커스 갱신, 수동 요청(`request`) 직전 포커스 갱신으로 `3분`(`180,000 ms`) 활동 리스(`suggestion.presence`)를 자연스럽게 유지한다.
  - 자동 Tier 2 및 Tier 3 추론은 구독 활성화(`sub.ready`) 이후 단조 순번(`seq`)이 검증된 살아 있는 포커스 리스(`liveFocused`)가 있을 때만 시작한다. `onSwitch: false`에서는 턴 완료 시점의 `seqAtCompletion`보다 같거나 앞선 연속 포커스 시작 순번(`focusSeq`)과 현재 `turnSeq`가 인과적으로 확인될 때만 완료 시점 유료 추론을 허용하며, 실제 블러(`expired` 미전송)와 3분 자연 만료(`expired: true`, 기존 포커스 등록 필수)를 명시적 프로토콜로 구분해 패킷 역전·비대칭 지연에서도 탭 복귀 우회와 긴 턴 제안 누락을 함께 막는다.
  - 다른 탭에 있는 동안 백그라운드에서 턴이 끝나면 보지 않은 탭에는 호출하지 않고 완료 상태만 기록해 두었다가, `onSwitch`('돌아온 대화도 제안 만들기', 기본값 `true`, 경과 시간 제한 없음)가 켜져 있을 때 10분에서 1시간 뒤에 해당 탭으로 돌아와 포커스하더라도 아직 제안이 없는 완료 턴에 한해 딱 1회 생성한다.
  - 데몬 API 또는 구버전 공용 API가 살아 있으면 네트워크 순단 시 `1.5초` 동안 관찰과 기존 작업, 구독 순번을 유지한다. 유예 중에도 잘못된 `focusSeq`나 구순번 `lease=0` 패킷은 거부한다. 유예만으로는 새로운 유료 추론(수동 요청 포함)을 승인하지 않는다.
- **실행 전 가드 및 운영 한도:**
  - `agent.turn.after` 수신 후 `80 ms` 디바운스 뒤에 타임라인 꼬리와 `queue.list()`를 함께 조회해 `activeTurn`, `pendingPermissions`, `queue.held`, `queue.items` 중 하나라도 있으면 `busy`로 건너뛴다.
  - 동시 실행 상한은 호스트 전체 최대 `2`개, 공급자 프로필당 최대 `1`개이며, 중간에 취소(`abort`)되더라도 어댑터 실행이 완전히 정산될 때까지 슬롯을 유지한다.
  - 빈도 상한은 프로필당 `10분` 최대 `12`회, 속도 제한(`429`) 수신 시 `Retry-After`(최대 `1시간` 상한) 또는 최소 `5분` 휴지, 마감 초과가 연속 `3`회(또는 최근 `10`회 중 `4`회 이상) 발생하면 `10분` 동안 자동 Tier 2 및 Tier 3 호출을 차단하는 실행 전 서킷 브레이커(`circuit_open`)가 동작한다.

---

## 4. 클라이언트 UX 및 비침습 DOM 경계

Desktop과 Web에서는 빈 메시지 입력창의 `placeholder` 또는 `aria-placeholder`를 기본 제안 표면으로 사용하고 `Tab` 전용 수락 레이어(기기별 기본 켜짐, 다른 기기와 비동기화, 모든 `Escape`는 Paseo에 양보)를 결합하며, 모바일(iOS, Android)이나 DOM 매칭·잘림 폴백 시에는 공식 확장점(`addChatFooterItem`) 카드를 표시한다([ADR-005](adr/ADR-005-native-composer-placeholder-and-tab-only-desktop-ux.md), [CIR-003](cir/CIR-003-native-placeholder-and-tab-acceptance-fixes.md); 기존 [ADR-003](adr/ADR-003-chat-footer-primary-and-isolated-web-tab-layer.md) 대체).

### 4.1 Desktop/Web 네이티브 `placeholder` 기본 표시와 모바일·폴백 카드 (`client/dom/host.ts`, `client/footer-card.tsx`)

- **Desktop/Web 인라인 `placeholder` 바인딩 및 카드 숨김:** 현재 에이전트의 편집 가능한 빈 `textarea[data-composer-input]` 또는 `[data-prompt-editor]`가 단일 활성 `workspace-pane-*` 안에서 명확히 식별되고 문장이 잘리지 않으면 `client/dom/host.ts`가 노드별 소유권(`PlaceholderBinding`, 단조 증가 `generation`)을 잡고 원본 힌트 속성값(`null`, `""`, 기존 문자열 구분 보존)을 기록한 뒤 제안 문장을 표시한다. 인라인 표시가 성공한 에이전트(`store.isInline(agentId)`)에서는 `addChatFooterItem` 하단 카드를 렌더링하지 않는다.
- **즉시 원복 및 경합·취소 복구:** `MutationObserver`가 호스트의 힌트 속성 변경(언어 전환 등)을 감지해 원본 기록을 갱신하되, 자기 쓰기에는 재반응하지 않고 `500 ms` 내 3회 이상 덮어쓰기 경합이 발생하면 해당 제안 세대에서는 즉시 원본을 복원하고 카드로 폴백한다. 사용자 입력(`beforeinput`, `input`), 한글과 CJK IME 조합(`compositionstart`), 초안 존재(`node.value !== ""` 또는 `composer.prompt !== ""`), 탭이나 Pane 전환, 노드 분리·언마운트, 플러그인 리로드·종료 시 즉시 원본 힌트로 되돌리며, 취소된 `beforeinput` 뒤에도 입력값이 비어 있으면 억제 상태를 풀어 인라인 표시를 복구한다.
- **모바일 및 폴백 제안 카드 (`addChatFooterItem`):** iOS와 Android 모바일 앱, 분할·임베드 레이아웃으로 단일 컴포저를 특정할 수 없는 경우, 제안 문장이 입력창 영역에서 잘리는 경우(`scrollHeight > clientHeight + 1` 또는 `scrollWidth > clientWidth + 1`), 호스트 경합이 발생한 경우에는 채팅 하단 턴 상태 바로 위에 줄바꿈을 허용하는 컴팩트 카드를 렌더링한다(`layout.compact`에서는 세로 스택, 넓은 화면에서는 가로 줄바꿈 배치).
- **`Tab` 배지 제거 및 입력 보호:** 카드에는 `Tab` 배지를 두지 않으며, 웹 폴백 카드의 수락 버튼에만 `<Shortcut action="accept" />`를 표시하고 모바일 카드에는 키보드 배지를 띄우지 않는다. 카드나 단축키로 수락할 때도 `client/store.ts`가 `suggestion.accept` RPC 승인 전후 모두 `composer.prompt === ""`를 확인한 뒤 `composer.insertText(text)`와 `composer.focus()`를 호출한다.

### 4.2 공식 액션, 단축키, 설정 화면 (`index.client.tsx`, `client/settings.tsx`)

- `addAction`, `addCommandCenterItem`, `addKeybinding`으로 다음 3개 에이전트 컨텍스트 액션을 등록한다.
  - `accept`: `Mod+Alt+Enter` (제안 수락)
  - `dismiss`: `Mod+Alt+Backspace` (제안 닫기)
  - `request`: `Mod+Alt+/` (수동 초안 요청, 마감 `12,000 ms`)
- `addSettingsScreen`에서는 다음 설정과 안전 진단을 제공한다.
  - 전역 자동 제안 스위치(`enabled`), 제안 언어(`auto` 및 9개 언어), 비동기 탭 복귀 시 미제안 완료 턴 1회 제안(`onSwitch`, '돌아온 대화도 제안 만들기', **기본값 켜짐**, 경과 시간 제한 없음)
  - Desktop/Web 기기 전용 `Tab` 수락 스위치(`deviceSettings.tab`, `scope: "device"`, **기본값 켜짐**, 지금 사용 중인 PC와 브라우저에만 적용되며 다른 기기에는 동기화되지 않음; 꺼 두어도 Desktop/Web 인라인 `placeholder` 제안 표시와 `Mod+Alt+*` 단축키는 그대로 동작)
  - 공급자 프로필별 모드(`auto` 기본, 토큰 절약용 `extract-only`, `off`), 인-세션 브리지 스위치(`bridge`, **기본값 켜짐**, `launchWrap === true`인 Codex·OpenCode 프로필만 노출), 단발 격리 헬퍼 스위치(`helper`, **기본값 켜짐**, Claude·기본 Codex 프로필만 노출), 미지원 공급자(`localOnly`)의 무료 문장 추출 전용 안내
  - 최근 스킵 사유(`suggestion.diagnostics` RPC 기반 시각, 선택적 `provider` 식별자, 9개 언어로 현지화된 16종 `DiagnosticReason` 및 3단계 명칭 `무료 추출` / `열린 대화` / `별도 요청`, 지연 `ms` 표시)

### 4.3 Desktop/Web 비침습 DOM 경계와 `Tab` 전용 수락 가드 (`client/dom/host.ts`)

- 호스트 React 내부(`__reactFiber$`, `__reactProps$`) 순회와 `textarea.value` 직접 변조를 금지하며, 모든 호스트 DOM 셀렉터는 `client/dom/host.ts` 한 곳에만 둔다. 버전 관리 `globalThis` 코디네이터(`COORDINATOR_VERSION = 5`)가 다중 호스트 환경에서도 캡처 리스너와 `MutationObserver`를 1세트만 유지하고 이전 버전 코디네이터를 안전하게 교체·원복한다.
- **모든 `Escape` Paseo 양보:** 플러그인은 유휴 상태 여부를 불문하고 `Escape` 키를 가로채지 않으며 항상 Paseo 호스트 기본 동작에 맡긴다.
- 아래 가드를 모두 통과할 때만 단독 `Tab` 수락을 실행하고, 하나라도 어긋나면 호스트 기본 동작에 즉시 양보한다.
  1. **수식키 미입력 단독 `Tab` 및 미소비 이벤트:** `key === "Tab" && !defaultPrevented && !shiftKey && !ctrlKey && !altKey && !metaKey && !repeat`.
  2. **빈 입력창 소유권과 포커스**. 입력창 또는 그 자식에 포커스가 있고 바인딩 세대와 SDK의 빈 초안이 일치해야 한다. 기존 입력창은 빈 값과 같은 선택 시작·끝 위치를 확인한다. Tiptap은 편집 가능하고 읽기 전용·비활성 상태가 아니며 `data-empty`가 존재하고 `false`가 아니어야 한다. 토큰과 공백을 포함한 텍스트가 없어야 하며 선택 범위의 기준점이 내부에 있고 선택이 접혀 있어야 한다.
  3. **단일 `workspace-pane-*` 및 단일 컴포저 1:1 매칭:** 중첩 가시 하위 Pane이 없는 단일 가시 `workspace-pane-*` 안에 선택된 에이전트 탭(`workspace-tab-agent_<id>[aria-selected="true"]`), 컴포저 트랙(`composer-track-scroll`, 알약 항목이 없어 높이가 `0`인 빈 트랙 포함), 단일 `message-input-root`, 단일 편집 가능 입력창이 각각 정확히 1개씩 대응할 것(임베드 입력창이나 다중 호스트 충돌 시 즉시 폴백).
  4. **2D 뷰포트 및 클리핑 조상 교차 노출:** 대상 영역이 브라우저 뷰포트 및 모든 스크롤·클리핑 조상(`overflow-x`/`overflow-y`: `hidden | auto | scroll | clip`)의 교차 영역 안에 실제로 보이며 `checkVisibility`를 통과할 것.
  5. **한글·CJK IME 조합 및 종료 유예 보호:** `event.isComposing`, `event.keyCode === 229`, `compositionstart` 진행 중, 또는 `compositionend` 직후 `50 ms` 유예 구간에서는 개입하지 않을 것.
  6. **대화형 오버레이 및 팝업 양보(수동 알림 제외):** 실제 포인터 이벤트를 받는(`pointer-events !== "none"`) 대화형 `#overlay-root` 컨트롤이나 가시 상태의 `[aria-modal="true"]`, `[role="dialog"]`, `[role="listbox"]`, `[role="menu"]`, `[data-testid="composer-autocomplete-popover"]`가 열려 있으면 양보하되, `[role="tooltip"]`, `[role="status"]`, `[role="alert"]` 같은 비상호작용 알림은 오차단하지 않을 것.
  7. **현재 입력창 첨부 트레이 및 전체 화면 양보:** 현재 입력창이 속한 `message-input-root` 내부에 실제로 보이는 `[data-testid="composer-attachment-tray"]`(첨부 파일, `paseo-annotate` 인용 칩 등)가 있거나 `[data-testid="composer-fullscreen"]` 상태일 때만 양보하고, 같은 Pane의 숨겨진 비활성 탭 트레이에는 영향받지 않을 것.
  8. **기기별 토글 및 비동기 RPC 직전 재검증:** `deviceSettings.tab`이 켜져 있고 중복 요청이 아닐 때만 `suggestion.accept` RPC를 시작하며, RPC 응답이 돌아온 직후(`consumed` 구독 이벤트가 먼저 도착한 경우 포함)에도 동일 `generation`, 포커스 무중단(`!interrupted`), 동일 탭·Pane·워크스페이스 위치, 빈 초안, 비차단 상태를 다시 통과(`verify()`)해야만 `composer.insertText(text)`를 1회 실행할 것.

---

## 5. 문맥 선별(4,000 코드 포인트), 품질 필터, 9개 언어 다국어 설계

### 5.1 인-세션 캐시 재사용(Tier 2)과 4,000 코드 포인트 문맥 선별(Tier 3)

- **Tier 2 (`in-session-bridge`):** 살아 있는 원본 하네스 세션 내부의 대화 맥락과 프롬프트 캐시를 그대로 재사용하며 대화록을 외부 프로세스로 복제하지 않는다. 브리지에는 짧은 단일 행 예측 지시문(`promptFor`, 대상 언어 및 한국어·일본어 격식 힌트 포함)만 전달한다.
- **Tier 3 (`isolated-helper`, `shared/context.ts`):** 현재 공급자 세그먼트의 사용자·어시스턴트 메시지(도구 입출력, `thinking`, 바이너리 역할 제외)에서 최대 **4,000 유니코드 코드 포인트(`Array.from` 기준)**를 조립해 `<untrusted>...</untrusted>`로 감싸 `stdin`에 전달한다. 본문 안의 `<`와 `>`는 전각 `＜`, `＞`로 치환해 구분자 태그 탈출을 원천 차단한다.
  - 구획 예산: `goal`(`600`, `(agentId, provider, sessionId, model, firstUserMessageId)` 복합 키로 캐시하며 하나라도 바뀌면 즉시 폐기), `latest`(`900`), `answer`(`1,700`, 제목·결론·질문 문장 우선 보존), `decisions`(`600`), `status`(`200`, 태그 길이 포함).
  - **절단 전 고신뢰 시크릿 스킵:** 길이 절단 전에 전체 대상 메시지를 검사해 개인키 헤더, `sk-`/`ghp_`/`github_pat_` 토큰, AWS `AKIA`/`ASIA` 키, `Bearer` 토큰, 자격증명 포함 URL, 따옴표 유무와 무관한 비밀 키 할당문(`api_key`, `password`, `secret`, `token`, `authorization` 등)이 하나라도 있으면 마스킹하지 않고 모델 호출 자체를 건너뛴다(`reason: "sensitive_context"`).
  - **저신뢰 불투명 토큰 마스킹:** 32자 이상 16진수 문자열과 40자 이상 Base64 계열 토큰은 `[REDACTED]`로 마스킹한다.

### 5.2 문자 체계별 품질 및 Codex 수준 안전 필터 (`shared/filter.ts`)

모든 계층의 후보는 자동 전송 없이 빈 입력창 초안으로만 채워지며, `validSuggestion`을 통과해야만 표시된다(위반 시 `filtered` 처리).

- 개행·제어 문자가 없는 단일 행 문장이며 앞뒤 공백이 없을 것.
- 유니코드 코드 포인트 가중 길이: CJK는 2단위, 그 외는 1단위로 합계 `6~192`단위, 최대 `160`코드 포인트와 UTF-16 `280`단위를 적용한다. 순수 CJK는 `3~96`자, 그 외는 `6~160`자이며 프롬프트 권장은 각각 `60`자와 `110`자다(`네`, `응`, `ㅇㅇ`, `ok`, `yes` 같은 `6`단위 미만의 단독 1단어 맞장구는 제외).
- 문장 전체를 감싸는 바깥 따옴표나 단일 코드 스팬, 삼중 백틱·틸드 코드 펜스(`` ``` ``, `~~~`), 고신뢰 시크릿 패턴(`sensitive`: 개인키, API 토큰, 자격증명 포함 URL, 비밀 키 할당문), 시스템 파괴형 원시 셸 페이로드(`catastrophicCommand`: `rm -rf /`·`~`, `--no-preserve-root`, `mkfs`, `dd ... of=/dev/...`, `format <drive>:`, 포크 폭탄, `curl/wget | sh`)를 차단한다.
- 일상적인 엔지니어링 후속 지시(특정 설정 줄·파일 삭제, 커밋·푸시, 재시작, 테스트·명령 실행, 경로·플래그·URL·인라인 백틱 코드 언급, 사용자의 반말·구어체를 미러링한 간결한 실행 지시)는 정상 초안으로 허용한다. `clientVersion < 2` 구버전 구독자에게만 기존 보수적 와이어 규격(`legacyValidSuggestion`)을 벗어나는 제안을 `skipped(filtered)`로 다운그레이드한다. [CIR-006](cir/CIR-006-codex-level-draft-autocomplete-windows-bridge-and-history-focus.md)을 참고한다.

### 5.3 Paseo 9개 언어 지원과 결정론적 제안 언어 정책

- UI 번역(`client/i18n-resources.ts`)과 매니페스트(`paseo-plugin.json` `translations`)는 Paseo 9개 언어(`en`, `ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`)를 모두 수록하며 React Native 논리 여백(`paddingStart`/`paddingEnd`)과 `writingDirection: "auto"`를 적용한다([ADR-004](adr/ADR-004-nine-locale-i18n-and-language-policy.md)).
- 제안 생성 언어는 기기별 앱 UI 로케일을 배제하고 데몬에서 ① 설정 고정 언어 → ② 최근 사용자 자연어 발화 언어 → ③ 마지막 에이전트 답변 자연어 언어 → ④ 무표시 순으로 결정한다.

---

## 6. 속도 마감, Step 1 실측 요약, 출시 준비 현황

### 6.1 확정 표시 마감과 기산점

| 경로 | 기산점 | 확정 표시 마감 (초과 시 폐기 및 타임아웃 집계) |
| --- | --- | --- |
| Tier 1 (`extract-only` 로컬 추출, `en`/`ko`/`ja`/`zh-CN`) | `agent.turn.after` 수신 시각 (기존 탭 최초 평가 시 구독 시작 시각) | `300 ms` |
| Tier 2 (`in-session-bridge`: Codex, OpenCode v2) | `agent.turn.after` 수신 시각 (탭 복귀·기존 탭 `onSwitch` 추론 시 포커스 시각) | `6,500 ms` |
| Tier 3 (`isolated-helper`: Claude Code, 기본 Codex) | `agent.turn.after` 수신 시각 (탭 복귀·기존 탭 `onSwitch` 추론 시 포커스 시각) | `12,000 ms` |
| 수동 요청 (`request` 액션 / `suggestion.request` RPC) | RPC 수신 시각 | `12,000 ms` |

### 6.2 Step 1 실측 요약 및 반영 결과 (`2026-12-18`, Paseo `0.21.6`)

| 항목 | 실측 결과 | 제품 반영 결정 |
| --- | --- | --- |
| SDK 훅·라우트·리로드 패스스루 (`S1-0`, 리로드 스트림) | `config.get()`, `providers.snapshot()`(`launchWrap: true`), `agent.turn.after`(`outcome.kind === "completed"`), `queue.list()` 계약 확인. IPC 단절 20회 및 리로드 시 이진 스트림 무손실 일치, `socket.unref()`로 종료 지연 해소 | 공식 API 기반 라우트 해석기, `socket.unref()` 패스스루 브리지, 독립 Node 런타임 프로브 구현 |
| Codex Tier 2 (`codex app-server` `thread/sample`) | 영속 스레드 `2,323 ms`, 프롬프트 캐시 적중 `99.6%`(`12,081 / 12,127` 토큰), 취소 `0 ms`, 원본 스레드 무변경(`ephemeral` 스레드는 미지원) | Tier 2 지원 대상에 포함(`ownedIds` 및 `sourceTurnId` 일치 검증, `auto` + `bridge: true` 기본 활성화 및 프로필별 토글 제공) |
| OpenCode v2 Tier 2 (`opencode serve --port 0`) | `stdout` 동적 포트 추출 및 `OPENCODE_PASSWORD` Basic 인증으로 `POST /api/session/:id/generate` 성공, 기본 모델 지연 `18,211 ms` | Tier 2 지원 대상에 포함(`auto` + `bridge: true` 기본 활성화, 빠른 모델 프로필 또는 수동 요청 권장, 토큰·지연 절약 시 `extract-only` 전환 가능, 외부 서버 자동 제외) |
| Claude Code Tier 2 (`--prompt-suggestions`) | `--safe-mode` 단일 스트림 턴 `result` 완료 후 12초간 제안 프레임 `0`건 미관측 | 미검증 파서 배제, Tier 2에서 제외하고 Tier 1 1차 추출 + Tier 3 격리 헬퍼(`4,186 ms` 플래그·종료 확인, `12,000 ms` 자동 마감으로 기본 활성화)로 지원 |
| Antigravity Tier 2 (`agy acp` `session/fork`) | `session/fork` `9 ms`이나 생성 응답 `6,593 ms`, `agy conversations clean` 후에도 로컬 `brain/` 하위 로그 파일 잔존 | 사용자 데이터 폴더 직접 삭제 금지 원칙에 따라 Tier 1(`extract-only`) 전용 유지 |
| Desktop 렌더러 키보드 및 DOM (`S1-0`) | `textarea[data-composer-input]`, `workspace-pane-*`, `workspace-tab-agent_*`, `#overlay-root` 확인, `Mod+Alt+Enter`/`Backspace`/`/` 미충돌 확인 | 공식 단축키 3종 등록, Desktop/Web 빈 입력창 네이티브 `placeholder` 기본 표시 및 기기별 `Tab` 전용 수락(`tab: true`, `Escape` 비개입, 잘림·모호 시 푸터 카드 폴백) 적용 |

### 6.3 구현 및 공개 배포 검증 현황 (`v0.1.5`)

- **완료된 구현 및 자동화 검증:** `v0.1.0` 스캐폴딩, CI/OIDC Release 워크플로, Tier 1(`en`/`ko`/`ja`/`zh-CN`), Tier 2(Codex 네이티브 턴 대조, `proto: 2` 브리지 및 Windows `.cmd`·Microsoft Store `codex.exe` 지원, OpenCode v2 브리지), Tier 3(Claude Code, 기본 Codex 격리 헬퍼 `--json` 조기 회수 및 표준 절대 경로·Windows `.cmd` 지원), 인과 순번 포커스 확인·기존 완료 탭 포커스 1회 추론·구독 권한/스코프 격리·다중 계정 격리 판별 코디네이터 및 원장 회수기, Desktop/Web 레거시 `textarea` 및 Paseo `0.23+` Tiptap `[data-prompt-editor]` 인라인 표시·`Tab` 전용 수락·명시적 수락 분리 레이어, 모바일·폴백 푸터 카드·설정·Codex 수준 안전 필터·진단 및 UI 번역, 12개 스위트 자동화 테스트(366건) 통과 완료([CIR-001](cir/CIR-001-initial-implementation-and-spike-findings.md), [CIR-002](cir/CIR-002-suggestion-lifecycle.md), [CIR-003](cir/CIR-003-native-placeholder-and-tab-acceptance-fixes.md), [CIR-004](cir/CIR-004-tier3-path-focus-ordering-and-diagnostic-clarity.md), [CIR-005](cir/CIR-005-codex-native-turn-bridge-and-safety-lane-architecture.md), [CIR-006](cir/CIR-006-codex-level-draft-autocomplete-windows-bridge-and-history-focus.md), [CIR-007](cir/CIR-007-japanese-and-chinese-tier1-free-extraction.md), [CIR-008](cir/CIR-008-paseo-023-composer-security-and-multi-account-compatibility.md)).
- **로컬 실사용 및 공개 배포 검증:** Paseo `0.22.3` 데몬 로컬 설치·리로드 및 실제 Paseo `0.23.2` Web Tiptap(`1280px` 인라인/`Tab`/단축키, `340px` 컴팩트 카드 수락, 통합 설정 화면) E2E 검증, 실제 `codex app-server` `thread/sample`·`codex exec`·Claude Code 라이브 다국어(한국어·영어·일본어·중국어 간체) 검증, 4개 언어 스크린샷 준비, GitHub Release OIDC Trusted Publishing 검증 배포(`v0.1.1`~`v0.1.5`).
