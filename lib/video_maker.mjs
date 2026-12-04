import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import {
  BACKGROUNDS_DIR,
  EMOTION_CANDIDATES,
  FONTS_DIR,
  IMAGES_DIR,
  REC_DIR,
  TMP_DIR,
  formatTime,
  loadJson
} from './utils.mjs';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
  return Buffer.concat([len, tBuf, data, crcBuf]);
}

function encodeRgbaToPng(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0;
    rgba.copy(raw, dst + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blendPixel(buf, idx, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((sr * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((sg * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((sb * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function hexToRgb(hex, fallback = 'fb7185') {
  const h = normalizeHex6(hex, fallback);
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16)
  };
}

function isLightBgColor(hex) {
  const c = hexToRgb(hex);
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) > 148;
}

// 紙芝居プレイヤー風の角丸字幕パネル＋キャラ名バッジPNGを生成
function createSubtitlePanelPng({ borderColorHex, badgeW, outPath }) {
  const W = 1244;
  const H = 196;
  const buf = Buffer.alloc(W * H * 4);
  const col = hexToRgb(borderColorHex, '94a3b8');

  // カード本体領域（1216x170相当）
  const cardCx = W / 2;
  const cardCy = 10 + 170 / 2;
  const cardHw = 1216 / 2;
  const cardHh = 170 / 2;
  const cardR = 12;

  const shCy = cardCy + 5;

  // キャラ名バッジ領域（左余白14 + 内インデント32 = 46、上余白10 + 内余白11 = 21）
  const badgeH = 30;
  const badgeCx = 14 + 32 + badgeW / 2;
  const badgeCy = 10 + 11 + badgeH / 2;
  const badgeHw = badgeW / 2;
  const badgeHh = badgeH / 2;
  const badgeR = 6;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const py = y + 0.5;
      const px = x + 0.5;

      const dSh = sdRoundedBox(px, py, cardCx, shCy, cardHw + 1, cardHh + 1, cardR + 1);
      if (dSh > -2 && dSh < 15) {
        const shT = clamp(1 - Math.max(0, dSh) / 15, 0, 1);
        blendPixel(buf, idx, 0, 0, 0, 0.44 * shT * shT);
      }

      const dCard = sdRoundedBox(px, py, cardCx, cardCy, cardHw, cardHh, cardR);
      if (dCard < 1.0) {
        const fillCov = clamp(0.5 - dCard, 0, 1);
        blendPixel(buf, idx, 9, 13, 24, 0.88 * fillCov);

        if (dCard > -2.5) {
          const borderCov = clamp(0.5 - dCard, 0, 1) * clamp(dCard + 2.0, 0, 1);
          blendPixel(buf, idx, col.r, col.g, col.b, 0.72 * borderCov);
        }
      }

      const dBadge = sdRoundedBox(px, py, badgeCx, badgeCy, badgeHw, badgeHh, badgeR);
      if (dBadge < 1.0) {
        const badgeCov = clamp(0.5 - dBadge, 0, 1);
        blendPixel(buf, idx, col.r, col.g, col.b, badgeCov);
      }
    }
  }

  fs.writeFileSync(outPath, encodeRgbaToPng(buf, W, H));
}

function getCharUnitWidth(ch) {
  const code = ch.codePointAt(0) || 0;
  if ('iIl1.,:;\'!| '.includes(ch)) return 0.36;
  if (code >= 0x41 && code <= 0x5a) return 0.72; // 半角大文字
  if (code >= 0x30 && code <= 0x39) return 0.62; // 半角数字
  if (code >= 0x0020 && code <= 0x007e) return 0.54; // その他半角
  return 1.00;
}

function measureTextWidth(str) {
  let w = 0;
  for (const ch of String(str || '')) w += getCharUnitWidth(ch);
  return w;
}

function wrapSubtitleLines(text, maxUnits) {
  const NO_LINE_START = new Set([...'、。，．！？）」』】〕〉》・〜ー!?.,)']);
  const NO_LINE_END = new Set([...'「『（【〔〈《"\'']);
  const rawParagraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const lines = [];

  for (const para of rawParagraphs) {
    if (!para) {
      lines.push('');
      continue;
    }

    // 半角英数字・記号のかたまりは1トークンにまとめ、途中で切れないようにする
    const rawTokens = para.match(/[A-Za-z0-9_.\-/:]+|./gu) || [];
    const tokens = [];
    for (const tk of rawTokens) {
      if (tk.length > 1 && measureTextWidth(tk) > maxUnits * 0.75) {
        tokens.push(...Array.from(tk));
      } else {
        tokens.push(tk);
      }
    }

    let cur = '';
    let curW = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      const tw = measureTextWidth(tk);

      if (cur && curW + tw > maxUnits) {
        // 句読点や閉じ括弧1文字だけなら前の行末にぶら下げて行頭孤立を防ぐ
        if (tk.length === 1 && NO_LINE_START.has(tk) && curW + tw <= maxUnits + 1.1) {
          cur += tk;
          curW += tw;
          continue;
        }
        // 行末に開き括弧だけ残る場合は次の単語と一緒に次行へ送る
        const curChars = Array.from(cur);
        const lastCh = curChars[curChars.length - 1];
        if (curChars.length > 1 && NO_LINE_END.has(lastCh)) {
          cur = curChars.slice(0, -1).join('');
          lines.push(cur);
          cur = lastCh + tk;
          curW = measureTextWidth(cur);
          continue;
        }
        lines.push(cur);
        cur = tk;
        curW = tw;
      } else {
        cur += tk;
        curW += tw;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [''];
}

function formatAssTime(sec) {
  const totalCs = Math.max(0, Math.round((sec || 0) * 100));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function normalizeHex6(hex, fallback = 'fb7185') {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? m[1].toLowerCase() : fallback;
}

function escapeAssText(text) {
  return String(text || '')
    .replace(/\\/g, '＼')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N');
}

function findMatchingPresetChar(config, charName) {
  const presets = Array.isArray(config?.presets) ? config.presets : [];
  for (const p of presets) {
    if (p.charA?.name === charName) return p.charA;
    if (p.charB?.name === charName) return p.charB;
  }
  return null;
}

function scanVideoAssets() {
  const imageDirs = {};
  if (fs.existsSync(IMAGES_DIR)) {
    for (const entry of fs.readdirSync(IMAGES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      imageDirs[entry.name] = fs.readdirSync(path.join(IMAGES_DIR, entry.name))
        .filter((f) => /\.(png|jpg|jpeg|webp|gif)$/i.test(f)).sort();
    }
  }
  const hasFonts = fs.existsSync(FONTS_DIR)
    ? fs.readdirSync(FONTS_DIR).some((f) => /\.(ttf|otf|ttc)$/i.test(f))
    : false;
  return { dirNames: Object.keys(imageDirs).sort(), imageDirs, hasFonts };
}

function resolveImageDir(charObj, config, assets) {
  const dirs = assets.dirNames;
  if (!dirs.length) return '';
  const latest = findMatchingPresetChar(config, charObj?.name);
  const candidates = [latest?.imageDir, charObj?.imageDir, charObj?.name].filter(Boolean);
  for (const c of candidates) {
    if (dirs.includes(c)) return c;
  }
  const baseName = String(charObj?.name || '').trim();
  if (baseName.length >= 2) {
    const prefix = baseName.slice(0, 2);
    const partial = dirs.find((d) => d.includes(prefix) || baseName.includes(d));
    if (partial) return partial;
  }
  return '';
}

function resolveEmotionImagePath(dirName, emotion, assets) {
  if (!dirName) return '';
  const files = assets.imageDirs[dirName] || [];
  if (!files.length) return '';
  const stems = files.map((f) => ({ file: f, stem: f.replace(/\.[^.]+$/, '').toLowerCase() }));
  const prefs = EMOTION_CANDIDATES[emotion] || EMOTION_CANDIDATES.normal;
  for (const p of prefs) {
    const found = stems.find((x) => x.stem === p.toLowerCase());
    if (found) return path.join(IMAGES_DIR, dirName, found.file);
  }
  return path.join(IMAGES_DIR, dirName, files[0]);
}

function resolveBgPath(bgName) {
  const clean = String(bgName || '').trim();
  if (!clean || clean === '__none__') return '';
  const p = path.join(BACKGROUNDS_DIR, path.basename(clean));
  return fs.existsSync(p) && fs.statSync(p).isFile() ? p : '';
}

export function detectNvencAvailable() {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.1',
    '-c:v', 'h264_nvenc', '-f', 'null', '-'
  ], { windowsHide: true });
  return r.status === 0;
}

function buildScenePng({
  bgPath,
  imgAPath,
  imgBPath,
  panelPngPath,
  charAColor,
  charBColor,
  speakingSide,
  scaleA = 100,
  scaleB = 100,
  shadow = true,
  outPngPath
}) {
  const inputs = [];
  const filters = [];
  let idx = 0;

  if (bgPath && fs.existsSync(bgPath)) {
    inputs.push('-i', bgPath);
    filters.push(`[${idx}:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,format=rgba[b0]`);
  } else {
    inputs.push('-f', 'lavfi', '-i', 'color=c=0x0b1120:s=1280:720:d=1');
    filters.push(`[${idx}:v]format=rgba[b0]`);
  }
  idx++;
  let curLabel = 'b0';

  const hexA = normalizeHex6(charAColor, 'fb7185');
  const hexB = normalizeHex6(charBColor, '38bdf8');
  const charBottomY = 618;

  const addChar = (side, imgPath, scalePct, centerX, hexColor, cardX, iconX) => {
    const isSp = speakingSide === side;
    if (imgPath) {
      const inIdx = idx++;
      inputs.push('-i', imgPath);
      const baseBox = isSp ? 595 : 550;
      const box = Math.max(80, Math.round((baseBox * (scalePct / 100)) / 2) * 2);
      const dim = isSp ? '' : ',hue=s=0.75,colorchannelmixer=rr=0.60:gg=0.60:bb=0.60:aa=1.0';
      const fg = `c${side}_fg`;
      const out = `s_${side}`;

      if (shadow) {
        const shRaw = `c${side}_sh_raw`;
        const sh = `c${side}_sh`;
        const mid = `m_${side}`;
        filters.push(`[${inIdx}:v]format=rgba,scale=${box}:${box}:force_original_aspect_ratio=decrease${dim},split[${fg}][${shRaw}]`);
        filters.push(`[${shRaw}]pad=iw+40:ih+40:20:20:color=0x00000000,colorchannelmixer=rr=0:gg=0:bb=0:aa=0.58,boxblur=8:2[${sh}]`);
        filters.push(`[${curLabel}][${sh}]overlay=x=${centerX}-w/2:y=${charBottomY}-h+26[${mid}]`);
        filters.push(`[${mid}][${fg}]overlay=x=${centerX}-w/2:y=${charBottomY}-h[${out}]`);
      } else {
        filters.push(`[${inIdx}:v]format=rgba,scale=${box}:${box}:force_original_aspect_ratio=decrease${dim}[${fg}]`);
        filters.push(`[${curLabel}][${fg}]overlay=x=${centerX}-w/2:y=${charBottomY}-h[${out}]`);
      }
      curLabel = out;
    } else {
      const bgCol = isSp ? '0x152038@0.92' : '0x0c1222@0.75';
      const borderAlpha = isSp ? '0.95' : '0.32';
      const borderT = isSp ? '4' : '2';
      const iconAlpha = isSp ? '0.95' : '0.45';
      const out = `s_${side}`;
      filters.push(
        `[${curLabel}]drawbox=x=${cardX}:y=115:w=310:h=345:color=${bgCol}:t=fill,` +
        `drawbox=x=${cardX}:y=115:w=310:h=345:color=0x${hexColor}@${borderAlpha}:t=${borderT},` +
        `drawbox=x=${iconX}:y=152:w=96:h=96:color=0x${hexColor}@${iconAlpha}:t=fill[${out}]`
      );
      curLabel = out;
    }
  };

  addChar('A', imgAPath, scaleA, 320, hexA, 165, 272);
  addChar('B', imgBPath, scaleB, 960, hexB, 805, 912);

  const pIdx = idx++;
  inputs.push('-i', panelPngPath);
  filters.push(`[${curLabel}][${pIdx}:v]overlay=x=18:y=516,format=rgb24[out]`);

  const res = spawnSync('ffmpeg', [
    '-y', ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[out]',
    '-frames:v', '1',
    outPngPath
  ], { windowsHide: true, encoding: 'utf8' });

  if (res.status !== 0) {
    throw new Error(`シーン画像作成失敗:\n${res.stderr}`);
  }
}

function buildAssContent(tl, charA, charB, hasImgA, hasImgB, badgeWidths) {
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1280',
    'PlayResY: 720',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Speaker,Meiryo,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1',
    'Style: Dialogue,Meiryo,30,&H00F8FAFC,&H000000FF,&H00090D18,&H80000000,-1,0,0,0,100,100,0,0,1,0.5,1.2,7,0,0,0,1',
    'Style: CardText,Meiryo,24,&H00F8FAFC,&H000000FF,&H00070B14,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];

  const events = [];
  const entries = tl.entries || [];
  const totalDur = Number(tl.durationSec) || (entries.length ? entries[entries.length - 1].endSec + 1.5 : 5);
  const initA = escapeAssText((charA.name || 'A').slice(0, 1));
  const initB = escapeAssText((charB.name || 'B').slice(0, 1));

  const endAll = formatAssTime(totalDur);
  if (!hasImgA) {
    events.push(`Dialogue: 1,0:00:00.00,${endAll},CardText,,0,0,0,,{\\an5\\pos(320,200)\\fs52\\c&H070B14&}${initA}`);
    events.push(`Dialogue: 1,0:00:00.00,${endAll},CardText,,0,0,0,,{\\an5\\pos(320,285)\\fs24\\c&HF8FAFC&}${escapeAssText(charA.name)}`);
  }
  if (!hasImgB) {
    events.push(`Dialogue: 1,0:00:00.00,${endAll},CardText,,0,0,0,,{\\an5\\pos(960,200)\\fs52\\c&H070B14&}${initB}`);
    events.push(`Dialogue: 1,0:00:00.00,${endAll},CardText,,0,0,0,,{\\an5\\pos(960,285)\\fs24\\c&HF8FAFC&}${escapeAssText(charB.name)}`);
  }

  // 左右32px均等インデント: パネルx=18 + カード左余白14 + 内インデント32 = 64 が左端、縦中心y=516+10+11+15 = 552
  const textLeftX = 64;
  const badgeCenterY = 552;

  if (entries.length && entries[0].startSec > 0.2) {
    const end0 = formatAssTime(entries[0].startSec);
    const titleStr = String(tl.title || 'しゃべかみ').slice(0, 22);
    const bCx = textLeftX + Math.round(badgeWidths.none / 2);
    events.push(`Dialogue: 0,0:00:00.00,${end0},Speaker,,0,0,0,,{\\an5\\pos(${bCx},${badgeCenterY})\\c&H070B14&}${escapeAssText(titleStr)}`);
    events.push(`Dialogue: 0,0:00:00.00,${end0},Dialogue,,0,0,0,,{\\an7\\pos(${textLeftX},578)}（スタート待機中…）`);
  }

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const nextStart = (i + 1 < entries.length) ? entries[i + 1].startSec : totalDur;
    const startStr = formatAssTime(e.startSec);
    const endStr = formatAssTime(Math.max(e.endSec, nextStart));
    const isA = e.speaker === 'A';
    const sp = isA ? charA : charB;
    const bw = isA ? badgeWidths.A : badgeWidths.B;
    const bCx = textLeftX + Math.round(bw / 2);
    const badgeTxtCol = isLightBgColor(sp.color) ? '&H070B14&' : '&HFFFFFF&';

    events.push(`Dialogue: 0,${startStr},${endStr},Speaker,,0,0,0,,{\\an5\\pos(${bCx},${badgeCenterY})\\c${badgeTxtCol}}${escapeAssText(sp.name)}`);

// 本文：左右均等32px余白内の有効幅（1152px）いっぱいまで使って折り返し
    let wrapped = wrapSubtitleLines(e.display, 54.5);
    let fs = 30;
    let startY = 576;
    let lineH = 42;
    if (wrapped.length > 2) {
      wrapped = wrapSubtitleLines(e.display, 62.5);
      fs = 26;
      startY = 573;
      lineH = 34;
    }
    if (wrapped.length > 3) {
      wrapped = wrapSubtitleLines(e.display, 72.5);
      fs = 22;
      startY = 570;
      lineH = 27;
    }
    for (let li = 0; li < Math.min(4, wrapped.length); li++) {
      const yPos = startY + li * lineH;
      events.push(`Dialogue: 0,${startStr},${endStr},Dialogue,,0,0,0,,{\\an7\\pos(${textLeftX},${yPos})\\fs${fs}}${escapeAssText(wrapped[li])}`);
    }

    if (!hasImgA) {
      if (isA) {
        const face = e.emoji ? `{\\an5\\pos(320,372)\\fs54}${escapeAssText(e.emoji)}` : `{\\an5\\pos(320,372)\\fs20\\c&H94A3B8&}話し中`;
        events.push(`Dialogue: 2,${startStr},${endStr},CardText,,0,0,0,,${face}`);
      } else {
        events.push(`Dialogue: 2,${startStr},${endStr},CardText,,0,0,0,,{\\an5\\pos(320,372)\\fs18\\c&H64748B&}待機中`);
      }
    }
    if (!hasImgB) {
      if (!isA) {
        const face = e.emoji ? `{\\an5\\pos(960,372)\\fs54}${escapeAssText(e.emoji)}` : `{\\an5\\pos(960,372)\\fs20\\c&H94A3B8&}話し中`;
        events.push(`Dialogue: 2,${startStr},${endStr},CardText,,0,0,0,,${face}`);
      } else {
        events.push(`Dialogue: 2,${startStr},${endStr},CardText,,0,0,0,,{\\an5\\pos(960,372)\\fs18\\c&H64748B&}待機中`);
      }
    }
  }

  return [...header, ...events].join('\n');
}

export function convertTimelineToMp4({
  timelineFile,
  bgFile,
  scaleA,
  scaleB,
  shadow,
  config,
  logFn = console.log
}) {
  const tlPath = path.join(REC_DIR, path.basename(timelineFile));
  const tl = loadJson(tlPath, null);
  if (!tl || !Array.isArray(tl.entries) || !tl.entries.length) {
    throw new Error(`${timelineFile} の読み込みに失敗しました。`);
  }
  const audioPath = path.join(REC_DIR, tl.audioFile);
  if (!fs.existsSync(audioPath)) {
    throw new Error(`音声ファイルが見つかりません: ${tl.audioFile}`);
  }

  const assets = scanVideoAssets();
  const useNvenc = detectNvencAvailable();
  const baseName = path.basename(timelineFile).replace(/\.timeline\.json$/i, '');
  const outMp4Path = path.join(REC_DIR, `${baseName}.mp4`);

  const initBgName = bgFile !== undefined ? bgFile : (tl.stage?.bgFile ?? config?.stage?.bgFile ?? '');
  const effScaleA = Math.max(30, Math.min(180, Number(scaleA ?? tl.stage?.scaleA ?? config?.stage?.scaleA) || 100));
  const effScaleB = Math.max(30, Math.min(180, Number(scaleB ?? tl.stage?.scaleB ?? config?.stage?.scaleB) || 100));
  const effShadow = (shadow ?? tl.stage?.shadow ?? config?.stage?.shadow) !== false;

  const latestA = findMatchingPresetChar(config, tl.charA?.name);
  const latestB = findMatchingPresetChar(config, tl.charB?.name);
  const charA = {
    name: tl.charA?.name || 'キャラA',
    color: latestA?.color || tl.charA?.color || '#fb7185',
    imageDir: resolveImageDir(tl.charA, config, assets)
  };
  const charB = {
    name: tl.charB?.name || 'キャラB',
    color: latestB?.color || tl.charB?.color || '#38bdf8',
    imageDir: resolveImageDir(tl.charB, config, assets)
  };

  const hasImgA = Boolean(resolveEmotionImagePath(charA.imageDir, 'normal', assets));
  const hasImgB = Boolean(resolveEmotionImagePath(charB.imageDir, 'normal', assets));

  const workDir = path.join(TMP_DIR, `vid_${Date.now()}`);
  fs.mkdirSync(workDir, { recursive: true });

  try {
    logFn(`\n🎬 動画化を開始します: ${tl.title || baseName}`);
    logFn(`   音声: ${tl.audioFile} (${formatTime(tl.durationSec)}) / エンコーダ: ${useNvenc ? 'NVIDIA NVENC (爆速)' : 'CPU libx264'}`);
    logFn(`   立ち絵倍率: A ${effScaleA}% / B ${effScaleB}% / 影: ${effShadow ? 'あり' : 'なし'}`);

    const calcBadgeW = (name) => Math.min(460, Math.max(84, Math.round(measureTextWidth(name) * 19 + 30)));
    const titleShort = String(tl.title || 'しゃべかみ').slice(0, 22);
    const badgeWidths = {
      A: calcBadgeW(charA.name),
      B: calcBadgeW(charB.name),
      none: calcBadgeW(titleShort)
    };

    const panelPaths = {
      A: path.join(workDir, 'panel_A.png'),
      B: path.join(workDir, 'panel_B.png'),
      none: path.join(workDir, 'panel_none.png')
    };
    createSubtitlePanelPng({ borderColorHex: charA.color, badgeW: badgeWidths.A, outPath: panelPaths.A });
    createSubtitlePanelPng({ borderColorHex: charB.color, badgeW: badgeWidths.B, outPath: panelPaths.B });
    createSubtitlePanelPng({ borderColorHex: '#94a3b8', badgeW: badgeWidths.none, outPath: panelPaths.none });

    const entries = tl.entries;
    const totalDur = Number(tl.durationSec) || (entries[entries.length - 1].endSec + 2.0);
    const segments = [];

    let curBgName = initBgName;
    if (entries[0].startSec > 0.05) {
      segments.push({ speakingSide: 'none', emoA: 'normal', emoB: 'normal', bgName: curBgName, dur: entries[0].startSec });
    }
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.bg) curBgName = e.bg;
      const nextStart = (i + 1 < entries.length) ? entries[i + 1].startSec : totalDur;
      segments.push({
        speakingSide: e.speaker,
        emoA: e.speaker === 'A' ? e.emotion : 'normal',
        emoB: e.speaker === 'B' ? e.emotion : 'normal',
        bgName: curBgName,
        dur: Math.max(0.1, nextStart - e.startSec)
      });
    }

    const sceneCache = new Map();
    const concatLines = [];
    let sceneCounter = 0;

    for (const seg of segments) {
      const bgPath = resolveBgPath(seg.bgName);
      const imgAPath = resolveEmotionImagePath(charA.imageDir, seg.emoA, assets);
      const imgBPath = resolveEmotionImagePath(charB.imageDir, seg.emoB, assets);
      const panelPngPath = panelPaths[seg.speakingSide] || panelPaths.none;

      const cacheKey = `${bgPath}|${seg.speakingSide}|${imgAPath}|${imgBPath}|${effScaleA}|${effScaleB}|${effShadow}`;
      let sceneFile = sceneCache.get(cacheKey);
      if (!sceneFile) {
        sceneFile = `scene_${sceneCounter++}.png`;
        buildScenePng({
          bgPath,
          imgAPath,
          imgBPath,
          panelPngPath,
          charAColor: charA.color,
          charBColor: charB.color,
          speakingSide: seg.speakingSide,
          scaleA: effScaleA,
          scaleB: effScaleB,
          shadow: effShadow,
          outPngPath: path.join(workDir, sceneFile)
        });
        sceneCache.set(cacheKey, sceneFile);
      }
      concatLines.push(`file '${sceneFile}'`);
      concatLines.push(`duration ${seg.dur.toFixed(3)}`);
    }
    if (concatLines.length >= 2) {
      concatLines.push(concatLines[concatLines.length - 2]);
    }

    fs.writeFileSync(path.join(workDir, 'concat.txt'), concatLines.join('\n'), 'utf8');
    fs.writeFileSync(path.join(workDir, 'subtitles.ass'), buildAssContent(tl, charA, charB, hasImgA, hasImgB, badgeWidths), 'utf8');
    logFn(`   🖼️ シーン画像 ${sceneCounter}パターン準備完了！ MP4へ書き出しています...`);

    const assFilter = assets.hasFonts ? 'fps=15,ass=subtitles.ass:fontsdir=../../fonts' : 'fps=15,ass=subtitles.ass';
    const isMp3Audio = audioPath.toLowerCase().endsWith('.mp3');
    const audioArgs = isMp3Audio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k'];
    const videoArgs = useNvenc
      ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23', '-pix_fmt', 'yuv420p']
      : ['-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'];

    const res = spawnSync('ffmpeg', [
      '-y',
      '-f', 'concat', '-safe', '0', '-i', 'concat.txt',
      '-i', audioPath,
      '-vf', assFilter,
      ...videoArgs,
      ...audioArgs,
      '-movflags', '+faststart',
      '-shortest',
      outMp4Path
    ], { cwd: workDir, stdio: 'inherit' });

    if (res.status !== 0) throw new Error(`ffmpeg 書き出しエラー (終了コード: ${res.status})`);
    const mb = (fs.statSync(outMp4Path).size / (1024 * 1024)).toFixed(1);
    logFn(`✅ 動画完成！ recordings\\${path.basename(outMp4Path)} (${mb} MB)`);
    return { mp4File: path.basename(outMp4Path), sizeMB: mb };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}