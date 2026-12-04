import fs from 'node:fs';
import path from 'node:path';
import {
  CHARS_DIR,
  DOCS_DIR,
  TOPICS_FILE,
  USED_TOPICS_FILE,
  loadJson,
  saveJson
} from './utils.mjs';
import { buildModelList, generateDialoguePart } from './llm.mjs';

export function parseTopicsMd() {
  if (!fs.existsSync(TOPICS_FILE)) return [];
  const raw = fs.readFileSync(TOPICS_FILE, 'utf8').replace(/\r\n/g, '\n');
  const sections = [];
  let cur = null;
  for (const line of raw.split('\n')) {
    const t = line.trim();
    const hm = t.match(/^#{1,3}\s+(.+)$/);
    if (hm) {
      cur = { title: hm[1].trim(), items: [] };
      sections.push(cur);
    } else if (cur && /^[-*・]\s+(.+)$/.test(t)) {
      const item = t.replace(/^[-*・]\s+/, '').trim();
      if (item) cur.items.push(item);
    }
  }
  return sections.filter((s) => s.items.length > 0);
}

export function guessSectionIndex(sections, preset) {
  const names = [preset?.charA?.name || '', preset?.charB?.name || '', preset?.title || ''];
  const keys = [];
  for (const n of names) {
    const clean = n.trim();
    if (!clean) continue;
    keys.push(clean);
    if (clean.length >= 2) keys.push(clean.slice(0, 2));
    keys.push(clean[0]);
  }
  let bestIdx = 0;
  let bestScore = -1;
  sections.forEach((sec, idx) => {
    const hay = sec.title + '\n' + sec.items.slice(0, 5).join('\n');
    let score = 0;
    for (const k of keys) {
      if (k && hay.includes(k)) score += k.length >= 2 ? 3 : 1;
    }
    if (preset?.topicSection && sec.title === preset.topicSection) score += 100;
    if (score > bestScore) { bestScore = score; bestIdx = idx; }
  });
  return bestIdx;
}

export function pickTopicWithoutRepeat(sec) {
  const used = loadJson(USED_TOPICS_FILE, {});
  const usedList = Array.isArray(used[sec.title]) ? used[sec.title] : [];
  let candidates = sec.items.filter((it) => !usedList.includes(it));
  let resetMsg = false;
  if (candidates.length === 0) {
    candidates = [...sec.items];
    used[sec.title] = [];
    resetMsg = true;
  }
  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  used[sec.title] = [...(used[sec.title] || []), picked];
  saveJson(USED_TOPICS_FILE, used);
  return { picked, remaining: candidates.length - 1, resetMsg };
}

function chunkMarkdown(text) {
  const norm = String(text || '').replace(/\r\n/g, '\n');
  const blocks = norm.split(/\n(?=#{1,3}\s|【|◎|\n)/);
  const chunks = [];
  let buf = '';
  for (const b of blocks) {
    const t = b.trim();
    if (!t) continue;
    if ((buf + '\n' + t).length > 520 && buf.length > 0) {
      chunks.push(buf.trim());
      buf = t;
    } else {
      buf = buf ? `${buf}\n${t}` : t;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

function extractKeywords(text) {
  const tokens = String(text || '').match(/[一-龥々]{2,}|[ァ-ヴー]{2,}|[A-Za-z0-9]{2,}/g) || [];
  return [...new Set(tokens)];
}

export function buildCharRagContext(charInfo, queryText, pickRandomSeed = false) {
  const name = charInfo?.name || 'キャラ';
  const file = charInfo?.file || '';
  const extraPrompt = charInfo?.prompt || '';
  if (!file) return { core: extraPrompt || '自然な口調で話す。', rag: '', seedTopic: '' };

  const fullPath = path.join(CHARS_DIR, path.basename(file));
  if (!fs.existsSync(fullPath)) return { core: extraPrompt || '自然な口調で話す。', rag: '', seedTopic: '' };

  const chunks = chunkMarkdown(fs.readFileSync(fullPath, 'utf8'));
  if (!chunks.length) return { core: extraPrompt, rag: '', seedTopic: '' };

  const shortKeys = name.split(/[\s・]/).filter(Boolean);
  const coreChunks = [];
  const otherChunks = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const hasMyName = shortKeys.some((k) => k.length >= 2 && c.includes(k));
    if (i === 0 && (hasMyName || chunks.length <= 3)) coreChunks.push(c.slice(0, 950));
    else if (coreChunks.length === 0 && hasMyName) coreChunks.push(c.slice(0, 950));
    else otherChunks.push(c);
  }
  if (coreChunks.length === 0) coreChunks.push(chunks[0].slice(0, 950));

  const kws = extractKeywords(queryText);
  const scored = otherChunks.map((c) => {
    let score = 0;
    for (const kw of kws) if (c.includes(kw)) score += 2;
    if (shortKeys.some((k) => k.length >= 2 && c.includes(k))) score += 1;
    return { c, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const pickedRag = scored.filter((x) => x.score > 0).slice(0, 3).map((x) => x.c);

  let seedTopic = '';
  if (pickRandomSeed && otherChunks.length > 0) {
    const pool = otherChunks.filter((c) => shortKeys.some((k) => k.length >= 2 && c.includes(k)));
    const targetPool = pool.length > 0 ? pool : otherChunks;
    seedTopic = targetPool[Math.floor(Math.random() * targetPool.length)].slice(0, 400);
  }
  return {
    core: [coreChunks.join('\n'), extraPrompt].filter(Boolean).join('\n'),
    rag: pickedRag.join('\n---\n'),
    seedTopic
  };
}

export function loadDocText(docFile, inlineText = '') {
  const parts = [];
  if (docFile) {
    const safe = path.basename(docFile);
    const p1 = path.join(DOCS_DIR, safe);
    const p2 = path.join(CHARS_DIR, safe);
    const target = fs.existsSync(p1) ? p1 : (fs.existsSync(p2) ? p2 : '');
    if (target) {
      parts.push(fs.readFileSync(target, 'utf8'));
    }
  }
  if (String(inlineText || '').trim()) {
    parts.push(String(inlineText).trim());
  }
  return parts.join('\n\n').slice(0, 14000);
}

const RADIO_HINTS = {
  1: ['導入から本題の深掘り、自然なエンディングまで1パートで心地よくまとめてください。'],
  3: [
    '【パート1/3：導入】番組スタート。挨拶と本日のテーマ導入から自然に会話を始めてください。',
    '【パート2/3：深掘り＆脱線】具体的な知識・体験談・こだわりを出し合い、2人らしくテンポよく掘り下げてください。',
    '【パート3/3：まとめ】名残惜しさを残しつつ今日の話を心地よく着地させて締めてください。'
  ],
  5: [
    '【パート1/5：導入】番組オープニング。テーマを導入し2人らしく会話を始めてください。',
    '【パート2/5：基礎・展開】話題を具体的に掘り下げ、知識や解説・質問を出し合って語り合ってください。',
    '【パート3/5：脱線・実践】具体例や日常のこだわり、ちょっとした脱線や冗談で盛り上がってください。',
    '【パート4/5：本音・関係性】2人の関係性が滲み出るような、距離の近い掛け合いや感心する流れを作ってください。',
    '【パート5/5：終盤・締め】そろそろお時間という空気感で話をまとめ、番組エンディングにしてください。'
  ]
};

const EXPLAIN_HINTS = {
  1: ['【解説パート1/1：完結】挨拶とテーマ紹介 → 特徴と基本的な使い方の解説 → まとめまでをテンポ良く1パートで説明してください。'],
  3: [
    '【解説パート1/3：導入と概要】視聴者への挨拶と、「何ができるツール/企画か」「どんな人向けか」の全体像を分かりやすく導入してください。',
    '【解説パート2/3：手順・機能】資料に沿って、具体的な手順やポイントを聞き手の質問を挟みながら丁寧に解説してください。',
    '【解説パート3/3：まとめ】注意点や活用のコツに触れ、見終わったあとすぐ試したくなる形で綺麗に締めてください。'
  ],
  5: [
    '【解説パート1/5：導入】タイトル紹介と「どんなお悩みを解決するものか」のつかみを作ってください。',
    '【解説パート2/5：特徴・仕組み】コアとなる仕組みやアピールポイントを分かりやすく噛み砕いて説明してください。',
    '【解説パート3/5：導入・使い方】具体的な準備手順や操作の流れを、順番に沿って説明してください。',
    '【解説パート4/5：便利ポイント・注意】つまずきやすい点や便利な機能、Q&A的な補足を入れてください。',
    '【解説パート5/5：締め】これまでの要点を簡潔におさらいしてエンディングにしてください。'
  ]
};

export function buildPromptsForPart({
  mode = 'radio',
  preset,
  topic = '',
  docText = '',
  otayori = '',
  isAutoFromCharMd = false,
  history = [],
  linesCount = 20,
  sectionHint = '',
  useEmoji = true
}) {
  const histSlice = Array.isArray(history) ? history.slice(-10) : [];
  const queryText = [topic, otayori, ...histSlice.map((h) => h.text)].filter(Boolean).join(' ');
  const ctxA = buildCharRagContext(preset.charA, queryText, isAutoFromCharMd && mode === 'radio');
  const ctxB = buildCharRagContext(preset.charB, queryText, isAutoFromCharMd && mode === 'radio');

  const emojiRule = useEmoji
    ? '- speech の方だけ、感情・表情に合わせて対応絵文字（😄 😏 😤 😠 😒 🤔 😳 😢）を1セリフ最大1個まで自然に入れてよい（display には絵文字を入れないこと。[chuckle] 等の英語タグや他絵文字は絶対禁止。笑い声は「ふっ、」「ははっ」等の日本語表記にすること）。'
    : '- 絵文字や英語タグは使わないでください。';

  let roleIntro = '';
  let extraRules = [];

  if (mode === 'explain') {
    roleIntro = [
      'あなたは2人のキャラクターが視聴者に向けてツール・作品・仕組みを分かりやすく説明する解説動画の脚本家です。',
      '以下のキャラクター設定と【解説資料】をもとに、堅苦しい朗読ではなく自然な2人の掛け合い（解説役と相棒/聞き手）を作成してください。'
    ].join('\n');
    extraRules = [
      '- 【事実厳守】解説資料に書かれていないファイル名・機能・設定値・URLなどを勝手に捏造・想像で書かないでください。',
      '- 専門用語や英語のツール名・拡張子・コマンドなどは、display では『OpenJTalk』『config.json』のように見やすく書き、speech では音声合成が迷わず読めるよう『オープンジェイトーク』『コンフィグドットジェイソン』のように必ずカタカナ読みで書いてください。'
    ];
  } else if (mode === 'custom') {
    roleIntro = [
      'あなたは2人のキャラクターが語り合う動画・音声番組の脚本家です。',
      '指定されたカスタムテーマ・指示内容を忠実に守り、2人らしい自然な掛け合いを作成してください。'
    ].join('\n');
  } else {
    roleIntro = [
      'あなたは2人の男性キャラクターが語り合うラジオ番組の脚本家です。',
      '以下の設定・一人称・二人称・口調・キャラの芯を厳密に守って掛け合いを作成してください。',
      '注意：受けキャラを急に女性的・軟弱に下げる表現は禁止です。2人とも元々の気概と強さ・口調を保ったまま対話させてください。'
    ].join('\n');
  }

  const systemPrompt = [
    roleIntro,
    '',
    `=== キャラクターA（${preset.charA?.name || 'A'}）設定 ===`,
    ctxA.core,
    ctxA.rag ? `【関連設定(RAG)】\n${ctxA.rag}` : '',
    '',
    `=== キャラクターB（${preset.charB?.name || 'B'}）設定 ===`,
    ctxB.core,
    ctxB.rag ? `【関連設定(RAG)】\n${ctxB.rag}` : '',
    '',
    '=== 2人の関係性 ===',
    `・立場: ${preset.relPosition || '相棒'}`,
    `・関係: ${preset.relMood || '友情・相棒'}`,
    preset.relNote ? `・補足: ${preset.relNote}` : '',
    '',
    '=== 出力＆音声合成用ルール（厳守） ===',
    '- 出力は必ず JSON配列のみ にしてください（前置き・Markdown枠不要）。',
    '- 形式: [{"speaker":"A","display":"字幕用の正式表記セリフ","speech":"音声ソフトが綺麗に読める読み上げ用セリフ"},...]',
    `- 合計 ${linesCount} セリフ前後を作成。1セリフは35〜115文字程度でテンポ良く聞き応えを出してください。`,
    '- （）ト書き・動作説明は禁止。話す言葉のみにしてください。',
    '- 【超重要】display（画面字幕用）と speech（音声ソフト用）の役割分け：',
    '  * display：画面で見て分かりやすい通常の日本語文。外国料理・専門用語・英語・難読漢字などは『羊肉泡馍（ヤンロウパオモー）』『OpenJTalk』のように正式表記や読み仮名併記で書いてOK。絵文字は入れない。',
    '  * speech：音声ソフトがそのまま迷わず綺麗に読める文。外国語・英単語・数式・記号・難読漢字はカッコ書きせず、最初から『ヤンロウパオモー』『オープンジェイトーク』『エックスの二乗』のようにカタカナ・ひらがな・普通の日本語だけで書くこと。',
    ...extraRules,
    emojiRule
  ].filter(Boolean).join('\n');

  const histText = histSlice.length
    ? '【直前までの会話】\n' + histSlice.map((h) => `${h.speakerName}: ${h.text}`).join('\n')
    : '（スタート）';

  const topicParts = [];
  if (otayori) {
    topicParts.push(`【視聴者・リスナーからのお便り】\n「${otayori}」\nこの話題を自然に取り入れてください。`);
  }
  if (mode === 'explain') {
    if (topic) topicParts.push(`【今回の解説テーマ・切り口】\n${topic}`);
    if (docText) topicParts.push(`【解説資料（この内容に基づいて説明すること）】\n${docText}`);
  } else if (mode === 'custom') {
    if (topic) topicParts.push(`【カスタムテーマ・指示】\n${topic}`);
    if (docText) topicParts.push(`【参考資料・補足メモ】\n${docText}`);
  } else {
    if (isAutoFromCharMd) {
      topicParts.push(`【おまかせ設定膨らまし回】\n${ctxA.seedTopic}\n${ctxB.seedTopic}\n上記設定を膨らませて雑談してください。`);
    } else if (topic) {
      topicParts.push(`【本日のトークお題】\n${topic}`);
    }
  }

  const secLine = sectionHint ? `\n【今回のパート指示】\n${sectionHint}` : '';
  const userPrompt = `${topicParts.join('\n\n')}${secLine}\n\n${histText}\n\n続きの掛け合い ${linesCount} セリフを必ず JSON配列 [{"speaker":"A","display":"...","speech":"..."}] のみで出力してください。`;

  return { systemPrompt, userPrompt };
}

export async function generateSinglePart({
  llm,
  preset,
  mode = 'radio',
  topic = '',
  docText = '',
  docFile = '',
  otayori = '',
  isAutoFromCharMd = false,
  history = [],
  linesCount = 20,
  sectionHint = '',
  rateLimitPolicy = 'fail_fast',
  logFn = console.log
}) {
  const mergedDoc = (mode === 'explain' || mode === 'custom') ? loadDocText(docFile, docText) : '';
  const { systemPrompt, userPrompt } = buildPromptsForPart({
    mode,
    preset,
    topic,
    docText: mergedDoc,
    otayori,
    isAutoFromCharMd,
    history,
    linesCount,
    sectionHint,
    useEmoji: llm.useEmoji !== false
  });
  const models = llm.provider === 'gemini' ? buildModelList(llm.model) : [llm.model || 'local-model'];
  return generateDialoguePart({ llm, models, systemPrompt, userPrompt, rateLimitPolicy, logFn });
}

export async function generateFullScript({
  llm,
  preset,
  mode = 'radio',
  topic = '',
  docText = '',
  docFile = '',
  isAutoFromCharMd = false,
  parts = 5,
  rateLimitPolicy = 'wait',
  onProgress,
  logFn = console.log
}) {
  const hintsMap = (mode === 'explain') ? EXPLAIN_HINTS : RADIO_HINTS;
  const hints = hintsMap[parts] || hintsMap[5];
  const subRounds = (llm.provider !== 'gemini') ? 2 : 1;
  const linesPerReq = Math.round(20 / subRounds);
  const mergedDoc = (mode === 'explain' || mode === 'custom') ? loadDocText(docFile, docText) : '';
  const models = llm.provider === 'gemini' ? buildModelList(llm.model) : [llm.model || 'local-model'];

  const allLines = [];
  let history = [];
  const usedModels = [];

  for (let i = 0; i < parts; i++) {
    for (let sub = 0; sub < subRounds; sub++) {
      const label = subRounds > 1
        ? `パート ${i + 1}/${parts} (${sub + 1}/${subRounds})`
        : `パート ${i + 1}/${parts}`;
      if (onProgress) onProgress({ stage: 'part_start', label, partIndex: i, totalParts: parts });

      const { systemPrompt, userPrompt } = buildPromptsForPart({
        mode,
        preset,
        topic,
        docText: mergedDoc,
        isAutoFromCharMd,
        history,
        linesCount: linesPerReq,
        sectionHint: hints[i],
        useEmoji: llm.useEmoji !== false
      });

      const res = await generateDialoguePart({
        llm,
        models,
        systemPrompt,
        userPrompt,
        rateLimitPolicy,
        logFn
      });

      if (res.exhausted) {
        return { ok: false, exhausted: true, lines: allLines, usedModels };
      }

      for (const l of res.lines) {
        allLines.push(l);
        history.push({
          speakerName: l.speaker === 'A' ? preset.charA.name : preset.charB.name,
          text: l.display
        });
      }
      if (history.length > 14) history = history.slice(-10);
      if (res.usedModel && !usedModels.includes(res.usedModel)) usedModels.push(res.usedModel);

      if (onProgress) {
        onProgress({
          stage: 'part_done',
          label,
          usedModel: res.usedModel,
          addedCount: res.lines.length,
          totalLines: allLines.length
        });
      }
    }
  }

  return { ok: true, exhausted: false, lines: allLines, usedModels };
}