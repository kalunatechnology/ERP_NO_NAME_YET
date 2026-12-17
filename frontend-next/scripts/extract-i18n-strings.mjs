#!/usr/bin/env node
/**
 * Mengekstrak seluruh teks UI (JSX text, atribut aksesibilitas, dan properti label/title/description)
 * dari frontend-next agar kamus frasa dual-bahasa dapat dilengkapi tanpa ada yang terlewat.
 * Output: scripts/.i18n-extract.json  -> [{ text, files: [...] }]
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const targets = ["app", "components", "lib/access", "lib/governance", "hooks", "contexts"];
const skipDirs = new Set(["node_modules", ".next", "i18n"]);
const skipFiles = [/privacy-policy/, /cookie-policy/, /terms[\\/]page/, /dictionaries\.ts$/];
const UI_PROPS = new Set([
  "label", "title", "description", "subtitle", "placeholder", "helper", "helperText", "hint",
  "emptyText", "emptyMessage", "tooltip", "caption", "heading", "badge", "cta", "message", "text",
]);
const UI_ATTRS = new Set(["placeholder", "title", "aria-label", "alt", "label"]);

const results = new Map();

function add(raw, file) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || text.length < 2) return;
  if (!/[A-Za-z]/.test(text)) return;
  if (/^[a-z0-9_.\-/:]+$/.test(text)) return; // kemungkinan key/route/kelas
  if (/^(https?:|\/|#|@|var\(|rgb|\d)/.test(text)) return;
  if (/[{}<>]|=>|className|\bimport\b/.test(text)) return;
  if (/^[A-Z0-9_]+$/.test(text) && text.length > 3 && text.includes("_")) return; // enum
  const entry = results.get(text) ?? new Set();
  entry.add(path.relative(root, file).replace(/\\/g, "/"));
  results.set(text, entry);
}

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(tsx|ts)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
      if (skipFiles.some((re) => re.test(full))) continue;
      scan(full);
    }
  }
}

function scan(file) {
  const source = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

  const visit = (node) => {
    if (ts.isJsxText(node)) {
      add(node.text, file);
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (UI_ATTRS.has(name)) {
        if (ts.isStringLiteral(node.initializer)) add(node.initializer.text, file);
        else if (ts.isJsxExpression(node.initializer) && node.initializer.expression &&
          (ts.isStringLiteral(node.initializer.expression) || ts.isNoSubstitutionTemplateLiteral(node.initializer.expression))) {
          add(node.initializer.expression.text, file);
        }
      }
    } else if (ts.isJsxExpression(node) && node.expression &&
      (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression)) &&
      node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      add(node.expression.text, file);
    } else if (ts.isPropertyAssignment(node) &&
      (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      const key = node.name.getText(sf).replace(/['"]/g, "");
      if (UI_PROPS.has(key)) add(node.initializer.text, file);
    } else if (ts.isConditionalExpression(node)) {
      for (const branch of [node.whenTrue, node.whenFalse]) {
        if ((ts.isStringLiteral(branch) || ts.isNoSubstitutionTemplateLiteral(branch)) &&
          node.parent && (ts.isJsxExpression(node.parent))) {
          add(branch.text, file);
        }
      }
    } else if (ts.isCallExpression(node) && node.arguments.length) {
      const callee = node.expression.getText(sf);
      if (/^(toast(\.\w+)?|t)$/.test(callee)) {
        const first = node.arguments[0];
        if (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) add(first.text, file);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

for (const target of targets) walk(path.join(root, target));

const output = [...results.entries()]
  .map(([text, files]) => ({ text, files: [...files].sort() }))
  .sort((a, b) => a.text.localeCompare(b.text));

fs.writeFileSync(path.join(root, "scripts", ".i18n-extract.json"), JSON.stringify(output, null, 2));
const fileCount = new Set(output.flatMap((o) => o.files)).size;
console.log(`Ekstraksi selesai: ${output.length} teks unik dari ${fileCount} file.`);
