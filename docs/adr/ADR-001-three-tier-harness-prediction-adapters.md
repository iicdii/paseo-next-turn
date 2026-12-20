# ADR-001: 인-세션 `launchWrap` 브리지 기반 3-Tier 예측 어댑터와 업스트림 무중단 전환 전략

## 상태

승인됨

- 날짜: 2026-12-18
- 정한 사람: 유지보수자
- 관련: [ADR-002](ADR-002-ephemeral-subscription-and-interest-dedup.md), [ADR-004](ADR-004-nine-locale-i18n-and-language-policy.md), [CIR-001](../cir/CIR-001-initial-implementation-and-spike-findings.md), [아키텍처 사양서](../architecture.md)

## 맥락

에이전트 답변 턴이 끝난 직후 다음 발화 초안 1문장을 제안하려면 별도 API 키나 외부 프록시 없이 사용자가 현재 대화에서 선택한 공급자 경로, 인증, 모델을 그대로 따라야 한다. 본 에이전트 세션을 끊거나 타임라인을 오염시키지 않으면서도, 매 턴 외부 CLI를 콜드 스타트로 새로 띄워 잘린 대화록을 다시 과금하는 지연을 피하고 원본 세션의 대화 맥락과 프롬프트 캐시를 재사용할 수 있어야 한다.

Paseo `0.21.5+` 공식 플러그인 SDK(`agent.open.before`의 `PluginLaunchWrap`, `paseo.providers.snapshot()`, `paseo.config.get()`)와 Paseo `0.21.6` 데몬 런타임에서 4대 코딩 하네스(`codex`, `claude`, `opencode`, `antigravity`)를 대상으로 Step 1 실측을 수행해 다음 사실을 확인했다.

- Paseo 공식 `agent.open.before` 훅은 `paseo.providers.snapshot()`에서 `launchWrap: true`를 광고하는 공급자 프로세스를 `[...wrap, command, ...args]`로 시작한다. 단, Paseo가 자식 실행 전 `ELECTRON_RUN_AS_NODE` 환경변수를 제거하므로 검증된 독립 Node 런타임을 확보할 수 없거나 Windows `.cmd`/`.bat` 스크립트 대상일 때는 래퍼를 생략해야 한다.
- 하네스별 Step 1 인-세션 브리지 및 격리 헬퍼 실측 결과는 다음과 같이 갈렸다.
  - **Codex (`codex app-server` `thread/sample`):** 이미 `experimentalApi: true`로 열린 동일 `LF` 구분 stdio JSON-RPC 파이프 위에서 브리지 전용 요청 ID 집합(`ownedIds`)으로 `thread/sample`(`effort: "low"`, `disableMcp: true`)과 `thread/sample/cancel`을 호출해 영속 스레드 지연 `2,323 ms`, 입력 프롬프트 캐시 적중률 `99.6%`, 취소 반올림 `0 ms`, 원본 스레드 무변경, `sourceTurnId` 일치 검증을 통과했다.
  - **OpenCode v2 (`opencode serve --port 0`):** Paseo v2 런타임이 전용 로컬 서버를 동적 포트로 띄우고 자식마다 `OPENCODE_PASSWORD`를 부여한다. 브리지가 표준 출력에서 동적 포트를 추출하고 브리지 내부에서만 `OPENCODE_PASSWORD` Basic 인증(`127.0.0.1` 고정, `redirect: "error"`)으로 `POST /api/session/:sessionID/generate`를 호출할 수 있음을 확인했다. 다만 실측 기본 모델 기준 지연(`18,211 ms`)이 커서 빠른 모델 프로필이나 수동 요청 위주의 사용이 적합하며(느린 모델에서는 설정에서 무료 추출 전용으로 전환 가능), 외부 서버 연결 환경은 자동 제외해야 한다.
  - **Claude Code (`--prompt-suggestions`):** `--safe-mode` 단일 스트림 턴 `result` 완료 뒤 12초 동안 `prompt_suggestion` 프레임이 `0`건으로 관측되지 않았다. 미검증 스키마를 추정해 파서를 두는 대신 Tier 2 대상에서 제외하고, 플래그 수용과 종료가 검증된 단발 격리 헬퍼(`claude -p --no-session-persistence --safe-mode ...`, `4,186 ms`)를 Tier 3 폴백(`6,500 ms` 자동 마감)으로 제공하는 것이 안전하다.
  - **Antigravity (`agy acp`):** 인-세션 `session/fork` 자체는 `9 ms`에 동작했으나 포크 생성 응답이 `6,593 ms`로 당시 Step 1 자동 마감 기준(`2,500 ms`)을 넘겼고, 공식 `agy conversations clean -y <id>` 실행 뒤에도 로컬 `brain/` 디렉터리 아래 대화 로그 파일이 남았다. 사용자 데이터 폴더를 플러그인이 직접 재귀 삭제하지 않는 원칙에 따라 Tier 2와 Tier 3에서 모두 제외하고 Tier 1(`extract-only`) 전용으로 유지해야 한다.
- Paseo는 에이전트당 하나의 `wrap`만 허용하므로 다른 플러그인이 먼저 `request.wrap`을 설정한 환경에서는 브리지를 걸 수 없으며, 향후 Paseo 코어나 ACP가 공식 인-세션 제안 API를 출시하면 `launchWrap` 없이 호스트 네이티브 API로 전환하는 것이 가장 단순하다.

### 선택지

#### A. Paseo 코어에 인-세션 제안 API가 추가될 때까지 로컬 추출(`extract-only`)만 단독 유지

- 장점: 프로세스 래핑, 토큰 소비, 하네스별 프로토콜 호환성 부담이 없다.
- 단점: 에이전트가 마지막 문단에 명시적인 저위험 후속 행동을 제안하지 않은 일반 답변에서는 제안을 만들 수 없다.

#### B. 별도 API 키를 입력받거나 타 공급자 및 경량 모델로 순회 폴백하는 외부 HTTP 호출

- 장점: 하네스 프로토콜과 무관하게 단일 HTTP 클라이언트로 구현할 수 있다.
- 단점: 구독 사용자에게 별도 과금 키를 요구하고, 사용자가 고르지 않은 공급자나 엔드포인트로 대화 문맥이 유출되는 보안 문제가 생긴다.

#### C. 매 턴 별도 외부 헬퍼 CLI를 콜드 스타트로 실행하는 방식만 주력으로 사용

- 장점: 원본 하네스 stdio 파이프를 감싸지 않고 독립 프로세스로만 실행된다.
- 단점: 매번 프로세스를 새로 기동해 4,000 코드 포인트 잘린 문맥을 재전송하므로 원본 세션의 프롬프트 캐시를 재사용하지 못하고, 콜드 스타트 지연과 중복 입력 토큰 과금이 발생하며 다른 플러그인의 `agent.open.before` 환경과도 분리된다.

#### D. Paseo 백그라운드 에이전트(`permission: "deny"` 등)를 헬퍼로 생성해 추론 수행

- 장점: Paseo가 공급자 실행 환경을 대신 조립해 준다.
- 단점: 예측마다 영구 에이전트 레코드가 남고 타 플러그인의 `agent.create`, `agent.open.before` 훅을 오염시키며 헬퍼 완료가 다시 `agent.turn.after`를 부르는 재귀 루프 위험이 커서 비영구 제안 원칙에 어긋난다.

#### E. 무과금 로컬 추출 1차 경로(Tier 1, 토큰 절약 시 단독 선택 가능) + 실측 통과 하네스 인-세션 브리지 기본 활성화(Tier 2: Codex, OpenCode v2) + 단발 격리 헬퍼 폴백 기본 활성화(Tier 3: Claude Code, 기본 Codex) + Paseo 업스트림 네이티브 API 무중단 전환 준비

- 장점: 매 턴 무과금 로컬 추출(Tier 1)을 먼저 시도한 뒤, 실측이 완료된 Codex와 OpenCode v2에서는 원본 세션의 대화 맥락과 프롬프트 캐시를 그대로 재사용하는 인-세션 브리지(Tier 2, `3,500 ms` 마감)를, Claude Code와 `wrap` 미사용 기본 Codex 환경에서는 단발 격리 헬퍼(Tier 3, `6,500 ms` 마감)를 기본(`mode: "auto"`, `bridge: true`, `helper: true`)으로 제공해 설치 직후 자연스러운 AI 제안을 받을 수 있다. 토큰을 아끼고 싶은 사용자는 프로필마다 `extract-only`('무료 문장 추출만')로 전환하거나 브리지·헬퍼를 끌 수 있고, 향후 Paseo 공식 API 출시 시 동일 어댑터 인터페이스 뒤에서 무중단 전환할 수 있다.
- 단점: 하네스별 브리지 스트림 다중화(`server/bridge/`)와 독립 Node 런타임 프로브를 유지해야 하며, 기본 자동 모드에서 추가 토큰이 소비될 수 있다는 점과 Tier 3 격리 헬퍼의 관리 정책 훅 예외 및 타 플러그인 실행 설정 미적용 한계를 설정 화면과 문서에 고지해야 한다.

## 결정

**선택지 E를 채택**하고 선택지 B와 D는 기각한다(선택지 C의 무저장, 무도구 단발 실행은 Claude Code와 기본 Codex의 Tier 3 보조 폴백으로만 한정한다). 라우트 해석, 브리지 프로토콜, 격리 폴백 계약의 정본은 [`docs/architecture.md`](../architecture.md) 2절에 둔다.

- **전 공급자 자동 기본값과 토큰 절약 선택지:** 프로필 기본값은 `{ mode: "auto", bridge: true, helper: true }`로 두어 자격 있는 공급자에서 설치 직후 AI 제안과 무료 추출이 함께 동작하게 하고, 토큰을 절약하려는 사용자가 설정 화면에서 공급자 프로필별로 `extract-only`('무료 문장 추출만')를 고르거나 `bridge`와 `helper` 스위치를 끌 수 있게 한다(Antigravity 등 미지원 공급자는 `extract-only` 전용으로 표시한다).
- **공통 라우트 해석 (Fail-closed):** `~/.paseo/config.json` 직접 읽기를 금지하고 공식 `paseo.config.get()`, `paseo.providers.snapshot()`, `paseo.agents.ref(id)`로 기반 하네스, `launchWrap` 지원 여부, `extends` 체인, `command`, `env`, 세션 ID, 모델을 해석한다. 해석이 불명확하면 즉시 Tier 1(`extract-only`)로 닫히며 `env` 값은 로그, 진단, 이벤트에 절대 노출하지 않는다.
- **Tier 1 (`extract-only`, 전 공급자 1차 경로·폴백 및 토큰 절약 모드):** 모든 공급자에서 매 턴 먼저 실행되어 `ko`(존댓말과 반말 보존)와 `en`의 단일 저위험 후속 제안을 `300 ms` 마감 안에 추가 호출 `0`회로 변환하며, `extract-only` 모드 선택 시 단독 경로로 동작한다.
- **Tier 2 (`in-session-bridge`, `agent.open.before` `PluginLaunchWrap` 기반, 자동 마감 `3,500 ms`, 기본값 켜짐):** Step 1 실측을 통과한 **Codex**(`codex app-server` `thread/sample`, `ownedIds` 및 `sourceTurnId` 일치 검증)와 **OpenCode v2**(`opencode serve --port 0` 동적 포트 추출 및 브리지 내부 `OPENCODE_PASSWORD` Basic 인증, 외부 서버 환경 자동 제외)에서 지원한다. Claude Code(`--prompt-suggestions` 미관측)와 Antigravity(`agy acp` 지연 및 `brain/` 로그 잔존)는 Tier 2에서 제외한다. 모든 브리지는 다음 **3대 안전 불변식**을 지킨다.
  1. **Fail-open 메인 스트림 보호:** 플러그인 리로드나 로컬 IPC 단절, 독립 Node 미확보, Windows `.cmd`/`.bat` 스크립트 대상일 때도 본 에이전트 실행과 메인 stdio 파이프를 절대 끊지 않는다.
  2. **타 `wrap` 플러그인 충돌 회피:** `if (request.wrap || request.background || request.purpose === "history") return;` 가드를 고정하고 공급자 프로필별 `bridge` 토글을 제공한다.
  3. **Paseo 업스트림 공식 API 무중단 이관:** 향후 Paseo 코어나 ACP가 공식 인-세션 제안 API를 노출하면 동일 어댑터 인터페이스(`server/adapters/types.ts`) 뒤에서 `launchWrap` 훅을 내리고 호스트 네이티브 API로 전환한다.
- **Tier 3 (`isolated-helper`, 단발 격리 보조 폴백, 자동 마감 `6,500 ms`, 기본값 켜짐):** Tier 1 추출 결과가 없고 브리지를 쓸 수 없는 환경의 **Claude Code**(Step 1 실측 `4,186 ms`를 수용하는 `6,500 ms` 자동 마감)와 **기본 Codex** 프로필에서 `helper: true`일 때 표준 입력 4,000 코드 포인트 문맥과 무저장, 무도구 단발 CLI(`spawnProcess`, `terminateProcess`)로 폴백한다. Antigravity와 OpenCode 및 커스텀 래퍼나 `model_provider`가 걸린 Codex 프로필은 Tier 3를 열지 않고 Tier 1로 닫힌다.

## 결과

- 좋아지는 점: 설치 직후 포커스된 활성 대화에서만 유령 과금 없이 자연스러운 AI 후속 제안이 동작하고(Codex 프롬프트 캐시 재사용 인-세션 샘플링, OpenCode v2 로컬 전용 서버 생성, Claude Code 단발 격리 폴백), 토큰을 아끼고 싶을 때는 프로필마다 클릭 한 번으로 무과금 로컬 추출 전용(`extract-only`)으로 전환할 수 있다.
- 감수하는 점: Antigravity는 업스트림 세션 정리나 호스트 네이티브 제안 API가 마련될 때까지 Tier 1 로컬 추출만 지원하며, OpenCode v2는 모델 속도에 따라 수동 요청 또는 빠른 모델 프로필에서 쓰는 것이 권장된다.
- 이어서 할 일: 출시 전 로컬 실사용 검증에서 Desktop, Web, 모바일 화면과 프로필별 기본 자동 제안 및 무료 추출 전환 동작을 확인하고 Paseo 업스트림 네이티브 제안 API 제안을 병행한다.
