#!/usr/bin/env node
/**
 * Validator otomatis kamus dual-bahasa (ID <-> EN) untuk frontend-next.
 * Memastikan:
 * 1. Seluruh key antara kamus `id` dan `en` 100% simetris (tidak ada key hilang/ekstra).
 * 2. Tidak ada nilai terjemahan yang kosong.
 * 3. Tidak ada kata/istilah bahasa Inggris yang bocor di kamus Indonesia, atau sebaliknya.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const dictPath = path.resolve(process.cwd(), "lib/i18n/dictionaries.ts");
const sourceText = fs.readFileSync(dictPath, "utf8");
const sourceFile = ts.createSourceFile(dictPath, sourceText, ts.ScriptTarget.Latest, true);

function extractObjectMap(node, prefix = "", out = new Map()) {
  if (!ts.isObjectLiteralExpression(node)) return out;
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = prop.name.getText(sourceFile).replace(/^['"]|['"]$/g, "");
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (ts.isObjectLiteralExpression(prop.initializer)) {
      extractObjectMap(prop.initializer, fullKey, out);
    } else if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
      out.set(fullKey, prop.initializer.text);
    }
  }
  return out;
}

let idMap = null;
let enMap = null;

function visit(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    if (node.name.text === "idDictionary") {
      idMap = extractObjectMap(node.initializer);
    } else if (node.name.text === "enDictionary") {
      enMap = extractObjectMap(node.initializer);
    }
  }
  ts.forEachChild(node, visit);
}
visit(sourceFile);

if (!idMap || !enMap) {
  console.error("ERROR: idDictionary atau enDictionary tidak ditemukan di lib/i18n/dictionaries.ts");
  process.exit(1);
}

const errors = [];

for (const [key, val] of idMap.entries()) {
  if (!enMap.has(key)) {
    errors.push(`[MISSING IN EN] ${key}`);
  }
  if (!val.trim()) {
    errors.push(`[EMPTY IN ID] ${key}`);
  }
}

for (const [key, val] of enMap.entries()) {
  if (!idMap.has(key)) {
    errors.push(`[MISSING IN ID] ${key}`);
  }
  if (!val.trim()) {
    errors.push(`[EMPTY IN EN] ${key}`);
  }
}

// Deteksi kebocoran kata yang jelas-jelas bukan bahasa target
const forbiddenEnglishInId = [
  /\bDashboard\b/i,
  /\bLog Out\b/i,
  /\bPending Approval\b/i,
  /\bSave Draft\b/i,
  /\bRecently Opened\b/i,
  /\bPrivacy Policy\b/i,
  /\bCookie Policy\b/i,
  /\bTerms & Conditions\b/i,
];

const forbiddenIndonesianInEn = [
  /\bKebijakan Privasi\b/i,
  /\bSyarat & Ketentuan\b/i,
  /\bPerusahaan\b/i,
  /\bPengguna\b/i,
  /\bSimpan\b/i,
  /\bKembali ke\b/i,
  /\bBelum Siap\b/i,
];

for (const [key, val] of idMap.entries()) {
  for (const pattern of forbiddenEnglishInId) {
    if (pattern.test(val)) {
      errors.push(`[MIXED EN IN ID] ${key}: "${val}" cocok dengan ${pattern}`);
    }
  }
}

for (const [key, val] of enMap.entries()) {
  for (const pattern of forbiddenIndonesianInEn) {
    if (pattern.test(val)) {
      errors.push(`[MIXED ID IN EN] ${key}: "${val}" cocok dengan ${pattern}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Validasi i18n GAGAL (${errors.length} temuan):`);
  for (const err of errors) {
    console.error("  -", err);
  }
  process.exit(1);
}

console.log(`Validasi i18n LOLOS: ${idMap.size} key ID dan ${enMap.size} key EN 100% simetris dan bebas campur bahasa.`);
