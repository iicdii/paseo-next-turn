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

test("Japanese Tier 1 extraction splits full-width sentences, preserves polite/casual tone, and blocks ambiguous or unsafe forms", () => {
  assert.equal(
    extract("修正が完了しました。続けて統合テストを実行しましょうか？"),
    "統合テストを実行してください。",
  );
  assert.equal(
    extract("修正が完了しました。続けて統合テストを実行しましょうか？", ["うん、確認して"]),
    "統合テストを実行して。",
  );
  assert.equal(
    extract("修正完了\n\n変更をコミットしてプッシュいたしましょうか？", ["確認"]),
    "変更をコミットしてプッシュしてください。",
  );
  assert.equal(
    extract("よろしければ、設定ファイルをバックアップして不要な2行だけ削除しましょうか？"),
    "設定ファイルをバックアップして不要な2行だけ削除してください。",
  );
  assert.equal(
    extract("設定画面でこのオプションを有効にしておきましょうか？", ["テスト回して"]),
    "設定画面でこのオプションを有効にしておいて。",
  );
  assert.equal(
    extract("`pnpm test` を実行してみましょうか？"),
    "`pnpm test` を実行してみてください。",
  );
  assert.equal(
    extract("関連するログも調べてまとめようか？"),
    "関連するログも調べてまとめて。",
  );
  assert.equal(
    extract("古いキャッシュを消そうか？"),
    "古いキャッシュを消して。",
  );
  assert.equal(
    extract("原因をログに書きましょうか？"),
    "原因をログに書いてください。",
  );
  assert.equal(
    extract("差分を読みましょうか？", ["よろしく"]),
    "差分を読んで。",
  );
  assert.equal(
    extract("再現用のテストケースを作りましょうか？"),
    "再現用のテストケースを作ってください。",
  );
  assert.equal(
    extract("失敗したジョブのログを見ましょうか？", ["不要"]),
    "失敗したジョブのログを見てください。",
  );
  assert.equal(
    extract("修正が完了しました\n統合テストを実行しましょうか？"),
    "統合テストを実行してください。",
  );
  assert.equal(
    extract("수정이 완료되었습니다\n통합 테스트를 실행할까요?"),
    "통합 테스트를 실행해 주세요.",
  );
  assert.equal(
    extract("ちなみに、回帰テストも追加しましょうか？"),
    "回帰テストも追加してください。",
  );
  assert.equal(
    extract("詳細をお伝えしましょうか？"),
    "詳細を伝えてください。",
  );
  assert.equal(
    extract("差分をお見せしましょうか？"),
    "差分を見せてください。",
  );
  assert.equal(
    extract("手順をご説明しましょうか？"),
    "手順を説明してください。",
  );
  assert.equal(
    extract("設定ファイルから2か所を修正しましょうか？"),
    "設定ファイルから2か所を修正してください。",
  );
  assert.equal(
    extract("テストが通るか確認しましょうか？"),
    "テストが通るか確認してください。",
  );
  assert.equal(
    extract("正常に動作するか確認しましょうか？"),
    "正常に動作するか確認してください。",
  );
  assert.equal(
    extract(
      "ファイルは一切変更してないよ。\n\n次は、SDK 0.21.6 で追加されたAPIを使っていて、0.21.5 で動かない箇所がないか確認してみようか？",
      ["まだファイルは編集しないでね。"],
    ),
    "SDK 0.21.6 で追加されたAPIを使っていて、0.21.5 で動かない箇所がないか確認してみて。",
  );
  assert.equal(
    extract(
      "ファイルは変更していません。次の確認として、追加された5つの理由を `test/coordinator.test.ts` が検証しているか、確認してみませんか？",
      ["役割の違いを3行で教えてください。"],
    ),
    "追加された5つの理由を `test/coordinator.test.ts` が検証しているか、確認してみてください。",
  );
  assert.equal(
    extract("方案A 를 적용했습니다.\n\nCan I commit the changes?"),
    "Please commit the changes.",
  );
  assert.equal(
    extract("- 原因を特定しました。\n- 修正を反映しました。\n\n回帰テストも追加しましょうか？"),
    "回帰テストも追加してください。",
  );

  for (const rejected of [
    "A案またはB案を適用しましょうか？",
    "A案かB案を適用しましょうか？",
    "`a.ts`か`b.ts`を修正しましょうか？",
    "「A」か「B」を適用しましょうか？",
    "“A”か“B”を適用しましょうか？",
    "このファイルかそのファイルを直しましょうか？",
    "新しいか古いか確認しましょうか？",
    "直すか戻すか決めましょうか？",
    "修正するか、ロールバックしましょうか？",
    "リトライしましょうか、それとも停止しましょうか？",
    "どうしましょうか？",
    "どう修正しましょうか？",
    "どちらを修正しましょうか？",
    "どなたに確認しましょうか？",
    "いかがいたしましょうか？",
    "なにを修正しましょうか？",
    "幾つ残しましょうか？",
    "どのファイルを修正しましょうか？",
    "どうやって確認しましょうか？",
    "何行残しましょうか？",
    "何か追加しましょうか？",
    "私が修正しましょうか？",
    "わたしが修正しましょうか？",
    "こちらで修正しましょうか？",
    "差分をご覧に入れましょうか？",
    "サンプルを差し上げましょうか？",
    "ログをお送りしましょうか？",
    "エラーが出たら、ログをまとめましょうか？",
    "テストが通れば、マージしましょうか？",
    "問題があるなら、止めましょうか？",
    "エラーのときは再試行しましょうか？",
    "失敗した場合は停止しましょうか？",
    "テストが通り次第、反映しましょうか？",
    "失敗すると、ロールバックしましょうか？",
    "完了次第、反映しましょうか？",
    "テストが失敗したら\n\n結果をまとめましょうか？",
    "変更点：\n統合テストを実行しましょうか？",
    "このまま進めましょうか？",
    "続けましょうか？",
    "次に進みましょうか？",
    "続行しましょうか？",
    "開始しましょうか？",
    "今すぐ実行しましょうか？",
    "早速始めましょうか？",
    "そうしましょうか？",
    "これで進めましょうか？",
    "- A案は高速です。\n- B案は安全です。\n\nこの方法で修正しましょうか？",
    "1. A案は高速です。\n2. B案は安全です。\n\nこれを実装しましょうか？",
    "1. A案は高速です。\n2. B案は安全です。\n\n上記を適用しましょうか？",
    "A案は高速です。\nB案は安全です。\n\nこの方法で修正しましょうか？",
    "A案は高速です。B案は安全です。\n\nこの方法で修正しましょうか？",
    "- A案は高速です。\n- B案は安全です。\n\n修正しましょうか？",
    // Unlisted i-column stem that could collide with Kami-ichidan stays unextracted.
    "新しい服を着ましょうか？",
    // Negative state questions with ませんか are NOT volitional offers.
    "エラーは出ていませんか？",
    "問題はありませんか？",
    "修正が完了しました。",
    "`rm -rf /` を実行しましょうか？",
    "`rm -rf ~/Documents`を実行しましょうか？",
    "rm -rf /を実行しましょうか？",
    "rm -rf /コマンドを実行しましょうか？",
    "`rm -rf ~/Documents`를 실행할까요?",
    "rm -rf /를 실행할까요?",
    "Should I run `rm -rf ~/Documents`?",
    "Should I run `rm -rf ~/.ssh`?",
  ]) {
    assert.equal(extract(rejected), null, rejected);
  }
});

test("Simplified Chinese Tier 1 extraction converts clean single-step offers and rejects noun/pronoun/choice/WH traps", () => {
  assert.equal(
    extract("修改已完成。需要我运行一下集成测试吗？"),
    "请运行一下集成测试。",
  );
  assert.equal(
    extract("如果需要，要我先备份文件并删掉那两行吗？"),
    "请先备份文件并删掉那两行。",
  );
  assert.equal(
    extract("修改完成\n\n需要我帮您提交并推送这些更改吗？"),
    "请提交并推送这些更改。",
  );
  assert.equal(
    extract("要不要先运行 `pnpm test` 验证一下？"),
    "请先运行 `pnpm test` 验证一下。",
  );
  assert.equal(
    extract("我先备份 `config.toml` 并删除那两行，好吗？"),
    "请先备份 `config.toml` 并删除那两行。",
  );
  assert.equal(
    extract("是否需要我添加回归测试？"),
    "请添加回归测试。",
  );
  assert.equal(
    extract("要我直接修复吗？"),
    "请直接修复。",
  );
  assert.equal(
    extract("需要我顺手清理一下缓存吗？"),
    "请顺手清理一下缓存。",
  );
  assert.equal(
    extract(
      "没改任何文件。\n\n接下来要不要帮你检查一下代码是否真的兼容 Paseo `0.21.5`？",
    ),
    "请检查一下代码是否真的兼容 Paseo `0.21.5`。",
  );
  assert.equal(
    extract(
      "下一步要不要检查一下：现有测试能否拦住有人直接往 `SkipReason` 里添加新值，比如断言 `SkipReason.options` 与当前的 11 个值完全一致？",
    ),
    "请检查一下现有测试能否拦住有人直接往 `SkipReason` 里添加新值，比如断言 `SkipReason.options` 与当前的 11 个值完全一致。",
  );
  assert.equal(
    extract("修改已完成\n需要我运行集成测试吗？"),
    "请运行集成测试。",
  );
  assert.equal(
    extract("需要我把测试也加上么？"),
    "请把测试也加上。",
  );
  assert.equal(
    extract("- 已定位原因\n- 已完成修复\n\n需要我补充单元测试吗？"),
    "请补充单元测试。",
  );

  for (const rejected of [
    "继续测试吗？",
    "需要其他帮助吗？",
    "需要更多的日志吗？",
    "需要测试数据吗？",
    "需要更新日志吗？",
    "需要更新的文件列表吗？",
    "需要验证码吗？",
    "需要执行权限吗？",
    "需要回滚方案吗？",
    "需要运行日志吗？",
    "需要补充说明吗？",
    "需要添加的依赖吗？",
    "需要运行环境吗？",
    "需要执行计划吗？",
    "需要还原点吗？",
    "需要将来扩展吗？",
    "需要立即执行权限吗？",
    "我们先运行测试，好吗？",
    "我可以修复这个 bug，好吗？",
    "我会先运行测试，可以吗？",
    "我已经修好了，可以吗？",
    "需要我们一起检查吗？",
    "需要我把结果发给您吗？",
    "要我用方案A还是方案B？",
    "需要我修复或回滚吗？",
    "需要我继续还是停止？",
    "需要我怎么修改这个文件？",
    "要我检查哪个目录？",
    "要我改哪部分吗？",
    "需要我重试几次吗？",
    "需要我多久检查一次？",
    "要我啥时候部署？",
    "需要我谁来审查吗？",
    "需要我先验不验证一下？",
    "如果测试失败的话，要我回滚更改吗？",
    "如果测试失败的话\n\n要我总结结果吗？",
    "需要我继续吗？",
    "需要我接着做吗？",
    "要我开始吗？",
    "需要我運行測試嗎？",
    "需要我提交代碼?",
    "需要我更新圖片？",
    "1. 方案A更快\n2. 方案B更稳\n\n要我按这个方案修改吗？",
    "1. 方案A更快\n2. 方案B更稳\n\n需要我用这种方式实现吗？",
    "1. 方案A更快\n2. 方案B更稳\n\n需要我实现它吗？",
    "1. 方案A更快\n2. 方案B更稳\n\n需要我修改这个吗？",
    "1. 方案A更快\n2. 方案B更稳\n\n需要我应用更改吗？",
    "修改已完成。",
    "需要我运行 `rm -rf /` 吗？",
    "需要我运行 `rm -rf ~/Documents` 吗？",
    "需要我运行 rm -rf /吗？",
    "需要我执行rm -rf /命令吗？",
  ]) {
    assert.equal(extract(rejected), null, rejected);
  }
});

test("five morphologically inflected locales remain null in Tier 1 so Tier 2/3 AI handles them", () => {
  for (const offer of [
    "¿Quieres que ejecute las pruebas de integración?",
    "Voulez-vous que je lance les tests d'intégration ?",
    "Quer que eu execute os testes de integração?",
    "Хотите, чтобы я запустил интеграционные тесты?",
    "هل تريد مني أن أشغل اختبارات التكامل؟",
  ]) {
    assert.equal(extract(offer), null, offer);
  }
});
