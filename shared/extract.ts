import type { Language } from "./contracts.ts";
import {
  approvesRiskyAction,
  detectJapanesePoliteness,
  detectKoreanPoliteness,
  detectLanguage,
  hasOptionReference,
  koreanCondition,
  prose,
  resolveTargetLanguage,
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
  지울: "지워",
};

const directEnding = new RegExp("(" + Object.keys(conjugations).join("|") + ")$");
const confirmation = /지\s*(?:알려\s*(?:줘요?|주세요)|말씀해\s*주세요)[.!?？]?$/;

function koreanDraft(question: string, casual: boolean) {
  const offer = confirmation.test(question)
    ? question.replace(confirmation, "")
    : question
        .replace(/하면\s*될까(요?)[?？]$/, "할까$1?")
        .match(/^(.+?)까(?:요)?[?？]$/)?.[1];
  if (!offer) return null;
  if (
    koreanCondition.test(offer) ||
    (!/[을를]\s/.test(offer) &&
      /(?<=\S)(?<![제같높깊넓많적길짧차사없])(?:이|가)\s/.test(offer)) ||
    /!(?=\s|$)|\.(?=\s+[가-힣A-Z]|$)|까(?:요)?\s|，/.test(offer) ||
    /(?:필요|가능|불가능|충분|부족|적절|적합|유효|동일|비슷|유사|안전|위험|복잡|간단|분명|명확|정확|타당|자연스럽|어색|중요|유용|편리|불편|곤란|애매|괜찮|유리|불리|용이|확실|불확실|무방|과도|미흡|실패|발생|성공|작동|동작|존재|일치|충돌|통과|중단|지연)할$/.test(
      offer,
    ) ||
    /[이가]\s*(?:종료|완료)할$/.test(offer) ||
    /(?:^|\s)왜\s(?!.*(?:는지|은지|인지)\s)/.test(offer)
  )
    return null;
  const direct = offer.match(directEnding);
  let stem: string;
  let ending = "줘";
  if (direct) {
    stem = offer.slice(0, direct.index) + conjugations[direct[1]];
  } else {
    const auxiliary = offer.match(/^(.*?[가-힣])\s*(드릴|줄|둘|(?:드려\s*)?볼)$/);
    if (
      !auxiliary ||
      !/[\u1161\u1162\u1165\u1167\u116a\u116f]$/u.test(
        auxiliary[1].normalize("NFD"),
      )
    )
      return null;
    stem = auxiliary[1];
    if (auxiliary[2] === "둘") ending = "둬";
    if (auxiliary[2] === "볼") ending = "봐";
  }
  if (
    /^(?:(?:바로|한\s*번|이제|그럼|계속)\s+)*(?:계속|진행|적용|실행|반영|처리)?해$/.test(
      stem,
    )
  )
    return null;
  return stem.replace(/,\s+/, " ") + " " + (casual ? ending : "주세요") + ".";
}

function normalizeJapaneseHumbleStem(prefix: string): string | null {
  if (/(?:^|[をにでがはも、,\s])お(?:伝え|見せ|知らせ|教え|届け|まとめ|片付け|揃え)$/u.test(prefix)) {
    return prefix.replace(/お(伝え|見せ|知らせ|教え|届け|まとめ|片付け|揃え)$/u, "$1て");
  }
  if (
    /(?:^|[をにでがはも、,\s])ご(?:説明|案内|報告|紹介|提案|連絡|共有|用意|準備|確認|対応|提供)$/u.test(
      prefix,
    )
  ) {
    return prefix.replace(
      /ご(説明|案内|報告|紹介|提案|連絡|共有|用意|準備|確認|対応|提供)$/u,
      "$1して",
    );
  }
  if (/(?:^|[をにでがはも、,\s])(?:お|ご)[ぁ-ん一-龥]{1,8}$/u.test(prefix)) {
    return null;
  }
  return prefix + "して";
}

function japaneseDraft(question: string, casual: boolean) {
  const cleaned = question
    .replace(
      /^(?:(?:それでは|では|じゃあ|次に|続いて|続けて|あわせて|ちなみに|ついでに|もしよろしければ|よろしければ|よければ|必要であれば|必要に応じて|問題なければ|差し支えなければ)[、,\s]*|(?:次は|次の(?:確認|作業|ステップ|段階)として|まずは|まず|先に)[、,\s]+){1,3}/u,
      "",
    )
    .trim();
  const body = cleaned.replace(/か[？?]$/u, "");
  const clauseKaCount =
    body.match(
      /(?:[いうくぐすつぬぶむるA-Za-z0-9ァ-ヶ`"'“”‘’」』）】)]か(?![らも月所国条年週])|[一-龥]か(?!(?:月|所|国|条|年|週|な|ぬ|ず|さ|し|す|せ|そ|れ|ろ|い|く|け|め|り|る|っ)))/gu,
    )?.length ?? 0;
  if (
    !/[？?]$/u.test(cleaned) ||
    /どう|どの|どれ|どこ|どっち|どちら|どなた|どんな|いかが|いつ|誰|だれ|なぜ|なんで|何|(?<!ちなみ)なに|なん(?:を|が|に|で|と|の|か|だ|です|でしょ|件|行|回|個|秒|分|文字|ページ)|いくつ|いくら|幾つ|幾ら|かどうか|(?:私|わたし|わたくし|僕|ぼく|俺|おれ)(?:が|は|も|の|から|の方で)|こちら(?:で|から|の方で)|当方|あなた|貴方|ご覧に入れ|差し上げ|申し上げ|拝見し|もし|(?:した|った|いた|いだ|んだ|えた|けた|せた|てた|ねた|べた|めた|れた|出た|見た|来た|きた)ら|[ぁ-んァ-ヶ一-龥]れば|(?:[一-龥ァ-ヶA-Za-z0-9]|ない|だ|です|ます|た|る)なら|(?:すると|すれば)[、，,\s]|[うくぐすつぬぶむる]と[、，,\s]|(?:とき|時)(?:は|には)|[ぁ-ん一-龥]{2,}次第(?![に])|場合(?:は|には|[、，,\s])|(?:ますか|ましょうか|ようか|ませんか)[、，,\s]/u.test(
      cleaned,
    ) ||
    clauseKaCount >= 2 ||
    /か[、，,\s]+(?!(?:一度|念のため|実際に|ちゃんと)?(?:確認|検証|チェック|調査|調べ|見|試))|(?:する|くる|いく|おく|みる|ある|なる)か(?![らも])(?!を?(?:確認|検証|チェック|調査|調べ|見))|[A-Za-z0-9ァ-ヶ一-龥`"'“”‘’」』）】)]か(?!(?:月|所|国|条|年|週))(?:[A-Za-z0-9ァ-ヶ一-龥`"'“”‘’「『（【(]|この|その|あの|こちら|そちら)/u.test(
      body,
    )
  )
    return null;

  let teForm: string | null = null;
  let m: RegExpMatchArray | null;
  if ((m = cleaned.match(/^(.+?)いたしましょうか[？?]$/u))) {
    teForm = normalizeJapaneseHumbleStem(m[1]);
  } else if ((m = cleaned.match(/^(.+?)(?:しましょう|しよう)か[？?]$/u))) {
    teForm = normalizeJapaneseHumbleStem(m[1]);
  } else if (
    (m = cleaned.match(/^(.+?(?:消|直|戻|動か|試|残|出|渡|外|回))そうか[？?]$/u))
  ) {
    teForm = m[1] + "して";
  } else if ((m = cleaned.match(/^(.+[てで])お(?:きましょう|きません|こう)か[？?]$/u))) {
    teForm = m[1] + "おいて";
  } else if ((m = cleaned.match(/^(.+[てで])み(?:ましょう|ません|よう)か[？?]$/u))) {
    teForm = m[1] + "みて";
  } else if ((m = cleaned.match(/^(.+[てで])い(?:きましょう|こう)か[？?]$/u))) {
    teForm = m[1] + "いって";
  } else if (
    // E-column stems before ましょうか/ようか are exclusively Shimo-ichidan in Japanese.
    (m = cleaned.match(/^(.+[えけげせてねべめれ])(?:ましょう|よう)か[？?]$/u))
  ) {
    teForm = m[1] + "て";
  } else if ((m = cleaned.match(/^(.*?見)(?:ましょう|よう)か[？?]$/u))) {
    teForm = m[1] + "て";
  } else if (
    (m = cleaned.match(/^(.*?(?:書|開|置|引|除|動|省))(?:きましょう|こう)か[？?]$/u))
  ) {
    teForm = m[1] + "いて";
  } else if ((m = cleaned.match(/^(.*?(?:繋|継))(?:ぎましょう|ごう)か[？?]$/u))) {
    teForm = m[1] + "いで";
  } else if (
    (m = cleaned.match(/^(.*?(?:読|組|進|選|呼))(?:[みび]ましょう|[もぼ]う)か[？?]$/u))
  ) {
    teForm = m[1] + "んで";
  } else if (
    (m = cleaned.match(/^(.*?(?:使|扱|行))(?:いましょう|おう)か[？?]$/u))
  ) {
    teForm = m[1] + "って";
  } else if (
    (m = cleaned.match(
      /^(.*?(?:作|取|送|貼|切|絞|削|振り返))(?:りましょう|ろう)か[？?]$/u,
    ))
  ) {
    teForm = m[1] + "って";
  }

  if (!teForm) return null;
  if (
    /^(?:(?:そのまま|このまま|これで|それで|そう|こう|今すぐ|すぐ|早速|さっそく|ひとまず|一旦|いったん|引き続き|続けて|まず|次に|先に)[、,\s]*)*(?:し|続け|進め|進ん|始め|開始し|やり|行い|実行し|実施し|続行し|継続し|再開し|着手し|対応し|処理し|適用し|反映し|作業し)[てで]$/u.test(
      teForm,
    )
  )
    return null;
  return teForm + (casual ? "。" : "ください。");
}

const chineseActionLead =
  /^(?:(?:先|现在|立即|马上|顺便|顺手|直接|一并|一起|重新|单独|自动|手动|彻底|暂时|继续|再|进一步|帮忙)\s*){0,2}(?:帮[您你]|为[您你]|替[您你]|把|将(?!来)|运行|执行|跑一下|添加|增加|补充|编写|创建|生成|修改|更改|更新|调整|修复|解决|删除|删掉|移除|清理|备份|提交|推送|合并|回滚|还原|重启|重新启动|重载|重新加载|检查|查看|核对|验证|测试|分析|排查|对比|比较|总结|整理|列出|展示|显示|说明|解释|优化|重构|实现|应用|启用|禁用|开启|关闭|安装|升级|构建|编译)/u;

// Subjectless "需要…吗？" / "要不要…？" is accepted only with an explicit
// preverbal marker (adverb, benefactive 帮您/帮你, disposal 把/将(?!来), or
// verbal tentative complement <Verb>一?下) and no trailing nominal head.
const chineseSubjectlessVerbMarker =
  /^(?:(?:先|现在|立即|马上|顺便|顺手|直接|一并|一起|重新|再)\s*\S|帮[您你]\s*\S|为[您你]\s*\S|替[您你]\s*\S|把\S|将(?!来)\S|(?:检查|查看|核对|验证|测试|对比|比较|排查|分析|整理|总结|清理|看|查|跑|试)一?下\S)/u;

const traditionalChineseOnly =
  /[嗎麼還讓給從對為與並將經進運試刪設驗證備檢結錯誤問題說開關動發現實謝認確繼續執編輯譯讀寫選擇處調報錄顯構創碼圖檔網際軟體憶務資庫專緒變數類組環權誌複貼載儲隱啟連斷帳憑鑰標視鈕單話輸態訊詳徑夾頁塊項陣邏條迴優併籤佈譯賴]/u;

function chineseDraft(question: string) {
  if (traditionalChineseOnly.test(question)) return null;
  const cleaned = question
    .replace(
      /^(?:(?:那么|那|接下来|下一步|现在|另外|此外|如果(?:您觉得)?(?:没问题|没有问题|可以|合适|需要)(?:的话)?|有需要的话|要是(?:需要|可以)(?:的话)?|如果您?需要|如果你?愿意|可以的话)[，,\s]*){1,3}/u,
      "",
    )
    .trim();
  if (!/[？?]$/u.test(cleaned)) return null;

  const m =
    cleaned.match(
      /^(?:(?:需要我|要我|要不要我|需不需要我|是否需要我|是否要我)(?!们)|要不要由我来?|需要由我来?|可不可以让我|要不要让我)\s*(.+?)(?:吗|呢|么|嘛|吧)?[？?]$/u,
    ) ??
    cleaned.match(
      /^(?:我来|我(?=(?:先|现在|马上|立即|直接|顺便|顺手)\s*\S)|我(?:帮|为|替)[您你])\s*(.+?)[，,]\s*(?:好吗|可以吗|行吗|好不好)[？?]$/u,
    ) ??
    cleaned.match(
      /^(?:需要|是否需要|要不要|需不需要)\s*(.+?)(?:吗|呢|么|嘛|吧)?[？?]$/u,
    );
  if (!m) return null;

  const hasExplicitFirstPerson = /^(?:(?:需要我|要我|要不要我|需不需要我|是否需要我|是否要我)(?!们)|要不要由我|需要由我|可不可以让我|要不要让我|我来|我(?=(?:先|现在|马上|立即|直接|顺便|顺手)\s*\S)|我(?:帮|为|替)[您你])/u.test(
    cleaned,
  );
  const rawVp = m[1].trim();
  if (
    !hasExplicitFirstPerson &&
    (!chineseSubjectlessVerbMarker.test(rawVp) ||
      /的[^，,]{1,8}$|(?:权限|方案|日志|说明|环境|计划|列表|数据|记录|信息|内容|结果|报告|文档|代码|配置|目录|版本|数量|详情|扩展)$/u.test(
        rawVp,
      ))
  )
    return null;

  const vp = rawVp
    .replace(/^((?:先|现在|立即|马上|顺便|继续|再)\s*)?(?:帮|为|替)[您你]\s*/u, "$1")
    .replace(/^请\s*/u, "")
    .replace(/^(.*?一?下)[：:]\s*/u, "$1")
    .trim();

  if (
    vp.length < 3 ||
    !chineseActionLead.test(vp) ||
    /[？?]|还是|或者|或是|或|[我您你]|([一-龥])[一-龥]?不\1|什么|啥|怎么|怎样|如何|哪|谁|何时|何处|为何|为什么|多少|多久|多长|多大|多高|多深|多快|多远|几(?![乎何])|有没有|如果|要是|假如|万一|一旦|的话/u.test(
      vp,
    ) ||
    /^(?:(?:先|现在|马上|立即|继续)\s*)*(?:继续|开始|进行|执行|处理|操作|接着做|往下做|继续做|继续进行|往下进行|这样做|这么做|按这个做|照这个做)(?:一下|吧)?$/u.test(
      vp,
    )
  )
    return null;

  return "请" + vp + "。";
}

const nounConnective =
  /(?<!(?:^|\s)(?:화면|측면|표면|장면|단면|전면|후면|양면|서면|도면|대면|내면|외면|평면|계면|정면|배면|경고|참고|보고|비고|공고|광고|사고|재고|창고|원고|로고|예고|권고|신고|최고|문서|순서|단서|부서|서류|엽서|도서|원서|백서|청서|보고서|명세서|계획서|인증서|요청서|계약서|설명서|지침서|제안서|커서|파서|센서|프로세서))$/;

function hasOpenConnective(clause: string) {
  const pattern =
    /([가-힣]+?(?:면|고|곤|서|선|며|지만|는데|니|니까|자마자|다가|면서))(?:서|선)?(?:는|은|도|만|야|라도|마저|조차)*(?=\s|[,，:;.…⋯]|$)/g;
  for (const match of clause.matchAll(pattern)) {
    const word = clause.slice(0, match.index + match[1].length);
    if (/(?:면|고|서)$/.test(word) && !nounConnective.test(word)) continue;
    return true;
  }
  return false;
}

const ellipsis = /(?:\.{2,}|\.\s+\.|[…⋯])/;
const sentenceBoundary = /(?<=[.!?])\s+(?=\S)|(?<=[。！？])\s*(?=[^。！？\s])/;

const trailingSuffix = String.raw`(?:에서|에선|에야|에|엔|로서|로써|로|론|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|처럼|같이|만|는|은|도|일지라도|이라도|이라야|라도|라야|이나|나|다가|서)*`;
const trailingSi = String.raw`시(?:(?:에서|에선|에야|에|엔|부턴|부터|까진|까지|마다|마저|조차|밖에|뿐|만큼|대로|일지라도|이라도|이라야|라도|라야|이나|만|는|은)${trailingSuffix})?`;
const trailingCondition = new RegExp(
  String.raw`(?:(?:때|경우|후|뒤|다음|직후|이후|즉시|전|직전|이전|동안|채)${trailingSuffix}|${trailingSi}|[가-힣](?:부터|부턴)${trailingSuffix}|[가-힣]마다|[가-힣]보다)[.!?。！？]?$`,
);

const casualPresent =
  /(?:있어|없어|맞아|좋아|같아|남아|많아|적어|괜찮아|[가-힣0-9%]야|(?:가능|불가능|충분|부족|필요|불필요|동일|비슷|유사|안전|위험|분명|명확|정확|타당|중요|유용|유효|적절|곤란|애매|괜찮|확실|불확실|깔끔|간단|복잡)해)[.!。！]?$/;

const incompleteJapaneseClause =
  /(?:たら|れば|なら|場合(?:は|には)?|とき(?:は)?|てから)[。！？.!?、，]?$/u;
const incompleteChineseClause =
  /(?:的话|的时候)[。！？.!?，、]?$|^(?:如果|要是|假如|万一|一旦)[^，,。！？.!?]+[。！？.!?，、]?$/u;

function completeSentence(clause: string) {
  if (/[ぁ-ヿ]/u.test(clause)) {
    if (incompleteJapaneseClause.test(clause)) return false;
    return (
      /[.!?。！？]$/u.test(clause) ||
      /(?:完了|済み|です|ます|ました|ません|でした)$/u.test(clause)
    );
  }
  if (!/[가-힣]/.test(clause) && /\p{Script=Han}/u.test(clause)) {
    if (incompleteChineseClause.test(clause) || /場合$/u.test(clause)) return false;
    return /[.!?。！？]$/u.test(clause) || /(?:完了|済|完成|完毕|好了|结束)$/u.test(clause);
  }
  if (!/[가-힣]/.test(clause)) return /[.!?。！？]$/.test(clause);
  if (trailingCondition.test(clause)) return false;
  if (casualPresent.test(clause))
    return !/(?:면|해|어|아|여|돼|봐|줘|와|야)야[.!。！]?$/.test(clause);
  if (
    /(?:요|니다|시오|[가-힣]다|했음|됐음|있음|없음|맞음|않아|줘|봐|둬|[쳤꿨났왔갔봤했됐었았였]어)[.!?。！？]?$/.test(
      clause,
    )
  )
    return true;
  return (
    /(?:완료|마침)[.!?。！？]?$/.test(clause) &&
    !koreanCondition.test(clause) &&
    !hasOpenConnective(clause)
  );
}

function splitSentences(block: string) {
  return block.split(sentenceBoundary).flatMap((chunk) => {
    if (!chunk.includes("\n")) return [chunk];
    const lines = chunk.split(/\s*\n+\s*/).filter(Boolean);
    if (lines.length > 1 && lines.slice(0, -1).every(completeSentence)) {
      return lines;
    }
    return [chunk];
  });
}

const numberedChoiceList = /(?:^|\n)\s*(?:\d+[.)]|[A-C][.)]|[A-C]안|옵션\s*\d)\s/;
const hasCjkNamedChoiceList = (text: string) =>
  (
    text.match(
      /(?:^|[\n。！？.!?])\s*(?:[A-C1-3]案|(?:方案|选项)\s*[A-C1-3])(?=\s|[：:、.はがもをで])/gu,
    )?.length ?? 0
  ) >= 2;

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
  const sentences = splitSentences(paragraph);
  const sentence = sentences.at(-1)!;
  if (
    sentence.includes("\n") &&
    !/[가-힣]/.test(sentence) &&
    /[ぁ-ヿ\p{Script=Han}]/u.test(sentence)
  )
    return null;
  const list = /(?:^|\s)(?:[-*+•]|\d+[.)])\s/;
  const previous = (paragraphs.at(-2) ?? "")
    .replace(/\*\*/g, "")
    .trim()
    .replace(/(?:\s*\p{Extended_Pictographic}\uFE0F?)+$/u, "");
  const choice =
    /아니면|또는|혹은|거나|중(?:에서|에)?\s*(?:선택|골라|고르|고를|어느|어떤)|둘\s*중|または|もしくは|あるいは|それとも|どちらか|どっちか|还是|或者|或是|哪一个|哪一种|\b(?:or|either|choose|which)\b/iu;
  const previousList = list.test(previous);
  if (
    list.test(paragraph) ||
    /[?？]\s*\S/.test(paragraph) ||
    /(?:^|\n)\s*(?:[-*+•>#]|\d+[.)]\s)/.test(paragraph) ||
    /[?？:：]$/.test(previous) ||
    ellipsis.test(previous) ||
    ellipsis.test(paragraph) ||
    (!previousList &&
      !splitSentences(previous).filter(Boolean).every(completeSentence)) ||
    !sentences.slice(0, -1).every(completeSentence) ||
    choice.test(paragraph) ||
    /중(?:에서|에)?\s*(?:선택|골라|고르|고를|어느|어떤)|둘\s*중|選んで|選択して|请选择|选一个|\b(?:choose|pick|select|which\s+one)\b/iu.test(
      previous,
    )
  )
    return null;
  const previousChoiceOptions =
    previousList ||
    numberedChoiceList.test(previous) ||
    hasCjkNamedChoiceList(previous) ||
    choice.test(previous);
  const line = sentence
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:if you(?:'d like| want)|when you're ready),?\s+/i, "");
  if (
    /어느|어떤|무슨|어떻게|뭘|무엇|언제|어디|누구|누가|(?:^|\s)몇\s|얼마|여부/.test(
      line,
    ) ||
    /\b(?:what|how|where|when|who|if|unless)\b/i.test(line) ||
    /(?:면|중)\s*\n/.test(sentence) ||
    (confirmation.test(line) && /면(?:\s|,)/.test(line)) ||
    (previousChoiceOptions && hasOptionReference(line))
  )
    return null;
  const last = line
    .replace(
      /^(?:next,?\s+)?(?:based on (?:this|the [a-z0-9 _-]+?),?\s+(?=shall|should|would|do|want|can))?/i,
      "",
    )
    .replace(
      /^(?:(?:괜찮으시면|원하시면|다음으로|이어서|우선|먼저|그러면|필요하시면|제가),?\s+){1,3}/,
      "",
    );
  const lang = resolveTargetLanguage(fixed, users, last);
  if (
    !lang ||
    lang !== detectLanguage(last) ||
    /\b(?:or|vs)\b|할까.*할까|[A-Z](?:와|과|\/)\s*[A-Z] 중|둘 중|중 어느|중 어떤|[?？].+|\n/i.test(
      last,
    )
  )
    return null;
  let result = "";
  if (lang === "ko") {
    const tone =
      [...users].reverse().map(detectKoreanPoliteness).find(Boolean) ??
      detectKoreanPoliteness(last);
    result = koreanDraft(last, tone === "casual") ?? "";
    if (
      previousChoiceOptions &&
      result &&
      !/\S(?:[을를에로]|만|도)\s+\S/.test(result)
    )
      return null;
  } else if (lang === "en") {
    const m = last.match(
      /^(?:shall I|should I|(?:would you like|do you want|want) me to|can I) (.+)\?$/i,
    );
    if (
      !m ||
      /!(?=\s|$)|\.(?=\s|$)/.test(m[1]) ||
      !/^\S+\s+\S/.test(m[1]) ||
      /^(?:do\s+(?:that|this|it)|proceed|continue|go\s+ahead|keep\s+going)$/i.test(
        m[1].trim(),
      )
    )
      return null;
    result = "Please " + m[1] + ".";
    if (
      previousChoiceOptions &&
      /^Please\s+[a-z]+\s+(?:it|this|that|the\s+changes?)\.$/i.test(result)
    )
      return null;
  } else if (lang === "ja") {
    const tone =
      [...users].reverse().map(detectJapanesePoliteness).find(Boolean) ??
      detectJapanesePoliteness(last);
    result = japaneseDraft(last, tone === "casual") ?? "";
    if (
      previousChoiceOptions &&
      result &&
      !/\S(?:[をにでへもは]|から|まで|だけ)\S/u.test(result)
    )
      return null;
  } else if (lang === "zh-CN") {
    result = chineseDraft(last) ?? "";
    if (
      previousChoiceOptions &&
      /^请(?:修改|更改|更新|应用|采用|实施|执行)(?:更改|修改|改动|变更)?。$/u.test(
        result,
      )
    )
      return null;
  }
  return validSuggestion(result) &&
    !approvesRiskyAction(result, answer, "verbatim")
    ? result
    : null;
}
