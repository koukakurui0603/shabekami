import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  BGM_DIR,
  REC_DIR,
  TMP_DIR,
  cleanDisplayText,
  detectEmotion,
  processRubyTags,
  saveJson
} from './utils.mjs';
import { synthesizeSpeech } from './tts_engine.mjs';

const BASE_TARGET_VOICE_RMS = 0.13;
const MAX_VOICE_GAIN = 6.0;
const BASE_TARGET_BGM_DB = -41.0;
const BASE_FALLBACK_BGM_VOL = 0.06;

export function parseWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('有効なWAVデータではありません');
  }
  let offset = 12;
  let fmtChunk = null;
  let dataChunk = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(buf.length, bodyStart + size);
    if (id === 'fmt ') fmtChunk = buf.subarray(bodyStart, bodyEnd);
    else if (id === 'data') dataChunk = buf.subarray(bodyStart, bodyEnd);
    offset = bodyStart + size + (size % 2);
  }
  if (!fmtChunk || !dataChunk) throw new Error('WAVチャンク解析に失敗しました');
  return {
    channels: fmtChunk.readUInt16LE(2),
    sampleRate: fmtChunk.readUInt32LE(4),
    byteRate: fmtChunk.readUInt32LE(8),
    blockAlign: fmtChunk.readUInt16LE(12),
    bitsPerSample: fmtChunk.readUInt16LE(14),
    data: dataChunk
  };
}

function buildWav(fmt, pcmBuffers) {
  const totalDataLen = pcmBuffers.reduce((s, b) => s + b.length, 0);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + totalDataLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(fmt.channels, 22);
  header.writeUInt32LE(fmt.sampleRate, 24);
  header.writeUInt32LE(fmt.byteRate, 28);
  header.writeUInt16LE(fmt.blockAlign, 32);
  header.writeUInt16LE(fmt.bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(totalDataLen, 40);
  return Buffer.concat([header, ...pcmBuffers]);
}

function resampleWavBuffer(wavBuf, targetFmt) {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const inPath = path.join(TMP_DIR, `rs_in_${stamp}.wav`);
  const outPath = path.join(TMP_DIR, `rs_out_${stamp}.wav`);
  try {
    fs.writeFileSync(inPath, wavBuf);
    const res = spawnSync('ffmpeg', [
      '-y', '-i', inPath,
      '-ar', String(targetFmt.sampleRate),
      '-ac', String(targetFmt.channels),
      '-sample_fmt', 's16',
      outPath
    ], { windowsHide: true });
    if (res.status === 0 && fs.existsSync(outPath)) {
      return parseWav(fs.readFileSync(outPath));
    }
  } finally {
    try { fs.unlinkSync(inPath); } catch {}
    try { fs.unlinkSync(outPath); } catch {}
  }
  return null;
}

function measureVoiceSegment(buf, bitsPerSample) {
  if (bitsPerSample !== 16) return { activeSumSq: 0, activeCount: 0 };
  let activeSumSq = 0;
  let activeCount = 0;
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const sample = buf.readInt16LE(i) / 32768;
    if (Math.abs(sample) >= 0.005) {
      activeSumSq += sample * sample;
      activeCount++;
    }
  }
  return { activeSumSq, activeCount };
}

function calcSpeakerGain(segments, speaker, bitsPerSample, targetVoiceRms) {
  if (bitsPerSample !== 16) return 1.0;
  let totalSumSq = 0;
  let totalCount = 0;
  for (const seg of segments) {
    if (seg.speaker !== speaker) continue;
    const m = measureVoiceSegment(seg.parsed.data, bitsPerSample);
    totalSumSq += m.activeSumSq;
    totalCount += m.activeCount;
  }
  if (totalCount === 0) return 1.0;
  const activeRms = Math.sqrt(totalSumSq / totalCount);
  if (activeRms <= 0.0001) return 1.0;
  return Math.min(MAX_VOICE_GAIN, Math.max(0.25, targetVoiceRms / activeRms));
}

function applyGainWithSoftLimiter(buf, gain, bitsPerSample) {
  if (bitsPerSample !== 16 || Math.abs(gain - 1.0) < 0.02) return buf;
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i + 1 < buf.length; i += 2) {
    let val = (buf.readInt16LE(i) / 32768) * gain;
    if (val > 0.90) val = 0.90 + 0.08 * Math.tanh((val - 0.90) / 0.08);
    else if (val < -0.90) val = -0.90 - 0.08 * Math.tanh((-val - 0.90) / 0.08);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(val * 32767))), i);
  }
  return out;
}

export function hasFfmpeg() {
  return spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
}

export function listBgmPaths() {
  if (!fs.existsSync(BGM_DIR)) return [];
  return fs.readdirSync(BGM_DIR)
    .filter((f) => /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(f))
    .map((f) => path.join(BGM_DIR, f));
}

function calcBgmLinearVolume(bgmPath, bgmPct) {
  const scale = bgmPct / 100;
  const targetDb = BASE_TARGET_BGM_DB + 20 * Math.log10(Math.max(0.01, scale));
  try {
    const res = spawnSync('ffmpeg', [
      '-t', '180', '-i', bgmPath, '-af', 'volumedetect', '-f', 'null', '-'
    ], { windowsHide: true, encoding: 'utf8' });
    const log = (res.stderr || '') + '\n' + (res.stdout || '');
    const m = log.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
    if (m) {
      const meanDb = Number(m[1]);
      const linear = Math.pow(10, (targetDb - meanDb) / 20);
      return { vol: Math.max(0.005, Math.min(0.50, linear)), meanDb };
    }
  } catch {}
  return { vol: Math.max(0.005, Math.min(0.50, BASE_FALLBACK_BGM_VOL * scale)), meanDb: null };
}

function mixWithFfmpeg(voiceWavPath, outMp3Path, durationSec, bgmPath, bgmVol) {
  if (bgmPath && bgmVol > 0) {
    const fadeOutStart = Math.max(0, durationSec - 2.5).toFixed(2);
    const filter = [
      `[0:a]aresample=44100,aformat=channel_layouts=stereo[v]`,
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgmVol.toFixed(4)},afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart}:d=2.5[b]`,
      `[v][b]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[out]`
    ].join(';');

    const res = spawnSync('ffmpeg', [
      '-y', '-i', voiceWavPath, '-stream_loop', '-1', '-i', bgmPath,
      '-filter_complex', filter, '-map', '[out]',
      '-t', durationSec.toFixed(2),
      '-codec:a', 'libmp3lame', '-b:a', '192k',
      outMp3Path
    ], { windowsHide: true });
    if (res.status === 0) return true;
  }

  const resVoice = spawnSync('ffmpeg', [
    '-y', '-i', voiceWavPath,
    '-codec:a', 'libmp3lame', '-b:a', '192k',
    outMp3Path
  ], { windowsHide: true });
  return resVoice.status === 0;
}

export function resolveCharsForBake(script, config) {
  const presets = Array.isArray(config?.presets) ? config.presets : [];
  const matched = presets.find((p) =>
    p.charA?.name === script.charAName && p.charB?.name === script.charBName
  );
  if (matched) {
    return {
      charA: { ...(script.charA || {}), ...matched.charA },
      charB: { ...(script.charB || {}), ...matched.charB }
    };
  }
  return {
    charA: script.charA || presets[0]?.charA || { name: script.charAName || 'A', color: '#fb7185', speed: 1.0 },
    charB: script.charB || presets[0]?.charB || { name: script.charBName || 'B', color: '#38bdf8', speed: 1.0 }
  };
}

function resolveBgmSelection({ bgmMode, bgmPath, bgmDisplayName, config, bgms, bgmPct, ffmpegOk, logFn }) {
  if (!ffmpegOk || bgmPct <= 0) return { path: null, name: '' };

  const mode = bgmMode || config?.audio?.bgmMode || 'random';
  if (mode === 'none') return { path: null, name: '' };

  if (mode === 'file') {
    if (bgmPath && fs.existsSync(bgmPath)) {
      return { path: bgmPath, name: bgmDisplayName || path.basename(bgmPath) };
    }
    const cfgFile = config?.audio?.bgmFile;
    if (cfgFile) {
      const candidate = path.join(BGM_DIR, path.basename(cfgFile));
      if (fs.existsSync(candidate)) {
        return { path: candidate, name: path.basename(candidate) };
      }
    }
    logFn('  ⚠️ 指定されたBGMファイルが見つからないため、BGMなしで収録します。');
    return { path: null, name: '' };
  }

  // random
  if (bgms.length > 0) {
    const picked = bgms[Math.floor(Math.random() * bgms.length)];
    return { path: picked, name: path.basename(picked) };
  }
  return { path: null, name: '' };
}

export async function bakeScriptToFile({
  script,
  config,
  pauseMs = 350,
  bgmMode,
  bgmPath,
  bgmDisplayName,
  stage,
  onProgress,
  shouldCancel,
  logFn = console.log
}) {
  const lines = Array.isArray(script?.lines) ? script.lines : [];
  if (!lines.length) throw new Error('台本が空です。');

  const { charA, charB } = resolveCharsForBake(script, config);
  const voicePct = Math.max(30, Math.min(250, Number(config?.audio?.voicePercent) || 100));
  const bgmPct = (config?.audio?.bgmPercent !== undefined && config?.audio?.bgmPercent !== '')
    ? Math.max(0, Math.min(300, Number(config.audio.bgmPercent)))
    : 100;
  const targetVoiceRms = Math.min(0.22, BASE_TARGET_VOICE_RMS * (voicePct / 100));

  const ffmpegOk = hasFfmpeg();
  const bgms = listBgmPaths();
  const selectedBgm = resolveBgmSelection({ bgmMode, bgmPath, bgmDisplayName, config, bgms, bgmPct, ffmpegOk, logFn });
  const segments = [];
  let baseFmt = null;

  for (let i = 0; i < lines.length; i++) {
    if (shouldCancel && shouldCancel()) return { cancelled: true };

    const line = lines[i];
    const sp = String(line.speaker || '').toUpperCase() === 'B' ? 'B' : 'A';
    const ch = sp === 'A' ? charA : charB;

    const rawSpeech = String(line.speech ?? line.text ?? line.display ?? '').trim();
    const rawDisplay = String(line.display ?? line.text ?? rawSpeech).trim();
    const dRuby = processRubyTags(rawDisplay, true);
    const sRuby = processRubyTags(rawSpeech, true);
    const displayText = cleanDisplayText(dRuby.display) || cleanDisplayText(sRuby.display) || rawSpeech;
    const speechText = sRuby.speech || dRuby.speech || displayText;
    const { emotion, emoji } = detectEmotion(rawSpeech || speechText);
    const bg = String(line.bg || '').trim();

    if (onProgress) {
      onProgress({ done: i, total: lines.length, speakerName: ch.name });
    }

    const wavBuf = await synthesizeSpeech({ config, charInfo: ch, text: speechText });
    let parsed = parseWav(wavBuf);

    if (!baseFmt) {
      baseFmt = parsed;
    } else if (
      parsed.sampleRate !== baseFmt.sampleRate ||
      parsed.channels !== baseFmt.channels ||
      parsed.bitsPerSample !== baseFmt.bitsPerSample
    ) {
      if (ffmpegOk) {
        const resampled = resampleWavBuffer(wavBuf, baseFmt);
        if (resampled) parsed = resampled;
      }
    }

    segments.push({
      index: i,
      speaker: sp,
      speakerName: ch.name,
      display: displayText,
      emotion,
      emoji,
      bg,
      parsed
    });
  }

  if (onProgress) {
    onProgress({ done: lines.length, total: lines.length, speakerName: '仕上げ中' });
  }

  const gainA = calcSpeakerGain(segments, 'A', baseFmt.bitsPerSample, targetVoiceRms);
  const gainB = calcSpeakerGain(segments, 'B', baseFmt.bitsPerSample, targetVoiceRms);
  logFn(`  🔊 声の音量自動揃え: ${charA.name} x${gainA.toFixed(2)} / ${charB.name} x${gainB.toFixed(2)}`);

  const useBgm = Boolean(ffmpegOk && bgmPct > 0 && selectedBgm.path);
  const introSec = useBgm ? 1.5 : 0.6;
  const outroSec = useBgm ? 2.2 : 1.0;

  const introBuf = Buffer.alloc(Math.floor(baseFmt.sampleRate * introSec) * baseFmt.blockAlign);
  const gapBuf = Buffer.alloc(Math.floor(baseFmt.sampleRate * (pauseMs / 1000)) * baseFmt.blockAlign);
  const outroBuf = Buffer.alloc(Math.floor(baseFmt.sampleRate * outroSec) * baseFmt.blockAlign);

  const pcmList = [introBuf];
  const timelineEntries = [];
  let bytePos = introBuf.length;

  for (const seg of segments) {
    const g = seg.speaker === 'A' ? gainA : gainB;
    const adjustedPcm = applyGainWithSoftLimiter(seg.parsed.data, g, baseFmt.bitsPerSample);
    const startSec = Number((bytePos / baseFmt.byteRate).toFixed(3));
    const endSec = Number(((bytePos + adjustedPcm.length) / baseFmt.byteRate).toFixed(3));

    const entry = {
      index: seg.index,
      speaker: seg.speaker,
      speakerName: seg.speakerName,
      display: seg.display,
      emotion: seg.emotion,
      emoji: seg.emoji,
      startSec,
      endSec
    };
    if (seg.bg) entry.bg = seg.bg;
    timelineEntries.push(entry);

    pcmList.push(adjustedPcm);
    pcmList.push(gapBuf);
    bytePos += adjustedPcm.length + gapBuf.length;
  }
  pcmList.push(outroBuf);

  const rawWav = buildWav(baseFmt, pcmList);
  const durationSec = Number((pcmList.reduce((s, b) => s + b.length, 0) / baseFmt.byteRate).toFixed(3));

  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const safeTitle = String(script.title || 'shabekami').replace(/[\\/:*?"<>|]/g, '_').slice(0, 26);
  const baseOutName = `${stamp}_${safeTitle}`;

  let savedAudioFile = `${baseOutName}.wav`;
  let usedBgmName = '';

  if (ffmpegOk) {
    const tmpWav = path.join(TMP_DIR, `voice_tmp_${stamp}.wav`);
    const outMp3 = path.join(REC_DIR, `${baseOutName}.mp3`);
    fs.writeFileSync(tmpWav, rawWav);

    let bgmVol = 0;
    if (selectedBgm.path) {
      usedBgmName = selectedBgm.name;
      const info = calcBgmLinearVolume(selectedBgm.path, bgmPct);
      bgmVol = info.vol;
      const dbStr = info.meanDb !== null ? `${info.meanDb}dB → ` : '';
      logFn(`  🎵 BGM合成中 (${dbStr}倍率${(bgmVol * 100).toFixed(1)}%): ${usedBgmName}`);
    } else {
      logFn('  🎵 MP3へ変換中...');
    }

    const ok = mixWithFfmpeg(tmpWav, outMp3, durationSec, selectedBgm.path, bgmVol);
    try { fs.unlinkSync(tmpWav); } catch {}

    if (ok) {
      savedAudioFile = `${baseOutName}.mp3`;
    } else {
      fs.writeFileSync(path.join(REC_DIR, savedAudioFile), rawWav);
    }
  } else {
    fs.writeFileSync(path.join(REC_DIR, savedAudioFile), rawWav);
  }

  const effectiveStage = {
    bgFile: stage?.bgFile ?? script?.stage?.bgFile ?? config?.stage?.bgFile ?? '',
    scaleA: Math.max(30, Math.min(180, Number(stage?.scaleA ?? script?.stage?.scaleA ?? config?.stage?.scaleA) || 100)),
    scaleB: Math.max(30, Math.min(180, Number(stage?.scaleB ?? script?.stage?.scaleB ?? config?.stage?.scaleB) || 100)),
    shadow: (stage?.shadow ?? script?.stage?.shadow ?? config?.stage?.shadow) !== false
  };

  const timelineFile = `${baseOutName}.timeline.json`;
  saveJson(path.join(REC_DIR, timelineFile), {
    version: 1,
    title: script.title || safeTitle,
    createdAt: now.toISOString(),
    ttsEngine: config?.tts?.engine || 'openjtalk',
    audioFile: savedAudioFile,
    durationSec,
    bgmFile: usedBgmName,
    stage: effectiveStage,
    charA: {
      name: charA.name,
      color: charA.color || '#fb7185',
      imageDir: charA.imageDir || charA.name
    },
    charB: {
      name: charB.name,
      color: charB.color || '#38bdf8',
      imageDir: charB.imageDir || charB.name
    },
    entries: timelineEntries
  });

  return {
    cancelled: false,
    audioFile: savedAudioFile,
    timelineFile,
    durationSec,
    bgmFile: usedBgmName
  };
}