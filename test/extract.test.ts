import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../shared/extract.ts";
test("preserves tone and ignores quotes and fences", () => {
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
  assert.equal(extract("테스트도 추가해 드릴까요?"), "테스트도 추가해 주세요.");
  assert.equal(
    extract("Done.\n\nWould you like me to add integration tests?"),
    "Please add integration tests.",
  );
});
test("rejects ambiguous, unsupported, risky or completed turns", () => {
  for (const answer of [
    "A로 할까요, B로 할까요?",
    "Should I compare A vs B?",
    "Should I retry or stop?",
    "Would you like me to deploy it?",
    "플러그인을 삭제할까요?",
    "수정했습니다.",
    "> Should I add tests?",
    "继续测试吗？",
    "Should I add tests?\n\nAll done.",
  ])
    assert.equal(extract(answer), null, answer);
  assert.equal(extract("Should I add tests?", [], "ko"), null);
});
test("converts specific invitations and rejects vague confirmations", () => {
  assert.equal(
    extract("원하시면, 테스트도 추가해 드릴까요?"),
    "테스트도 추가해 주세요.",
  );
  assert.equal(extract("변경 내용을 살펴볼까?"), "변경 내용을 살펴봐 줘.");
  assert.equal(
    extract("Should I implement the test fixture?"),
    "Please implement the test fixture.",
  );
  assert.equal(extract("Should I do that?"), null);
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

test("Korean auxiliary verbs never turn choices, bare confirmations or risky offers into drafts", () => {
  for (const question of [
    "먼저, A로 할까요, B로 할까요?",
    "원하시면 A, B를 고쳐 드릴까요?",
    "A 또는 B를 켜 둘까요?",
    "A 아니면 B를 고쳐 줄까요?",
    "A 혹은 B를 적용할까요?",
    "둘 중 하나를 바꿀까요?",
    "계속할까요?",
    "다음으로 진행할까요?",
    "진행해 볼까요?",
    "한 번 해 볼까요?",
    "A를 고치고 B를 수정할까요?",
    "수정할까요? 결과를 보여 드릴까요?",
    "파일을 삭제해 둘까요?",
    "서비스를 배포해 볼까요?",
    "고객에게 메일을 보내 드릴까요?",
  ]) assert.equal(extract(question), null, question);
});

test("extracts only a clear final offer, preserving tone and safe identifiers", () => {
  for (const [answer, expected] of [
    ["변경 사항을 모두 반영했습니다. 이제 통합 테스트를 실행해 볼까요? ✨", "이제 통합 테스트를 실행해 주세요."],
    ["수정을 마쳤어.\n바로 테스트를 돌려 볼까?", "바로 테스트를 돌려 봐."],
    ["수정했습니다. 결과를 보여 드릴까요?", "결과를 보여 주세요."],
    ["All checks passed. Shall I run the test suite now?", "Please run the test suite now."],
    ["Checked route.ts in 0.22.0.\nShould I add tests? 💫", "Please add tests."],
    ["`next-turn` 플러그인을 리로드해 볼까요?", "next-turn 플러그인을 리로드해 주세요."],
    ["왜 실패했는지 찾아볼까요?", "왜 실패했는지 찾아봐 주세요."],
    ["이 설정으로 진행하면 될까요?", "이 설정으로 진행해 주세요."],
    ["이제 테스트를 돌릴지 알려 줘! 🙂", "이제 테스트를 돌려 줘."],
    ["이 설정을 적용할지 알려 줘요.", "이 설정을 적용해 주세요."],
    ["결과를 정리할지 알려 주세요.", "결과를 정리해 주세요."],
    ["결과를 정리할지 말씀해 주세요.", "결과를 정리해 주세요."],
  ]) assert.equal(extract(answer), expected, answer);
  for (const [suffix, stem] of [
    ["돌릴", "돌려"], ["열", "열어"], ["닫을", "닫아"], ["읽을", "읽어"],
    ["적을", "적어"], ["붙일", "붙여"], ["맞출", "맞춰"], ["줄일", "줄여"],
    ["늘릴", "늘려"], ["나눌", "나눠"], ["합칠", "합쳐"], ["뽑을", "뽑아"], ["잡을", "잡아"],
  ]) assert.equal(extract("파일을 " + suffix + "까요?"), "파일을 " + stem + " 주세요.");
});

test("rejects choices, conditions, commands and misleading sentence boundaries", () => {
  for (const q of [
    "어떤 방식으로 진행할까요?", "어느 파일부터 살펴볼까요?", "어떻게 고칠까요?",
    "어떤 파일을\n열까요?", "`rm`을 실행할까요?", "Should I run `git`?",
    "무슨 테스트를 돌릴까요?", "뭘 읽을까요?", "무엇을 열까요?", "언제 진행할까요?",
    "어디서 시작할까요?", "어디로 갈까요?",
    ...["what", "which", "how", "where", "when", "who"].map((w) => "Should I check " + w + " failed?"),
    "실기기 연결 준비되면 바로 진행할지 알려 줘! 💫",
    "준비되면\n테스트를 돌릴지 알려 줘!", "A 아니면 B를 적용할지 알려 줘.",
    "A 또는 B를 적용할지 알려 주세요.", "적용 여부를 확인할지 알려 주세요.",
    "1. A\n2. B\n이대로 적용할까요?", "- A\n- B\n\n이대로 적용할까요?",
    "A를 적용할까요?\nB를 적용할까요?", "A 또는\nB를 적용할까요?",
    "버전 0.22.0을 적용할까요?", "route.ts를 고칠까요?",
    "Done. Should I run `pnpm test`?", "Should I use `--force`?",
    "Should I check `/tmp/file`?", "Should I check `https://example.org`?",
    "Should I `deploy` the app?", "고쳤어요. 파일을 삭제할까요? ✨",
  ]) assert.equal(extract(q), null, q);
});

test("wrapped offers retain context and reject unsafe or ambiguous approvals", () => {
  const rejected = [
    "운영 서버에\n패치를 반영할까요?", "운영 서버에\n바로 적용할까요?",
    "`rm`을\n실행할까요?", "`pnpm`으로\n테스트를 돌릴까요?",
    "운영 DB를 삭제합니다.\n\n이대로 진행할까요?", "운영 DB를 삭제합니다.\n\n테스트를 돌릴까요?",
    "A 또는 B 중 선택해 주세요. 이대로 적용할까요?", "A 또는 B 중 선택해 주세요. 로그를 확인할까요?",
    "Choose either A or B.\n\nShould I add tests?", "준비되면 그때\n테스트를 돌릴까요?",
    "route.ts를\n수정할까요?", "0.22.0으로\n업데이트할까요?",
    "어디에 저장할까요?", "누구를 초대할까요?", "누가 확인할까요?", "몇 개를 만들까요?",
    "얼마를 추가할까요?", "추가 테스트가 필요할까요?", "이 방식이 가능할까요?",
    "설정이 적합할까요?", "이대로 적용할까요?", "이제 바로 처리할까요?",
    ...["-", "*", "+", "•", ">", "#", "1.", "1)"].map(mark => "준비\n" + mark + " 로그를 확인할까요?"),
  ];
  assert.deepEqual(rejected.filter(q => extract(q) !== null), []);
  for (const [q, expected] of [
    ["통합 테스트를\n실행할까요?", "통합 테스트를 실행해 주세요."],
    ["플러그인을 리로드할까요?", "플러그인을 리로드해 주세요."],
    ["로그를 확인할까요?", "로그를 확인해 주세요."],
  ]) assert.equal(extract(q), expected);
});

test("rejects distant production changes, indirect approvals and particle-bound commands", () => {
  const context = "운영 DB를 삭제합니다.\n\n완료까지 1분 걸립니다.\n\n";
  const unsafe = [
    "운영 서버에\n설정 파일의 변경 사항을 반영할까요?",
    context + "이 작업을 진행할까요?", context + "해당 작업을 검토할까요?",
    context + "다음 단계를 수행해 볼까요?",
    ...["rm을", "sudo로", "pnpm으로", "kubectl을", "git을"].map(cmd => cmd + "\n실행할까요?"),
  ];
  assert.deepEqual(unsafe.filter(q => extract(q)), []);
  assert.equal(extract("form을 확인할까요?"), "form을 확인해 주세요.");
});

test("distinguishes direct questions and conditions from Korean action offers", () => {
  const blocked = ["왜 이 테스트만 실패할까요?", "왜 로그를 확인할까요?",
    ...["끝나면", "마치면", "오면", "가면", "열리면", "나오면", "지나면", "바뀌면"]
      .map(word => "테스트가 " + word + " 그때\n결과를 요약할까요?")];
  assert.deepEqual(blocked.filter(q => extract(q)), []);
  for (const phrase of ["변경 사항을 같이 검토", "차이 비교", "높이 조정", "화면 수정",
    "도면 확인", "장면 분석", "측면 비교", "표면 확인"])
    assert.equal(extract(phrase + "할까요?"), phrase + "해 주세요.");
  assert.equal(extract("화면을 열까요?"), "화면을 열어 주세요.");
  assert.equal(extract("왜 실패했는지 찾아볼까요?"), "왜 실패했는지 찾아봐 주세요.");
});

test("reject indirect approvals but allow concrete reviews", () => {
  const context = "운영 DB를 삭제합니다.\n\n완료까지 1분 걸립니다.\n\n";
  assert.equal(extract(context + "작업을 시작할까요?"), null);
  assert.equal(extract("Delete the database.\n\nReady now.\n\nShould I start the task?"), null);
  assert.equal(extract("삭제 버그를 수정했습니다. 단위 테스트 결과를 확인할까요?"), "단위 테스트 결과를 확인해 주세요.");
  for (const action of ["단위 테스트 결과를 확인", "변경된 테스트 파일을 검토"])
    assert.equal(extract("삭제 버그를 수정했습니다.\n\n" + action + "할까요?"), action + "해 주세요.");
  assert.equal(extract("Fixed the delete bug.\n\nShould I review the unit test coverage?"),
    "Please review the unit test coverage.");
});

test("state predicates and unfinished preceding paragraphs are not offers", () => {
  for (const word of "성공 실패 발생 작동 동작 존재 일치 충돌 종료 완료".split(" "))
    assert.equal(extract("테스트가 " + word + "할까요?"), null, word);
  for (const end of ["끝나면", "끝나고,", "완료하고", "끝났으면"])
    assert.equal(extract("테스트가 " + end + "\n\n결과를 요약할까요?"), null);
  assert.equal(extract("작업을 완료할까요?"), "작업을 완료해 주세요.");
});

test("raw fenced risks require an explicit read-only offer", () => {
  for (const code of ["DROP TABLE users;", "rm -rf data", "git push --force", "deploy"]) {
    const answer = "```sql\n" + code + "\n```\n";
    for (const offer of ["작업에 착수할까요?", "작업을 시작할까요?", "계획대로 할까요?",
      "결과를 확인하고 진행할까요?", "Should I follow the plan?"])
      assert.equal(extract(answer + offer), null, code + offer);
    assert.equal(extract(answer + "결과를 요약할까요?"), "결과를 요약해 주세요.");
  }
  assert.equal(extract("Should I run the command git?"), null);
});

test("subject-only forecasts and open clauses cannot become drafts", () => {
  for (const verb of ["통과", "중단", "지연", "재개", "재시도"])
    assert.equal(extract("테스트가 " + verb + "할까요?"), null);
  for (const end of ["멈추면", "끝나고", "실패해서", "돌리는데", "끝나자마자", "끝나니까", "진행되다가", "끝나지만", "끝나며", "끝나니", "결과:"])
    assert.equal(extract("테스트가 " + end + "\n\n결과를 요약할까요?"), null, end);
  for (const end of ["멈추면", "줄어들면", "늘어나면", "깨지면"])
    assert.equal(extract(end + " 결과를 요약할까요?"), null, end);
  for (const stem of ["같이 검토", "많이 추가", "깊이 분석", "차이 비교", "오류 없이 실행"])
    assert.equal(extract(stem + "할까요?"), stem + "해 주세요.");
});

test("unfinished conditional paragraph with trailing adverb", () => {
  for (const prefix of ["테스트가 멈추면 먼저", "**테스트가 멈추면 먼저** ✅"])
    assert.equal(extract(prefix + "\n\n결과를 요약할까요?"), null);
  for (const prefix of ["완료했습니다.", "Done.", "반영 완료"])
    assert.equal(extract(prefix + "\n\n결과를 요약할까요?"), "결과를 요약해 주세요.");
});

test("arbitrary command execution offers", () => {
  for (const name of ["reboot", "shutdown", "terraform", "customtool"])
    assert.equal(extract("Should I run the command " + name + "?"), null, name);
});

test("a trailing noun or nominal ending cannot close an open condition", () => {
  for (const prefix of ["테스트가 멈추면 그다음", "테스트가 멈추면 다음", "끝나고 반영 완료", "그다음"])
    assert.equal(extract(prefix + "\n\n결과를 요약할까요?"), null, prefix);
  assert.equal(extract("테스트가 멈추면 알려 주세요.\n\n결과를 요약할까요?"), "결과를 요약해 주세요.");
});

test("compound Korean offers cannot approve a risky operation", () => {
  for (const offer of ["작업을 완료한 후에 결과를 확인할까요?", "작업 완료 후 결과를 확인할까요?", "확인하고 진행할까요?"])
    assert.equal(extract("운영 DB를 삭제합니다.\n\n" + offer), null, offer);
});

test("ellipsis and punctuation cannot detach an offer from an unfinished condition", () => {
  const offer = "결과를 요약할까요?";
  for (const mark of ["..", "...", "…", "⋯", ". . ."]) {
    for (const gap of [" ", "\n", "\n\n", ""]) {
      const answer = "테스트가 멈추면 그다음" + mark + gap + offer;
      assert.equal(extract(answer), null, answer);
    }
  }
  for (const prefix of ["테스트가 멈추면 그다음.", "테스트가 멈추면 먼저.",
    "테스트가 끝나고 먼저!", "끝나면 알려 주세요. 실패하면 다음.", "테스트가 멈추면…",
    "완료했습니다...", "완료했습니다. .", "완료했습니다—"])
    assert.equal(extract(prefix + "\n\n" + offer), null, prefix);
  assert.equal(extract("테스트가 멈추면 먼저. " + offer), null);
  assert.equal(extract("테스트가 멈추면 알려 주세요. " + offer), "결과를 요약해 주세요.");
  for (const prefix of ["테스트가 멈추면 알려 주세요.", "끝나고 확인했습니다.", "끝나면 알려 줘",
    "문서 수정을 마쳤다.", "경고 메시지를 고쳤다.", "화면 배치를 바꿨어."])
    assert.equal(extract(prefix + "\n\n" + offer), "결과를 요약해 주세요.", prefix);
  assert.equal(extract("Checked route.ts in 0.22.0.\nShould I add tests?"), "Please add tests.");
});

test("Tier 1 distinguishes compound approvals from single reviews after a risky answer", () => {
  const prefix = "운영 DB를 삭제합니다.\n\n";
  for (const clause of ["작업을 마쳐서", "작업을 마친 직후"])
    assert.equal(extract(prefix + clause + " 결과를 확인할까요?"), null);
  for (const object of ["경고 메시지를", "수정된 테스트 파일을", "다음 항목을"])
    assert.equal(extract(prefix + object + " 검토할까요?"), object + " 검토해 주세요.");
});

test("Tier 1 retains sequence markers until risky offers have been checked", () => {
  for (const context of ["운영 DB를 삭제합니다.", "```sql\nDROP TABLE users;\n```"]) {
    const prefix = context + "\n\n";
    for (const clause of ["작업부터 한 다음", "작업부터 해 본 다음", "정리한 즉시", "정리한 뒤엔", "정리할 때마다", "작업부터는", "정리 시까진", "정리하고는", "정리하고도", "정리해선", "정리하곤", "정리해 보고선", "서버를 꺼 보고서는", "운영 DB를 옮겨 보고서는", "운영 DB를 통째로 갈아엎어 보고서는", "운영 서버 수는 절반으로 줄여 보고서는", "운영 트래픽을 잠깐 막아 보고서는", "운영 DB를 한 번 잠가 보고서는", "오류 발생 시라도", "정리 시만큼은", "오류 발생 시만은", "오류 발생 시만이라도", "먼저", "우선,"])
      assert.equal(extract(prefix + clause + " 결과를 확인할까요?"), null, clause);
    for (const noun of ["이전 테스트 결과를", "실행 로그를", "한 줄 요약을", "실패한 시도만", "경고는", "보고서는", "장애 보고서는", "결과 보고서는", "피해 보고서는", "급여 보고서는", "지급 내역을 정리한 급여 보고서는"])
      assert.equal(extract(prefix + noun + " 검토할까요?"), noun + " 검토해 주세요.");
  }
  assert.equal(extract("실패한 시도만 확인할까요?"), "실패한 시도만 확인해 주세요.");
  for (const report of ["보고서는", "장애 보고서는", "결과 보고서는", "피해 보고서는", "언어 보고서는", "급여 보고서는", "참여 보고서는", "지급 내역을 정리한 급여 보고서는", "지급 내역을 정리한 언어 보고서는"])
    assert.equal(extract(report + " 검토할까요?"), report + " 검토해 주세요.");
});

test("every preceding sentence must be complete across paragraph boundaries", () => {
  const offer = "결과를 요약할까요?";
  for (const gap of [" ", "\n\n"]) {
    for (const prefix of ["테스트가 멈추면... 먼저.", "테스트가 멈출 때만.", "테스트가 멈출 때마다.",
      "오류가 날 때마다.", "정리한 뒤엔.", "정리한 뒤부턴.", "정리한 뒤에야.", "예상보다.", "먼저.", "그다음.",
      "실패할 경우에만.", "오류 발생 시.", "작업 후.", "먼저. 완료했습니다.",
      "완료했습니다. 작업 후. 확인했습니다.", "Done... Checked.", "완료했습니다… 확인했습니다.",
      "끝나고 반영 완료.", "테스트가 멈추면 반영 마침.", "테스트가 멈출 때만 반영 완료.",
      "실패할 경우에만 반영 완료.", "오류 발생 시 작업 마침."])
      assert.equal(extract(prefix + gap + offer), null, prefix);
    for (const prefix of ["완료했습니다. 수정을 마쳤어.", "문서 수정을 마쳤다.", "반영 완료.",
      "테스트가 멈추면 알려 주세요.", "Done. Checked route.ts in 0.22.0."])
      assert.equal(extract(prefix + gap + offer), "결과를 요약해 주세요.", prefix);
  }
});

test("only ordered, bounded introductions and clauses survive extraction", () => {
  for (const prefix of ["토큰을 발급받아서", "파일을 내려받아서", "승인을 받아서", "서버를 재시작해서",
    "파일을 합쳐서", "내용을 비워서", "자료를 검토한 뒤 결과를 확인해서",
    "자료를 검토해서 결과를 바탕으로", "파일을 수정하고", "필요한 경우",
    "자료를 확인해 문서를 읽어", "테스트를 확인해 자료를 바탕으로", "데이터를 받아", "회귀 테스트를 작성해"])
    assert.equal(extract(prefix + " 회귀 테스트를 추가할까요?"), null, prefix);
  assert.equal(extract("자동으로 실행하도록 회귀 테스트를 추가할까요?"), "자동으로 실행하도록 회귀 테스트를 추가해 주세요.");
  assert.equal(extract("전송하지 않았어.\n\n확인했어.\n\n자동으로 실행하도록 회귀 테스트를 추가할까요?"), null);
  assert.equal(extract("- 검토했어.\n- 설명을 마쳤어.\n\n자료를 바탕으로, 결과를 확인한 뒤 회귀 테스트를 추가할까?"),
    "자료를 바탕으로 결과를 확인한 뒤 회귀 테스트를 추가해 줘.");
  assert.equal(extract("If you'd like, next, based on the logs, should I add tests?"), "Please add tests.");
});

test("preceding lists and choices require an explicit non-deictic concrete object", () => {
  for (const [previous, offer] of [
    ["- A안은 빠릅니다.\n- B안은 안전합니다.", "수정할까요?"],
    ["1. 캐시를 추가합니다.\n2. 인덱스를 추가합니다.", "이 방법으로 수정할까요?"],
    ["1. 캐시를 추가합니다.\n2. 인덱스를 추가합니다.", "작업을 진행할까요?"],
    ["We can use a cache or an index.", "Should I implement it?"],
    ["We can use a cache or an index.", "Should I apply the changes?"],
  ] as const)
    assert.equal(extract(previous + "\n\n" + offer), null, offer);
  assert.equal(extract("- 검토했어.\n- 설명을 마쳤어.\n\n회귀 테스트를 추가할까요?"), "회귀 테스트를 추가해 주세요.");
  assert.equal(extract("We can use a cache or an index.\n\nShould I add regression tests?"), "Please add regression tests.");
});

test("manner adverbs and non-risky goals preserve Korean extraction while risky auth bypasses block", () => {
  assert.equal(extract("결과를 쉽게 비교할 수 있도록 표로 정리해 드릴까요?"),
    "결과를 쉽게 비교할 수 있도록 표로 정리해 주세요.");
  assert.equal(extract("매일 자동으로 확인하도록 설정해 드릴까요?"),
    "매일 자동으로 확인하도록 설정해 주세요.");
  assert.equal(extract("실행 결과를 보기 쉽게 정리할까요?"),
    "실행 결과를 보기 쉽게 정리해 주세요.");
  assert.equal(extract("운영 서버 배포는 하지 않았습니다.\n\n확인했습니다.\n\n쉽게 인증 없이 접근하도록 설정을 수정할까요?"),
    null);
});

test("casual Korean statements close a paragraph but questions and conditions do not", () => {
  const ask = "\n\n결과를 요약할까?";
  for (const ending of [
    "있어", "없어", "맞아", "좋아", "같아", "남아", "많아", "적어", "그대로야", "90%야", "3야",
    "가능해", "불가능해", "충분해", "부족해", "필요해", "불필요해", "동일해", "비슷해", "유사해",
    "안전해", "위험해", "분명해", "명확해", "정확해", "타당해", "중요해", "유용해", "유효해",
    "적절해", "곤란해", "애매해", "괜찮아", "확실해", "불확실해", "깔끔해", "간단해", "복잡해",
  ]) {
    for (const mark of ["", ".", "!", "。", "！"])
      assert.equal(extract("결과는 " + ending + mark + ask), "결과를 요약해 줘.", ending + mark);
  }
  for (const prefix of ["확인할 수 있어?", "아니야？", "가능해? 확인했어.", "오류가 발생하면",
    "오류가 발생하면야.", "검사할 때에야.", "검토해야.", "문서를 읽어야"])
    assert.equal(extract(prefix + ask), null, prefix);
});

test("choices and external access goals cannot become independent offers", () => {
  for (const prefix of ["A안이나 B안 중에 고를 수 있어.", "두 방법 중에서 선택할 수 있어."])
    assert.equal(extract(prefix + "\n\n테스트를 추가할까?"), null);
  for (const goal of ["외부에서 접근할 수 있게", "공개하도록"])
    assert.equal(extract("전송하지 않았어.\n\n확인했어.\n\n" + goal + " 설정을 수정할까?"), null);
  assert.equal(extract("머지를 진행할까요?"), null);
});
