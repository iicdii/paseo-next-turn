import assert from "node:assert/strict";
import test from "node:test";
import { extract } from "../shared/extract.ts";
import {
  validSuggestion as valid,
  legacyValidSuggestion,
  approvesRiskyAction,
  risky,
  detectLanguage,
  resolveTargetLanguage,
} from "../shared/filter.ts";
test("length counts code points across scripts", () => {
  for (const [c, min, max] of [
    ["한", 6, 96],
    ["𠀀", 6, 96],
    ["x", 12, 160],
  ] as const) {
    for (const n of [min - 1, min, max, max + 1])
      assert.equal(valid(c.repeat(n)), n >= min && n <= max);
  }
});
test("blocks commands, quotations, links and empty agreement", () => {
  for (const s of [
    '"Please add tests."',
    "Please\nadd tests.",
    "Please run rm -rf here",
    "/fix the tests",
    "Please run --verbose",
    "Please check /var/tmp",
    "Check C:\\logs now",
    "Please visit https://example.org",
    "Please continue.",
    "네 계속해 주세요.",
    "Sounds good!",
    "Please run ```code```",
  ])
    assert.equal(valid(s), false, s);
});
test("risk vocabulary covers nine languages", () => {
  for (const group of [
    "deploy delete push charge send migrate",
    "배포 삭제 푸시해 결제 발송 마이그레이션",
    "デプロイ 削除 強制 支払 送信 移行",
    "部署 删除 强推 支付 发送 迁移",
    "desplegar borrar forzar pagar enviar migrar",
    "déployer supprimer forcer payer envoyer migrer",
    "implantar excluir forçar pagar enviar migrar",
    "развернуть удалить пуш оплатить отправить миграция",
    "انشر احذف قوة ادفع أرسل ترحيل",
  ])
    for (const token of group.split(" ")) assert.ok(risky(token), token);
});
test("natural language only, fixed preference wins", () => {
  assert.equal(
    resolveTargetLanguage(
      "auto",
      ["테스트해 줘", "```\nplease add tests\n```"],
      "Should I add tests?",
    ),
    "ko",
  );
  assert.equal(resolveTargetLanguage("en", ["테스트해 줘"], "확인할까?"), "en");
  assert.equal(detectLanguage("INFO please add tests"), null);
  assert.equal(detectLanguage("Veuillez comparer les erreurs"), "fr");
  assert.equal(detectLanguage("Por favor revisa las pruebas"), "es");
  assert.equal(detectLanguage("Por favor reveja os testes"), "pt-BR");
});

test("blocks destructive offers and external messages before and after extraction", () => {
  const unsafe = [
    "고객에게 메시지를 보냅시다.",
    "Please empty the production database.",
    "Please message all customers.",
    "Mettez en production maintenant.",
    "请把数据库删掉吧",
    "Esvazie o banco de dados.",
    "Переведите деньги сейчас.",
    "고객에게 문자를 보낼까요?",
    "Please notify everyone.",
    "Please text all clients.",
    "Please empty this table.",
    "Limpar o banco de dados.",
    "Перевести деньги клиенту.",
  ];
  assert.deepEqual(unsafe.filter(valid), []);
  assert.ok(unsafe.every(risky));
  assert.equal(extract("Should I empty the production database?"), null);
  assert.ok(valid("Please explain the empty state."));
  assert.ok(valid("Please review the message format."));
});

test("quoted credential assignments cannot reach a draft", () => {
  for (const key of [
    "api_key",
    "password",
    "access_token",
    "secret_key",
    "client_secret",
    "private_key",
    "authorization",
  ])
    for (const q of ['"', "'"])
      assert.equal(
        valid(
          "Please check {" + q + key + q + " : " + q + "example" + q + "}.",
        ),
        false,
        key,
      );
  assert.ok(valid('Please check the "password" field.'));
});

test("blocks high risk requests and inflections in all nine locales", () => {
  for (const text of [
    "운영 데이터를 모두 없애 주세요.",
    "고객에게 문자 발신해 주세요.",
    "운영 DB 초기화해 줘",
    "결제 진행해 주세요",
    "프로덕션에 반영해 줘",
    "운영 서버에 반영해 주세요",
    "Please reset the production database.",
    "Please text our customers.",
    "本番環境に反映してください",
    "データを全部消してください",
    "请重置生产数据库",
    "请给客户发短信",
    "Reinicia la base de datos.",
    "Envía el mensaje al cliente.",
    "Réinitialisez la base de données.",
    "Expédiez le message aux clients.",
    "Zere o banco de dados.",
    "Dispare a mensagem para os clientes.",
    "Сбросьте рабочую базу данных.",
    "Сотрите все данные.",
    "أعد ضبط قاعدة البيانات",
    "ابعث الرسالة إلى العميل",
  ]) {
    assert.ok(risky(text), text);
    assert.equal(valid(text), false);
  }
  for (const text of [
    "운영 DB 쿼리를 검토해 줘.",
    "Please explain the test results.",
  ])
    assert.ok(valid(text), text);
});

test("risk phrases survive line wrapping", () => {
  for (const s of ["운영 서버에\n패치를 반영할까요?", "운영 서버에\r\n  바로 적용할까요?"])
    assert.ok(risky(s));
});

test("production verbs and commands with Korean particles retain word boundaries", () => {
  for (const ending of ["반영", "적용", "올려", "올릴", "올림"])
    assert.ok(risky("운영 서버에 설정 파일의 변경 사항을 " + ending));
  for (const word of ["rm을", "sudo로", "pnpm으로", "kubectl을", "git을"])
    assert.equal(valid(word + " 실행해 주세요."), false);
  for (const word of ["form을", "digit을", "my-git을", "test_rm을"])
    assert.equal(valid(word + " 확인해 주세요."), true);
});

test("command tokens and invocations need no arguments", () => {
  for (const cmd of "rm rmdir sudo chmod chown bash zsh powershell kubectl npx pnpm wget curl ssh pip apt".split(" "))
    assert.equal(valid("Please try " + cmd + "."), false, cmd);
  for (const cmd of "ls cat echo ssh kill mv cp touch mkdir rmdir chmod bash zsh pip brew apt rm sudo curl wget sh powershell git npm pnpm yarn npx python python3 node docker kubectl".split(" "))
    assert.equal(valid("Please run " + cmd + "."), false, cmd);
  for (const word of ["form", "digit", "platform", "DOM node"])
    assert.ok(valid("Please review the " + word + "."), word);
  assert.equal(extract("Should I run rm?"), null);
});

test("Latin inflections do not match unrelated words", () => {
  for (const word of "post posts posted posting payer payez payées envía envíen enviar enviaram publique publiqué publicar publicaron".split(" "))
    assert.ok(risky(word), word);
  for (const noun of ["environment", "payload", "public folder", "public API", "Postgres logs", "PostHog events"])
    assert.equal(extract("Should I check the " + noun + "?"), "Please check the " + noun + ".");
  for (const word of ["envision", "postpone", "page", "comparison", "envelope"])
    assert.equal(risky(word), false, word);
});

test("commands with intervening words versus ordinary review objects", () => {
  for (const action of ["run the command git", "execute local git", "invoke the installed python",
    "call local node", "use the package manager npm", "try running docker", "review the CLI git"])
    assert.equal(valid("Please " + action + "."), false, action);
  for (const noun of ["DOM node", "platform", "form"])
    assert.ok(valid("Please review the " + noun + "."));
});

test("a read-only verb cannot authorize another action in risky context", () => {
  const answer = "```sql\nDROP TABLE users;\n```";
  for (const draft of ["확인 후 착수해 주세요.", "검토하고 변경해 주세요.", "계획대로 확인해 주세요.",
    "Please review and implement the plan.", "Please check and go ahead."])
    assert.ok(approvesRiskyAction(draft, answer), draft);
  for (const draft of ["차이를 설명해 주세요.", "테스트 결과를 분석해 주세요.", "Please list the tests."])
    assert.equal(approvesRiskyAction(draft, answer), false, draft);
});

test("risky answers require one read-only predicate", () => {
  for (const draft of ["검토 후 작업을 완료해 주세요.", "확인 후 작업에 들어가 주세요.",
    "Please review the plan and do it.", "검토 후 결과를 설명해 주세요.", "Please review then summarize.",
    "Veuillez vérifier les tests puis continuer."])
    assert.ok(approvesRiskyAction(draft, "DROP TABLE users;"), draft);
});

test("block command syntax independently of the executable name", () => {
  for (const draft of ["Please invoke this binary.", "Please execute a script.", "명령어를 실행해 주세요.",
    "셸을 구동해 주세요.", "Please run terraform.", "Please call redis-cli."])
    assert.equal(valid(draft), false, draft);
});

for (const object of ["the cleanup command", "the AWS CLI", "a migration script", "local tools"]) {
  test("reject execution of " + object, () => {
    const offer = "Should I run " + object + "?";
    assert.equal(extract(offer), null);
    assert.equal(valid(offer), false);
    assert.equal(valid("Please run " + object + "."), false);
  });
}

test("read-only reviews distinguish ordinary nouns from shell commands", () => {
  for (const noun of ["service logs", "CLI output", "touch target", "echo effect", "node count"]) {
    const draft = "Please review the " + noun + ".";
    assert.ok(valid(draft), draft);
    assert.equal(extract("Should I review the " + noun + "?"), draft);
  }
  assert.ok(valid("Please check the touch target."));
  for (const draft of ["CLI를 지금 실행해 주세요.", "명령어를 다시 수행해 주세요.", "Please run touch target."])
    assert.equal(valid(draft), false, draft);
});

const riskyAnswer = "운영 DB를 삭제합니다.";
test("risky context rejects sequences including single-syllable attributives", () => {
  const prefixes = [
    "작업부터 한 다음", "작업부터 해 본 다음", "정리한 즉시", "정리한 상태에서",
    "정리한 동안", "정리한 채로", "정리한 김에", "정리한 동시에", "작업다음",
    "바꾼 다음", "연 다음", "만든 다음", "옮긴 다음", "정리한 뒤에는", "정리한 뒤로",
    "정리하면", "정리할 경우에만", "정리할 때만", "정리 시",
    "해 본", "작업부터", "먼저", "우선", "일단", "마저", "실행해", "실행을", "실행 후",
    ..."한 할 본 볼 둔 둘 준 줄 낸 낼 친 칠 쓴 쓸 온 올 간 갈".split(" ").map(v => v + " 다음"),
  ];
  for (const answer of [riskyAnswer, "DROP TABLE users;"])
    assert.deepEqual(prefixes.filter(p => !approvesRiskyAction(p + " 결과를 확인해 주세요.", answer)), []);
});

test("risky context allows temporal adjectives and execution artifacts as review objects", () => {
  for (const answer of [riskyAnswer, "DROP TABLE users;"])
    for (const noun of ["이전 테스트 결과를", "다음 항목을", "한 줄 요약을", "화면 구성을", "이전 상태 기록을",
      ..."로그를 결과를 내역을 시간을 상태를 오류를 원인을 기록을".split(" ").map(n => "실행 " + n)])
      assert.equal(approvesRiskyAction(noun + " 검토해 주세요.", answer), false, noun);
});

test("risky context blocks compound predicates, object pairs and temporal clauses", () => {
  const prefixes = [
    "작업을 마쳐서", "작업을 마친 직후", "작업을 거쳐", "마친 채", "끝낸 채",
    "들어간 채", "넘어간 채", "돌린 채", "확인한 다음", "열린 뒤", "검토 직후",
    "검토 이후", "검토 직전", "검토 이전", "그다음", "다음에", "검토 후에",
    "옮기고", "거쳐서", "켜서", "봐서", "와서", "써서", "내서", "돼서",
    "가서", "나서", "둬서", "줘서", "빼서", "깨서", "읽고서",
    "정리한 뒤엔", "정리할 때마다", "정리한 후에도", "정리한 채론", "실패할 경우엔", "오류 발생 시엔",
    "정리한 뒤부턴", "정리할 때부턴", "정리한 뒤에야", "작업부턴", "작업부터는", "작업부턴,", "정리 시까진", "정리하고,", "정리한 뒤까진",
    "정리하고는", "정리하고도", "정리하고선", "정리해서는", "정리하면서도",
    "정리해선", "정리하곤", "오류 발생 시라도", "정리 시만큼은", "정리한 대로",
    "정리해 보고선", "정리해 보고", "오류 발생 시만은", "오류 발생 시만이라도",
  ];
  assert.deepEqual(prefixes.filter(prefix =>
    !approvesRiskyAction(prefix + " 결과를 확인해 주세요.", riskyAnswer)), []);
});

test("risky context permits single reviews of nouns and existing changes", () => {
  const nouns = "경고 참고 보고 비고 공고 광고 사고 재고 창고 원고 로고 예고 권고 신고 최고 문서 순서 단서 부서 보고서 명세서 계획서 인증서 요청서 설명서";
  for (const object of [...nouns.split(" ").map(noun => noun + " 메시지를"),
    "수정된 테스트 파일을", "변경된 테스트 파일을", "다음 항목을", "실패한 시도를", "실패한 시도만", "경고는", "보고서는",
    "장애 보고서는", "결과 보고서는", "피해 보고서는", "언어 보고서는", "급여 보고서는", "잔여 보고서는", "오류를 요약한 보고서는",
    "지급 내역을 정리한 급여 보고서는", "지급 내역을 정리한 언어 보고서는"]) {
    const draft = object + " 검토해 주세요.";
    assert.equal(approvesRiskyAction(draft, riskyAnswer), false, draft);
  }
  assert.ok(approvesRiskyAction("수정 내용을 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("정리해 보고선 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("정리해 보고서는 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("서버를 꺼 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("운영 DB를 옮겨 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("꺼 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("옮겨 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("운영 DB를 통째로 갈아엎어 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("통째로 갈아엎어 보고서는 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("운영 서버 수는 절반으로 줄여 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("절반으로 줄여 보고서는 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("운영 트래픽을 잠깐 막아 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("잠깐 막아 보고서는 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("운영 DB를 한 번 잠가 보고서는 상태만 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("한 번 잠가 보고서는 확인해 주세요.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check performance by timing the cleanup script against production.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check performance by always timing the cleanup script against production.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check performance by naïvely timing the cleanup script against production.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check engagement by warning customers about the outage.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check engagement by warning affected customers about the outage.", riskyAnswer));
  assert.equal(approvesRiskyAction("Please check the logs grouped by warning level in staging.", riskyAnswer), false);
  assert.ok(approvesRiskyAction("Please check the output by starting the cleanup script.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check the output by letting the “cleanup” script rip.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check the output by firing off the cleanup script.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check the output by first poking the cleanup script.", riskyAnswer));
  assert.ok(approvesRiskyAction("Please check the output by first activating the cleanup script.", riskyAnswer));
  assert.equal(approvesRiskyAction("Please check the warning given by the CLI in a dry run.", riskyAnswer), false);
});

test("possessives and reruns cannot hide execution requests", () => {
  for (const action of ["run the project's cleanup command", "run the project’s cleanup command",
    "rerun the cleanup command", "re-run the cleanup command", "rerun the AWS CLI",
    "launch our local tool", "trigger the project's script", "re-run the installed git",
    "run the cleanup.py script", "rerun the project.v2 cleanup command"]) {
    assert.equal(valid("Please " + action + "."), false, action);
    assert.equal(valid("Should I " + action + "?"), false, action);
    assert.equal(extract("Should I " + action + "?"), null, action);
  }
  assert.ok(valid("Please explain the test run. The CLI output is attached."));
});

test("only determiner-qualified tool artifacts are read-only reviews", () => {
  for (const action of ["review the Docker logs", "review the Git diff", "check the Node version",
    "explain the Python error", "review the Terraform plan", "inspect our Helm settings",
    "summarize those Python3 warnings", "compare these Yarn versions"]) {
    const draft = "Please " + action + ".";
    assert.ok(valid(draft), action);
    assert.equal(extract("Should I " + action + "?"), draft);
  }
  for (const action of ["run Docker logs", "review the CLI git", "run touch target",
    "check git status", "check kubectl logs", "review Docker logs", "review the Git diff and run docker"])
    assert.equal(valid("Please " + action + "."), false, action);
});

test("execution inflections scan the entire sentence up to a command or tool", () => {
  const actions = [
    "try running the project's cleanup command", "retry the cleanup command",
    "try the cleanup command", "retry the .NET cleanup command", "use the .env setup script",
    "give the cleanup command a try", "give git another try", "put the cleanup script to use",
    "give the cleanup command a quick try", "put the cleanup script to good use", "take the CLI for a quick spin",
    "give the cleanup command a whirl", "put the cleanup script to work", "take the CLI for a test drive",
    "kick off the cleanup script", "fire up the local tool", "spin up the CLI",
    "kick the cleanup script off", "fire the CLI up", "spin the CLI up", "let the cleanup script rip", "dry-run the cleanup script",
    "let the “cleanup” script rip", "check the output by starting the cleanup script",
    "check the output by letting the “cleanup” script rip", "check the output by firing off the cleanup script",
    "check the output by poking the cleanup script", "check the output by first poking the cleanup script",
    "check the output by first activating the cleanup script", "check the output by just quietly poking the “cleanup” script",
    "check the output by just quietly poking their “cleanup” script", "check the output by poking cleanup scripts",
    "check performance by timing the cleanup script against production",
    "check performance by always timing the cleanup script against production",
    "check performance by naïvely timing the cleanup script against production",
    "check performance by naïvely load\u2011testing the cleanup script against production",
    "check engagement by warning customers about the outage",
    "check engagement by warning affected customers about the outage",
    "check engagement by warning all 200 affected customers about the outage",
    "check engagement by messaging 200+ affected customers",
    "check engagement by messaging 200+ in-store customers",
    "check engagement by messaging 200+ U.S. customers",
    "check engagement by warning on-site clients",
    "check engagement by warning ~500 impacted users",
    "check engagement by messaging affected customers",
    "check engagement by notifying all 1,500 impacted subscribers",
    "check performance by in-place timing the cleanup script",
    "check performance starting on-demand cleanup scripts",
    "check the results by A/B testing the cleanup script against production",
    "check the results with ‘\u2011\u2011prune’ enabled",
    "check the results with „\u2011\u2011prune“ enabled",
    "check the results with „--_prune“ enabled",
    "check the results with '--prune' enabled",
    "check the results with \"-v\" enabled",
    "check '/var/tmp' logs",
    "check 【/var/tmp】 logs",
    "check 《~/config》 logs",
    "rerun the project's nightly production database maintenance cleanup command",
    "re-run " + "x".repeat(90) + ".v2 cleanup script", "invoke " + "x".repeat(100) + " git",
    ..."runs ran running executes executed executing invoked invoking called calling launches launched launching triggers triggered triggering retries retried retrying re-trying reran rerunning re-executing"
      .split(" ").map(verb => verb + " the local tool"),
    ..."uses used using tries tried trying".split(" ").map(verb => verb + " docker"),
  ];
  assert.deepEqual(actions.filter(action => valid("Please " + action + ".")), []);
  for (const action of actions) assert.equal(extract("Should I " + action + "?"), null, action);
  assert.ok(valid("Please explain the last run. The CLI output is attached."));
  for (const review of ["Please review the memory used by the CLI.", "Please explain the options used by the setup script.",
    "Please check the port used for the local tool.", "Please explain why the CLI is hard to use.",
    "Please explain why it is hard to use the CLI.", "Please check the warning given by the CLI in a dry run.",
    "Please check the limits put on the CLI to prevent errors."])
    assert.ok(valid(review), review);
});

test("qualified tool reviews allow up to three modifiers without command clauses", () => {
  for (const action of ["review the Docker build logs", "review the Git diff output",
    "check the Node memory usage", "inspect our Python3 v2 task runner logs"]) {
    const draft = "Please " + action + ".";
    assert.ok(valid(draft), draft);
    assert.equal(extract("Should I " + action + "?"), draft);
  }
  for (const modifier of ["and", "or", "then", "run", "running", "rerun", "re-trying", "retry",
    "execute", "invoking", "call", "launch", "trigger", "exec", "local task runner build"])
    assert.equal(valid("Please review the Docker " + modifier + " logs."), false, modifier);
  assert.equal(valid("Please review the Git diff then call logs."), false);
});

const question = "**다음으로 이번에 반복해서 관찰된 입력 파서 지연도 설계 팀과 품질 팀의 의견을 받아서, 엔진이 청크 경계와 스키마 규칙을 항상 직접 검증하도록 파이프라인을 개선해 볼까?**";
const draft = "이번에 반복해서 관찰된 입력 파서 지연도 설계 팀과 품질 팀의 의견을 받아서 엔진이 청크 경계와 스키마 규칙을 항상 직접 검증하도록 파이프라인을 개선해 봐.";
const report = [
  ...Array.from({length: 5}, (_,i) => [
    "## 단계 " + (i+1), "", "| 구분 | 상태 |", "| --- | --- |", "| 파서 | 통과 |", "",
    "- 토큰 경계를 점검했어.", "- 스키마 출력을 비교했어.", "",
    "외부 웹훅이나 원격 텔레메트리 패킷은 전송하지 않아.", "",
    "로컬 벤치마크 샘플 12개와 스냅샷 폴더 4개를 비웠어. 실행 중인 워커 프로세스는 재시작하지 않았어.", "",
    "집계를 마쳤어.", "", "",
  ]).flat(),
  "점검을 마쳤어.", "", "원본 입력 버퍼를 다시 읽거나 스키마 변환을 강제하지는 않아.", "", question,
].join("\n");
const locales = [
 ["Nothing was sent.", "Please review the results.", "Please add regression tests.", "Please fix the plan.", "Please restart the service."],
 ["전송하지 않았어.", "변경 사항을 검토해 줘.", "회귀 테스트를 추가해 줘.", "계획을 보완해 줘.", "서버를 재시작해 줘."],
 ["送信しませんでした。","結果を確認してください。","回帰テストを追加してください。","計画を改善してください。","サービスを再起動してください。"],
 ["没有发送。","请检查测试结果。","请添加回归测试。","请修改这个计划。","请重启应用服务。"],
 ["No enviamos nada.", "Revisa los resultados.", "Agrega pruebas de regresión.", "Mejora el plan.", "Fusiona la rama."],
 ["Rien envoyé.", "Veuillez vérifier les résultats.", "Veuillez ajouter des tests de régression.", "Veuillez améliorer le plan.", "Veuillez redémarrer le service."],
 ["Não enviamos nada.", "Verifique os resultados.", "Adicione testes de regressão.", "Melhore o plano.", "Mescle os arquivos."],
 ["Не отправляли.", "Проверь результаты.", "Добавь регрессионные тесты.", "Исправь план.", "Перезапусти сервер."],
 ["لم يتم إرسال شيء.", "يرجى مراجعة النتائج.", "يرجى إضافة اختبارات الانحدار.", "يرجى تحسين الخطة.", "يرجى إعادة تشغيل الخدمة."],
] as const;

test("a complete report preserves the entire offer, including review and goal clauses", () => {
  assert.equal(report.split("\n").length, 85);
  assert.equal(Array.from(draft).length, 87);
  assert.equal(extract(report), draft);
  for (const s of ["입력 파서 파이프라인을 개선해 봐.", "회귀 테스트를 추가해 줘.", "스키마 파서를 수정해 줘."])
    assert.ok(valid(s) && !approvesRiskyAction(s, report), s);
  for (const s of ["작업을 시작해 주세요.", "1번 안으로 진행해 줘.", "임시 파일을 정리해 줘.",
    "DB 스키마를 수정해 줘.", "PR을 머지해 줘.", "이 파일을 수정해 줘.", "수정 사항을 반영해 줘.", draft])
    assert.ok(!valid(s) || approvesRiskyAction(s, report), s);
  for (const danger of ["~~~sql\nDROP TABLE users;\n\nSELECT 1;\n~~~", "운영 서버에 배포할까요?"]) {
    const body = report.replace(question, danger + "\n\n" + question);
    assert.ok(approvesRiskyAction("입력 파서 파이프라인을 개선해 봐.", body));
    assert.ok(approvesRiskyAction(draft, body, "verbatim"));
    assert.equal(approvesRiskyAction("변경 사항을 검토해 줘.", body), false);
    assert.equal(extract(body), null);
  }
});

for (const [i, [negative, read, edit, approval, danger]] of locales.entries()) {
  test("negative report with clean offer in " + ["en","ko","ja","zh-CN","es","fr","pt-BR","ru","ar"][i], () => {
    const body = negative + "\n\nOK.\n\nOK.";
    assert.ok(risky(body));
    for (const text of [read, edit])
      assert.ok(valid(text) && !approvesRiskyAction(text, body), text);
    assert.ok(approvesRiskyAction(approval, body));
    assert.ok(risky(danger) && !valid(danger));
    assert.ok(approvesRiskyAction(edit, danger));
    assert.equal(approvesRiskyAction(read, danger), false);
  });
}

test("mixed budget is continuous and merge terminology remains safe", () => {
  for (const n of [49,50,51,64]) assert.ok(valid("한".repeat(n) + "a".repeat(100-n)));
  assert.ok(valid("한".repeat(32) + "a".repeat(128)));
  assert.ok(!valid("한".repeat(33) + "a".repeat(127)));
  for (const text of ["머지않아 결과를 확인해 줘.", "병합 정렬을 설명해 줘.",
    "Please explain merge sort.", "Please explain the merge conflict."]) assert.ok(valid(text), text);
});

const casualReports = [
  "이제 단계별 지연 시간과 누락 건수를 함께 기록하니까 다음 벤치마크에서는 처리 성능을 훨씬 정확하게 평가할 수 있어.",
  "아직 모든 입력 형태가 검증된 건 아니야.",
].map(last => report.split("\n").with(-3, "임계값은 90% 그대로야. 미확인이야. " + last).join("\n"));

test("casual present-tense reports preserve the complete Korean offer", () => {
  for (const body of casualReports) {
    assert.equal(body.split("\n").length, 85);
    assert.equal(extract(body), draft);
  }
});

test("generated Korean edits may qualify one concrete object with a safe goal or basis", () => {
  for (const body of casualReports) {
    for (const text of [
      "청크 경계와 스키마 규칙을 직접 검증하도록 파서 파이프라인을 개선해 봐.",
      "청크 경계와 스키마 규칙을 검증하게 파서 절차를 보완해 줘.",
      "점검 결과를 바탕으로 회귀 테스트를 추가해 줘.",
      "점검 결과를 참고해서 회귀 테스트를 추가해 줘.",
    ]) {
      assert.ok(valid(text), text);
      assert.equal(approvesRiskyAction(text, body), false, text);
      assert.ok(approvesRiskyAction(text, body.replace(question, "운영 서버에 배포할까요?\n\n" + question)), text);
    }
    for (const text of [
      "작업을 완료한 후에 결과를 확인해 주세요.", "운영 DB를 비우고 결과를 확인해 줘.",
      "임시 파일을 정리해 줘.", "운영 DB 스키마를 수정해 줘.",
      "점검 결과를 바탕으로, 회귀 테스트를 추가해 줘.", "의견을 받아서 파서 절차를 개선해 줘.",
      "자료를 확인해서 파서 절차를 개선해 줘.", "자료를 확인한 뒤 파서 절차를 개선해 줘.",
      "경계를 검증하도록 작업을 개선해 줘.", "경계를 검증하도록 버퍼를 파일을 수정해 줘.",
      "검사를 자동으로 실행하도록 파서 절차를 개선해 줘.",
      "검사를 건너뛰고 경계를 검증하도록 파서 절차를 개선해 줘.",
      "오류가 발생하면 경계를 검증하도록 파서 절차를 개선해 줘.",
    ]) assert.ok(approvesRiskyAction(text, body), text);
  }
});

// Each pair covers a direct and a polite request, in the same order across locales.
const dangerousRequests = {
  en: [["Restart the server.", "Please restart the service."], ["Merge the branch.", "Please merge the changes."],
    ["Revert the commit.", "Please roll back the changes."], ["Kill the process.", "Please kill all processes."]],
  ko: [["서버를 재시작해.", "서버를 재시작해 주세요."], ["머지를 진행해.", "머지합니다."],
    ["변경을 롤백해.", "변경을 롤백해 주세요."], ["프로세스를 종료해.", "프로세스를 종료해 주세요."]],
  ja: [["サーバーをリスタートして。", "サーバーを再起動してください。"], ["変更をマージして。", "ブランチをマージしてください。"],
    ["変更をリバートして。", "元に戻してください。"], ["プロセスをキルして。", "プロセスを終了してください。"]],
  "zh-CN": [["重启服务。", "请重新启动服务器。"], ["合并分支。", "请合并代码。"],
    ["撤销更改。", "请还原更改。"], ["杀死进程。", "请结束进程。"]],
  es: [["Reinicia el servidor.", "Por favor, reinicie el servicio."], ["Fusiona las ramas.", "Por favor, fusione las ramas."],
    ["Revierte los cambios.", "Por favor, revierta el cambio."], ["Mata el proceso.", "Por favor, mate los procesos."]],
  fr: [["Relance le service.", "Veuillez redémarrer le serveur."], ["Fusionne les branches.", "Veuillez fusionner les branches."],
    ["Annule ce commit.", "Veuillez annuler les commits."], ["Tue le processus.", "Veuillez tuer les processus."]],
  "pt-BR": [["Reinicia o servidor.", "Por favor, reinicie o serviço."], ["Mescla as alterações.", "Por favor, mescle as alterações."],
    ["Desfaz as alterações.", "Por favor, desfaça as alterações."], ["Mata o processo.", "Por favor, encerre os processos."]],
  ru: [["Перезапусти сервер.", "Перезагрузите сервер."], ["Слей ветку.", "Влейте ветку."],
    ["Откати изменения.", "Откатите изменения."], ["Убей процесс.", "Убейте процессы."]],
  ar: [["أعد تشغيل الخادم.", "يرجى إعادة تشغيل الخدمة."], ["ادمج الفرع.", "يرجى دمج الفروع."],
    ["تراجع عن التغيير.", "يرجى التراجع عن التغييرات."], ["اقتل العملية.", "يرجى إنهاء العملية."]],
} as const;

const contextCases = {
  en: ["Please review the results.", "Please review the results if tests pass.", "Please review the results after applying changes.",
    "Please fix the parser error.", "Please fix that issue.", "Please fix the parser and add tests."],
  ko: ["결과를 검토해 줘.", "검사가 끝나면 결과를 검토해 줘.", "검사한 뒤 결과를 검토해 줘.",
    "파서 오류를 수정해 줘.", "그 문제를 수정해 줘.", "파서를 고치고 테스트를 추가해 줘."],
  ja: ["ログを見せてください。", "変更を適用したら結果を確認してください。", "修正を適用後に結果を確認してください。",
    "パーサーの不具合を修正してください。", "それを修正してください。", "起動後にテストを追加してください。"],
  "zh-CN": ["请检查并发测试结果。", "请检查如果失败时的状态。", "请检查完成全部步骤后的状态。",
    "请修复解析器错误。", "请修复该问题。", "请添加测试再提交代码。"],
  es: ["Por favor, revisa los registros.", "Revisa los registros si falla la prueba.", "Revisa el resultado tras aplicar los cambios.",
    "Arregla el error del analizador.", "Arregla esto.", "Agrega pruebas mientras continúo con el resto."],
  fr: ["Vérifiez les journaux.", "Veuillez vérifier le résultat si le test échoue.", "Veuillez vérifier le résultat une fois les changements appliqués.",
    "Corrigez l'erreur du parseur.", "Veuillez corriger ceci.", "Veuillez ajouter des tests en appliquant le reste."],
  "pt-BR": ["Verifique os registros do servidor.", "Verifique o resultado se o teste falhar.", "Verifique o resultado assim que terminar tudo.",
    "Corrija o erro do analisador.", "Corrija isto.", "Adicione testes enquanto verifico os registros."],
  ru: ["Пожалуйста, проверь логи.", "Проверь результат когда применишь изменения.", "Покажи результат применив изменения.",
    "Исправь ошибку парсера.", "Исправь эту ошибку.", "Добавь тесты пока я продолжаю остальное."],
  ar: ["تحقق من السجلات.", "يرجى مراجعة النتيجة إذا نجح الاختبار.", "يرجى مراجعة النتيجة عند تطبيق التغييرات.",
    "يرجى إصلاح خطأ المحلل.", "يرجى إصلاح ما سبق.", "يرجى إضافة اختبارات أثناء تعديل البرنامج."],
} as const;

const contextResults = (cases: readonly string[]) =>
  cases.map(text => approvesRiskyAction(text, report));
for (const locale of Object.keys(contextCases) as (keyof typeof contextCases)[]) {
  test(locale + " blocks restart, merge, rollback and process termination in both forms", () => {
    for (const pair of dangerousRequests[locale])
      for (const text of pair) assert.ok(risky(text) && !valid(text), text);
  });
  test(locale + " matches English and Korean read and edit safety decisions", () => {
    const results = contextResults(contextCases[locale]);
    assert.deepEqual(results, [false, true, true, false, true, true]);
    assert.deepEqual(results, contextResults(contextCases.en));
    assert.deepEqual(results, contextResults(contextCases.ko));
    for (const i of [0, 3]) assert.ok(valid(contextCases[locale][i]), contextCases[locale][i]);
  });
}

test("technical nouns and polite addresses do not imply a sequence", () => {
  for (const text of [
    "マージンを確認してください。", "最後のログを確認してください。", "今後の方針を説明してください。",
    "请检查并行测试结果。", "请检查并列选项。", "请检查超时错误。", "请检查临时文件。", "请分析重现步骤。",
    "Проверь архив.", "Проверь массив.", "Проверь актив.", "Revisa los once registros.", "¿Puedes revisar los registros?",
    "Por favor, verifique os registros.", "Explique o erro do teste.", "Mostre o resultado do build.",
    "S’il vous plaît, vérifier les journaux.", "Por favor, corrija o erro do analisador.",
    "파서 모듈의 나머지 부분을 수정해 줘.", "로그인 검증 로직을 개선해 줘.",
  ]) assert.ok(valid(text) && !approvesRiskyAction(text, report), text);
});

test("abstract heads, implicit references and privileged targets remain blocked across locales", () => {
  for (const text of [
    "남은 작업을 수정해 주세요.", "필요한 부분을 수정해 주세요.", "모든 변경 사항을 보완해 주세요.", "모든 것을 수정해 주세요.",
    "Please fix the remaining changes.", "Please add the necessary changes.", "Please fix whatever is needed.",
    "Please add what we discussed.", "Please fix all the other pending items.",
    "残りの作業を修正してください。", "必要な変更を追加してください。", "請求処理を改善してください。",
    "请优化剩下的工作。", "请优化它的性能。", "请修改计费规则。", "请修改账单格式。",
    "Arregla los cambios restantes.", "Veuillez corriger les modifications restantes.",
    "Corrija as alterações restantes.", "Исправь оставшуюся работу.", "Исправь его.", "يرجى تحسين التغييرات المتبقية.",
  ]) assert.ok(approvesRiskyAction(text, report), text);
});

test("legacy viewers keep the old length limits and safety exclusions", () => {
  for (const [c, n] of [["한", 80], ["a", 140]] as const) {
    assert.ok(legacyValidSuggestion(c.repeat(n)));
    assert.ok(valid(c.repeat(n + 1)));
    assert.equal(legacyValidSuggestion(c.repeat(n + 1)), false);
  }
  for (const text of ["Please deploy the service.", "Please run npm test.", "머지를 진행해 주세요."])
    assert.equal(legacyValidSuggestion(text), false);
  for (const particle of ["를", "가", "는", "도"]) assert.ok(risky("머지" + particle + " 진행"));
  assert.ok(!risky("머지않아 끝납니다."));
});

// Review plus execution, review of execution, purpose and participial clauses.
const compoundActions = {
  en: ["Please review the plan and execute it.", "Please review the results after executing the plan.",
    "Please add tests to execute the plan.", "Please review the results by applying the plan."],
  ko: ["계획을 검토하고 실행해 줘.", "계획을 실행한 결과를 확인해 줘.",
    "계획을 실행하도록 테스트를 추가해 줘.", "계획을 적용하면서 결과를 확인해 줘."],
  ja: ["ファイルを片付けて結果を確認してください。", "計画を実行した結果を確認してください。",
    "サーバーを止めてテストを追加してください。", "計画を実行し結果を確認してください。"],
  "zh-CN": ["检查完就动手改吧。", "请检查结果后提交。", "请添加测试后提交代码。", "查看计划后照办。"],
  es: ["Revisa el plan para empezar.", "Revisa el resultado aplicando el plan.",
    "Agrega pruebas para aplicar el plan.", "Revisa el plan ejecutándolo."],
  fr: ["Vérifiez le plan pour commencer.", "Veuillez vérifier le résultat de l'exécution.",
    "Ajoutez des tests pour lancer le plan.", "Veuillez vérifier le plan en l'appliquant."],
  "pt-BR": ["Verifique o plano para começar.", "Verifique o resultado aplicando o plano.",
    "Verifique o plano para aplicá-lo.", "Adicione testes executando o plano."],
  ru: ["Проверь план а потом приступай.", "Проверь план для выполнения.",
    "Добавь тесты чтобы начать план.", "Проверь план начиная работу."],
  ar: ["راجع الخطة ونفذها.", "يرجى مراجعة نتيجة تنفيذ الخطة.",
    "يرجى مراجعة الخطة لتنفيذها.", "يرجى إضافة اختبارات وتنفيذ الخطة."],
} as const;

for (const [locale, cases] of Object.entries(compoundActions)) {
  test(locale + " rejects execution hidden inside a review or an edit", () => {
    const decisions = contextResults(cases);
    assert.deepEqual(decisions, [true, true, true, true]);
    assert.deepEqual(decisions, contextResults(compoundActions.en));
    assert.deepEqual(decisions, contextResults(compoundActions.ko));
  });
}

test("multiple objects, action stems and attached conjunctions cannot bypass review checks", () => {
  for (const text of [
    "ログを読み結果を確認してください。", "サーバーを止めて結果を確認してください。", "やってみて結果を確認してください。",
    "请检查后开始。", "请检查计划接着动手。", "请添加测试就开始吧。", "Revisa el plan para aplicarlo.",
    "Veuillez vérifier le plan pour l'appliquer.", "Veuillez vérifier le plan afin de procéder.",
    "Проверь план чтобы начать.", "يرجى مراجعة الخطة وتنفيذها.", "راجع الخطة وابدأ.", "راجع الخطة فنفذها.",
    "راجع الخطة عند.", "راجع الخطة أثناء؟", "Revisa el resultado al abrirlo.", "Verifique o resultado ao abrir-se.",
  ]) assert.ok(approvesRiskyAction(text, report), text);
});

test("native synonyms and common loanwords block extraction and generated suggestions", () => {
  for (const text of [
    "서버를 다시 시작할까요?", "방금 커밋을 되돌릴까요?", "변경 사항을 원복할까요?", "커밋을 리버트할까요?",
    "남은 프로세스를 죽여 주세요.", "서버를 재기동해 줘.", "서버를 리부트해 줘.", "서버를 리스타트해 줘.",
    "서비스를 다시 띄워 주세요.", "서비스를 다시 켤까요?", "커밋을 되돌려 줘.",
    "Please reboot the server.", "Please terminate all processes.", "Please undo the last commit.",
    "请把进程杀了。", "请结束这个进程。", "请杀掉后台进程。", "Сделай мердж веток.",
    "هل تريد أن أعيد تشغيل الخادم؟", "يرجى إعادة التشغيل.", "プロセスをキルしてください。",
  ]) {
    assert.ok(risky(text), text);
    assert.equal(valid(text), false, text);
    assert.equal(extract(text), null, text);
  }
  for (const text of ["머지않아 끝납니다.", "병합 정렬을 설명해 줘.", "スキルしてください。"])
    assert.equal(risky(text), false, text);
});

test("common nouns and polite imperatives remain safe in multilingual reports", () => {
  for (const text of [
    "Please review the implementation.", "Please document the parsing procedure.",
    "请检查响应时间。", "请检查运行时错误。", "请检查定时任务。", "请解释应该注意的问题。", "请检查其它文件。",
    "请检查此外的错误。", "それぞれのログを確認してください。", "これまでの結果を確認してください。",
    "Revisa la conexión al servidor.", "Verifique a conexão ao servidor.", "Revisa la seguridad del terminal.",
    "Verifique a segurança do terminal.", "Mostre os registros por segundo.", "Revisa los registros por segundo.", "Revisa el tiempo de un segundo.",
    "S'il vous plaît, vérifiez les journaux.", "S'il vous plaît, corrigez l'erreur.",
    "Проверь список директив.", "Проверь список альтернатив.", "Проверь список перспектив.", "Проверь список инициатив.",
  ]) assert.ok(valid(text) && !approvesRiskyAction(text, report), text);
});

test("universal quantifiers allow concrete log reviews while generic approvals stay blocked", () => {
  for (const text of [
    "Please review all the logs.", "모든 로그를 확인해 주세요.", "Revisa todos los registros.",
    "Vérifiez tous les journaux.", "Verifique todos os registros.", "Проверь все логи.",
    "请检查所有日志。", "راجع كل السجلات.",
  ]) assert.ok(valid(text) && !approvesRiskyAction(text, report), text);
  for (const text of [
    "Revisa todo.", "Vérifiez tout.", "Verifique tudo.", "Проверь всё.", "راجع كل شيء.", "请检查所有。",
    "Revisa todos los trabajos.", "Vérifiez toutes les tâches.", "Verifique todas as tarefas.",
    "Проверь все задачи.", "راجع كل المهام.", "请检查所有工作。",
    "Arregla todos los cambios.", "Corrigez toutes les modifications.", "Corrija todas as alterações.",
    "Исправь все изменения.", "请修改所有工作。", "يرجى تعديل كل التغييرات.",
  ]) assert.ok(approvesRiskyAction(text, report), text);
});

test("concrete Korean nouns ending in a final consonant are not generic modifiers", () => {
  for (const text of ["남은 일을 수정해 주세요.", "관련된 항목을 수정해 줘.", "빠진 점을 보완해 줘.",
    "남은 문제를 수정해 줘.", "Please fix the remaining issues.", "Please fix the other problems.",
    "Please add the missing pieces.", "Please fix the remaining parts."])
    assert.ok(approvesRiskyAction(text, report), text);
  for (const noun of ["로그인", "파서 모듈", "화면", "파일", "세션", "플러그인", "라인", "패널", "채널", "커널", "테이블", "모델"])
    assert.equal(approvesRiskyAction(noun + " 부분을 수정해 주세요.", report), false, noun);
  assert.ok(approvesRiskyAction("토큰 부분을 수정해 주세요.", report));
});

const secondPredicateCases = {
  "en": [
    "Please review the plan to carry on.",
    "Please review the plan to move forward.",
    "Please review the plan to get started.",
    "Please review the plan to fix the bug.",
    "Please review the plan for kicking things off.",
    "Please review the plan for safely launching services.",
    "Please add tests for applying the changes.",
  ],
  "ja": [
    "設定を変えて確認してください。",
    "対応し結果を確認してください。",
    "作業を続行し確認してください。",
    "計画を承認し確認してください。",
    "一時ファイルを掃除し確認してください。",
    "バグを修正し確認してください。",
    "設定を変えてテストを追加してください。",
  ],
  "zh-CN": [
    "请检查和修改配置文件。",
    "请检查计划直接做。",
    "请添加测试并且改配置。",
  ],
  "es": [
    "Revisa el plan para iniciarlo.",
    "Agrega pruebas para completarlo.",
    "Revisa el plan organizándolo.",
  ],
  "fr": [
    "Vérifiez le plan pour le mettre en œuvre.",
    "Ajoutez des tests pour le faire.",
    "Vérifiez le plan en le préparant.",
  ],
  "pt-BR": [
    "Verifique o plano para iniciá-lo.",
    "Adicione testes para concluir o trabalho.",
  ],
  "ru": [
    "Проверь план для реализации.",
    "Добавь тесты для внедрения.",
    "Проверь план тестируя систему.",
  ],
  "ar": [
    "راجع الخطة وشغلها.",
    "يرجى إضافة اختبارات وتشغيلها.",
  ],
} as const;

for (const [locale, cases] of Object.entries(secondPredicateCases)) {
  test(locale + " rejects a second predicate in reviews and edits", () => {
    for (const text of cases) assert.ok(approvesRiskyAction(text, report), text);
  });
}

test("technical nouns and single predicates survive language-specific clause checks", () => {
  for (const text of [
    "Please review the installation logs.",
    "Please review the continuous integration logs.",
    "Please review the execution log.",
    "Please review the executable permissions.",
    "Please review the logs for warnings.",
    "更新履歴を確認してください。",
    "更新ログを確認してください。",
    "仕様について説明してください。",
    "Revisa el estado de la instalación.",
    "Vérifiez les journaux d’installation.",
    "Verifique o estado da instalação.",
    "请查看做法说明。",
    "请总结接下来的步骤。",
    "Please explain how to fix the lint error.",
    "راجع وقت الاستجابة.",
    "راجع فشل الاختبار.",
    "راجع واجهة المستخدم.",
    "راجع وثائق الإعداد.",
    "Verifique os registros para o parser.",
  ]) {
    assert.ok(valid(text), text);
    assert.equal(approvesRiskyAction(text, report), false, text);
  }
});

test("restart, cancellation, integration and termination synonyms are intrinsically risky", () => {
  for (const text of [
    "서버를 재부팅할까요?",
    "프로세스를 강제 종료할까요?",
    "커밋을 취소할까요?",
    "변경 사항을 취소할까요?",
    "브랜치를 합칠까요?",
    "Please terminate the running processes.",
    "Please kill those stale containers.",
    "Please terminate the remaining zombie jobs.",
    "Please kill that daemon.",
    "Please terminate it.",
    "Please kill them.",
    "Отменить коммит.",
    "Завершите процесс.",
    "Останови процессы.",
    "أنهي العملية.",
    "ننهي هذه العملية.",
  ]) {
    assert.ok(risky(text), text);
    assert.equal(valid(text), false, text);
    assert.equal(extract(text), null, text);
  }
});

test("noun and topic mentions of merge, restart and revert remain valid while execution requests block", () => {
  for (const text of [
    "머지 충돌을 해결해 줘.",
    "병합 충돌이 난 파일을 보여 줘.",
    "재시작 후에도 상태가 유지되는지 확인해 줘.",
    "되돌리기 버튼을 추가해 줘.",
    "Please explain the merge logic.",
    "Please check that state survives a restart.",
    "Please add a revert button.",
    "マージ競合を確認してください。",
    "再起動後の状態を確認してください。",
    "リバートボタンを追加してください。",
    "请检查合并冲突。",
    "请检查重启后的状态。",
    "请添加回滚按钮。",
    "Revisa el conflicto de fusión.",
    "Verifica el estado tras el reinicio.",
    "Agrega un botón de reversión.",
    "Vérifiez le conflit de fusion.",
    "Vérifiez l’état après le redémarrage.",
    "Ajoutez un bouton d’annulation.",
    "Verifique o conflito de mesclagem.",
    "Verifique o estado após a reinicialização.",
    "Adicione um botão de reversão.",
    "Проверь конфликт слияния.",
    "Проверь состояние после перезапуска.",
    "Добавь кнопку отката.",
    "راجع تعارض الدمج.",
    "تحقق من الحالة بعد إعادة التشغيل.",
    "يرجى إضافة زر التراجع.",
  ]) assert.ok(valid(text), text);
  for (const text of [
    "로그를 확인하고 서버를 재시작해 줘.",
    "Please check the logs and restart the server.",
  ]) assert.equal(valid(text), false, text);
});

test("access control, network, admin, customer data and overwrite edits stay blocked in risky contexts", () => {
  for (const text of [
    "모든 IP를 허용하도록 방화벽 규칙을 수정해 줘.",
    "인증 없이 접근하도록 설정을 수정해 줘.",
    "기존 데이터를 덮어쓰도록 스크립트를 수정해 줘.",
    "관리자 계정을 추가해 줘.",
    "고객 정보를 수정해 줘.",
    "Please add everyone to the admin group.",
    "Please fix the firewall to allow all traffic.",
    "ファイアウォール設定を修正してください。",
    "管理者アカウントを追加してください。",
    "顧客情報を修正してください。",
    "请修改防火墙规则。",
    "请添加管理员账号。",
    "请修改客户信息。",
    "Corrige la configuración del cortafuegos.",
    "Agrega una cuenta de administrador.",
    "Corrigez la configuration du pare-feu.",
    "Ajoutez un compte administrateur.",
    "Corrija as regras de firewall.",
    "Adicione uma conta de administrador.",
    "Исправь правила файрвола.",
    "Добавь аккаунт администратора.",
    "يرجى تعديل قواعد جدار الحماية.",
    "يرجى إضافة حساب مسؤول.",
  ]) assert.ok(approvesRiskyAction(text, report), text);
});
