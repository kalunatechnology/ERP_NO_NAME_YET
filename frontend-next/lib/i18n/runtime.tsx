"use client";

import { useEffect } from "react";
import type { Locale } from "./config";

/**
 * Penerjemah antarmuka menyeluruh (seluruh halaman aplikasi).
 *
 * Setiap teks pada DOM (node teks + atribut placeholder/title/aria-label/alt) dicocokkan ke kamus frasa
 * `PHRASES` yang memetakan teks sumber (Indonesia, Inggris, maupun campuran) ke pasangan murni [id, en].
 * Teks sumber asli disimpan per node sehingga perpindahan ID <-> EN selalu dihitung ulang dari sumber,
 * tidak pernah menerjemahkan hasil terjemahan.
 *
 * Elemen bertanda `data-no-translate`, `code`, `pre`, `textarea`, `input` editable, dan `contenteditable`
 * tidak disentuh agar data milik pengguna tetap utuh.
 */

type PhraseMap = Record<string, readonly [string, string]>;

let phraseMap: PhraseMap | null = null;
let phraseLoad: Promise<PhraseMap> | null = null;

export function loadPhrases(): Promise<PhraseMap> {
  if (phraseMap) return Promise.resolve(phraseMap);
  if (!phraseLoad) {
    phraseLoad = import("./phrases.generated").then((mod) => {
      phraseMap = mod.PHRASES as PhraseMap;
      return phraseMap;
    });
  }
  return phraseLoad;
}

export function getLoadedPhrases(): PhraseMap | null {
  return phraseMap;
}

const EDGE_PATTERN = /^([\s!?:;.,•·–—\-|()[\]"'“”‘’*]*)([\s\S]*?)([\s!?:;.,•·–—\-|()[\]"'“”‘’*…]*)$/;

const GREETINGS: Array<[RegExp, string, string]> = [
  [/^Selamat pagi,?$/i, "Selamat pagi,", "Good morning,"],
  [/^Selamat siang,?$/i, "Selamat siang,", "Good afternoon,"],
  [/^Selamat sore,?$/i, "Selamat sore,", "Good afternoon,"],
  [/^Selamat malam,?$/i, "Selamat malam,", "Good evening,"],
  [/^Good morning,?$/i, "Selamat pagi,", "Good morning,"],
  [/^Good afternoon,?$/i, "Selamat siang,", "Good afternoon,"],
  [/^Good evening,?$/i, "Selamat malam,", "Good evening,"],
];

const NUMERIC_TEMPLATES: Array<{ id: RegExp; en: RegExp; toId: (n: string) => string; toEn: (n: string) => string }> = [
  { id: /^(\d+) proyek aktif$/i, en: /^(\d+) active projects?$/i, toId: (n) => `${n} proyek aktif`, toEn: (n) => `${n} active projects` },
  { id: /^(\d+) tiket$/i, en: /^(\d+) tickets?$/i, toId: (n) => `${n} tiket`, toEn: (n) => `${n} tickets` },
  { id: /^(\d+) item$/i, en: /^(\d+) items?$/i, toId: (n) => `${n} item`, toEn: (n) => `${n} items` },
  { id: /^(\d+) pengguna$/i, en: /^(\d+) users?$/i, toId: (n) => `${n} pengguna`, toEn: (n) => `${n} users` },
  { id: /^(\d+) tugas$/i, en: /^(\d+) tasks?$/i, toId: (n) => `${n} tugas`, toEn: (n) => `${n} tasks` },
  { id: /^(\d+) perlu dilengkapi$/i, en: /^(\d+) need completion$/i, toId: (n) => `${n} perlu dilengkapi`, toEn: (n) => `${n} need completion` },
  { id: /^Minggu (\d+)$/i, en: /^Week (\d+)$/i, toId: (n) => `Minggu ${n}`, toEn: (n) => `Week ${n}` },
  { id: /^(\d+) hari$/i, en: /^(\d+) days?$/i, toId: (n) => `${n} hari`, toEn: (n) => `${n} days` },
  { id: /^(\d+) jam$/i, en: /^(\d+) hours?$/i, toId: (n) => `${n} jam`, toEn: (n) => `${n} hours` },
];

function lookup(core: string, locale: Locale, map: PhraseMap | null): string | null {
  if (!map) return null;
  const hit = map[core];
  if (hit) return locale === "en" ? hit[1] : hit[0];
  return null;
}

export function translateText(text: string, locale: Locale, map: PhraseMap | null = phraseMap): string {
  if (!text || !text.trim()) return text;
  const leading = text.match(/^\s*/)?.[0] ?? "";
  const trailing = text.match(/\s*$/)?.[0] ?? "";
  const core = text.trim().replace(/\s+/g, " ");

  const direct = lookup(core, locale, map);
  if (direct !== null) return `${leading}${direct}${trailing}`;

  for (const [pattern, idText, enText] of GREETINGS) {
    if (pattern.test(core)) return `${leading}${locale === "en" ? enText : idText}${trailing}`;
  }

  for (const tpl of NUMERIC_TEMPLATES) {
    const m = core.match(tpl.id) ?? core.match(tpl.en);
    if (m) return `${leading}${locale === "en" ? tpl.toEn(m[1]) : tpl.toId(m[1])}${trailing}`;
  }

  // Coba lagi tanpa tanda baca/simbol di tepi (mis. "! Lihat ... hari ini." atau "Status:").
  const edge = core.match(EDGE_PATTERN);
  if (edge && edge[2] && (edge[1] || edge[3])) {
    const inner = lookup(edge[2], locale, map);
    if (inner !== null) return `${leading}${edge[1]}${inner}${edge[3]}${trailing}`;
  }

  return text;
}

const TRANSLATABLE_ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;
const EXCLUDED_SELECTOR =
  "[data-no-translate], script, style, code, pre, textarea, noscript, svg title, [contenteditable='true'], [contenteditable='']";

export function DocumentLanguageRuntime({ locale }: { locale: Locale }) {
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;

    let disposed = false;
    let observer: MutationObserver | null = null;
    const textState = new WeakMap<Text, { source: string; rendered: string }>();
    const attrState = new WeakMap<Element, Map<string, { source: string; rendered: string }>>();

    const isExcluded = (el: Element | null) => Boolean(el?.closest(EXCLUDED_SELECTOR));

    const translateNode = (node: Text, map: PhraseMap) => {
      if (isExcluded(node.parentElement)) return;
      const current = node.nodeValue ?? "";
      const previous = textState.get(node);
      const source = previous && current === previous.rendered ? previous.source : current;
      const rendered = translateText(source, locale, map);
      textState.set(node, { source, rendered });
      if (current !== rendered) node.nodeValue = rendered;
    };

    const translateAttributes = (el: Element, map: PhraseMap) => {
      if (isExcluded(el)) return;
      const state = attrState.get(el) ?? new Map<string, { source: string; rendered: string }>();
      for (const attr of TRANSLATABLE_ATTRIBUTES) {
        const current = el.getAttribute(attr);
        if (!current) continue;
        const previous = state.get(attr);
        const source = previous && current === previous.rendered ? previous.source : current;
        const rendered = translateText(source, locale, map);
        state.set(attr, { source, rendered });
        if (current !== rendered) el.setAttribute(attr, rendered);
      }
      attrState.set(el, state);
    };

    const translateTree = (rootNode: Node, map: PhraseMap) => {
      if (rootNode.nodeType === Node.TEXT_NODE) {
        translateNode(rootNode as Text, map);
        return;
      }
      if (rootNode.nodeType !== Node.ELEMENT_NODE && rootNode.nodeType !== Node.DOCUMENT_NODE) return;
      if (rootNode instanceof Element) {
        if (isExcluded(rootNode)) return;
        translateAttributes(rootNode, map);
      }
      const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if (node.nodeType === Node.TEXT_NODE) translateNode(node as Text, map);
        else translateAttributes(node as Element, map);
        node = walker.nextNode();
      }
    };

    void loadPhrases().then((map) => {
      if (disposed) return;
      translateTree(document.body, map);
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (mutation.type === "characterData") translateNode(mutation.target as Text, map);
          else if (mutation.type === "attributes") translateAttributes(mutation.target as Element, map);
          mutation.addedNodes.forEach((added) => translateTree(added, map));
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...TRANSLATABLE_ATTRIBUTES],
      });
    });

    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, [locale]);

  return null;
}
