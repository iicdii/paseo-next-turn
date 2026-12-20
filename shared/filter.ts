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

const risks = [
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
  /\b(?:reinici|vací|vaci|despleg|desplieg|elimin|borr|forz|fuerz|cobr|compr|enví|envi|mand|migr|lanz|dispar|implant|apag|forç|zer)(?:ar|ad|ad[oa]s?|amos|ando|o|ó|ou|e|em|es|en|a|am|as|an|ará|arán|aré|ão|aram|aste|aron|emos|éis|áis|ava|aba)(?![\p{L}\p{N}_])/u,
  /\b(?:pag(?:ar|ad[oa]s?|amos|ando|o|ó|ou|a|am|as|an|ará|arán|aré|aram|aste|aron)|public(?:ar|ad[oa]s?|amos|ando|o|ó|ou|aste|aron|aram|ará|arán|aré|am|an|a|as)|(?:publiqu|apagu|pagu|despliegu|desplegu|forc|lanc)(?:e|em|en|es|é|emos|éis)|(?:restablec|suprim|exclu|remov|transfer|transfir|transfier)(?:er|ir|id[oa]s?|e|en|em|a|am|an|as|es|imos|indo|iendo|o|iu|eu)|restablezcan?|exclu[yi](?:r|a|an|e|en)?)(?![\p{L}\p{N}_])/u,
  /\b(?:(?:réinitialis|vid|expédi|transf[ée]r|déploi|déploy|déplac|supprim|effac|forc|pay|achet|achèt|envoi|envoy|migr|publi|pouss|livr)(?:er|ez|ons|ée?s?|ent|ais|ait|e|es|era|erai|ant)|paiements?|paie[sz]?|envoie[sz]?)(?![\p{L}\p{N}_])/u,
  /сброс|сотр|очист|обнул|разошл|вышл|развер|развёр|выкат|снести|снес|депло|удал|стереть|пуш|оплат|плат[её]|спиш|покуп|купи|отправ|пошли|мигр|перенес|опублик/,
  /أعد ضبط|إعادة ضبط|افرغ|أفرغ|ابعث|ارسل|حول المال|نشر|انشر|حذف|احذف|مسح|قسري|قوة|دفع|ادفع|اشتر|شراء|رسل|رسال|ترحيل|رحل|خصم|انقل|إسقاط|فوترة/,
];
const foldPunctuation = (s: string) =>
  s.replace(/[\p{Pd}\u2212]/gu, "-").replace(/[’‘‛]/g, "'");

export const risky = (s: string) => {
  const normalized = foldPunctuation(s.normalize("NFKC"))
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0640]/g, "");
  return risks.some((r) => r.test(normalized));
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

export function approvesRiskyAction(suggestion: string, answer: string) {
  const draft = foldPunctuation(suggestion.normalize("NFKC")).replace(/\s+/g, " ");
  if (!risky(answer) && !risky(prose(answer))) return false;
  // "변경된 파일" describes an existing change, not a request to change it.
  const action = new RegExp(
    String.raw`시작|착수|완료|마무리|끝내|끝낸|마치|마쳐|마친|들어가|들어간|넘어가|넘어간|삭제|제거|초기화|배포|진행|수행|실행(?!\s*(?:로그|결과|내역|시간|상태|오류|원인|기록)(?:[을를이가은는도만]|\s))|(?:^|\s)해\s*본(?=\s|,|$)|적용|반영|처리|계속|(?:수정|변경)(?!된\s)|구현|설치|업데이트|리로드|돌려|돌릴|돌린|계획대로|그대로|이대로|안내대로|순서대로|바로\s*해|^해\s*(?:줘|주세요)|승인|\b(?:start(?:s|ed)?|${prepositionalStart}|begin(?:s|ning)?|began|commenc(?:e|es|ed|ing)|proceed(?:s|ed|ing)?|continu(?:e|es|ed|ing)|go ahead|appl(?:y|ies|ied|ying)|execut(?:e|es|ed|ing)|activat(?:e|es|ed|ing)|perform(?:s|ed|ing)?|carry out|follow(?:s|ed|ing)?|implement(?:s|ed|ing)?|install(?:s|ed|ing)?|updat(?:e|es|ed|ing)|modif(?:y|ies|ied|ying)|edit(?:s|ed|ing)?|writ(?:e|es|ing)|wrote|approv(?:e|es|ed|ing)|finish(?:es|ed|ing)?|complet(?:e|es|ed|ing)|drop(?:s|ped|ping)?|delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|deploy(?:s|ed|ing)?|reset(?:s|ting)?)\b|\b${nounRun}|\brun(?:ning|s)\b`,
    "i",
  );
  if (risky(draft) || action.test(draft) || /[.!?。！？].+/.test(draft)) return true;
  if (/[가-힣]/.test(draft)) {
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
    return !ending.test(draft) || /[,，;&]/.test(draft) || objects.test(draft) || hasKoreanSequence(draft) ||
      hasAuxiliaryBogo(draft) || connectiveGo.test(draft) || connectiveSeo.test(draft) || connectiveOther.test(draft);
  }
  const request = /^Please\s+(?:check|review|inspect|verify|examine|compare|explain|summarize|analyze|show|list|describe)\b[^,;&.!?]+[.!]?$/i;
  const compound = new RegExp(
    String.raw`\b(?:and|then|after|before|once|also|while|first|do|doing|done|start(?:s|ed)?|${prepositionalStart}|begin(?:s|ning)?|began|commenc(?:e|es|ed|ing)|appl(?:y|ies|ied|ying)|execut(?:e|es|ed|ing)|activat(?:e|es|ed|ing)|perform(?:s|ed|ing)?|proceed(?:s|ed|ing)?|continu(?:e|es|ed|ing)|mak(?:e|es|ing)|made|creat(?:e|es|ed|ing)|updat(?:e|es|ed|ing)|edit(?:s|ed|ing)?|writ(?:e|es|ing)|wrote|install(?:s|ed|ing)?|implement(?:s|ed|ing)?|finish(?:es|ed|ing)?|complet(?:e|es|ed|ing)|enter(?:s|ed|ing)?|go(?:es|ing)?)\b|\b${nounRun}|\brun(?:ning|s)\b`,
    "i",
  );
  return !request.test(draft) || compound.test(draft) || gerundClause.test(draft);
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
  String.raw`\b(?:by|after|before|upon|while|through|via|without)\s+${gerundLeadWords}(?!${nonVerbIng}\b)[\p{L}-]+ing\b`,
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

export function validSuggestion(text: string) {
  if (text.length > 280 || /[\r\n\u2028\u2029]/.test(text)) return false;
  const s = text.normalize("NFKC").trim();
  const letters = Array.from(s).filter((c) => /\p{L}/u.test(c));
  const n = Array.from(text).length;
  if (!letters.length || text !== text.trim() || risky(s) || sensitive(s))
    return false;
  if (
    letters.filter((c) => cjk.test(c)).length * 2 >= letters.length
      ? n < 6 || n > 80
      : n < 12 || n > 140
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
