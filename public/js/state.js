export const $ = (id) => document.getElementById(id);

export const EMOJI_OPTS = ['', '😄', '😏', '😤', '😠', '😒', '🤔', '😳', '😢'];
export const EMOJI_LABELS = {
  '': '通常', '😄': '😄 笑顔', '😏': '😏 ニヤリ', '😤': '😤 ムッ',
  '😠': '😠 怒り', '😒': '😒 呆れ', '🤔': '🤔 考え', '😳': '😳 照れ/驚', '😢': '😢 悲しみ'
};
export const IMAGE_SLOTS = [
  { key: 'normal', label: '通常', hints: ['normal', '通常', '素', 'default', 'base'] },
  { key: 'smile', label: '笑顔', hints: ['smile', '笑顔', '笑', 'happy'] },
  { key: 'smirk', label: 'ニヤリ', hints: ['smirk', 'ニヤリ', '得意', 'ドヤ'] },
  { key: 'angry', label: '怒り', hints: ['angry', '怒り', '怒', 'mad'] },
  { key: 'sad', label: '悲しみ', hints: ['sad', '悲しみ', '悲', 'cry', '泣'] },
  { key: 'surprised', label: '驚き', hints: ['surprised', 'blush', '驚き', '照れ', 'shock'] },
  { key: 'annoyed', label: 'ジト目', hints: ['annoyed', '呆れ', 'ジト目', 'jito'] },
  { key: 'think', label: '考え中', hints: ['think', '考え', '悩', 'hmm'] }
];

export const appState = {
  config: null,
  assets: { chars: [], docs: [], dirNames: [], imageDirs: {}, backgrounds: [], bgms: [], recordings: [] },
  voiceList: [],
  editorLines: [
    { speaker: 'A', display: 'こんにちは。今日はしゃべかみの使い方を紹介します。', speech: 'こんにちは。今日はしゃべかみの使い方を紹介します。😄', bg: '' },
    { speaker: 'B', display: 'よろしくお願いします！', speech: 'よろしくお願いします！ 😄', bg: '' }
  ],
  editorViewMode: 'list',
  imgCacheBust: Date.now(),
  charImgState: {
    A: { dirty: false, slots: {}, pool: [] },
    B: { dirty: false, slots: {}, pool: [] }
  },
  selectedSlotRef: null,
  bgmSelection: {
    mode: 'random', // 'random' | 'none' | 'file'
    source: 'random', // 'random' | 'none' | 'dir' | 'temp'
    file: '',
    tempFile: '',
    displayName: 'bgm/ フォルダからランダム'
  },
  latestTimelineFile: ''
};

export const uiHooks = {
  renderEditorList: () => {},
  renderPresetBar: () => {},
  applyConfigToForm: () => {},
  updateRecUi: () => {},
  syncBgmSelectOptions: () => {}
};

export function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
export function stripEmojis(s) {
  return String(s || '').replace(/\[[a-zA-Z0-9_\s-]+\]/g, '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/ +/g, ' ').trim();
}
export function extractEmoji(s) {
  const m = String(s || '').match(/[😄😆😊🤣☺️😉😏😤😠😡😒🤔😳😮😲😢😭😔]/u);
  return m ? (EMOJI_OPTS.includes(m[0]) ? m[0] : '😄') : '';
}
export function replaceTailEmoji(s, newEmoji) {
  const base = String(s || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim();
  return newEmoji ? `${base} ${newEmoji}`.trim() : base;
}
export function isLightBgColor(hex) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 148;
}
export function getCurPreset() {
  return appState.config.presets[appState.config.activePreset] || appState.config.presets[0];
}
export function buildSafeOptions(items, curVal, defaultOpt = '') {
  const list = [...items];
  if (curVal && !list.some((x) => x.id === curVal)) {
    list.push({ id: curVal, name: `${curVal} (保存値)` });
  }
  return defaultOpt + list.map((x) => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name || x.id)}</option>`).join('');
}

export function applyTheme(theme) {
  const isLight = theme !== 'dark';
  document.body.classList.toggle('light', isLight);
  $('btn-theme-toggle').textContent = isLight ? '🌙 ダーク切替' : '☀️ ライト切替';
}
export function initThemeToggle() {
  applyTheme(localStorage.getItem('shabekami_theme') || 'light');
  $('btn-theme-toggle').addEventListener('click', () => {
    const next = document.body.classList.contains('light') ? 'dark' : 'light';
    localStorage.setItem('shabekami_theme', next);
    applyTheme(next);
  });
}

export function getSpeedInputId(side, eng) {
  const s = side.toLowerCase();
  if (eng === 'openjtalk') return `${s}-speed-oj`;
  if (eng === 'voicevox') return `${s}-speed-vv`;
  return `${s}-speed-iro`;
}

export function collectStageFromForm() {
  return {
    bgFile: $('stage-bg-file')?.value || '',
    scaleA: Number($('stage-scale-a')?.value) || 100,
    scaleB: Number($('stage-scale-b')?.value) || 100,
    shadow: $('stage-shadow') ? $('stage-shadow').checked : true
  };
}

export function collectFormIntoConfig() {
  const cfg = appState.config;
  const p = getCurPreset();
  const eng = $('tts-engine').value;
  cfg.tts.engine = eng;
  const urlVal = $('tts-url').value.trim();
  if (urlVal) {
    if (eng === 'openjtalk') cfg.tts.openjtalkUrl = urlVal;
    else if (eng === 'voicevox') cfg.tts.voicevoxUrl = urlVal;
    else cfg.tts.irodoriUrl = urlVal;
  }
  cfg.tts.irodoriDir = $('tts-irodori-dir').value.trim();

  ['A', 'B'].forEach((side) => {
    const s = side.toLowerCase();
    const ch = side === 'A' ? p.charA : p.charB;
    ch.name = $(`${s}-name`).value.trim() || side;
    ch.file = $(`${s}-file`).value;
    ch.color = $(`${s}-color`).value;
    ch.imageDir = $(`${s}-image-dir`).value;
    ch.speed = Number($(getSpeedInputId(side, eng)).value) || 1.0;
    ch.prompt = $(`${s}-prompt`).value.trim();
    if (eng === 'openjtalk') {
      ch.openjtalkVoice = $(`${s}-oj-voice`).value;
      ch.openjtalkHalfTone = Number($(`${s}-oj-tone`).value);
      ch.openjtalkAlpha = Number($(`${s}-oj-alpha`).value);
      ch.openjtalkGv = Number($(`${s}-oj-gv`).value);
    } else if (eng === 'irodori') {
      ch.irodoriVoice = $(`${s}-iro-voice`).value;
      ch.irodoriSeed = $(`${s}-iro-seed`).value.trim();
      ch.irodoriCaption = $(`${s}-iro-caption`).value.trim();
    } else if (eng === 'voicevox') {
      ch.voicevoxSpeaker = $(`${s}-vv-speaker`).value;
    }
  });

  p.mode = $('gen-mode').value;
  p.theme = $('batch-theme').value.trim() || $('theme-input').value.trim();
  p.docFile = $('doc-file').value;
  p.relPosition = $('rel-pos').value;
  p.relMood = $('rel-mood').value;
  p.relNote = $('rel-note').value.trim();
  p.title = `${p.charA.name.slice(0, 4)}×${p.charB.name.slice(0, 4)}`;

  const bgmSel = appState.bgmSelection;
  cfg.audio = {
    voicePercent: Number($('audio-voice-pct').value) || 100,
    bgmPercent: Number($('audio-bgm-pct').value),
    bgmMode: bgmSel.source === 'temp' ? 'random' : bgmSel.mode,
    bgmFile: bgmSel.source === 'dir' ? bgmSel.file : ''
  };
  cfg.stage = collectStageFromForm();
  cfg.llm = {
    provider: $('llm-provider').value,
    baseUrl: $('llm-url').value.trim(),
    apiKey: $('llm-key').value.trim(),
    model: $('llm-model').value.trim(),
    useEmoji: $('use-emoji').checked
  };
}

export async function fetchTtsUrl(speaker, text) {
  collectFormIntoConfig();
  const p = getCurPreset();
  const ch = speaker === 'A' ? p.charA : p.charB;
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, charInfo: ch, ttsOverride: appState.config.tts })
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.error || res.status);
  }
  return URL.createObjectURL(await res.blob());
}