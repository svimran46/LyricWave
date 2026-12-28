/**
 * LyricWave lyric translation: the meaning of each line in the reader's language.
 * (translate.js is the other feature: it only spells non-Latin lyrics in Latin letters.)
 *
 *  1. The browser's own Translator, when it has one (Chrome desktop): on the device, no limit.
 *  2. MyMemory (api.mymemory.translated.net): free and keyless, with a daily limit per person.
 *
 * Only runs after the user turns Translate on. Results are cached in LyricWaveDB for 30 days.
 */

import { openAppDB, LYRICS_STORE } from './db.js';
import { isUntranslatable, uniqueLines, linesOf, translationCacheKey } from './translate.js';

const API_URL = 'https://api.mymemory.translated.net/get';
const MAX_BATCH_BYTES = 480; // the service takes up to 500 bytes per request
const CACHE_MS = 30 * 24 * 60 * 60 * 1000;

export const TRANSLATION_LANGUAGES = [
  ['en', 'English'], ['ar', 'العربية'], ['bn', 'বাংলা'], ['de', 'Deutsch'], ['es', 'Español'],
  ['fr', 'Français'], ['hi', 'हिन्दी'], ['id', 'Bahasa Indonesia'], ['it', 'Italiano'],
  ['ja', '日本語'], ['ko', '한국어'], ['ms', 'Bahasa Melayu'], ['nl', 'Nederlands'], ['pl', 'Polski'],
  ['pt', 'Português'], ['ru', 'Русский'], ['th', 'ไทย'], ['tr', 'Türkçe'], ['uk', 'Українська'],
  ['ur', 'اردو'], ['vi', 'Tiếng Việt'], ['zh', '中文']
];

export class TranslationError extends Error {
  /** @param {'limit'|'network'|'unavailable'} code */
  constructor(code, message) {
    super(message);
    this.name = 'TranslationError';
    this.code = code;
  }
}

/** The reader's language when it's on the list, else English. */
export function defaultTranslationLang(languages = typeof navigator !== 'undefined' ? navigator.languages : []) {
  for (const l of languages || []) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (TRANSLATION_LANGUAGES.some(([c]) => c === code)) return code;
  }
  return 'en';
}

const bare = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
/** Same line apart from case and punctuation: nothing worth showing as a translation. */
export const sameWords = (a, b) => bare(a) === bare(b);

const bytes = (s) => new TextEncoder().encode(s).length;

/** Groups lines so each group, joined by line breaks, fits one request. */
export function batchLines(lines, maxBytes = MAX_BATCH_BYTES) {
  const batches = [];
  let current = [];
  let size = 0;
  for (const line of lines) {
    let text = line;
    while (bytes(text) > maxBytes) text = text.slice(0, Math.floor(text.length * 0.8));
    const add = bytes(text) + 1;
    if (current.length && size + add > maxBytes) { batches.push(current); current = []; size = 0; }
    current.push(text);
    size += add;
  }
  if (current.length) batches.push(current);
  return batches;
}

const SCRIPT_LANGS = [
  [/[\u3040-\u30ff]/, 'ja'], [/[\uac00-\ud7af]/, 'ko'], [/[\u4e00-\u9fff]/, 'zh'], [/[\u0980-\u09ff]/, 'bn'],
  [/[\u0900-\u097f]/, 'hi'], [/[\u0e00-\u0e7f]/, 'th'], [/[\u0600-\u06ff]/, 'ar'], [/[іїєґ]/i, 'uk'], [/[\u0400-\u04ff]/, 'ru']
];

async function onDevice(lines, target, signal) {
  const T = globalThis.Translator;
  const D = globalThis.LanguageDetector;
  if (!T?.create || !D?.create) return null;
  try {
    // Only use models that are ready: a first download can take minutes with nothing on screen
    if ((await D.availability()) !== 'available') return null;
    const detector = await D.create({ signal });
    const [best] = await detector.detect(lines.slice(0, 20).join('\n'));
    const source = String(best?.detectedLanguage || '').slice(0, 2);
    if (!source || source === 'un') return null;
    if (source === target) return { source, map: new Map() };
    if ((await T.availability({ sourceLanguage: source, targetLanguage: target })) !== 'available') return null;
    const translator = await T.create({ sourceLanguage: source, targetLanguage: target, signal });
    const map = new Map();
    for (const line of lines) map.set(line, await translator.translate(line));
    return { source, map };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return null;
  }
}

async function requestBatch(batch, source, target, signal) {
  const params = new URLSearchParams({ q: batch.join('\n'), langpair: `${source}|${target}` });
  let data;
  try {
    const res = await fetch(`${API_URL}?${params}`, { signal });
    if (res.status === 429) throw new TranslationError('limit', 'Daily translation limit reached.');
    data = await res.json();
  } catch (err) {
    if (err?.name === 'AbortError' || err instanceof TranslationError) throw err;
    throw new TranslationError('network', 'The translation service could not be reached.');
  }
  const text = String(data?.responseData?.translatedText || '');
  if (data?.quotaFinished || Number(data?.responseStatus) === 429 || /MYMEMORY WARNING|USED ALL AVAILABLE/i.test(text)) {
    throw new TranslationError('limit', 'Daily translation limit reached.');
  }
  if (Number(data?.responseStatus) !== 200 || !text) return { lines: null, source: String(data?.responseData?.detectedLanguage || '') };
  const out = text.split(/\r?\n/).map((l) => l.trim());
  return { lines: out.length === batch.length ? out : null, source: String(data?.responseData?.detectedLanguage || '') };
}

async function online(lines, target, signal) {
  const joined = lines.join(' ');
  let source = SCRIPT_LANGS.find(([re]) => re.test(joined))?.[1] || 'Autodetect';
  if (source === target) return { source, map: new Map() };
  const map = new Map();
  let answered = false;
  for (const batch of batchLines(lines)) {
    let res = await requestBatch(batch, source, target, signal);
    if (source === 'Autodetect' && res.source) {
      const found = res.source.slice(0, 2).toLowerCase();
      if (found === target) return { source: found, map: new Map() };
      source = found; // keep one source language for the whole song
      // Detection alone sometimes comes back without text: ask again now that the language is known
      if (!res.lines) res = await requestBatch(batch, source, target, signal);
    }
    if (!res.lines) continue; // the line breaks didn't survive: leave these lines untranslated
    answered = true;
    batch.forEach((line, i) => map.set(line, res.lines[i]));
  }
  if (!answered) throw new TranslationError('unavailable', 'No translation for this song.');
  return { source, map };
}

async function cacheGet(key) {
  const db = await openAppDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(LYRICS_STORE, 'readonly').objectStore(LYRICS_STORE).get(key);
      req.onsuccess = () => {
        const row = req.result;
        resolve(row && Date.now() - row.cachedAt < CACHE_MS && Array.isArray(row.data) ? row.data : null);
      };
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function cachePut(key, data) {
  const db = await openAppDB();
  if (!db) return;
  try { db.transaction(LYRICS_STORE, 'readwrite').objectStore(LYRICS_STORE).put({ key, data, cachedAt: Date.now() }); } catch {}
}

/**
 * One translated string per lyric line ('' where there is nothing to show).
 * All '' means the song is already in the target language. Throws TranslationError or AbortError.
 */
export async function translateMeaning(lyrics, target, { signal } = {}) {
  const lines = linesOf(lyrics);
  const unique = uniqueLines(lines);
  if (!unique.length) return lines.map(() => '');
  const key = `meaning:${translationCacheKey(lyrics, target)}`;
  const cached = await cacheGet(key);
  if (cached && cached.length === lines.length) return cached;

  const { map } = (await onDevice(unique, target, signal)) || (await online(unique, target, signal));
  const out = lines.map((line) => {
    const text = String(line || '').trim();
    if (!text || isUntranslatable(text)) return '';
    const t = String(map.get(text) || '').trim();
    return sameWords(t, text) ? '' : t;
  });
  // A part-finished answer is shown but not kept, so the next visit tries the rest again
  if (map.size === 0 || map.size === unique.length) cachePut(key, out);
  return out;
}
