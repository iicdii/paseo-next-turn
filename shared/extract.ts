import type { Language } from "./contracts.ts";
import {
  approvesRiskyAction,
  detectKoreanPoliteness,
  detectLanguage,
  draftRisky,
  hasAuxiliaryBogo,
  hasReference,
  isAbstractObject,
  koreanCondition,
  koreanClauses,
  prose,
  resolveTargetLanguage,
  risky,
  shellName,
  validSuggestion,
} from "./filter.ts";

const conjugations: Record<string, string> = {
  돌릴: "돌려",
  열: "열어",
  닫을: "닫아",
  읽을: "읽어",
  적을: "적어",
  붙일: "붙여",
  맞출: "맞춰",
  줄일: "줄여",
  늘릴: "늘려",
  나눌: "나눠",
  합칠: "합쳐",
  뽑을: "뽑아",
  잡을: "잡아",
  할: "해",
  갈: "가",
  바꿀: "바꿔",
  고칠: "고쳐",
  만들: "만들어",
  넣을: "넣어",
  찾아볼: "찾아봐",
  살펴볼: "살펴봐",
};

const directEnding = new RegExp("(" + Object.keys(conjugations).join("|") + ")$");
const confirmation = /지\s*(?:알려\s*(?:줘요?|주세요)|말씀해\s*주세요)[.!?？]?$/;

function koreanDraft(question: string, casual: boolean, checkUnsafe = true) {
  const offer = confirmation.test(question)
    ? question.replace(confirmation, "")
    : question
        .replace(/하면\s*될까(요?)[?？]$/, "할까$1?")
        .match(/^(.+?)까(?:요)?[?？]$/)?.[1];
  if (!offer) return null;
  const clauses = koreanClauses(offer, true, checkUnsafe);
  if (!clauses) return null;
  const { checked } = clauses;
  if (
    koreanCondition.test(offer) ||
    hasAuxiliaryBogo(offer) ||
    (!/[을를]\s/.test(offer) && /(?<=\S)(?<![제같높깊넓많적길짧차사없])(?:이|가)\s/.test(offer)) ||
    /[.!]|[가-힣](?:고(?<!(?:^|\s)(?:경고|참고|보고|비고|공고|광고|사고|재고|창고|원고|로고|예고|권고|신고|최고))|곤(?<!(?:^|\s)피곤))(?:서|선)?(?:는|은|도|만|야|라도|마저|조차)*\s|(?:[아어여해쳐켜봐와써내돼가나둬줘빼깨고][서선])(?<!(?:^|\s)보고서)(?:는|은|도|만|야|라도|마저|조차)*\s|까(?:요)?\s/.test(checked) ||
    /(?:필요|가능|불가능|충분|부족|적절|적합|유효|동일|비슷|유사|안전|위험|복잡|간단|분명|명확|정확|타당|자연스럽|어색|중요|유용|편리|불편|곤란|애매|괜찮|유리|불리|용이|확실|불확실|무방|과도|미흡|실패|발생|성공|작동|동작|존재|일치|충돌|통과|중단|지연)할$/.test(offer) ||
    /[이가]\s*(?:종료|완료)할$/.test(offer) ||
    /(?:^|\s)왜\s(?!.*(?:는지|은지|인지)\s)/.test(offer)
  ) return null;
  const direct = offer.match(directEnding);
  let stem: string;
  let ending = "줘";
  if (direct) {
    stem = offer.slice(0, direct.index) + conjugations[direct[1]];
  } else {
    const auxiliary = offer.match(/^(.*?[가-힣])\s*(드릴|줄|둘|(?:드려\s*)?볼)$/);
    // Check the final vowel of the connective (-아/-어 and contractions
    // such as 해, 켜, 봐, 둬) without enumerating individual verb stems.
    if (
      !auxiliary ||
      !/[\u1161\u1162\u1165\u1167\u116a\u116f]$/u.test(auxiliary[1].normalize("NFD"))
    )
      return null;
    stem = auxiliary[1];
    if (auxiliary[2] === "둘") ending = "둬";
    if (auxiliary[2] === "볼") ending = "봐";
  }
  if (/^(?:(?:바로|한\s*번|이대로|그대로|이제|그럼|계속)\s+)*(?:계속|진행|적용|실행|반영|처리)?해$/.test(stem)) return null;
  return stem.replace(/,\s+/, " ") + " " + (casual ? ending : "주세요") + ".";
}

const nounConnective = /(?<!(?:^|\s)(?:화면|측면|표면|장면|단면|전면|후면|양면|서면|도면|대면|내면|외면|평면|계면|정면|배면|경고|참고|보고|비고|공고|광고|사고|재고|창고|원고|로고|예고|권고|신고|최고|문서|순서|단서|부서|서류|엽서|도서|원서|백서|청서|보고서|명세서|계획서|인증서|요청서|계약서|설명서|지침서|제안서|커서|파서|센서|프로세서))$/;

function hasOpenConnective(clause: string) {
  if (hasAuxiliaryBogo(clause)) return true;
  const pattern = /([가-힣]+?(?:면|고|곤|서|선|며|지만|는데|니|니까|자마자|다가|면서))(?:서|선)?(?:는|은|도|만|야|라도|마저|조차)*(?=\s|[,，:;.…⋯]|$)/g;
  for (const match of clause.matchAll(pattern)) {
    const word = clause.slice(0, match.index + match[1].length);
    if (/(?:면|고|서)$/.test(word) && !nounConnective.test(word)) continue;
    return true;
  }
  return false;
}

const ellipsis = /(?:\.{2,}|\.\s+\.|[…⋯])/;
const sentenceBoundary = /(?<=[.!?。！？])\s+/;

const trailingSuffix = String.raw`(?:에서|에선|에야|에|엔|로서|로써|로|론|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|처럼|같이|만|는|은|도|일지라도|이라도|이라야|라도|라야|이나|나|다가|서)*`;
const trailingSi = String.raw`시(?:(?:에서|에선|에야|에|엔|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|일지라도|이라도|이라야|라도|라야|이나|만|는|은)${trailingSuffix})?`;
const trailingCondition = new RegExp(
  String.raw`(?:(?:때|경우|후|뒤|다음|직후|이후|즉시|전|직전|이전|동안|채)${trailingSuffix}|${trailingSi}|[가-힣](?:부터|부턴)${trailingSuffix}|[가-힣]마다|[가-힣]보다)[.!?。！？]?$`,
);

const casualPresent = /(?:있어|없어|맞아|좋아|같아|남아|많아|적어|괜찮아|[가-힣0-9%]야|(?:가능|불가능|충분|부족|필요|불필요|동일|비슷|유사|안전|위험|분명|명확|정확|타당|중요|유용|유효|적절|곤란|애매|괜찮|확실|불확실|깔끔|간단|복잡)해)[.!。！]?$/;

function completeSentence(clause: string) {
  if (!/[가-힣]/.test(clause)) return /[.!?。！？]$/.test(clause);
  if (trailingCondition.test(clause)) return false;
  // Conditional endings such as -해야 and -어야 are not copulas.
  if (casualPresent.test(clause))
    return !/(?:면|해|어|아|여|돼|봐|줘|와|야)야[.!。！]?$/.test(clause);
  if (/(?:요|니다|시오|[가-힣]다|했음|됐음|있음|없음|맞음|않아|줘|봐|둬|[쳤꿨났왔갔봤했됐었았였]어)[.!?。！？]?$/.test(clause))
    return true;
  return /(?:완료|마침)[.!?。！？]?$/.test(clause) &&
    !koreanCondition.test(clause) && !hasOpenConnective(clause);
}

export function extract(
  answer: string,
  users: string[] = [],
  fixed: Language | "auto" = "auto",
) {
  const text = prose(answer);
  const paragraphs = text.split(/\n\s*\n/);
  const tail = paragraphs.at(-1)!.trim().replace(/\*\*/g, "");
  if (tail.length > 360) return null;
  const paragraph = tail.replace(/(?:\s*\p{Extended_Pictographic}\uFE0F?)+$/u, "");
  const sentences = paragraph.split(sentenceBoundary);
  const sentence = sentences.at(-1)!;
  const list = /(?:^|\s)(?:[-*+•]|\d+[.)])\s/;
  const previous = (paragraphs.at(-2) ?? "").replace(/\*\*/g, "").trim()
    .replace(/(?:\s*\p{Extended_Pictographic}\uFE0F?)+$/u, "");
  const choice = /아니면|또는|혹은|거나|중(?:에서|에)?\s*(?:선택|골라|고르|고를|어느|어떤)|둘\s*중|\b(?:or|either|choose|which)\b/i;
  if (
    list.test(paragraph) || /[?？]\s*\S/.test(paragraph) ||
    /(?:^|\n)\s*(?:[-*+•>#]|\d+[.)]\s)/.test(paragraph) ||
    /[?？:：]$/.test(previous) || ellipsis.test(previous) || ellipsis.test(paragraph) ||
    !previous.split(sentenceBoundary).filter(Boolean).every(completeSentence) ||
    !sentences.slice(0, -1).every(completeSentence) ||
    choice.test(paragraph) || /중(?:에서|에)?\s*(?:선택|골라|고르|고를|어느|어떤)|둘\s*중|\b(?:choose|pick|select|which\s+one)\b/i.test(previous)
  ) return null;
  const previousOptions = list.test(previous) || choice.test(previous);
  // Preserve objects, conditions and inline commands across soft wraps.
  const line = sentence.replace(/\s+/g, " ").trim()
    .replace(/^(?:if you(?:'d like| want)|when you're ready),?\s+/i, "");
  const riskyContext = risky(answer) || risky(text);
  if (
    /어느|어떤|무슨|어떻게|뭘|무엇|언제|어디|누구|누가|(?:^|\s)몇\s|얼마|여부/.test(line) ||
    /\b(?:what|how|where|when|who|if|unless)\b/i.test(line) ||
    /(?:면|고|중)\s*\n/.test(sentence) ||
    (confirmation.test(line) && /면(?:\s|,)/.test(line)) ||
    (previousOptions && hasReference(line)) ||
    (riskyContext &&
      /(?:^|\s)(?:(?:이|그)\s+|해당\s*)[가-힣]+|이것|그것|이를\s|그걸|이걸|\b(?:it|that|this)\b/i.test(line))
  ) return null;
  // A single command name can lose its backticks next to punctuation
  // or a Korean particle, where the normal command-with-args check misses it.
  for (const [, token] of line.matchAll(/`([^`]+)`/g))
    if (shellName.test(token)) return null;
  const last = line
    .replace(/`([a-zA-Z_][\w-]*)`/g, "$1")
    .replace(/^(?:next,?\s+)?(?:based on (?:this|the [a-z0-9 _-]+?),?\s+(?=shall|should|would|do|want|can))?/i, "")
    .replace(
      /^(?:(?:괜찮으시면|원하시면|다음으로|이어서|우선|먼저|그러면|필요하시면|제가),?\s+){1,3}/,
      prefix => riskyContext && /우선|먼저/.test(prefix) ? prefix : "",
    );
  const lang = resolveTargetLanguage(fixed, users, last);
  if (
    !lang ||
    lang !== detectLanguage(last) ||
    draftRisky(last) ||
    /\b(?:or|vs|and)\b|할까.*할까|，|[A-Z](?:와|과|\/)\s*[A-Z] 중|둘 중|중 어느|중 어떤|[?？].+|\n/i.test(
      last,
    )
  )
    return null;
  let result = "";
  if (lang === "ko") {
    const tone =
      [...users].reverse().map(detectKoreanPoliteness).find(Boolean) ??
      detectKoreanPoliteness(last);
    result = koreanDraft(last, tone === "casual", riskyContext) ?? "";
    if (previousOptions && result) {
      const main = koreanClauses(result, true, riskyContext)?.main ?? result;
      const object = /^(.*?\S)[을를]\s+\S+/.exec(main)?.[1];
      if (!object || isAbstractObject(object) || hasReference(result)) return null;
    }
  } else if (lang === "en") {
    const m = last.match(
      /^(?:shall I|should I|(?:would you like|do you want|want) me to|can I) (.+)\?$/i,
    );
    if (!m || /[.,!]/.test(m[1]) || !/^\w+\s+\S/.test(m[1])) return null;
    result = "Please " + m[1] + ".";
    if (previousOptions) {
      const object = /^Please\s+[a-z]+(?:\s+(?:up|out|in|down|over))?\s+(.+)\.$/i.exec(result)?.[1];
      if (!object || isAbstractObject(object) || hasReference(result)) return null;
    }
  }
  return validSuggestion(result) && !approvesRiskyAction(result, answer, "verbatim") ? result : null;
}
