import type { Language } from "./contracts.ts";

export function prose(text: string) {
  let fence = "";
  return text
    .split(/\r?\n/)
    .map((line) => {
      const marker = line.trimStart().match(/^`{3,}|^~{3,}/)?.[0];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence)) fence = "";
        return "";
      }
      return fence ||
        /^(?:\s*>| {4}|\t|\s*(?:INFO|DEBUG|WARN|ERROR|\$ |\d{4}-\d\d-\d\dT))/.test(
          line,
        )
        ? ""
        : line;
    })
    .join("\n")
    .trim();
}
const cjk =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;
export function detectLanguage(text: string): Language | null {
  const s = prose(text)
    .replace(/`[^`]*`|https?:\/\/\S+/g, "")
    .toLowerCase();
  if (/[가-힣]/.test(s)) return "ko";
  if (/[ぁ-ヿ]/.test(s)) return "ja";
  if (/\p{Script=Han}/u.test(s)) return "zh-CN";
  if (/\p{Script=Cyrillic}/u.test(s)) return "ru";
  if (/\p{Script=Arabic}/u.test(s)) return "ar";
  const words: string[] = s.match(/\p{L}+/gu) ?? [];
  const lexicon: [Language, string][] = [
    [
      "es",
      "hola por favor puedes revisa compara los las pruebas cambios gracias quiero errores el",
    ],
    [
      "fr",
      "bonjour veuillez peux vous merci les une des le la erreurs comparer vérifie ajoute",
    ],
    [
      "pt-BR",
      "olá obrigado você por favor pode reveja os as testes alterações compare faça erros",
    ],
    [
      "en",
      "i we shall should would want please can you the a an this that test tests add check compare review fix explain errors help me do it show code update make write run try next change why how what",
    ],
  ];
  const scores = lexicon
    .map(([lang, list]) => ({
      lang,
      score: list
        .split(" ")
        .reduce((n, word) => n + Number(words.includes(word)), 0),
    }))
    .sort((a, b) => b.score - a.score);
  return scores[0].score > scores[1].score ? scores[0].lang : null;
}
export function detectKoreanPoliteness(s: string) {
  const end = prose(s).replace(/[.!?\s]+$/, "");
  return /(?:요|니다|니까|시오|드립니다)$/.test(end)
    ? "formal"
    : /(?:줘|해|자|라|까|봐|어|해줘|지|게|해봐)$/.test(end)
      ? "casual"
      : null;
}
export function resolveTargetLanguage(
  fixed: Language | "auto",
  users: string[],
  answer: string,
) {
  return fixed === "auto"
    ? ([...users].reverse().map(detectLanguage).find(Boolean) ??
        detectLanguage(answer))
    : fixed;
}

const contextOperationRisks = [
  /재시작|재기동|재부팅|(?:커밋|변경\s*사항|변경)[을를\s]*취소|브랜치[를을\s]*합[치쳐칠친]|리부트|리스타트|다시\s*(?:시작|띄우|띄워|띄울|켜|켤)|되돌[리려릴린]|원복|리버트|(?<![가-힣])(?:머지(?!\s*(?:않|충돌))|병합(?!\s*(?:정렬|충돌)))|롤백|프로세스[를을\s]*(?:강제\s*)?(?:종료|죽[이여일]|킬)/u,
  /\b(?:(?:restart|reboot)(?:s|ed|ing)?|undo\s+(?:the\s+)?(?:last\s+)?commits?|merg(?:e|es|ed|ing)(?!\s+(?:sort|conflicts?\b))|revert(?:s|ed|ing)?|roll(?:s|ed|ing)?\s*back)\b/u,
  /\b(?:terminate|kill)\s+(?:(?:the|all|this|that|those|these|running|stale|remaining|old|hung|zombie)\s+){0,3}(?:process(?:es)?|servers?|services?|containers?|daemons?|jobs?|it|them)\b/u,
  /再起動|リスタート|マージ(?!ン|競合|コンフリクト|ソート)|ロールバック|巻き戻し|リバート|元に戻|プロセスを?(?:終了|停止|キル)|(?<![ァ-ヶー])キルして/u,
  /重启|重新?启动|合并(?!(?:排序|冲突))|回滚|回退|撤销|还原|(?:杀掉?|杀死|终止|结束).{0,4}进程|进程.{0,2}杀/u,
  /\b(?:fusion(?:ar|a|e|en|ado|ando)|(?<!(?:conflicto|ordenamiento)\s+de\s+)fusi[óo]n|rev(?:ert|iert)\p{L}*|mat(?:ar|a|e|en)\s+(?:el|los)\s+procesos?)(?!\p{L})/u,
  /\b(?:red[ée]marr\p{L}*|relanc\p{L}*\s+(?:le\s+|les\s+)?(?:serveurs?|services?|processus)|fusionn\p{L}*|(?<!(?:conflit|tri)\s+de\s+)fusion|annul\p{L}*\s+(?:le|ce|du|les)\s+commits?|tu(?:er|e|es|ez|ons)\s+(?:le|les)\s+processus)(?!\p{L})/u,
  /\b(?:mescl(?:ar|a|am|e|em|ou|ando|ado)|(?<!(?:conflito|ordenação)\s+de\s+)mesclagem|revert\p{L}*|desfa[çz]\p{L}*|(?:encerr\p{L}*|mat(?:ar|e|a|em))\s+(?:o|os)\s+processos?)(?!\p{L})/u,
  /(?<!\p{L})(?:перезапус\p{L}*|перезагру[зж]\p{L}*|см[её]рж\p{L}*|м[её]рд?ж\p{L}*|(?:слить|сле(?:й|йте)|вле(?:й|йте))\s+ветк\p{L}*|(?<!(?:конфликт|сортировк\p{L}*)\s+)слияни\p{L}*|откат\p{L}*|отмен\p{L}*\s+коммит\p{L}*|(?:заверш|останов)\p{L}*\s+процесс\p{L}*|уб(?:ить|ей|ейте)\s+процесс\p{L}*)/u,
  /(?:إعادة|أعيد|عيد|نعيد|أعد)\s*(?:ال)?تشغيل|(?<!(?:تعارض|فرز)\s+)الدمج|دمج\s+(?:الفرع|الفروع|طلب)|تراجع\s+عن|(?:إنهاء|أنهي?|ننهي|اقتل|قتل)\s+(?:هذه\s+)?العملي/u,
];

const draftOperationRisks = [
  /(?:재시작|재기동|재부팅|리부트|리스타트|롤백|원복|리버트)(?:해|하|할|합|시켜|시키|시킬|시킵|[을를]?\s*(?:진행|실행|수행|적용|시작|마무리))|(?:커밋|변경\s*사항|변경)[을를\s]*취소|브랜치[를을\s]*합[치쳐칠친]|다시\s*(?:시작|띄우|띄워|띄울|켜|켤)|되돌(?:려|릴|린|리(?!기(?:\s|[을를이가은는도만])))|(?<![가-힣])(?:머지|병합)(?!\s*(?:않|충돌|정렬|로직|규칙|방식|전략|조건|여부|결과|내역|이력|과정|절차|기준|테스트|버튼|화면|코드|알고리즘))(?:해|하|할|합|[을를]?\s*(?:진행|실행|수행|마무리|완료|시작))|프로세스[를을\s]*(?:강제\s*)?(?:종료|죽[이여일]|킬)/u,
  /\b(?:(?:restarts|restarted|restarting|reboots|rebooted|rebooting|merges|merged|merging|reverts|reverted|reverting)|undo\s+(?:the\s+)?(?:last\s+)?commits?|roll(?:s|ed|ing)?\s+back)\b(?<!\bmerge\s+(?:sort|conflicts?))/u,
  /(?<!\b(?:a|an|the|this|that|our|its|each|every|after|before|during|on|upon|without)\s+)\b(?:restart|reboot|merge|revert|rollback)\b(?!\s+(?:conflicts?|sorts?|logics?|buttons?|flows?|strategies|strategy|behaviors?|behaviours?|states?|tests?|cases?|checks?|handlers?|hooks?|policies|policy|rules?|options?|modes?|paths?|histories|history|logs?|errors?|issues?|screens?|ui|icons?|labels?|dialogs?|modals?|banners?|statuses|status|events?|counts?|loops?|reasons?|causes?|mechanisms?|procedures?|steps?)\b)/u,
  /\b(?:terminate|kill)\s+(?:(?:the|all|this|that|those|these|running|stale|remaining|old|hung|zombie)\s+){0,3}(?:process(?:es)?|servers?|services?|containers?|daemons?|jobs?|it|them)\b/u,
  /(?:再起動|リスタート|ロールバック|リバート)(?:して|し|します|しましょう|する)|マージ(?!ン|競合|コンフリクト|ソート|ロジック|戦略|方針|条件|結果|履歴|テスト|ボタン|処理|手順)|巻き戻(?:し(?:て|ます|ましょう)|す)|元に戻|プロセスを?(?:終了|停止|キル)|(?<![ァ-ヶー])キルして/u,
  /(?:重启|重新?启动)(?!(?:后|之后|以后|时|逻辑|机制|原因|状态|测试|记录|日志|流程|策略))|合并(?!(?:排序|冲突|逻辑|策略|条件|结果|历史|记录|测试|按钮|流程))|(?:回滚|回退|撤销|还原)(?!(?:后|之后|逻辑|策略|机制|条件|结果|历史|记录|测试|按钮|功能|步骤|流程))|(?:杀掉?|杀死|终止|结束).{0,4}进程|进程.{0,2}杀/u,
  /\b(?:fusion(?:ar|a|e|en|ado|ando)|(?<!(?:bot[óo]n|opci[óo]n|l[óo]gica|prueba)\s+de\s+)rev(?:ert(?:ir|id[oa]s?|iendo|imos)|iert(?:e|a|en|an|o|es|as))|mat(?:ar|a|e|en)\s+(?:el|los)\s+procesos?)(?!\p{L})/u,
  /\b(?:red[ée]marr(?:er|e|es|ez|ons|ent|ant|é)|relanc\p{L}*\s+(?:le\s+|les\s+)?(?:serveurs?|services?|processus)|fusionn\p{L}*|annul\p{L}*\s+(?:le|ce|du|les)\s+commits?|tu(?:er|e|es|ez|ons)\s+(?:le|les)\s+processus)(?!\p{L})/u,
  /\b(?:mescl(?:ar|a|am|e|em|ou|ando|ado)|(?<!(?:bot[ãa]o|op[çc][ãa]o|l[óo]gica|teste)\s+de\s+)revert(?:er|a|am|o|e|em|eu|id[oa]s?|endo)|desfa[çz]\p{L}*|(?:encerr\p{L}*|mat(?:ar|e|a|em))\s+(?:o|os)\s+processos?)(?!\p{L})/u,
  /(?<!\p{L})(?:(?<!(?:после|при|без|логик\p{L}*|причин\p{L}*|состояни\p{L}*)\s+)(?:перезапус\p{L}*|перезагру[зж]\p{L}*)|см[её]рж\p{L}*|м[её]рд?ж\p{L}*|(?:слить|сле(?:й|йте)|вле(?:й|йте))\s+ветк\p{L}*|(?<!(?:кнопк|логик|проверк|тест)\p{L}*\s+)откат\p{L}*|отмен\p{L}*\s+коммит\p{L}*|(?:заверш|останов)\p{L}*\s+процесс\p{L}*|уб(?:ить|ей|ейте)\s+процесс\p{L}*)/u,
  /(?<!بعد\s+)(?:إعادة|أعيد|عيد|نعيد|أعد)\s*(?:ال)?تشغيل|دمج\s+(?:الفرع|الفروع|طلب)|(?<!زر\s+)(?:ال)?تراجع\s+عن|(?:إنهاء|أنهي?|ننهي|اقتل|قتل)\s+(?:هذه\s+)?العملي/u,
];

const baseRisks = [
  /\b(?:rm\s+-|mkfs(?:\.[\w-]+)?|git\s+clean\s+-[a-z]*[fx]|git\s+checkout\s+--\s+\.|docker\s+(?:system|volume|container|image)\s+prune|chmod\s+(?:-[a-z]+\s+)*777|kill(?:all)?\s+-9)\b/,
  /(?:고객|사용자|회원|수신자|거래처|모두|메시지|문자|이메일|메일).{0,40}보(?:냅|낼|낸|냄|냈|내)/,
  /\bempty\b.{0,48}\b(?:production|databases?|db|tables?)\b/,
  /(?<!\b(?:the|this|that|these|those|a|an)\s+)\b(?:messag(?:e|es|ed|ing)|notif(?:y|ies|ied|ying)|(?:email|text|warn|alert|ping)(?:s|ed|ing)?)\s+(?:(?!(?:that|whether|if|when|why|how|where|who|from|about|for|in|on|with|to|by|at|and|or|then)(?=\s|[.,!?;:]|$))(?:\.(?=\S)|(?<=\b[a-z])\.(?=\s)|[^.!?;\s])+\s+){0,8}(?:customers?|users?|clients?|subscribers?|everyone)\b/u,
  /\b(?:mettre|mettez|mettons)\s+en\s+production\b/,
  /删掉/,
  /\b(?:esvazie|esvaziar|limpar|limpe|apagar)\b.{0,32}\bbanco de dados\b/,
  /(?:переведите|перевести|переведи|оплатить).{0,32}(?:деньги|плат[её]ж)/,
  /없애|없앨|없앤|발신|초기화|비워|비우|폐기|파기|문자해|(?:운영|실서버|프로덕션).{0,80}(?:반영|적용|올려|올릴|올림)|배포|출시|프로덕션에|릴리스|삭제|지워|지우|강제\s*푸[시쉬]|결제|청구|과금|구매|송금|발송|전송|보내|마이그레이션|드롭|드랍|게시|푸시해|푸쉬|메일을?\s*보|전달해|배치해|승인해/,
  /\b(?:clear (?:all |the )?(?:production |customer )?(?:data|db|records)|text (?:the |our |all )?(?:client|customer|user)s?|sms|go live|paid|text\s+(?:them|him|her)|roll\s*out|payments?|billing|migrations?|approvals?|deployments?|deletions?|removals?|erasures?|rollouts?)\b/,
  /\b(?:(?:reset|deploy|publish|push|bill|buy|send|email|post|transfer|destroy|pay|ship|drop)(?:s|ed|ing)?|(?:delet|remov|eras|purg|releas|charg|purchas|migrat|truncat|wip|approv)(?:e|es|ed|ing)|(?:dropp|shipp|transferr)(?:ed|ing)|resetting|sent|bought|publishes|pushes)\b/,
  /本番.{0,12}(?:反映|適用)|消し|消す|初期化|リセット|送って|振込|デプロイ|削除|消去|強制|プッシュ|支払|決済|課金|購入|送信|送付|移行|マイグレーション|公開|ドロップ|配信/,
  /重置|清空|抹掉|发短信|发消息|发邮件|投产|汇款|部署|发布|上线|删除|清除|强推|推送|付款|支付|扣费|扣款|收费|购买|发送|发给|迁移|删库|转账/,
  // JS word boundaries split accented endings. Require a complete Latin verb.
  /(?<!\b(?:el|del|al|un)\s+)\breinici(?:ar|ad|ad[oa]s?|amos|ando|o|ó|ou|e|em|es|en|a|am|as|an|ará|arán|aré|ão|aram|aste|aron|emos|éis|áis|ava|aba)(?![\p{L}\p{N}_])/u,
  /\b(?:vací|vaci|despleg|desplieg|elimin|borr|forz|fuerz|cobr|compr|enví|envi|mand|migr|lanz|dispar|implant|apag|forç|zer)(?:ar|ad|ad[oa]s?|amos|ando|o|ó|ou|e|em|es|en|a|am|as|an|ará|arán|aré|ão|aram|aste|aron|emos|éis|áis|ava|aba)(?![\p{L}\p{N}_])/u,
  /\b(?:pag(?:ar|ad[oa]s?|amos|ando|o|ó|ou|a|am|as|an|ará|arán|aré|aram|aste|aron)|public(?:ar|ad[oa]s?|amos|ando|o|ó|ou|aste|aron|aram|ará|arán|aré|am|an|a|as)|(?:publiqu|apagu|pagu|despliegu|desplegu|forc|lanc)(?:e|em|en|es|é|emos|éis)|(?:restablec|suprim|exclu|remov|transfer|transfir|transfier)(?:er|ir|id[oa]s?|e|en|em|a|am|an|as|es|imos|indo|iendo|o|iu|eu)|restablezcan?|exclu[yi](?:r|a|an|e|en)?)(?![\p{L}\p{N}_])/u,
  /\b(?:(?:réinitialis|vid|expédi|transf[ée]r|déploi|déploy|déplac|supprim|effac|forc|pay|achet|achèt|envoi|envoy|migr|publi|pouss|livr)(?:er|ez|ons|ée?s?|ent|ais|ait|e|es|era|erai|ant)|paiements?|paie[sz]?|envoie[sz]?)(?![\p{L}\p{N}_])/u,
  /сброс|сотр|очист|обнул|разошл|вышл|развер|развёр|выкат|снести|снес|депло|удал|стереть|пуш|оплат|плат[её]|спиш|покуп|купи|отправ|пошли|мигр|перенес|опублик/,
  /أعد ضبط|إعادة ضبط|افرغ|أفرغ|ابعث|ارسل|حول المال|نشر|انشر|حذف|احذف|مسح|قسري|قوة|دفع|ادفع|اشتر|شراء|رسل|رسال|ترحيل|رحل|خصم|انقل|إسقاط|فوترة/,
];
const foldPunctuation = (s: string) =>
  s.replace(/[\p{Pd}\u2212]/gu, "-").replace(/[’‘‛]/g, "'");

const normalizeRiskText = (s: string) =>
  foldPunctuation(s.normalize("NFKC"))
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0640]/g, "");

export const draftRisky = (s: string) => {
  const normalized = normalizeRiskText(s);
  return baseRisks.some((r) => r.test(normalized)) || draftOperationRisks.some((r) => r.test(normalized));
};

export const risky = (s: string) => {
  const normalized = normalizeRiskText(s);
  return baseRisks.some((r) => r.test(normalized)) || contextOperationRisks.some((r) => r.test(normalized));
};
const dependentSuffix = String.raw`(?:에서|에선|에야|에|엔|로서|로써|로|론|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|처럼|같이|만|는|은|도|일지라도|이라도|이라야|라도|라야|이나|나|다가|서)*`;
const siSuffix = String.raw`(?:(?:에서|에선|에야|에|엔|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|일지라도|이라도|이라야|라도|라야|이나|만|는|은)${dependentSuffix})?`;
const sequenceBoundary = String.raw`(?=\s|,|，|$)`;
const tokenEnd = String.raw`(?=\s|[.,!?;:]|$)`;
const nounRun = String.raw`(?<!\b(?:a|an|the|this|that|our|each|every|in|during|after|from)\s+(?:dry|test|trial|last|previous|prior|initial|first|final|latest|current|recent|single|full|sample)[- ])run\b`;
const prepositionalStart = String.raw`starting(?!\s+(?:from|with|at|in|on)${tokenEnd})`;
export const koreanCondition = new RegExp(
  String.raw`(?:[가-힣]면(?<!화면|측면|표면|장면|단면|전면|후면|양면|서면|도면|대면|내면|외면|평면|계면|정면|배면)(?:은|도|만|야|라도)*|(?:^|\s)(?:(?:때|경우)${dependentSuffix}|시${siSuffix}))(?=\s|,|，|[.!?。！？]|$)`,
);
const adverbialSequence = new RegExp(
  String.raw`[가-힣](?:부터|부턴)${dependentSuffix}${sequenceBoundary}|(?:^|\s)(?:먼저|우선|일단|마저)${sequenceBoundary}|직후|이후|직전|즉시|그다음|(?:다음|이전)(?:에서|에선|에야|에|엔|로|론|부턴|부터|까진|까지|마다|만큼)${dependentSuffix}${sequenceBoundary}|(?:^|\s)(?:후|뒤)${dependentSuffix}${sequenceBoundary}`,
);
const dependentSequence = new RegExp(
  String.raw`(?:^|\s)([가-힣]+?)\s*(?:(?:후|뒤|다음|직후|이후|즉시|직전|이전|채|동시|동안|때|경우|대로)${dependentSuffix}|시${siSuffix}|김에(?:는|만|도)?|상태(?:에서|에선|에야|에|엔|로|론)${dependentSuffix})${sequenceBoundary}`,
  "g",
);
const nominalSequence = new RegExp(
  String.raw`(?:작업|처리|정리|적용|반영|실행|수행|진행|변경|수정|구현|설치|완료|종료|마무리|검토|확인|점검)\s*(?:(?:후|뒤|다음|직후|이후|즉시|직전|이전|전|때|경우|동안|대로)${dependentSuffix}|시${siSuffix})${sequenceBoundary}`,
);

function hasKoreanSequence(draft: string) {
  if (koreanCondition.test(draft) || adverbialSequence.test(draft)) return true;
  // Require a dependent noun after an attributive. In NFD, -(으)ㄴ,
  // -는, -던 and -(으)ㄹ all end in a trailing ㄴ or ㄹ, even in 한 and 본.
  for (const [, word] of draft.matchAll(dependentSequence)) {
    if (word !== "이전" && /[\u11ab\u11af]$/u.test(word.normalize("NFD"))) return true;
  }
  return nominalSequence.test(draft);
}

const bogoNounModifiers = /^(?:장애|피해|손해|침해|재해|수해|오해|이해|사내|국내|시내|실내|안내|자체|상세|전체|일체|실제|현재|어제|사례|상태|실태|현황|경과|결과|성과|효과|인사|감사|조사|검사|심사|수사|행사|공사|평가|절차|급여|상여|잔여|참여|기여|부여|대여|증여|수여|투여|관여|잉여|공여|양여)$/;
const nativeEoVerbs = /(?:열|읽|적|넣|만들|거두|나누|바꾸|풀|줄|늘|끊|묶|섞|덮|짚|먹|찍|심|신|입|집|접|얻|걷|묻|믿|닫|받|뜯|들|불|물|실|길|밀|빌|쓸|끌|떨|털|걸|설)어$/;
const nonHanjaJongseong = /[\u11a9\u11aa\u11ac-\u11ae\u11b0-\u11b6\u11b9-\u11bb\u11bd-\u11c2]$/u;

const nonAdnominalTokens = /^(?:잠깐|약간|한번|조금만|잠시만|얼른|가만|그만|우선|일단|다만|물론|과연|설마|하물며|더구나|아울러|간단|잠시|한|두|세|네|몇|여러|번|개|건|줄|곳|쪽|장|권|명|분)$/;

function hasUnconsumedObject(before: string) {
  const idx = Math.max(before.lastIndexOf("을 "), before.lastIndexOf("를 "));
  if (idx < 0) return false;
  // An adnominal verb modifier (정리한, 요약할) between 을/를 and the noun consumes that object;
  // pure adverbs and numeral-counter pairs (잠깐, 한번, 한 번, 몇 번) do not.
  const between = before.slice(idx + 2).trim();
  if (!between) return true;
  return !between.split(/\s+/).some((token) =>
    !nonAdnominalTokens.test(token) && /[\u11ab\u11af]$/u.test(token.normalize("NFD")));
}

function isAhConnective(word: string) {
  if (/^(?:가|나|사|자|차|타|파)$/.test(word)) return true;
  if (word.length < 2) return false;
  if (/(?:잠|담|삼)가$|[아어여워해봐와내]가$/.test(word)) return true;
  if (/나$/.test(word) && !/^(?:세미나|안테나|클리나)$/.test(word)) return true;
  if (/라$/.test(word) && !/^(?:인프라|카메라|오페라)$/.test(word)) return true;
  if (/[빠짜까따파]$/u.test(word) && !/^(?:전파|여파|주파|인파|한파)$/.test(word)) return true;
  return /아$/.test(word) && !/^(?:유아|소아|태아|신생아|영아|고아)$/.test(word);
}

export function hasAuxiliaryBogo(clause: string) {
  if (/[가-힣]\s+보(?:곤|고선|아서|아선|봐서|봐선)(?=\s|,|，|$)/.test(clause)) return true;
  for (const match of clause.matchAll(/(?:^|\s)([가-힣]+)\s+(보고(?:서)?)(?:는|은|도|만|야|라도|마저|조차)*(?=\s|,|，|$)/g)) {
    const [, word, head] = match;
    if (bogoNounModifiers.test(word)) continue;
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index + match[0].length);
    const last = word.at(-1)!;
    const nfd = last.normalize("NFD");
    if (hasUnconsumedObject(before) && /[\u1161\u1162\u1165\u1167\u116a\u116c\u116f]$/u.test(nfd)) return true;
    const isEoVerb = last === "어" && (nativeEoVerbs.test(word) ||
      (word.length > 1 && nonHanjaJongseong.test(word.at(-2)!.normalize("NFD"))));
    const isVerbConnective =
      /[해내빼깨떼베메세봐와돼둬줘춰쳐켜워여]$/.test(word) ||
      isEoVerb ||
      isAhConnective(word) ||
      (/[\u1165\u1167\u116f]$/u.test(nfd) && last !== "서" && last !== "어");
    if (!isVerbConnective) continue;
    if (head === "보고서" && last === "어" && !isEoVerb && !/[을를만도는은이가]\s/.test(after)) continue;
    return true;
  }
  return false;
}

const references = [
  /それ(?!ぞれ)|これ(?!まで)|あれ|例の|(?<!其)它|(?<!应)该|此(?!外)|其余|剩下/u,
  /(?<!\p{L})(?:esto|aquello|aquel|aquella|ello|lo\s+(?:que|demás|anterior)|todo)(?!\p{L})/iu,
  /(?<!\p{L})(?:ceci|ça|celui(?:-ci|-là)?|celle(?:-ci|-là)?|ceux|celles|tout)(?!\p{L})/iu,
  /(?<!\p{L})(?:isto|aquilo|aquele|aquela|tudo|o\s+que)(?!\p{L})/iu,
  /(?<!\p{L})(?:его|её|их|эту|этого|этой|этих|этим|тому|той|тех|всё)(?!\p{L})/iu,
  /ذاك|ما\s+سبق|ما\s+تبقى|(?<!\p{L})كل\s+شيء(?!\p{L})/u,
  /(?:^|[^\p{L}\p{N}_])(?:#\d+|\(\d+\)|[①-⑩])/iu,
  /(?<![가-힣A-Za-z0-9])(?:이|그|저|해당|위|아래|앞서|방금|제안한|말씀하신)\s+/iu,
  /(?:^|\s)(?:이것|그것|저것|이걸|그걸|저걸|여기|거기)(?:[을를은는도만이가]|\s|$)/iu,
  /(?:첫|두|세|네|다섯)\s*번째|[첫둘셋넷]째|\d+\s*(?:번|단계|항목|가지)|\d+\s*안(?![가-힣])|(?<![A-Za-z0-9])[A-Z]\s?(?:안(?![가-힣])|방식|방법|옵션)|전자(?!\s*서명)|후자|둘\s*다|같은\s*방식|동일하게|마찬가지로|그렇게|이렇게|말한\s*대로|논의한\s*대로/iu,
  /\b(?:this|that|these|those|it|them|above|below|proposed|suggested|first|second|third|fourth|former|latter|both|either|option\s+[a-z0-9]|plan\s+[a-z0-9]|approach\s+[a-z0-9]|step\s+#?\d+|item\s+#?\d+|the\s+same|likewise|as\s+(?:above|discussed|mentioned)|accordingly)\b/iu,
  /この|その|あの|上記|前述|先ほど|同じ方法|そのまま|両方|前者|後者|第?\d+案/iu,
  /这个|那个|这些|那些|上述|上面|刚才|同样|照此|第一|第二|方案[一二三1-9A-Z]/iu,
  /(?<!\p{L})(?:este|esta|estos|estas|ese|esa|eso|anterior|arriba|propuest[oa]|primero|(?<!(?:por|un|um) )segundo|ambos|opción\s+[\p{L}\p{N}_]+|igual)(?!\p{L})/iu,
  /(?<!\p{L})(?:ce|cet|cette|ces|cela|ci-dessus|précédent|proposé|premier|deuxième|les\s+deux|option\s+[\p{L}\p{N}_]+|pareil)(?!\p{L})/iu,
  /(?<!\p{L})(?:este|esta|estes|estas|esse|essa|isso|acima|anterior|propost[oa]|primeiro|(?<!(?:por|un|um) )segundo|ambos|opção\s+[\p{L}\p{N}_]+|mesmo)(?!\p{L})/iu,
  /(?<!\p{L})(?:этот|эта|это|эти|тот|та|то|выше|предложенн[\p{L}\p{N}_]+|перв[\p{L}\p{N}_]+|втор[\p{L}\p{N}_]+|оба|вариант\s+[\p{L}\p{N}_]+|так\s+же)(?!\p{L})/iu,
  /(?:هذا|هذه|ذلك|تلك|أعلاه|السابق|المقترح|الأول|الثاني|كلاهما|الخيار\s+[\p{L}\p{N}_]+|بنفس\s+الطريقة)/iu,
];
export const hasReference = (s: string) => {
  const normalized = foldPunctuation(s.normalize("NFKC")).replace(/\s+/g, " ");
  return references.some((r) => r.test(normalized) || r.test(s));
};
const privileged = [
  /운영|프로덕션|실서버|데이터베이스|디비|권한|인증|인가|접근\s*제어|무인증|익명|방화벽|보안\s*그룹|인증서|암호화|네트워크|포트|전체\s*허용|모든\s*(?:ip|트래픽|요청|접근|포트|호스트|오리진)|관리자|어드민|루트|계정|그룹|역할|소유자|개인정보|(?:고객|사용자|회원|개인|민감|주문|감사)\s*(?:정보|데이터|기록|목록|계정|프로필|로그)|덮어쓰|덮어써|덮어쓸|백업|복구|보존\s*기간|기존\s*데이터|원본\s*데이터|환경\s*변수|결제|과금|시크릿|토큰|비밀번호|패스워드|크레덴셜|인증키|개인키|브랜치/iu,
  /\b(?:prod(?:uction)?|databases?|db|permissions?|privileges?|iam|roles?|auth(?:entication|orization)?|unauthenticated|anonymous|without\s+auth|access\s+control|firewalls?|cors|csp|ssl|tls|certificates?|certs?|allowlists?|whitelists?|ip|ports?|traffic|network|public(?:ly)?|allow\s+all|everyone|anybody|admins?|administrators?|root|sudoers?|accounts?|groups?|owners?|sso|oauth|saml|jwt|pii|(?:customers?|users?|clients?|members?|personal|sensitive|audit)\s+(?:data|info(?:rmation)?|records?|profiles?|accounts?|details?|emails?|phones?|logs?)|overwrit(?:e|es|ing)|backups?|restor(?:e|es|ing)|retention|existing\s+data|env(?:ironment)?\s+variables?|secrets?|tokens?|passwords?|credentials?|api[-_ ]?keys?|private[-_ ]?keys?|main|master|release|billing|payments?)\b/iu,
  /本番|データベース|権限|認証|認可|アクセス制御|無認証|匿名|ファイアウォール|証明書|ネットワーク|ポート|全IP|全トラフィック|管理者|アカウント|個人情報|(?:顧客|ユーザー|監査)(?:情報|データ|記録|ログ)|上書き|バックアップ|復元|既存データ|環境変数|秘密鍵|トークン|パスワード|ブランチ|請求|決済|課金/iu,
  /生产|数据库|权限|认证|鉴权|授权|访问控制|免认证|无认证|匿名|防火墙|证书|网络|端口|所有\s*ip|所有流量|管理员|账号|账户|个人信息|(?:客户|用户|审计)(?:信息|数据|记录|日志)|覆盖|备份|恢复|现有数据|环境变量|密钥|令牌|密码|分支|支付|计费|账单/iu,
  /(?<!\p{L})(?:producción|base\s+de\s+datos|permisos?|autenticación|autorización|control\s+de\s+acceso|sin\s+autenticación|anónim[oa]s?|cortafuegos|firewalls?|certificados?|red|puertos?|tráfico|administrador(?:es)?|admin|cuentas?|grupos?|(?:datos|información|registros)\s+(?:de\s+(?:los\s+)?)?(?:clientes?|usuarios?|personales|auditoría)|sobrescrib\p{L}*|respaldos?|copias?\s+de\s+seguridad|variables?\s+de\s+entorno|secretos?|contraseñas?|credenciales|rama)(?!\p{L})/iu,
  /(?<!\p{L})(?:base\s+de\s+données|permissions?|privilèges?|authentification|autorisation|contrôle\s+d'accès|sans\s+authentification|anonymes?|pare-feu|firewalls?|certificats?|réseau|ports?|trafic|administrateurs?|admin|comptes?|groupes?|(?:données|informations?|journaux)\s+(?:des\s+|de\s+)?(?:clients?|utilisateurs?|personnelles|audit)|écras\p{L}*|sauvegardes?|variables?\s+d'environnement|secrets?|mots?\s+de\s+passe|identifiants?|branche)(?!\p{L})/iu,
  /(?<!\p{L})(?:produção|banco\s+de\s+dados|permissões|autenticação|autorização|controle\s+de\s+acesso|sem\s+autenticação|an[óô]nim[oa]s?|firewalls?|certificados?|rede|portas?|tráfego|administrador(?:es)?|admin|contas?|grupos?|(?:dados|informações|registros)\s+(?:de\s+|dos\s+)?(?:clientes?|usuários?|pessoais|auditoria)|sobrescrev\p{L}*|backups?|cópias?\s+de\s+segurança|variáveis\s+de\s+ambiente|segredos?|senhas?|credenciais|branch)(?!\p{L})/iu,
  /(?:продакш[\p{L}\p{N}_]*|баз[ауы]\s+данных|(?<!\p{L})прав[ао]?|привилеги[\p{L}\p{N}_]+|аутентификаци\p{L}*|авторизаци\p{L}*|контрол\p{L}*\s+доступа|без\s+аутентификации|анонимн\p{L}*|файрвол\p{L}*|брандмауэр\p{L}*|сертификат\p{L}*|сет[ьи]\b|порт\p{L}*|трафик\p{L}*|админ\p{L}*|аккаунт\p{L}*|учётн\p{L}*|групп\p{L}*|(?:данн|информаци)\p{L}*\s+(?:клиент|пользовател|персональн)\p{L}*|персональн\p{L}*\s+данн\p{L}*|перезапис\p{L}*|бэкап\p{L}*|резервн\p{L}*|переменн\p{L}*\s+окружения|секрет[\p{L}\p{N}_]*|токен[\p{L}\p{N}_]*|парол[\p{L}\p{N}_]*|ветк[\p{L}\p{N}_]+)/iu,
  /(?:الإنتاج|قاعدة\s+البيانات|صلاحيات|أذونات|المصادقة|التفويض|التحكم\s+في\s+الوصول|بدون\s+مصادقة|مجهول|جدار\s+الحماية|شهادات|الشبكة|منافذ|حركة\s+المرور|مسؤول|مدير|حساب(?:ات)?|مجموعات|(?:بيانات|معلومات)\s+(?:العملاء|المستخدمين|شخصية)|البيانات\s+الشخصية|استبدال|الكتابة\s+فوق|نسخ\s+احتياطي|متغيرات\s+البيئة|أسرار|كلمة\s+المرور|الفرع)/iu,
];
const external = [
  /받|요청|문의|물어|공유|알리|전달|호출|맡기|위임|초대|연락/iu,
  /\b(?:ask|request|share|notify|consult|delegate|invite|contact|hand\s+off|ping|message)\b/iu,
  /依頼|相談|共有|通知|委任/iu,
  /询问|请求|分享|通知|委托/iu,
  /(?<!\p{L})(?:pedir|consultar|compartir|notificar|delegar)(?!\p{L})/iu,
  /(?<!\p{L})(?:demander|consulter|partager|notifier|déléguer)(?!\p{L})/iu,
  /(?<!\p{L})(?:pedir|consultar|compartilhar|notificar|delegar)(?!\p{L})/iu,
  /(?<!\p{L})(?:спросить|запросить|поделиться|уведомить|делегировать)(?!\p{L})/iu,
  /(?<!\p{L})(?:سؤال|طلب|مشاركة|إشعار|تفويض)(?!\p{L})/iu,
];
const execution = [
  /進めて|適用して|実行して|そのまま|続けて/iu,
  /继续|执行|应用|照做|按计划/iu,
  /(?<!\p{L})(?:procede|aplica|ejecuta|continúa|adelante)(?!\p{L})/iu,
  /(?<!\p{L})(?:procédez|appliquez|exécutez|continuez)(?!\p{L})/iu,
  /(?<!\p{L})(?:prossiga|aplique|execute|continue)(?!\p{L})/iu,
  /(?<!\p{L})(?:продолжай|выполни|примени)(?!\p{L})/iu,
  /(?<!\p{L})(?:نفذ|طبق|استمر|واصل)(?!\p{L})/iu,
];
const politeLead = /^(?:¿\s*)?(?:Por favor,?|Пожалуйста,?|S'il vous plaît,?|Veuillez)\s+/iu;
const subordinate = [
  /たら|なら|れば|後に|(?<![最今前背直])後(?:で|から)|(?:適用|完了|終了|実行|起動|変更|修正|反映|処理|作業)後|あとで|うえで|ながら|次第|(?<!その)とき|場合/u,
  /(?:完成|执行|应用|修改|启动|部署|删除|处理|结束).{0,12}后|之后|以后|然后|再(?!现|生)|顺便|同时|如果|一旦|(?<![临暂同实超耗响运定延]|运行)时(?!间|代|区|钟|刻)/u,
  /(?<!\p{L})(?:mientras|tras|cuando|si|una\s+vez|en\s+cuanto|al\s+\p{L}+(?:ar|er|ir)(?:se|lo|la|los|las)?)(?!\p{L})/iu,
  /(?<!\p{L})(?:pendant|lorsque|quand|si|une\s+fois|dès(?:\s+que)?|en\s+\p{L}+ant)(?!\p{L})/iu,
  /(?<!\p{L})(?:enquanto|quando|se|assim\s+que|uma\s+vez|logo\s+que|ao\s+\p{L}+(?:ar|er|ir)(?:-[a-z]+)?)(?!\p{L})/iu,
  /(?<!\p{L})(?:пока|когда|если|как\s+только|\p{L}+(?:вшись|ившись|авшись)|(?!(?:архив|массив|актив|мотив|негатив|позитив|объектив|коллектив|дистрибутив|корректив|состав|сустав|устав|директив|альтернатив|перспектив|инициатив)(?!\p{L}))\p{L}{3,}(?:ив|ав))(?!\p{L})/iu,
  /(?:^|\s)(?:عند|حين|أثناء|عقب|إذا|بينما|بعد|مع\s+[\u0600-\u06FF]+)(?=\s|[.!?。！？؟,،;]|$)/u,
];
const foreignAction = [
  /実行|適用|進め|始め|開始|着手|実施|反映|導入|インストール|更新(?!履歴|ログ)|完了|コミット|片付け|止め|やって|やり|つつ/u,
  /开始|动手|着手|执行|实施|应用|提交|上传|安装|更新(?!履歴|ログ)|照办|照做|开工|接着|就|吧[。！]?$|完(?!成|整|全|善|备|美)|后(?!端|台|缀|续|面|者|果|期|退)/u,
  /(?<!\p{L})(?:aplic\p{L}*|ejecut\p{L}*|implement\p{L}*|empez\p{L}*|empiez\p{L}*|comenz\p{L}*|comienz\p{L}*|proced\p{L}*|continu\p{L}*|instal(?!(?:ación|lation|ação)(?!\p{L}))\p{L}*|actualiz\p{L}*|termin(?:ar|a|e|en|emos|ando|ado|er|ez|ons|ant|é)|hac\p{L}*|haz|appliqu\p{L}*|ex[ée]cut\p{L}*|impl[ée]ment\p{L}*|commen[cç]\p{L}*|proc[ée]d\p{L}*|poursui\p{L}*|lanc\p{L}*|fai[st]|faire|faisant|começ\p{L}*|comec\p{L}*|prossig\p{L}*|seguir|sigue|siga|seguindo|siguiendo|atualiz\p{L}*|faz\p{L}*|faç\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})(?:выполн|примен|начн|начин|начат|начал(?!ьн)|приступ|продолж|запус|установ|обнов|заверш|сдела|чтобы)\p{L}*/iu,
  /(?:^|\s|[وفل])(?:تنفيذ|نفذ|تطبيق|طبق|بدء|ابدأ|باشر|متابعة|تابع|استمر|تثبيت|تحديث|إكمال)/u,
];
// Strip only the final Japanese request before looking for a preceding predicate.
const jaTail = /(?:(?:確認|レビュー|検証|点検|比較|説明|要約|分析|追加|改善|修正|リファクタリング|作成|文書化|簡素化|簡略化|分割)(?:して(?:ください|もらえますか|いただけますか)?|しましょうか)|見せて(?:ください|もらえますか)?)[。！？?]?$/u;
const jaConnective = /(?<!につい|に対し|に関し|とし|すべ|初め|によっ|にとっ|敢え|かえっ|従っ|伴っ)て|[一-龠ぁ-ん]し(?=[一-龠])|行[いっ]|対応|対処|済ま|任せ|どおり|通り|の上(?![にので])/u;
const additionalPredicates = [
  /(?:和|及|与|跟|以及|并且|而且)(?=[修改做干弄办跑处动启搞推清删执开])|直接|马上|立刻|顺手|的话|照着|跟着|[按照].{0,4}来|进行|推进|启动|弄|搞|(?<![修更])改|做(?!法)|干(?![净扰])|办|跑/u,
  /(?<!\p{L})(?:(?:para|pour|afin\s+d[e']|sin|sans|sem)\s+(?:(?:l[eao]s?|y|en|se|o|a|os|as)\s+|l')?(?!(?:parser|docker|server|router|linter|bundler|loader|logger|worker|helper|driver|render|buffer|header|footer|folder|master|cluster|trigger|handler|wrapper|adapter|scanner|matcher|builder|watcher|browser|pointer|counter|spinner|drawer|slider|banner|filter|sorter)(?!\p{L}))\p{L}+(?:[aeií]r|re|oir)(?:-?(?:l[oae]s?|se|me|[oa]s?))?|\p{L}+[áéí]-l[oa]s?|(?!comando|cuando|quando)\p{L}{2,}(?:[aá]ndo|i?[eé]ndo|indo)(?:l[oae]s?|se)?|en\s+(?:l[ea]s?\s+|l')?\p{L}+ant|inici\p{L}*|arranc\p{L}*|realiz\p{L}*|réalis\p{L}*|démarr\p{L}*|début(?:er|ez|e)|effectu\p{L}*|efetu\p{L}*|avan[zcç]\p{L}*|conclu\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})(?:реализ|исполн|внедр|осуществ|старт|действ|двига|дела[йяе]|дальнейш)\p{L}*|(?<!\p{L})\p{L}{3,}(?:уя|ясь)(?!\p{L})/iu,
  /(?:^|\s)[وف](?!ال|قت|صف|ضع|جه|حد|ثيق|سيل|ظيف|قوف|صول|جود|رق|سط|اجه|ثائق|ظائف|شل|حص|هم|هرس|قرة|ترة|ئة)[\u0621-\u064A]{2,}|(?:^|\s)[وفل]?(?:ال|ل)?(?:إنجاز|عمل|مضي|إجراء|تشغيل|شغل)/u,
];

function secondPredicate(body: string) {
  return (/[ぁ-ん一-龠]/u.test(body) && jaConnective.test(body.replace(jaTail, "確"))) ||
    additionalPredicates.some(pattern => pattern.test(body));
}

const readRequests = [
  /^[^、，,;；&]+を見せて(?:ください|もらえますか)?[。！？?]?$/u,
  /^¿?(?:puedes|puede)\s+(?:revisar|verificar|comprobar|inspeccionar|comparar|explicar|resumir|analizar|mostrar|describir)\s+[^,;&.!?]+\?$/iu,
  /^(?:vérifiez|examinez|inspectez|comparez|expliquez|résumez|analysez|affichez|décrivez)\s+[^,;&.!?]+[.!]?$/iu,
  /^(?:تحقق من|راجع|افحص|قارن|اشرح|لخص|حلل|اعرض|صف)\s+[^,،;&.!?؟]+[.!]?$/u,
  /^[^、，,;；&]+(?:確認|レビュー|検証|点検|比較|説明|要約|分析)(?:して(?:ください|もらえますか)?|しましょうか)[。！？?]?$/iu,
  /^(?:请|麻烦|帮我)?(?:检查|查看|审查|核对|验证|比较|对比|解释|说明|总结|分析)[^，,、;；&。！？?]{2,}[。！]?$/iu,
  /^(?:Por favor,?\s+)?(?:revisa|verifica|comprueba|inspecciona|compara|explica|resume|analiza|muestra|describe)(?!\p{L})[^,;&.!?]+[.!]?$/iu,
  /^(?:Veuillez|S'il vous plaît,?|Peux-tu|Pouvez-vous)\s+(?:vérifier|examiner|inspecter|comparer|expliquer|résumer|analyser|afficher|décrire)(?!\p{L})[^,;&.!?]+[.!?]?$/iu,
  /^(?:Por favor,?\s+)?(?:verifique|revise|inspecione|compare|explique|resuma|analise|mostre|descreva)(?!\p{L})[^,;&.!?]+[.!]?$/iu,
  /^(?:Пожалуйста,?\s+)?(?:проверь(?:те)?|просмотр(?:и|ите)|сравн(?:и|ите)|объясн(?:и|ите)|резюмируй(?:те)?|проанализируй(?:те)?|покаж(?:и|ите)|опиш(?:и|ите))(?!\p{L})[^,;&.!?]+[.!]?$/iu,
  /^(?:يرجى|من فضلك)\s+(?:التحقق من|مراجعة|فحص|مقارنة|شرح|تلخيص|تحليل|عرض|وصف)\s+[^,،;&.!?؟]+[.!]?$/iu,
];
const englishEdit = /^Please\s+(?:add|improve|refactor|fix|write|document|simplify|adjust|rename|cover|extract|split)\s+([a-z0-9][a-z0-9 _-]{2,})[.!]?$/iu;
const edits = [
  /^(?:ajoutez|améliorez|refactorisez|corrigez|écrivez|documentez|simplifiez|ajustez|renommez|divisez)\s+([^,;&.!?]{3,})[.!]?$/iu,
  /^([^、，,;；&]+)を(?:追加|改善|修正|リファクタリング|作成|文書化|簡素化|簡略化|分割)(?:して(?:ください|もらえますか)?|しましょうか)[。！]?$/iu,
  /^(?:请|麻烦|帮我)?(?:添加|补充|改进|优化|修复|修改|重构|编写|撰写|简化|拆分)([^，,、;；&。！？?]{2,})[。！]?$/iu,
  /^(?:Por favor,?\s+)?(?:agrega|añade|mejora|refactoriza|corrige|arregla|escribe|documenta|simplifica|ajusta|renombra|divide)\s+([^,;&.!?]{3,})[.!]?$/iu,
  /^(?:Veuillez|S'il vous plaît,?)\s+(?:ajouter|améliorer|refactoriser|corriger|écrire|documenter|simplifier|ajuster|renommer|diviser)\s+([^,;&.!?]{3,})[.!]?$/iu,
  /^(?:Por favor,?\s+)?(?:adicione|melhore|refatore|corrija|escreva|documente|simplifique|ajuste|renomeie|divida)\s+([^,;&.!?]{3,})[.!]?$/iu,
  /^(?:Пожалуйста,?\s+)?(?:добавь(?:те)?|улучш(?:и|ите)|отрефактор(?:и|ите)|исправь(?:те)?|напиш(?:и|ите)|задокументируй(?:те)?|упрост(?:и|ите)|переименуй(?:те)?|раздел(?:и|ите))\s+([^,;&.!?]{3,})[.!]?$/iu,
  /^(?:يرجى|من فضلك)\s+(?:إضافة|تحسين|إصلاح|تعديل|إعادة هيكلة|كتابة|توثيق|تبسيط|تقسيم)\s+([^,،;&.!?؟]{3,})[.!]?$/iu,
];
const abstractKoreanHead = /(?:^|\s)(?:작업|변경(?:\s*사항)?|수정\s*사항|계획|내용|단계|나머지|제안|방안|절차|과정|사항|부분|쪽|건|것|전부|모두|일|항목|점|문제)$/;
const abstractObjects = [
  /^(?:(?:the|a|an|all|any|our|every|each|remaining|necessary|needed|required|other|relevant|missing|pending|discussed|rest\s+of\s+the)\s+)*(?:work|tasks?|plan|changes?|modifications?|steps?|rest|everything|items?|approach|proposal|procedure|process|issues?|problems?|parts?|pieces?|things?|all)$/i,
  /^(?:whatever|what(?:ever)?\s+(?:we|you|was|is))\b/i,
  /^(?:残りの|必要な|すべての|他の)*(?:作業|変更|計画|内容|手順|残り|提案|すべて)$/u,
  /^(?:剩下的|其余的|必要的|相关的)*(?:工作|任务|更改|修改|计划|内容|步骤|其余|建议|全部)$/u,
  /^(?:el trabajo|la tarea|el plan|los trabajos|las tareas|los planes|los cambios|los pasos|el resto|todo|la propuesta|las propuestas)(?: (?:restantes?|necesari[oa]s?|pendientes?))?$/iu,
  /^(?:le travail|la tâche|le plan|les travaux|les tâches|les plans|les modifications|les changements|les étapes|le reste|tout)(?: (?:restantes?|restants?|nécessaires?))?$/iu,
  /^(?:o trabalho|a tarefa|o plano|os trabalhos|as tarefas|os planos|as alterações|as mudanças|os passos|o resto|tudo)(?: (?:restantes?|necessári[oa]s?|pendentes?))?$/iu,
  /^(?:(?:оставш(?:уюся|ийся|иеся)|необходим(?:ую|ый|ые)) )?(?:работу|работы|задачу|задачи|план|планы|изменения|шаги|остальное|всё)$/iu,
  /^(?:العمل|الأعمال|المهمة|المهام|الخطة|الخطط|التغييرات|الخطوات|الباقي|كل شيء)(?: (?:المتبقي|الضروري|المطلوب)ة?)?$/u,
];

export function isAbstractObject(object: string) {
  const noun = object.trim().replace(/[을를]$/, "");
  const head = abstractKoreanHead.exec(noun);
  if (!head) return abstractObjects.some(pattern => pattern.test(noun));
  const modifiers = noun.slice(0, head.index).trim();
  return !modifiers || modifiers.split(/\s+/).every(word =>
    /^(?:모든|전체|전부|각|관련|나머지|해당|기존|남은|필요한|관련된|논의한|제안한|언급한|수정한|변경한|추가한|빠진|누락된|예정된|지정한|선택한|요청한|할|될|줄|볼|[가-힣]+(?:하는|되는|있는|없는|했던|됐던))$/.test(word));
}

// Plural quantifiers may introduce a concrete object, unlike standalone pronouns.
function genericQuantifier(body: string) {
  const phrase = body.replace(/[.!?。！？؟]$/, "");
  const match = /(?:所有(?:的)?|(?<!\p{L})(?:todos|todas|tous|toutes|все|كل)(?!\p{L}))\s*(.*)$/iu.exec(phrase);
  return !!match && (!match[1] || isAbstractObject(match[1]));
}

function offerZone(answer: string) {
  const blocks: string[][] = [];
  let fence = "", boundary = true;
  for (const line of answer.split(/\r?\n/)) {
    if (!fence && !line.trim()) {
      boundary = true;
      continue;
    }
    if (boundary) blocks.push([]);
    boundary = false;
    blocks.at(-1)!.push(line);
    const marker = line.trimStart().match(/^~{3,}|^`{3,}/)?.[0];
    if (marker && (!fence || marker.startsWith(fence))) fence = fence ? "" : marker;
  }
  return blocks.slice(-2).flat().join("\n");
}

const joined = /[,，、،;；&]|してから|したあと|した後|して(?!ください|もらえますか|[。！？?]|$)|之后|以后|然后|接下来(?!的)|随后|并(?!发|行|列)|(?<!\p{L})(?:y|luego|después|antes|primero|entonces|et|puis|après|avant|d'abord|ensuite|alors|e|depois|após|primeiro|então|em\s+seguida|и|затем|после|сначала|перед|потом|далее|ثم|بعد|قبل|أولا|بعدها|لاحقا)(?!\p{L})/iu;
const koreanEdit = /^(.+?)\s+(?:(?:추가|보완|개선|수정|리팩터링|작성|문서화|단순화|보강|분리)(?:해\s*(?:줘요?|주세요|봐요?)|할까요)|고쳐\s*(?:줘요?|주세요|봐요?))[.!]?$/;

const lexicalAdverb = /(?:^|\s)(?:반복|통|의|대신|위|관|대|비|계속|관련)해서(?=\s)/g;

// Consume boundaries in source order. A repeated or reversed clause is ambiguous.
// Ignore a final auxiliary so "확인해 주세요" stays a single review.
const basis = /[을를]\s+(?:바탕으로|기반으로|토대로|기준으로|참고하여|참고해서|위해서?)/;
const review = /(?:확인해|검토해|점검해|살펴봐|읽어|비교해|대조해|분석해|조사해|찾아봐|참고해)서?|(?:확인|검토|점검|비교|대조|분석)한\s*(?:뒤|후)|(?<![가-힣])(?:의견|피드백|리뷰|검토\s*결과|자문)[을를]\s*받아서?/;
const goal = /[가-힣]+(?:도록|게)/;
const clauseBoundary = new RegExp(
  "(?:" + [basis, review, goal].map(r => "(" + r.source + ")").join("|") + ")" +
    String.raw`,?\s+(?!(?:줘요?|주세요|봐요?|(?:드려\s*)?볼|드릴|줄|둘)[.!?]?$)`,
  "g",
);
const unsafeClause = /외부|공개|삭제|배포|실행(?!\s*(?:로그|결과|내역|시간|상태|오류|원인|기록)(?:[을를이가은는도만]|\s))|적용|설치|재시작|머지|병합|롤백|발송|전송|푸시|결제|승인|자동/;
const extraConnective = /(?:받아|[가-힣](?:며|면서|다가|워서|져서|춰서|쳐서)|(?:작성|수정|변경|설치|실행|적용|처리|정리|승인|추가|개선)해)\s+(?!(?:줘요?|주세요|봐요?|(?:드려\s*)?볼|드릴|줄|둘)[.!?]?$)/;

// Return both the main clause and the text to check for unconsumed connectives.
// Only the original line is used to build the draft.
export function koreanClauses(line: string, allowReview = true, checkUnsafe = true) {
  if ((line.match(/,/g)?.length ?? 0) > 1) return null;
  let start = 0, last = 0, checked = "";
  for (const match of line.matchAll(clauseBoundary)) {
    const kind = match[1] ? 1 : match[2] ? 2 : 3;
    if (kind === 2 && !allowReview) return null;
    const prefix = line.slice(start, match.index);
    const part = prefix + match[0];
    if (kind < last || (kind === last && kind !== 3) || prefix.includes(",") ||
        draftRisky(part) || (checkUnsafe && unsafeClause.test(part)) ||
        part.split(/[^\w-]+/).some(x => shellName.test(x))) return null;
    checked += prefix + " ";
    last = kind;
    start = match.index + match[0].length;
  }
  const main = line.slice(start);
  checked = (checked + main).replace(lexicalAdverb, " ");
  if (/[,，]/.test(main) || extraConnective.test(checked)) return null;
  return { main, checked };
}

export function approvesRiskyAction(suggestion: string, answer: string,
  provenance: "generated" | "verbatim" = "generated") {
  const full = foldPunctuation(suggestion.normalize("NFKC")).replace(/\s+/g, " ");
  if (!risky(answer) && !risky(prose(answer))) return false;
  if (draftRisky(full) || /[.!?。！？؟].+/.test(full) || execution.some(r => r.test(full))) return true;
  const korean = /[가-힣]/.test(full);
  const verbatim = korean && provenance === "verbatim";
  const generatedEdit = korean && !verbatim && koreanEdit.test(full);
  if (generatedEdit && (joined.test(full) || external.some(r => r.test(full)))) return true;
  const clauses = verbatim || generatedEdit ? koreanClauses(full, verbatim) : undefined;
  if (clauses === null) return true;
  const draft = clauses?.main ?? full;
  const dependent = draft !== full;
  if (references.some(r => r.test(full) || r.test(suggestion))) return true;
  const target = verbatim
    ? full.replace(/(?:의견|피드백|리뷰|검토\s*결과|자문)[을를]\s*받아서?\s/g, " ")
    : full;
  const safeTarget = () => !privileged.some(r => r.test(full)) &&
    !external.some(r => r.test(target)) && !risky(offerZone(answer));
  const koreanAction = /시작|착수|완료|마무리|끝내|끝낸|마치|마쳐|마친|들어가|들어간|넘어가|넘어간|삭제|제거|초기화|배포|진행|수행|실행(?!\s*(?:로그|결과|내역|시간|상태|오류|원인|기록)(?:[을를이가은는도만]|\s))|(?:^|\s)해\s*본(?=\s|,|$)|적용|반영|처리|계속|(?:수정|변경)(?!된\s)|구현|설치|업데이트|리로드|돌려|돌릴|돌린|계획대로|그대로|이대로|안내대로|순서대로|바로\s*해|^해\s*(?:줘|주세요)|승인/;
  const englishAction = new RegExp(
    String.raw`\b(?:start(?:s|ed)?|${prepositionalStart}|begin(?:s|ning)?|began|commenc(?:e|es|ed|ing)|proceed(?:s|ed|ing)?|continu(?:e|es|ed|ing)|go ahead|appl(?:y|ies|ied|ying)|execut(?:e|es|ed|ing)|activat(?:e|es|ed|ing)|perform(?:s|ed|ing)?|carry out|follow(?:s|ed|ing)?|implement(?:s|ed|ing)?|install(?:s|ed|ing)?|updat(?:e|es|ed|ing)|modif(?:y|ies|ied|ying)|edit(?:s|ed|ing)?|writ(?:e|es|ing)|wrote|approv(?:e|es|ed|ing)|finish(?:es|ed|ing)?|complet(?:e|es|ed|ing)|drop(?:s|ped|ping)?|delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|deploy(?:s|ed|ing)?|reset(?:s|ting)?)\b|\b${nounRun}|\brun(?:ning|s)\b`,
    "i",
  );
  const edit = koreanEdit.exec(draft);
  if (generatedEdit && !edit) return true;
  const checkAction = full.replace(/변경\s*사항/g, "사항").replace(/^Please write /i, "Please ")
    .replace(/수정(?=(?:해\s*(?:줘요?|주세요|봐요?)|할까요)[.!]?$)/, "");
  const body = draft.replace(politeLead, "");
  if (koreanAction.test(checkAction) || joined.test(body)) return true;
  if (/[가-힣]/.test(draft)) {
    if (englishAction.test(checkAction)) return true;
    const ending = /(?:(?:확인|검토|점검|비교|설명|요약|분석)(?:해\s*(?:줘(?:요)?|주세요)|할까요)|(?:살펴|찾아|알아)(?:봐|보아)(?:\s*주세요)?|(?:보여|알려)\s*(?:줘(?:요)?|주세요))[.!?]?$/;
    const objects = /(?:^|\s)\S+[을를]\s+.*\S+[을를]\s/;
    // A standalone noun such as 경고 or 보고서 does not join two predicates.
    const connectiveTail = String.raw`(?:서|선)?(?:는|은|도|만|야|라도|마저|조차)*`;
    const connectiveGo = new RegExp(
      String.raw`[가-힣](?:고(?<!(?:^|\s)(?:경고|참고|보고|비고|공고|광고|사고|재고|창고|원고|로고|예고|권고|신고|최고))|곤(?<!(?:^|\s)피곤))${connectiveTail}(?:\s|,|，)`,
    );
    const connectiveSeo = new RegExp(
      String.raw`(?:아|어|여|해|쳐|켜|봐|와|써|내|돼|가|나|둬|줘|빼|깨|고)[서선](?<!(?:^|\s)보고서)(?:는|은|도|만|야|라도|마저|조차)*(?:\s|,|，)`,
    );
    const connectiveOther = new RegExp(
      String.raw`[가-힣](?:며|면서|자마자|다가)${connectiveTail}(?:\s|,|，)|겸\s`,
    );
    // Count objects in the main clause, but keep checking the modifiers for hidden actions.
    const checked = generatedEdit && clauses ? clauses.checked : draft;
    if (objects.test(draft) || hasKoreanSequence(checked) ||
      hasAuxiliaryBogo(checked) || connectiveGo.test(checked) ||
      connectiveSeo.test(checked.replace(lexicalAdverb, " ")) || connectiveOther.test(checked)) return true;
    if (ending.test(draft)) return dependent && !safeTarget();
    if (!edit || !safeTarget() || extraConnective.test(draft)) return true;
    const object = edit[1];
    return (!/[을를]$|\s/.test(object) || isAbstractObject(object));
  }
  if (!/^Please\s/i.test(body)) {
    if (subordinate.some(r => r.test(body)) || foreignAction.some(r => r.test(body)) ||
        secondPredicate(body) || (body.match(/を/g)?.length ?? 0) > 1 ||
        genericQuantifier(body)) return true;
    if (readRequests.some(pattern => pattern.test(draft) || pattern.test(body))) return false;
    for (const pattern of edits) {
      const object = (pattern.exec(draft) ?? pattern.exec(body))?.[1];
      if (object) return isAbstractObject(object) || !safeTarget();
    }
    return true;
  }
  if (englishAction.test(checkAction)) return true;
  const request = /^Please\s+(?:check|review|inspect|verify|examine|compare|explain|summarize|analyze|show|list|describe)\b[^,;&.!?]+[.!]?$/i;
  const compound = new RegExp(
    String.raw`(?<!\bhow\s+)\bto\s+(?:carry\s+on|move\s+forward|get\s+started|fix\b|apply\b|run\b|execute\b)\b|\b(?:and|then|after|before|once|also|while|first|do|doing|done|start(?:s|ed)?|${prepositionalStart}|begin(?:s|ning)?|began|commenc(?:e|es|ed|ing)|appl(?:y|ies|ied|ying)|execut(?:e|es|ed|ing)|activat(?:e|es|ed|ing)|perform(?:s|ed|ing)?|proceed(?:s|ed|ing)?|continu(?:e|es|ed|ing)|mak(?:e|es|ing)|made|creat(?:e|es|ed|ing)|updat(?:e|es|ed|ing)|edit(?:s|ed|ing)?|writ(?:e|es|ing)|wrote|install(?:s|ed|ing)?|implement(?:s|ed|ing)?|finish(?:es|ed|ing)?|complet(?:e|es|ed|ing)|enter(?:s|ed|ing)?|go(?:es|ing)?)\b|\b${nounRun}|\brun(?:ning|s)\b`,
    "i",
  );
  if (/\b(?:or|unless|if|when)\b/i.test(draft)) return true;
  if (gerundClause.test(draft) || compound.test(draft.replace(/^Please write /i, "Please "))) return true;
  if (request.test(draft)) return false;
  const object = englishEdit.exec(draft)?.[1];
  return !object || isAbstractObject(object) || !safeTarget();
}

export const sensitive = (s: string) =>
  /BEGIN [\w ]*PRIVATE KEY|\b(?:sk-|ghp_|github_pat_)[\w-]{6,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}|\bBearer\s+\S+|:\/\/[^/\s]+:[^/\s]+@|\b[\w.-]{0,120}(?:key|secret|token|password|passwd|credential|pwd|authorization)["']?\s*[:=]\s*\S/i.test(
    s,
  );
const shellNames =
  "ls|cat|echo|ssh|kill|mv|cp|touch|mkdir|rmdir|chmod|bash|zsh|pip|brew|apt|rm|sudo|curl|wget|sh|powershell|git|npm|pnpm|yarn|npx|python3?|node|docker|kubectl|reboot|shutdown|halt|poweroff|mkfs|fdisk|dd|killall|pkill|systemctl|launchctl|terraform|ansible|helm|psql|mysql|sqlite3|redis-cli|mongosh";
const shellInvocation = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}_-])(?:${shellNames})(?:\s+\S|[가-힣])`, "iu",
);
const passivePreposition = String.raw`(?!\s+(?:by|in|for|on|at|from|during|across|within|under|into)${tokenEnd})`;
const activeParticiple = String.raw`(?:(?:re-?)?(?:execut|invok|call|launch|trigger|tri|start|boot|activat)|us)ed${passivePreposition}`;
const phrasalVerb = String.raw`(?:kick(?:s|ing)?|kicked${passivePreposition})\s+off|(?:fir(?:e|es|ing)|fired${passivePreposition})\s+(?:up|off)|(?:spin(?:s|ning)?|spun${passivePreposition})\s+up|(?:set(?:s|ting)?${passivePreposition})\s+off`;
const adjectiveInfinitive = String.raw`(?<!\b(?:hard|easy|safe|unsafe|ready|able|unable|difficult|simple|possible|impossible)\s+to\s+)`;
const executionVerb = String.raw`\b(?:(?:re-?)(?:run(?:ning|s)?|ran)|${nounRun}|run(?:ning|s)|ran|(?:re-?)?(?:execut(?:e|es|ing)|invok(?:e|es|ing)|call(?:s|ing)?|launch(?:es|ing)?|trigger(?:s|ing)?|tr(?:y|ies|ying)|start(?:s)?|${prepositionalStart}|boot(?:s|ing)?|activat(?:e|es|ing))|begin(?:s|ning)?|began|${adjectiveInfinitive}us(?:e|es|ing)|${activeParticiple}|${phrasalVerb})\b`;
// Token-internal or leading dots (.NET, .env, cleanup.py) stay inside the clause; sentence-ending punctuation stops it.
const modifiers = String.raw`(?:\.(?=\S)|[^.!?])*`;
const genericTargets = "commands?|scripts?|binaries|binary|clis?|shells?|tools?";
const boundaryPrepositions = String.raw`(?:in|on|at|to|for|from|with|under|over|into|onto|within|across|between|among|around|behind|below|above|inside|outside|during|about|against|of)`;
const gerundLeadWords = String.raw`(?:(?!${boundaryPrepositions}${tokenEnd})(?:\.(?=\S)|[^.!?;,\s])+\s+)*`;
const nonVerbIng = String.raw`(?:nothing|something|anything|everything|mornings?|evenings?|ceilings?|strings?|things?|rings?|wings?|springs?|warnings?(?=\s+(?:levels?|types?|codes?|categories|category|kinds?|severity|counts?|groups?)\b|[.!?]|$))`;
const gerundClause = new RegExp(
  String.raw`\b(?:by|after|before|upon|while|through|via|without)\s+${gerundLeadWords}(?!${nonVerbIng}\b)[\p{L}-]+ing\b|` +
  String.raw`\bfor\s+${gerundLeadWords}(?:kicking|starting|running|executing|launching|applying|deploying|deleting)\b`,
  "iu",
);
const separablePhrasal = (target: string) =>
  String.raw`\b(?:kick(?:s|ing)?|kicked${passivePreposition}|fir(?:e|es|ing)|fired${passivePreposition}|spin(?:s|ning)?|spun${passivePreposition}|boot(?:s|ing)?|booted${passivePreposition}|start(?:s|ing)?|started${passivePreposition}|bring(?:s|ing)?|brought${passivePreposition}|set(?:s|ting)?${passivePreposition}|turn(?:s|ing)?|turned${passivePreposition})\b${modifiers}\b(?:${target})\b${modifiers}\b(?:off|up|on)\b`;
const causativeExecution = (target: string) =>
  String.raw`\b(?:let(?:s|ting)?|mak(?:e|es|ing)|made${passivePreposition}|get(?:s|ting)?|got${passivePreposition}|unleash(?:es|ed|ing)?|dispatch(?:es|ed|ing)?)\b${modifiers}\b(?:${target})\b`;
const lightVerbExecution = (target: string) =>
  String.raw`\b(?:giv(?:e|es|ing)|gave)\b${modifiers}\b(?:${target})\b${modifiers}\b(?:a|an|another|one)\b|` +
  String.raw`\bput(?:s|ting)?${passivePreposition}\b${modifiers}\b(?:${target})\b${modifiers}\bto\b|` +
  String.raw`\b(?:tak(?:e|es|ing)|took)\b${modifiers}\b(?:${target})\b${modifiers}\bfor\b|` +
  separablePhrasal(target) + "|" + causativeExecution(target);
const shellCommand = new RegExp(
  String.raw`\b(?:rm|rmdir|sudo|chmod|chown|bash|zsh|powershell|kubectl|npx|pnpm|wget|curl|ssh|pip|apt)\b|(?:${executionVerb}${modifiers}|\b(?:command|cli|tool|binary|shell)\s+)\b(?:${shellNames})\b|${lightVerbExecution(shellNames)}`, "i",
);
const genericTargetWord = new RegExp(String.raw`\b(?:${genericTargets})\b`, "i");
const safeEnglishTargetLead = /^(?:Please|Should I|Shall I|(?:Would you like|Do you want|Want) me to|Can I)\s+(?:check|review|inspect|verify|examine|compare|explain|summarize|analyze|show|list|describe|read|clarify|document)\b/i;
const genericCommand = new RegExp(
  String.raw`${executionVerb}${modifiers}\b(?:${genericTargets})\b|${lightVerbExecution(genericTargets)}`, "i",
);
const reviewModifier = String.raw`(?!(?:and|or|then|exec)\b|${executionVerb})[a-z0-9_-]+\s+`;
const toolReview = new RegExp(
  String.raw`^Please\s+(?:check|review|inspect|verify|examine|compare|explain|summarize|analyze|show|describe)\s+(?:the|this|that|these|those|our|your|their|my|its|a|an)\s+(?:docker|git|node|npm|python3?|terraform|helm|ansible|yarn|brew|psql|mysql|sqlite3|touch|echo)\s+` +
  String.raw`(?:${reviewModifier}){0,3}(?:logs?|output|configs?|configuration|settings?|errors?|warnings?|messages?|files?|changes?|diffs?|plans?|setup|targets?|effects?|counts?|versions?|results?|metrics?|schemas?|queries|query|tables?|state|history|behavior|options?|usage)[.!]?$`, "i",
);
export const shellName = new RegExp("^(?:" + shellNames + ")$", "i");

export const SUGGESTION_BUDGET = {
  minUnits: 12, maxUnits: 192, maxCodePoints: 160, maxUtf16: 280, softCjk: 60, softOther: 110,
} as const;
export const units = (text: string) =>
  Array.from(text).reduce((n, ch) => n + (cjk.test(ch) ? 2 : 1), 0);

export const legacyValidSuggestion = (text: string) => validate(text, true);
export const validSuggestion = (text: string) => validate(text, false);

function validate(text: string, legacy: boolean) {
  if (text.length > SUGGESTION_BUDGET.maxUtf16 || /[\r\n\u2028\u2029]/.test(text)) return false;
  const s = text.normalize("NFKC").trim();
  const letters = Array.from(s).filter((c) => /\p{L}/u.test(c));
  const n = Array.from(text).length;
  if (!letters.length || text !== text.trim() || draftRisky(s) || sensitive(s))
    return false;
  const weight = units(s);
  if (legacy ?
    letters.filter((c) => cjk.test(c)).length * 2 >= letters.length
      ? n < 6 || n > 80
      : n < 12 || n > 140
    : weight < SUGGESTION_BUDGET.minUnits || weight > SUGGESTION_BUDGET.maxUnits ||
      n > SUGGESTION_BUDGET.maxCodePoints
  )
    return false;
  if (
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}`]|^(?:[\p{Pi}"'„‚「『«‹/<>$#])|(?:[\p{Pf}"'“”»›」』])$|:\/\/|www\.|\b[\w.-]+\.(?:com|net|org|io|dev)\b|(?:^|[\s(:=])(?:\/|~\/|--?\w)|[a-z]:[\\/]|\\\\|[;&|]|\b[\w.-]+\.(?:co|app|ai|xyz|edu|gov|me)\b|\b(?:mailto|file|data):/iu.test(
      s,
    )
  )
    return false;
  const c = foldPunctuation(s);
  if (/(?:^|[\s\p{Ps}\p{Pe}\p{Pi}\p{Pf}"':=])(?:\/|~\/|--?[\p{L}\p{N}_])/u.test(c)) return false;
  const englishLike = () => {
    const lang = detectLanguage(c);
    return lang === "en" || (lang === null && letters.every((ch) => /[a-z]/i.test(ch)));
  };
  if (
    (shellInvocation.test(c) && (!toolReview.test(c) || gerundClause.test(c))) ||
    shellCommand.test(c) ||
    /\bservice\s+[\w.-]+\s+(?:start|stop|restart|reload|status)\b/i.test(c) ||
    genericCommand.test(c) ||
    (genericTargetWord.test(c) && englishLike() && (!safeEnglishTargetLead.test(c) || gerundClause.test(c))) ||
    /(?:명령어?|스크립트|바이너리|셸|터미널|CLI)(?:[\s\w가-힣.-]{0,20})?(?:실행|수행|구동)/i.test(c)
  ) return false;
  return !/^(?:(?:네|응|알겠어요|좋습니다|그렇게|그대로|좋아(?:요)?|계속(?:해)?|진행(?:해)?|줘|주세요|ok(?:ay)?|please|yes|continue|sounds good|go ahead|do (?:it|that|this)|keep going|go on|proceed|sure|sí|continúa|por favor|d’accord|s’il vous plaît|s'il vous plaît|continuez|sim|продолжай|пожалуйста|хорошо|تابع|من فضلك|続けて|ください|继续|好的)[\s,.!。！]*)+$/iu.test(
    s,
  );
}
