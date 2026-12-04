import fs from 'node:fs';
import path from 'node:path';

export const BASE_DIR = process.cwd();
export const CHARS_DIR = path.join(BASE_DIR, 'chars');
export const DOCS_DIR = path.join(BASE_DIR, 'docs');
export const SCRIPTS_DIR = path.join(BASE_DIR, 'scripts');
export const DONE_DIR = path.join(SCRIPTS_DIR, 'done');
export const REC_DIR = path.join(BASE_DIR, 'recordings');
export const IMAGES_DIR = path.join(BASE_DIR, 'images');
export const BACKGROUNDS_DIR = path.join(BASE_DIR, 'backgrounds');
export const BGM_DIR = path.join(BASE_DIR, 'bgm');
export const FONTS_DIR = path.join(BASE_DIR, 'fonts');
export const TMP_DIR = path.join(BASE_DIR, 'tmp');

export const CONFIG_FILE = path.join(BASE_DIR, 'config.json');
export const DICT_FILE = path.join(BASE_DIR, 'dict.txt');
export const TOPICS_FILE = path.join(BASE_DIR, 'topics.md');
export const USED_TOPICS_FILE = path.join(BASE_DIR, 'used_topics.json');

export const ALLOWED_EMOJIS = new Set([
  '😄', '😆', '😊', '🤣', '😢', '😭', '😔', '😡', '😠', '😤',
  '😮', '😲', '😳', '☺️', '😉', '😒', '🤔', '😏'
]);

export const EMOTION_CANDIDATES = {
  smirk: ['smirk', 'ニヤリ', '得意', 'smile', '笑顔', 'normal', '通常'],
  smile: ['smile', '笑顔', '笑', 'happy', 'normal', '通常'],
  angry: ['angry', '怒り', '怒', 'mad', 'normal', '通常'],
  annoyed: ['annoyed', '呆れ', 'ジト目', 'jito', 'angry', 'normal', '通常'],
  think: ['think', '考え', '悩', 'hmm', 'normal', '通常'],
  surprised: ['surprised', 'blush', '驚き', '照れ', 'shock', 'normal', '通常'],
  sad: ['sad', '悲しみ', '悲', 'cry', '泣', 'normal', '通常'],
  normal: ['normal', '通常', 'default', 'base']
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function ensureWorkspaceDirs() {
  [
    CHARS_DIR, DOCS_DIR, SCRIPTS_DIR, DONE_DIR, REC_DIR,
    IMAGES_DIR, BACKGROUNDS_DIR, BGM_DIR, FONTS_DIR, TMP_DIR
  ].forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });

  if (!fs.existsSync(DICT_FILE)) {
    fs.writeFileSync(
      DICT_FILE,
      '# 読み替え辞書（1行に「元の文字=読ませたい文字」で記述）\n' +
      '# 台本エディタで [文字/ルビ] を使うと自動でここに追記されます。\n' +
      '高殻るい=こうかくるい\n',
      'utf8'
    );
  }
  if (!fs.existsSync(CONFIG_FILE)) {
    saveJson(CONFIG_FILE, getDefaultConfig());
  }
}

export function loadJson(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  return fallback;
}

export function saveJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

export function getDefaultChar(side = 'A') {
  if (side === 'A') {
    return {
      name: '高殻るい',
      file: '',
      prompt: '落ち着いて論理的、少しオタク気質で丁寧に説明する。',
      color: '#fb7185',
      imageDir: '',
      irodoriVoice: 'none',
      irodoriCaption: '落ち着いた知的な声',
      irodoriSeed: '',
      openjtalkVoice: 'mei_normal.htsvoice',
      openjtalkHalfTone: 3.0,
      openjtalkAlpha: 0.45,
      openjtalkGv: 0.50,
      voicevoxSpeaker: '3',
      speed: 0.95
    };
  }
  return {
    name: 'かにくん',
    file: '',
    prompt: '素直な聞き役。要点を分かりやすく聞き返したり感心したりする。',
    color: '#38bdf8',
    imageDir: '',
    irodoriVoice: 'none',
    irodoriCaption: '明るく親しみやすい声',
    irodoriSeed: '',
    openjtalkVoice: 'tohoku-f01-neutral.htsvoice',
    openjtalkHalfTone: 0.0,
    openjtalkAlpha: 0.50,
    openjtalkGv: 0.80,
    voicevoxSpeaker: '2',
    speed: 1.00
  };
}

export function getDefaultConfig() {
  return {
    version: 2,
    activePreset: 0,
    tts: {
      engine: 'openjtalk',
      openjtalkUrl: 'http://127.0.0.1:5050',
      irodoriUrl: 'http://127.0.0.1:8088',
      irodoriDir: '',
      voicevoxUrl: 'http://127.0.0.1:50021'
    },
    audio: {
      voicePercent: 100,
      bgmPercent: 100,
      bgmMode: 'random',
      bgmFile: ''
    },
    stage: {
      bgFile: '',
      scaleA: 100,
      scaleB: 100,
      shadow: true
    },
    llm: {
      provider: 'gemini',
      baseUrl: 'http://127.0.0.1:1234/v1',
      apiKey: '',
      model: 'gemini-4-hydrogen, gemini-3.8-flash, gemini-3.6-flash',
      useEmoji: true
    },
    presets: [
      {
        title: '高殻るい×かにくん（解説用）',
        mode: 'explain',
        relPosition: '解説役と相棒・聞き手',
        relMood: '友情・相棒（信頼し合う仲）',
        relNote: '専門用語は噛み砕いて、視聴者が分かりやすい掛け合いにする。',
        theme: '',
        docFile: '',
        charA: getDefaultChar('A'),
        charB: getDefaultChar('B')
      },
      {
        title: 'ペア2（雑談ラジオ用）',
        mode: 'radio',
        relPosition: 'お頭と相棒（主従・敬語あり）',
        relMood: '友情・相棒（信頼し合う仲）',
        relNote: '',
        theme: '',
        docFile: '',
        charA: { ...getDefaultChar('A'), name: 'キャラA', prompt: '' },
        charB: { ...getDefaultChar('B'), name: 'キャラB', prompt: '' }
      }
    ]
  };
}

export function loadConfig() {
  const def = getDefaultConfig();
  const saved = loadJson(CONFIG_FILE, null);
  if (!saved) return def;

  const mergeChar = (ch, side) => {
    const base = getDefaultChar(side);
    const merged = { ...base, ...(ch || {}) };
    if (!merged.irodoriVoice && ch?.voice) merged.irodoriVoice = ch.voice;
    if (!merged.irodoriCaption && ch?.caption) merged.irodoriCaption = ch.caption;
    if (!merged.irodoriSeed && ch?.seed !== undefined) merged.irodoriSeed = ch.seed;
    return merged;
  };

  const presets = Array.isArray(saved.presets) && saved.presets.length
    ? saved.presets.map((p) => ({
        title: p.title || '無題ペア',
        mode: p.mode || 'radio',
        relPosition: p.relPosition || '同級生・対等',
        relMood: p.relMood || '友情・相棒（信頼し合う仲）',
        relNote: p.relNote || '',
        theme: p.theme || '',
        docFile: p.docFile || '',
        topicSection: p.topicSection || '',
        charA: mergeChar(p.charA, 'A'),
        charB: mergeChar(p.charB, 'B')
      }))
    : def.presets;

  return {
    version: 2,
    activePreset: Math.max(0, Math.min(presets.length - 1, Number(saved.activePreset) || 0)),
    tts: { ...def.tts, ...(saved.tts || {}) },
    audio: {
      voicePercent: Number(saved.audio?.voicePercent) || 100,
      bgmPercent: saved.audio?.bgmPercent !== undefined ? Number(saved.audio.bgmPercent) : 100,
      bgmMode: saved.audio?.bgmMode || 'random',
      bgmFile: saved.audio?.bgmFile || ''
    },
    stage: {
      bgFile: saved.stage?.bgFile || '',
      scaleA: Math.max(30, Math.min(180, Number(saved.stage?.scaleA) || 100)),
      scaleB: Math.max(30, Math.min(180, Number(saved.stage?.scaleB) || 100)),
      shadow: saved.stage?.shadow !== false
    },
    llm: { ...def.llm, ...(saved.llm || {}) },
    presets
  };
}

export function saveConfig(cfg) {
  saveJson(CONFIG_FILE, cfg);
}

export function loadDictRules() {
  if (!fs.existsSync(DICT_FILE)) return [];
  const rules = [];
  for (const raw of fs.readFileSync(DICT_FILE, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const from = line.slice(0, idx);
    const to = line.slice(idx + 1);
    if (from) rules.push({ from, to });
  }
  return rules;
}

export function appendDictRules(pairs) {
  if (!Array.isArray(pairs) || !pairs.length) return [];
  const existing = loadDictRules();
  const existingMap = new Map(existing.map((r) => [r.from, r.to]));
  const added = [];

  for (const p of pairs) {
    const from = String(p?.from || '').trim();
    const to = String(p?.to || '').trim();
    if (!from || !to || from === to) continue;
    if (from.includes('=') || from.includes('\n') || to.includes('\n')) continue;
    if (existingMap.has(from)) continue;
    existingMap.set(from, to);
    added.push({ from, to });
  }

  if (added.length > 0) {
    let cur = fs.existsSync(DICT_FILE) ? fs.readFileSync(DICT_FILE, 'utf8') : '';
    if (cur && !cur.endsWith('\n')) cur += '\n';
    cur += added.map((a) => `${a.from}=${a.to}`).join('\n') + '\n';
    fs.writeFileSync(DICT_FILE, cur, 'utf8');
  }
  return added;
}

// [文字/ルビ] → 字幕「文字」、読み「ルビ」、辞書自動登録
// <文字/ルビ> → 字幕「文字（ルビ）」、読み「ルビ」、辞書自動登録
export function processRubyTags(rawText, autoAddDict = true) {
  const s = String(rawText || '');
  const extractedPairs = [];

  let display = s.replace(/\[([^[\]\/\r\n=]{1,40})\/([^[\]\/\r\n=]{1,60})\]/g, (_, w, r) => {
    const word = w.trim();
    const reading = r.trim();
    extractedPairs.push({ from: word, to: reading });
    return word;
  });
  display = display.replace(/<([^<>\/\r\n=]{1,40})\/([^<>\/\r\n=]{1,60})>/g, (_, w, r) => {
    const word = w.trim();
    const reading = r.trim();
    extractedPairs.push({ from: word, to: reading });
    return `${word}（${reading}）`;
  });

  let speech = s.replace(/\[([^[\]\/\r\n=]{1,40})\/([^[\]\/\r\n=]{1,60})\]/g, (_, w, r) => r.trim());
  speech = speech.replace(/<([^<>\/\r\n=]{1,40})\/([^<>\/\r\n=]{1,60})>/g, (_, w, r) => r.trim());

  const addedDict = autoAddDict ? appendDictRules(extractedPairs) : [];
  return { display, speech, pairs: extractedPairs, addedDict };
}

export function applyPronunciationDict(text) {
  const rules = loadDictRules().sort((a, b) => b.from.length - a.from.length);
  let out = String(text || '');
  for (const r of rules) {
    out = out.split(r.from).join(r.to);
  }
  return out;
}

export function cleanDisplayText(text) {
  return String(text || '')
    .replace(/\[[a-zA-Z0-9_\s-]+\]/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/ +/g, ' ')
    .trim();
}

export function sanitizeForSpeech(text, { keepEmojis = true, autoAddDict = false } = {}) {
  const ruby = processRubyTags(text, autoAddDict);
  let s = ruby.speech;
  s = s.replace(/\[[a-zA-Z0-9_\s-]+\]/g, '');
  s = s.replace(/（[^）]{1,35}）/g, '').replace(/\([^)]{1,35}\)/g, '');
  s = s.replace(/[*_`#>]/g, '');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, (ch) => (
    keepEmojis && ALLOWED_EMOJIS.has(ch) ? ch : ''
  ));
  s = applyPronunciationDict(s);
  return s.replace(/ +/g, ' ').trim();
}

export function detectEmotion(speechText) {
  const s = String(speechText || '');
  const emojiMatch = s.match(/[😄😆😊🤣☺️😉😏😤😠😡😒🤔😳😮😲😢😭😔]/u);
  const emoji = emojiMatch ? emojiMatch[0] : '';
  let emotion = 'normal';
  if (/[😏]/.test(s)) emotion = 'smirk';
  else if (/[😄😆😊🤣☺️😉]/.test(s)) emotion = 'smile';
  else if (/[😤😠😡]/.test(s)) emotion = 'angry';
  else if (/[😒]/.test(s)) emotion = 'annoyed';
  else if (/[🤔]/.test(s)) emotion = 'think';
  else if (/[😳😮😲]/.test(s)) emotion = 'surprised';
  else if (/[😢😭😔]/.test(s)) emotion = 'sad';
  return { emotion, emoji };
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function scanWorkspaceAssets() {
  const chars = fs.existsSync(CHARS_DIR)
    ? fs.readdirSync(CHARS_DIR).filter((f) => /\.(md|txt)$/i.test(f)).sort()
        .map((f) => ({ filename: f, size: fs.statSync(path.join(CHARS_DIR, f)).size }))
    : [];

  const docs = fs.existsSync(DOCS_DIR)
    ? fs.readdirSync(DOCS_DIR).filter((f) => /\.(md|txt)$/i.test(f)).sort()
        .map((f) => ({ filename: f, size: fs.statSync(path.join(DOCS_DIR, f)).size }))
    : [];

  const imageDirs = {};
  if (fs.existsSync(IMAGES_DIR)) {
    for (const entry of fs.readdirSync(IMAGES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      imageDirs[entry.name] = fs.readdirSync(path.join(IMAGES_DIR, entry.name))
        .filter((f) => /\.(png|jpg|jpeg|webp|gif)$/i.test(f)).sort();
    }
  }

  const backgrounds = fs.existsSync(BACKGROUNDS_DIR)
    ? fs.readdirSync(BACKGROUNDS_DIR).filter((f) => /\.(png|jpg|jpeg|webp|gif)$/i.test(f)).sort()
    : [];

  const bgms = fs.existsSync(BGM_DIR)
    ? fs.readdirSync(BGM_DIR).filter((f) => /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(f)).sort()
    : [];

  const hasFonts = fs.existsSync(FONTS_DIR)
    ? fs.readdirSync(FONTS_DIR).some((f) => /\.(ttf|otf|ttc)$/i.test(f))
    : false;

  const recordings = fs.existsSync(REC_DIR)
    ? fs.readdirSync(REC_DIR).filter((f) => /\.(mp3|wav)$/i.test(f)).sort().reverse().slice(0, 50)
        .map((f) => {
          const base = f.replace(/\.(mp3|wav)$/i, '');
          const tlName = `${base}.timeline.json`;
          const tlPath = path.join(REC_DIR, tlName);
          const hasTimeline = fs.existsSync(tlPath);
          const hasMp4 = fs.existsSync(path.join(REC_DIR, `${base}.mp4`));
          const tl = hasTimeline ? loadJson(tlPath, null) : null;
          return {
            filename: f,
            sizeMB: (fs.statSync(path.join(REC_DIR, f)).size / (1024 * 1024)).toFixed(1),
            hasTimeline,
            timelineFile: hasTimeline ? tlName : '',
            hasMp4,
            mp4File: hasMp4 ? `${base}.mp4` : '',
            title: tl?.title || '',
            durationSec: Number(tl?.durationSec) || 0
          };
        })
    : [];

  return {
    chars, docs,
    dirNames: Object.keys(imageDirs).sort(), imageDirs,
    backgrounds, bgms, hasFonts, recordings
  };
}