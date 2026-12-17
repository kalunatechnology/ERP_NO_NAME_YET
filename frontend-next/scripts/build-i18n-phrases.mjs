#!/usr/bin/env node
/**
 * Menggabungkan hasil terjemahan (scripts/i18n-chunks/out-*.json) menjadi kamus frasa runtime
 * `lib/i18n/phrases.generated.ts`.
 *
 * Setiap entri memetakan teks (sumber, versi ID, maupun versi EN) ke pasangan murni [id, en],
 * sehingga teks campuran apa pun di antarmuka dapat dirender 100% dalam bahasa aktif.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const chunkDir = path.join(root, "scripts", "i18n-chunks");
const overridesPath = path.join(root, "lib", "i18n", "phrases.overrides.json");
const outPath = path.join(root, "lib", "i18n", "phrases.generated.ts");

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

const pairs = [];
const files = fs.existsSync(chunkDir)
  ? fs.readdirSync(chunkDir).filter((f) => /^out-\d+\.json$/.test(f)).sort()
  : [];

let missingChunks = 0;
for (let i = 1; i <= 25; i += 1) {
  if (!files.includes(`out-${String(i).padStart(2, "0")}.json`)) missingChunks += 1;
}

for (const file of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(chunkDir, file), "utf8"));
  for (const row of rows) {
    if (!row || typeof row.s !== "string") continue;
    pairs.push({ s: norm(row.s), id: norm(row.id || row.s), en: norm(row.en || row.s) });
  }
}

// Override manual (prioritas tertinggi) untuk istilah inti navigasi dan koreksi kurasi.
if (fs.existsSync(overridesPath)) {
  const overrides = JSON.parse(fs.readFileSync(overridesPath, "utf8"));
  for (const [s, value] of Object.entries(overrides)) {
    pairs.push({ s: norm(s), id: norm(value.id), en: norm(value.en), override: true });
  }
}

const map = new Map();
const setKey = (key, value, force) => {
  if (!key) return;
  if (force || !map.has(key)) map.set(key, value);
};

// Tahap 1: kunci sumber asli (override menimpa).
for (const p of pairs) setKey(p.s, [p.id, p.en], Boolean(p.override));
// Tahap 2: kunci versi ID dan EN agar teks yang sudah diterjemahkan tetap dapat dibalik.
for (const p of pairs) {
  setKey(p.id, [p.id, p.en], Boolean(p.override));
  setKey(p.en, [p.id, p.en], Boolean(p.override));
}

// Buang entri identitas murni (id === en === key) untuk menghemat ukuran bundle.
const entries = [...map.entries()].filter(([key, [id, en]]) => !(id === key && en === key));
entries.sort((a, b) => a[0].localeCompare(b[0]));

const body = entries.map(([k, [id, en]]) => `  ${JSON.stringify(k)}: [${JSON.stringify(id)}, ${JSON.stringify(en)}],`).join("\n");
const content = `/* eslint-disable */
// FILE OTOMATIS — jangan diedit manual. Hasilkan ulang dengan: node scripts/build-i18n-phrases.mjs
// Koreksi istilah dilakukan di lib/i18n/phrases.overrides.json
export const PHRASES: Record<string, readonly [id: string, en: string]> = {
${body}
};
`;

fs.writeFileSync(outPath, content);
console.log(`Kamus frasa dibuat: ${entries.length} entri dari ${files.length} potongan${missingChunks ? ` (PERINGATAN: ${missingChunks} potongan belum tersedia)` : ""}.`);
