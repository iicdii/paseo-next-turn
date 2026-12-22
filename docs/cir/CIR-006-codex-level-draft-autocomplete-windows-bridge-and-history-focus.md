# CIR-006 Codex 수준 초안 자동완성 필터, Windows 브리지 호환성 및 기존 완료 탭 포커스 제안

## 의도

메시지를 자동 전송하지 않고 빈 입력창 초안(`insertText`)만 채우는 제품 원칙에 맞춰, 일상적인 개발 후속 지시와 사용자의 짧은 구어체·반말 말투가 과도한 안전 필터에 걸리지 않고 자연스럽게 제안되게 한다. 또한 Windows 호스트에서 Codex·OpenCode 인-세션 브리지(`Tier 2`)가 항상 비활성화되던 환경변수·실행 경로 문제를 해결하고, 이미 끝나 있던 대화 탭의 빈 입력창에 포커스했을 때도 1회 AI 제안을 받을 수 있게 개선한다.

## 동작

- GIVEN Windows 호스트에 Codex가 npm/pnpm 전역 `.cmd` 심 또는 Microsoft Store 패키지(`OpenAI.Codex_*`)로 설치되어 있고 독립 Node 런타임이 존재한다.
  - WHEN Paseo가 `agent.open.before` 훅을 호출해 대화를 연다.
  - THEN 대소문자 구분 없는 `Path`·`PATHEXT`·`LOCALAPPDATA` 탐색으로 실행 대상을 확인하고, `.exe`/`.com` 직접 실행뿐 아니라 `.cmd`/`.bat` 스크립트도 안전한 `cmd.exe /d /s /c` 인자 이스케이프로 감싸 Tier 2 인-세션 브리지를 연결한다.
- GIVEN 사용자가 한국어 반말이나 명사형 구어체(`~임?`, `~함;`, `~했음`, `ㅇㅇ`, `ㄱㄱ`)로 대화했고 에이전트가 설정 항목 삭제나 수정·검증을 권장하며 답변을 마쳤다.
  - WHEN Tier 1 추출 또는 Tier 2·Tier 3 AI 제안이 실행된다.
  - THEN 사용자의 반말·축약 어조를 보존한 짧은 후속 초안(예: 설정 줄 삭제, 커밋·푸시, 테스트 실행, 경로·플래그·인라인 코드 포함 지시)을 필터가 차단하지 않고 빈 입력창에 표시한다. 시크릿 유출과 시스템 파괴형 셸 페이로드(`rm -rf /`, 디스크 포맷, 원격 스크립트 파이프 실행 등)는 계속 차단한다.
- GIVEN 플러그인 설치·리로드 전이나 앱 재시작 전에 이미 답변이 끝나 있던 기존 대화 탭이 있다.
  - WHEN 탭이 화면에 보이기만 하고 포커스되지 않았다.
  - THEN 비용 없는 Tier 1 무료 추출만 1회 평가하고 유료 추론은 실행하지 않는다(`0` 토큰).
  - WHEN `onSwitch`('돌아온 대화도 제안 만들기', 기본 켜짐) 상태에서 사용자가 해당 탭의 빈 입력창에 포커스한다.
  - THEN Tier 1에서 추출할 문장이 없을 때 해당 완료 턴에 대해 Tier 2 또는 Tier 3 AI 제안을 딱 1회 생성한다(`onSwitch: false`이면 `history_only`로 건너뛰고 수동 요청 시에만 실행한다).

## 제약 사항

- 자동 전송 금지(`insertText` 전용)와 기존 입력 보호 불변식을 유지해야 한다(MUST).
- Tier 2·Tier 3 어댑터 입력에 정제되지 않은 사용자 원문 배열을 직접 넘기지 않고, 어조·구어체 단서는 불리언·열거형 메타데이터로만 전달해야 한다(MUST).
- 시크릿(`sensitive`)과 루트·홈 강제 삭제, 디스크 포맷, 포크 폭탄, `curl/wget | sh` 같은 파괴형 원시 셸 페이로드(`catastrophicCommand`)는 모든 단계에서 계속 차단해야 한다(MUST).
- `clientVersion < 2` 구버전 구독자에게는 기존 보수적 와이어 규격(`legacyValidSuggestion`)을 넘는 `ready` 이벤트만 구독별로 `skipped(filtered)`로 다운그레이드해야 한다(MUST).

## 결정 사항

- **Windows 환경변수 대소문자 및 `.cmd`·Microsoft Store 실행 지원:** Windows에서 `{ ...process.env }` 객체 복사 시 환경변수 키가 `Path`, `Pathext`, `LocalAppData`, `ComSpec` 등 원본 대소문자를 유지해 `env.PATH` 조회가 빈 문자열이 되던 결함을 대소문자 무시 조회로 수정했다. `nodeCandidates`에 Windows 표준 Node 설치 경로(`ProgramFiles\nodejs`, `LOCALAPPDATA\Programs\nodejs`, `Volta`, `NVM_SYMLINK`, `scoop`)를 추가하고, `canWrapCommand`와 브리지 런처(`cli.ts`)가 `.cmd`/`.bat` 스크립트(`cmd.exe /d /s /c` verbatim 이스케이프, `NoDefaultCurrentDirectoryInExePath=1`, `windowsHide: true`)와 Microsoft Store Codex 패키지(`%LOCALAPPDATA%\Packages\OpenAI.Codex_*\LocalCache\Local\OpenAI\Codex\bin\codex.exe`)를 모두 지원하도록 확장했다. `canHelp`도 Windows에서 표준 `.cmd` 실행 경로를 허용한다.
- **Codex 기본 자동완성 수준의 초안 필터 단순화 ([CIR-005](CIR-005-codex-native-turn-bridge-and-safety-lane-architecture.md) 필터 규칙 갱신):** 초안이 자동 전송되지 않으므로 일상적인 개발 후속 지시(파일·설정 줄 삭제, 커밋·푸시, 재시작, 경로·플래그·URL·인라인 백틱 언급, 짧은 실행 승인)를 가로막던 다중 어휘·문법 차단 계층을 걷어내고, 단일 행·트림·바깥 따옴표 및 코드 펜스 금지·길이 예산(`6~192` 가중 단위, 순수 CJK `3~96`자 / 기타 `6~160`자, UTF-16 `280`단위)·시크릿 차단(`sensitive`)·파괴형 셸 페이로드 차단(`catastrophicCommand`)만 남겼다.
- **사용자 구어체·반말 미러링 및 프롬프트 자연화:** `detectKoreanPoliteness`가 일반 반말 어미뿐 아니라 한국어 개발 대화에서 흔한 명사형 종결(`~임`, `~음`, `~함`, `~됨`)과 구어 축약(`ㅇㅇ`, `ㄱㄱ`, `ㅇㅋ`)을 인식하도록 보강하고, 직전 메시지가 파일명 등 중립 텍스트여도 세그먼트 내 최근 사용자 어조를 이어받게 했다. `promptFor`에서 영어 `Please` 강제와 일반 명령·승인 금지 문구를 제거하고 사용자의 실제 말투와 간결함을 미러링하도록 개편했다.
- **기존 완료 탭 포커스 시 1회 AI 제안 허용 및 `codex exec` 조기 수거:** 비포커스 가시 탭의 무과금 원칙은 그대로 유지하되, `onSwitch: true`일 때 이미 끝나 있던 대화(`completed === 0`)의 빈 입력창에 포커스하면 `canResume`과 `run`이 1회 자동 AI 추론을 허용하도록 변경했다. 또한 `codex exec`가 턴 완료(`turn.completed`) 뒤에도 백그라운드 종료 단계에서 수 초간 대기해 자동 마감을 넘기던 문제를 `--json` 스트림의 `turn.completed` 감지 즉시 응답을 회수하고 프로세스를 정리하도록 개선하고, 실측 네트워크 지연 여유를 반영해 표시 마감을 `Tier 2` `6,500 ms`, `Tier 3` `12,000 ms`, 수동 요청 `12,000 ms`로 조정했다.

## 날짜

2026-12-22

관련 문서 [아키텍처](../architecture.md), [CIR-004](CIR-004-tier3-path-focus-ordering-and-diagnostic-clarity.md), [CIR-005](CIR-005-codex-native-turn-bridge-and-safety-lane-architecture.md)
