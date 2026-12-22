import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../shared/extract.ts";

test("preserves formal and casual tone (including shorthand user history) and ignores quotes and fences", () => {
  const prompt =
    "완료했습니다.\n\n다음으로 실패한 두 테스트의 공통 원인을 비교할까요?\n\n> 인용문\n\n```\n실행할까?\n```";
  assert.equal(
    extract(prompt, ["검토해 주세요."]),
    "실패한 두 테스트의 공통 원인을 비교해 주세요.",
  );
  assert.equal(
    extract(prompt, ["검토해 줘."]),
    "실패한 두 테스트의 공통 원인을 비교해 줘.",
  );
  assert.equal(
    extract(prompt, ["설정이 꼬여서 그런거임?", "계속 실패해서 답답함;"]),
    "실패한 두 테스트의 공통 원인을 비교해 줘.",
  );
  assert.equal(extract("테스트도 추가해 드릴까요?"), "테스트도 추가해 주세요.");
  assert.equal(
    extract("Done.\n\nWould you like me to add integration tests?"),
    "Please add integration tests.",
  );
});

test("extracts developer actions including deletion, commit/push, reload, files, and inline code", () => {
  assert.equal(
    extract("원본을 백업하고 해당 두 줄만 삭제할까요?", ["그런거임?"]),
    "원본을 백업하고 해당 두 줄만 삭제해 줘.",
  );
  assert.equal(
    extract("변경 사항을 커밋하고 푸시할까요?", ["확인해 주세요."]),
    "변경 사항을 커밋하고 푸시해 주세요.",
  );
  assert.equal(
    extract("`config.toml`에서 해당 두 줄만 지울까요?", ["답답함;"]),
    "`config.toml`에서 해당 두 줄만 지워 줘.",
  );
  assert.equal(
    extract("route.ts를 고칠까요?", ["확인해 줘"]),
    "route.ts를 고쳐 줘.",
  );
  assert.equal(
    extract("버전 0.22.3을 적용할까요?"),
    "버전 0.22.3을 적용해 주세요.",
  );
  assert.equal(
    extract("Done. Should I run `pnpm test`?"),
    "Please run `pnpm test`.",
  );
  assert.equal(
    extract("Should I back up `config.toml` and delete those two lines?"),
    "Please back up `config.toml` and delete those two lines.",
  );
  assert.equal(
    extract(
      "다음으로 이번에 반복해서 발견된 레이아웃 정렬 문제도 검토 결과를 받아서, 빌드 전에 실제 화면과 기준 스냅샷을 직접 대조하도록 검증 절차를 개선해 볼까?",
    ),
    "이번에 반복해서 발견된 레이아웃 정렬 문제도 검토 결과를 받아서 빌드 전에 실제 화면과 기준 스냅샷을 직접 대조하도록 검증 절차를 개선해 봐.",
  );
});

test("rejects multi-option choices, WH-questions, completed statements, secrets, and catastrophic wipes", () => {
  for (const answer of [
    "A로 할까요, B로 할까요?",
    "Should I compare A vs B?",
    "Should I retry or stop?",
    "수정했습니다.",
    "아직은 요청대로 아무것도 삭제하지 않았습니다.",
    "> Should I add tests?",
    "继续测试吗？",
    "Should I add tests?\n\nAll done.",
    "어떻게 고칠까요?",
    "어떤 방식으로 진행할까요?",
    "어느 파일부터 살펴볼까요?",
    "무슨 테스트를 돌릴까요?",
    "뭘 읽을까요?",
    "언제 진행할까요?",
    "어디서 시작할까요?",
    "왜 이 테스트만 실패할까요?",
    ...["what", "which", "how", "where", "when", "who"].map(
      (w) => "Should I check " + w + " failed?",
    ),
    "실기기 연결 준비되면 바로 진행할지 알려 줘! 💫",
    "A 아니면 B를 적용할지 알려 줘.",
    "적용 여부를 확인할지 알려 주세요.",
    "Should I run `rm -rf /`?",
    "Should I set `api_key=secret123`?",
  ]) {
    assert.equal(extract(answer), null, answer);
  }
  assert.equal(extract("Should I add tests?", [], "ko"), null);
});

test("real Korean follow-ups preserve the object and match the user's tone", () => {
  for (const [question, stem, casual] of [
    [
      "이번 변경 사항을 바로 테스트해 볼 수 있도록 간단한 예시 질문을 하나 남겨 둘까요?",
      "이번 변경 사항을 바로 테스트해 볼 수 있도록 간단한 예시 질문을 하나 남겨",
      "둬.",
    ],
    ["다음으로 실패한 테스트를 고쳐 드릴까요?", "실패한 테스트를 고쳐", "줘."],
    ["설정 화면에서 이 옵션을 켜 둘까요?", "설정 화면에서 이 옵션을 켜", "둬."],
    ["바로 다음 단계로 넘어갈까요?", "바로 다음 단계로 넘어가", "줘."],
    ["원하시면, 테스트를 실행해 볼까요?", "테스트를 실행해", "봐."],
    ["필요하시면, 결과를 보여 드릴까요?", "결과를 보여", "줘."],
    ["우선, 원인을 알려 줄까요?", "원인을 알려", "줘."],
    ["먼저, 결과를 확인해볼까요?", "결과를 확인해", "봐."],
    ["그러면, 로그를 정리해 드릴까요?", "로그를 정리해", "줘."],
    ["로그를 정리해 드려 볼까요?", "로그를 정리해", "줘."],
    ["이어서, 설정을 바꿀까요?", "설정을 바꿔", "줘."],
    ["오류를 고칠까요?", "오류를 고쳐", "줘."],
    ["예시를 만들까요?", "예시를 만들어", "줘."],
    ["예시를 넣을까요?", "예시를 넣어", "줘."],
    ["원인을 찾아볼까요?", "원인을 찾아봐", "줘."],
    ["원인을 살펴볼까요?", "원인을 살펴봐", "줘."],
    ["검증을 진행할까요?", "검증을 진행해", "줘."],
  ]) {
    assert.equal(extract(question, ["검토해 줘."]), stem + " " + casual, question);
    assert.equal(extract(question, ["검토해 주세요."]), stem + " 주세요.", question);
  }
});

test("state predicates, forecasts, bare vague confirmations, and unfinished preceding paragraphs are not offers", () => {
  for (const word of "성공 실패 발생 작동 동작 존재 일치 충돌 종료 완료 통과 중단 지연 재개 재시도".split(" "))
    assert.equal(extract("테스트가 " + word + "할까요?"), null, word);
  for (const bare of ["계속할까요?", "다음으로 진행할까요?", "진행해 볼까요?", "한 번 해 볼까요?", "Should I do that?"])
    assert.equal(extract(bare), null, bare);
  for (const end of ["끝나면", "끝나고,", "완료하고", "끝났으면", "멈추면", "실패해서", "돌리는데", "끝나자마자", "결과:"])
    assert.equal(extract("테스트가 " + end + "\n\n결과를 요약할까요?"), null, end);
  for (const prefix of [
    "테스트가 멈추면... 먼저.",
    "테스트가 멈출 때만.",
    "테스트가 멈출 때마다.",
    "정리한 뒤엔.",
    "예상보다.",
    "그다음.",
    "Done... Checked.",
    "완료했습니다… 확인했습니다.",
    "끝나고 반영 완료.",
  ]) {
    assert.equal(extract(prefix + "\n\n결과를 요약할까요?"), null, prefix);
  }
  for (const prefix of [
    "완료했습니다. 수정을 마쳤어.",
    "문서 수정을 마쳤다.",
    "반영 완료.",
    "테스트가 멈추면 알려 주세요.",
    "Done. Checked route.ts in 0.22.3.",
  ]) {
    assert.equal(extract(prefix + "\n\n결과를 요약할까요?"), "결과를 요약해 주세요.", prefix);
  }
});

test("preceding choice lists reject ambiguous option references while summary bullets allow concrete offers", () => {
  for (const [previous, offer] of [
    ["- A안은 빠릅니다.\n- B안은 안전합니다.", "수정할까요?"],
    ["1. 캐시를 추가합니다.\n2. 인덱스를 추가합니다.", "이 방법으로 수정할까요?"],
    ["1. 캐시를 추가합니다.\n2. 인덱스를 추가합니다.", "이대로 적용할까요?"],
    ["We can use a cache or an index.", "Should I implement it?"],
    ["We can use a cache or an index.", "Should I apply the changes?"],
  ] as const) {
    assert.equal(extract(previous + "\n\n" + offer), null, offer);
  }
  assert.equal(
    extract("- 검토했어.\n- 설명을 마쳤어.\n\n회귀 테스트를 추가할까요?"),
    "회귀 테스트를 추가해 주세요.",
  );
  assert.equal(
    extract("- 영향 없음\n- 기존 허용 설정 유지 가능\n\n해당 두 줄만 삭제할까요?", ["답답함;"]),
    "해당 두 줄만 삭제해 줘.",
  );
  assert.equal(
    extract("We can use a cache or an index.\n\nShould I add regression tests?"),
    "Please add regression tests.",
  );
});
