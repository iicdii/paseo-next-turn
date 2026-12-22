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

export function detectKoreanPoliteness(s: string): "formal" | "casual" | null {
  const end = prose(s)
    .replace(/`[^`]*`/g, "")
    .replace(/(?:\s*\p{Extended_Pictographic}\uFE0F?)+/gu, "")
    .replace(/[.!?;,~ㅋㅎ\s]+$/u, "");
  if (!end) return null;
  if (/(?:요|니다|니까|시오|십니다|드립니다|세요|까요|군요)$/.test(end))
    return "formal";
  if (
    /(?:줘|해|자|라|까|봐|둬|어|아|여|워|지|게|네|군|냐|니|야|래|잖아|거든|는데|던데|건데|[했됐었았였갔왔봤줬뒀났쳤꿨졌렸겼셨]음|(?:있|없|맞|같|싫|좋|많|적|높|낮|길|짧|깊|넓)음|(?:거|것|듯|셈|터|편|중|전|후|뿐|때문|마찬가지|정상|비정상|불가|가능|동일)임|[가-힣]함|(?:안|잘|[가-힣])됨|아님|모름|앎|봄|줌|둠|씀|(?:^|\s)(?:ㄱㄱ|ㅇㅇ|ㅇㅋ))$/.test(
      end,
    )
  )
    return "casual";
  return null;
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

export const koreanCondition =
  /[가-힣](?:으면|면)(?<!(?:^|\s)(?:화면|측면|표면|장면|단면|전면|후면|양면|서면|도면|대면|내면|외면|평면|계면|정면|배면))(?:\s|,)|할\s*경우|경우에만|때만|때마다/;

export const hasOptionReference = (s: string) =>
  /(?:^|\s)(?:(?:이|그|해당)\s*(?:방법|방식|방향|안|옵션|선택지)|이대로|그대로)(?=[으로을를이가은는도만\s,.!?]|$)|\b(?:(?:this|that)\s+(?:way|option|approach)|it)\b/i.test(
    s,
  );

export const sensitive = (s: string) =>
  /BEGIN [\w ]*PRIVATE KEY|\b(?:sk-|ghp_|github_pat_)[\w-]{6,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}|\bBearer\s+\S+|:\/\/[^/\s]+:[^/\s]+@|\b[\w.-]{0,120}(?:key|secret|token|password|passwd|credential|pwd|authorization)["']?\s*[:=]\s*\S/i.test(
    s,
  );

// Block only catastrophic destructive shell payloads in editable drafts.
// Normal engineering actions (delete config lines, commit/push, restart,
// run tests, inspect paths/flags/URLs) remain user-editable composer text.
export const catastrophicCommand = (s: string) =>
  /\brm\s+(?:--no-preserve-root\b|(?:-[a-zA-Z]*[rf][a-zA-Z]*\s+){1,4}(?:\/(?=[`"'.,;)\]}\s*]|$)|~(?=[\/`"'.,;)\]}\s*]|$)|\$HOME\b|\*(?=[`"'.,;)\]}\s]|$)))|\bmkfs(?:\.[\w-]+)?\b|\bdd\s+[^;\r\n]*\bof=\/dev\/(?:sd|nvme|vd|hd|xvd|disk|mmcblk|loop)|\bformat\s+[a-z]:(?=[`"'.,;)\]}\s\\\/]|$)|:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;|\b(?:curl|wget)\b[^|\r\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bRemove-Item\b[^\r\n]*-Recurse[^\r\n]*-Force[^\r\n]*\b[A-Za-z]:\\(?=[`"'.,;)\]}\s*]|$)/i.test(
    s,
  );

export function approvesRiskyAction(
  draft: string,
  _answer?: string,
  _provenance: "verbatim" | "generated" = "generated",
) {
  return catastrophicCommand(draft.normalize("NFKC"));
}

export const SUGGESTION_BUDGET = {
  minUnits: 6,
  maxUnits: 192,
  maxCodePoints: 160,
  maxUtf16: 280,
  softCjk: 60,
  softOther: 110,
} as const;

export const units = (text: string) =>
  Array.from(text).reduce((n, ch) => n + (cjk.test(ch) ? 2 : 1), 0);

const wrappedInOuterQuotes = (s: string) =>
  /^(?:"[\s\S]*"|'[\s\S]*'|“[\s\S]*”|‘[\s\S]*’|„[\s\S]*“|‚[\s\S]*’|「[\s\S]*」|『[\s\S]*』|«[\s\S]*»|‹[\s\S]*›|`[^`]+`)$/u.test(
    s,
  );

export function validSuggestion(text: string) {
  if (
    text.length > SUGGESTION_BUDGET.maxUtf16 ||
    /[\r\n\u2028\u2029\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)
  )
    return false;
  if (text !== text.trim()) return false;
  const s = text.normalize("NFKC").trim();
  const letters = Array.from(s).filter((c) => /\p{L}/u.test(c));
  const n = Array.from(text).length;
  if (!letters.length || n > SUGGESTION_BUDGET.maxCodePoints) return false;
  const weight = units(s);
  if (weight < SUGGESTION_BUDGET.minUnits || weight > SUGGESTION_BUDGET.maxUnits)
    return false;
  if (
    /```|~~~|^<\/?untrusted>$/i.test(s) ||
    wrappedInOuterQuotes(s) ||
    sensitive(s) ||
    catastrophicCommand(s)
  )
    return false;
  return true;
}

// Conservative wire check used exclusively to downgrade incompatible ready
// snapshots for un-reloaded clientVersion < 2 viewers.
export function legacyValidSuggestion(text: string) {
  if (!validSuggestion(text)) return false;
  const s = text.normalize("NFKC").trim();
  const letters = Array.from(s).filter((c) => /\p{L}/u.test(c));
  const n = Array.from(text).length;
  const mostlyCjk = letters.filter((c) => cjk.test(c)).length * 2 >= letters.length;
  if (mostlyCjk ? n < 6 || n > 80 : n < 12 || n > 140) return false;
  if (
    /[`;|&]|^(?:[\p{Pi}"'„‚「『«‹/<>$#])|(?:[\p{Pf}"'“”»›」』])$|:\/\/|www\.|(?:^|[\s(:=])(?:\/|~\/|--?\w)|[a-z]:[\\/]|\\\\/iu.test(
      s,
    )
  )
    return false;
  return true;
}
