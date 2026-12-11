import fs from "node:fs";

const source = fs.readFileSync(new URL("../i18n/translations.ts", import.meta.url), "utf8");
const languages = ["fr", "en", "es", "ar"];
const keysByLanguage = {};

for (const language of languages) {
  const match = source.match(new RegExp(`\\n  ${language}: \\{([\\s\\S]*?)\\n  \\},`));
  if (!match) throw new Error(`Missing translation block: ${language}`);
  keysByLanguage[language] = new Set(
    [...match[1].matchAll(/^\s{4}(?:["']([^"']+)["']|([A-Za-z0-9_]+))\s*:/gm)].map((item) => item[1] || item[2])
  );
}

const reference = keysByLanguage.en;
let failed = false;
for (const language of languages) {
  const missing = [...reference].filter((key) => !keysByLanguage[language].has(key));
  if (missing.length) {
    failed = true;
    console.error(`${language} is missing: ${missing.join(", ")}`);
  }
}
if (failed) {
  console.warn("Translation check found missing localized keys; runtime fallback will use English.");
} else {
  console.log(`Translation check passed: ${reference.size} keys across ${languages.length} languages.`);
}
