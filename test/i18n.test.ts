import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { messages, diagnosticLine } from "../client/i18n.ts";
import { resources } from "../client/i18n-resources.ts";
import { locales, DiagnosticReason } from "../shared/contracts.ts";
test("SDK resources match the manifest and have complete translations", () => {
  const m = JSON.parse(readFileSync("paseo-plugin.json", "utf8"));
  assert.deepEqual(Object.keys(m.translations).sort(), locales.slice(1).sort());
  for (const locale of locales) {
    const entry = messages.resources[locale];
    assert.deepEqual(Object.keys(entry).sort(), Object.keys(messages.resources.en).sort());
    assert.ok(Object.values(entry).every((value) => typeof value === "string" && value.trim()));
    const meta = locale === "en" ? m : m.translations[locale];
    assert.equal(entry.name, meta.name);
    assert.ok(meta.description);
  }
});

test("all nine locales explain automatic suggestions, free extraction and token usage", () => {
  const keys = [
    "name",
    "accept",
    "dismiss",
    "request",
    "enabled",
    "version",
    "language",
    "languageHint",
    "auto",
    "autoMode",
    "onSwitch",
    "onSwitchHint",
    "tab",
    "tabHint",
    "mode",
    "modeHint",
    "local",
    "off",
    "bridge",
    "bridgeHint",
    "helper",
    "policy",
    "localOnlyTitle",
    "localOnlyHint",
    "skips",
    "skipsEmpty",
    "tier_1", "tier_2", "tier_3",
    ...DiagnosticReason.options.map((reason) => "skip_" + reason),
    "unavailable",
  ].sort();
  const terms = {
    en: ["default", "automatic", "free", "token", "organization", "plugin"],
    ko: ["기본", "자동", "무료", "토큰", "조직", "플러그인"],
    ja: ["初期設定", "自動", "無料", "トークン", "組織", "プラグイン"],
    "zh-CN": ["默认", "自动", "免费", "令牌", "组织", "插件"],
    es: ["predeterminada", "automático", "gratuita", "token", "organización", "complementos"],
    fr: ["par défaut", "automatique", "gratuite", "jeton", "organisation", "extensions"],
    "pt-BR": ["padrão", "automático", "gratuita", "token", "organização", "plugins"],
    ru: ["по умолчанию", "автоматический", "бесплатное", "токен", "организации", "плагинов"],
    ar: ["افتراضي", "التلقائي", "مجان", "رموز", "المؤسسة", "الإضافات"],
  };
  assert.equal(locales.length, 9);
  for (const locale of locales) {
    const entry = resources[locale];
    assert.deepEqual(Object.keys(entry).sort(), keys);
    assert.doesNotMatch(Object.values(entry).join(""), /\u2014/);
    assert.match(entry.tabHint, /Tab/);
    assert.doesNotMatch(
      entry.version + entry.tabHint,
      /\bEsc(?:ape)?\b|カード|카드|卡片|\bcard\b|tarjeta|carte|cartão|карточк|بطاقة/i,
    );
    const typing = {
      en: /start typing/,
      ko: /직접 입력/,
      ja: /自分で入力/,
      "zh-CN": /自行输入/,
      es: /empiezas a escribir/,
      fr: /commencez à écrire/,
      "pt-BR": /começa a digitar/,
      ru: /начнёте печатать/,
      ar: /بدء الكتابة/,
    };
    assert.match(entry.tabHint, typing[locale]);
    assert.doesNotMatch(entry.onSwitchHint, /[3３٣]/);
    assert.notEqual(entry.auto, entry.autoMode);
    const [initial, automatic, free, token, org, plugins] = terms[locale];
    for (const term of [initial, automatic, free])
      assert.ok(entry.version.toLowerCase().includes(term), locale + " " + term);
    assert.doesNotMatch(entry.version, /Tab/i);
    for (const hint of [entry.modeHint, entry.bridgeHint, entry.localOnlyHint])
      assert.ok(hint.toLowerCase().includes(token), locale + " " + hint);
    for (const term of [token, org, plugins])
      assert.ok(entry.policy.toLowerCase().includes(term), locale + " " + term);
  }
});

test("every skip reason renders as a localized label with optional details", () => {
  for (const locale of locales) {
    const strings = resources[locale];
    const labels = new Set<string>();
    for (const reason of DiagnosticReason.options) {
      const label = strings[`skip_${reason}`];
      assert.ok(label && String(label) !== reason);
      assert.doesNotMatch(label, /[\u2013\u2014]/);
      labels.add(label);
      const line = diagnosticLine(
        { at: 0, provider: "codex", reason, tier: 1, latencyMs: 0 },
        (key) => strings[key],
      );
      assert.deepEqual(line.split(" · ").slice(1), ["codex", label, strings.tier_1, "0 ms"]);
      const legacy = diagnosticLine({ at: 0, reason }, (key) => strings[key]);
      assert.deepEqual(legacy.split(" · ").slice(1), [label]);
    }
    assert.equal(labels.size, DiagnosticReason.options.length);
  }
});

test("all diagnostic stages are localized and unknown reasons fall back safely", () => {
  for (const locale of locales) {
    const strings = resources[locale];
    for (const tier of [1, 2, 3] as const) {
      const line = diagnosticLine({ at: 0, reason: "future" as DiagnosticReason, tier }, key => strings[key]);
      assert.deepEqual(line.split(" · ").slice(1), [strings.skip_unavailable, strings[`tier_${tier}`]]);
      assert.doesNotMatch(line, /Tier|[\u2013\u2014]/);
    }
  }
});
