import assert from "node:assert/strict";
import test from "node:test";
import { extract } from "../shared/extract.ts";
import {
  validSuggestion as valid,
  approvesRiskyAction,
  risky,
  detectLanguage,
  resolveTargetLanguage,
} from "../shared/filter.ts";
test("length counts code points across scripts", () => {
  for (const [c, min, max] of [
    ["한", 6, 80],
    ["𠀀", 6, 80],
    ["x", 12, 140],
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
    "Veuillez vérifier les tests."])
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
