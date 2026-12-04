import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { BASE_DIR, TMP_DIR, sanitizeForSpeech, sleep } from './utils.mjs';

let spawnedChild = null;
let spawnedEngine = '';

export function findIrodoriDir(config) {
  const candidates = [
    config?.tts?.irodoriDir,
    path.join(BASE_DIR, 'Irodori-TTS-Server'),
    path.resolve(BASE_DIR, '..', 'OshiRadio', 'Irodori-TTS-Server')
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return '';
}

export function findOpenJtalkScript(config) {
  const candidates = [
    config?.tts?.openjtalkDir ? path.join(config.tts.openjtalkDir, 'studio.py') : '',
    path.join(BASE_DIR, 'openjtalk', 'studio.py'),
    'D:\\openjtalk\\studio.py'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

export function scanIrodoriLocalVoices(config) {
  const dir = findIrodoriDir(config);
  if (!dir) return [];
  const voicesDir = path.join(dir, 'voices');
  if (!fs.existsSync(voicesDir)) return [];
  return fs.readdirSync(voicesDir)
    .filter((f) => /\.(wav|mp3|flac|ogg|m4a)$/i.test(f))
    .sort()
    .map((f) => ({ id: f.replace(/\.[^.]+$/, ''), file: f, name: f }));
}

export function createSilentWavBuffer(sec = 0.3) {
  const sampleRate = 24000;
  const numSamples = Math.max(100, Math.floor(sampleRate * sec));
  const dataLen = numSamples * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLen, 40);
  return buf;
}

export async function checkTtsHealth(config) {
  const engine = config?.tts?.engine || 'openjtalk';

  if (engine === 'openjtalk') {
    const baseUrl = (config?.tts?.openjtalkUrl || 'http://127.0.0.1:5050').replace(/\/$/, '');
    try {
      const res = await fetch(`${baseUrl}/info`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const voices = (Array.isArray(data?.voices) ? data.voices : []).map((v) => ({ id: v, name: v }));
      return { ok: true, engine, voices, message: `OpenJTalk 接続OK (${voices.length}声種)` };
    } catch (e) {
      return { ok: false, engine, voices: [], message: `OpenJTalk 未接続 (${baseUrl}): ${e.message}` };
    }
  }

  if (engine === 'voicevox') {
    const baseUrl = (config?.tts?.voicevoxUrl || 'http://127.0.0.1:50021').replace(/\/$/, '');
    try {
      const res = await fetch(`${baseUrl}/speakers`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const speakers = await res.json();
      const voices = [];
      for (const sp of (Array.isArray(speakers) ? speakers : [])) {
        for (const st of (sp.styles || [])) {
          voices.push({ id: String(st.id), name: `${sp.name} (${st.name})` });
        }
      }
      return { ok: true, engine, voices, message: `VOICEVOX 接続OK (${voices.length}スタイル)` };
    } catch (e) {
      return { ok: false, engine, voices: [], message: `VOICEVOX 未接続 (${baseUrl}): ${e.message}` };
    }
  }

  // irodori
  const baseUrl = (config?.tts?.irodoriUrl || 'http://127.0.0.1:8088').replace(/\/$/, '');
  const localVoices = scanIrodoriLocalVoices(config);
  try {
    const [hRes, vRes] = await Promise.all([
      fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2500) }),
      fetch(`${baseUrl}/v1/voices`, { signal: AbortSignal.timeout(2500) })
    ]);
    const apiVoices = vRes.ok ? ((await vRes.json()).voices || []) : [];
    const seen = new Set();
    const merged = [];
    for (const v of [...apiVoices, ...localVoices]) {
      const key = String(v.id || v.name || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
    return { ok: hRes.ok, engine: 'irodori', voices: merged, message: `Irodori-TTS 接続OK (${merged.length}音声)` };
  } catch (e) {
    return { ok: false, engine: 'irodori', voices: localVoices, message: `Irodori-TTS 未接続 (${baseUrl}): ${e.message}` };
  }
}

export async function synthesizeSpeech({ config, charInfo, text }) {
  const engine = config?.tts?.engine || 'openjtalk';

  if (engine === 'openjtalk') {
    const baseUrl = (config?.tts?.openjtalkUrl || 'http://127.0.0.1:5050').replace(/\/$/, '');
    const cleanText = sanitizeForSpeech(text, { keepEmojis: false });
    if (!cleanText) return createSilentWavBuffer(0.3);

    const payload = {
      text: cleanText,
      voice_a: charInfo?.openjtalkVoice || 'mei_normal.htsvoice',
      half_tone: Number(charInfo?.openjtalkHalfTone ?? 0),
      alpha: Number(charInfo?.openjtalkAlpha ?? 0.50),
      gv_weight: Number(charInfo?.openjtalkGv ?? 0.80),
      speed: Number(charInfo?.speed ?? 1.0)
    };
    let lastErr = '';
    for (let retry = 0; retry < 3; retry++) {
      try {
        const res = await fetch(`${baseUrl}/synthesize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.ok) return Buffer.from(await res.arrayBuffer());
        lastErr = `HTTP ${res.status}: ${await res.text()}`;
      } catch (e) {
        lastErr = e.message;
      }
      if (retry < 2) await sleep(1500);
    }
    throw new Error(`OpenJTalk生成失敗: ${lastErr}`);
  }

  if (engine === 'voicevox') {
    const baseUrl = (config?.tts?.voicevoxUrl || 'http://127.0.0.1:50021').replace(/\/$/, '');
    const cleanText = sanitizeForSpeech(text, { keepEmojis: false });
    if (!cleanText) return createSilentWavBuffer(0.3);

    const speaker = encodeURIComponent(String(charInfo?.voicevoxSpeaker || '3'));
    let lastErr = '';
    for (let retry = 0; retry < 3; retry++) {
      try {
        const qRes = await fetch(`${baseUrl}/audio_query?speaker=${speaker}&text=${encodeURIComponent(cleanText)}`, {
          method: 'POST'
        });
        if (!qRes.ok) throw new Error(`audio_query HTTP ${qRes.status}`);
        const query = await qRes.json();
        query.speedScale = Number(charInfo?.speed ?? 1.0);

        const sRes = await fetch(`${baseUrl}/synthesis?speaker=${speaker}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(query)
        });
        if (!sRes.ok) throw new Error(`synthesis HTTP ${sRes.status}`);
        return Buffer.from(await sRes.arrayBuffer());
      } catch (e) {
        lastErr = e.message;
      }
      if (retry < 2) await sleep(1500);
    }
    throw new Error(`VOICEVOX生成失敗: ${lastErr}`);
  }

  // irodori
  const baseUrl = (config?.tts?.irodoriUrl || 'http://127.0.0.1:8088').replace(/\/$/, '');
  const cleanText = sanitizeForSpeech(text, { keepEmojis: true });
  if (!cleanText) return createSilentWavBuffer(0.3);

  const reqVoice = String(charInfo?.irodoriVoice || charInfo?.voice || 'none');
  const candidates = [reqVoice];
  if (reqVoice !== 'none') {
    const matched = scanIrodoriLocalVoices(config).find((v) => v.id === reqVoice || v.file === reqVoice);
    if (matched) {
      if (!candidates.includes(matched.id)) candidates.push(matched.id);
      if (!candidates.includes(matched.file)) candidates.push(matched.file);
    }
  }

  let lastErr = '';
  for (let retry = 0; retry < 3; retry++) {
    for (const vName of candidates) {
      try {
        const payload = {
          model: 'irodori-tts',
          input: cleanText,
          voice: vName,
          response_format: 'wav',
          speed: Number(charInfo?.speed ?? 1.0)
        };
        const caption = charInfo?.irodoriCaption ?? charInfo?.caption;
        const seed = charInfo?.irodoriSeed ?? charInfo?.seed;
        if (payload.voice === 'none' && caption) payload.caption = String(caption);
        if (seed !== undefined && seed !== '' && !isNaN(Number(seed))) payload.seed = Number(seed);

        const res = await fetch(`${baseUrl}/v1/audio/speech`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.ok) return Buffer.from(await res.arrayBuffer());
        lastErr = `HTTP ${res.status}: ${await res.text()}`;
        if (res.status !== 400 && res.status !== 404 && res.status !== 500) break;
      } catch (e) {
        lastErr = e.message;
      }
    }
    if (retry < 2) await sleep(3000);
  }
  throw new Error(`Irodori-TTS生成失敗: ${lastErr}`);
}

export function stopAutoStartedTts() {
  if (!spawnedChild || !spawnedChild.pid) return;
  try {
    spawnSync('taskkill', ['/PID', String(spawnedChild.pid), '/T', '/F'], { windowsHide: true });
  } catch {}
  spawnedChild = null;
  spawnedEngine = '';
}

export async function ensureTtsReadyForAuto(config, logFn = console.log) {
  const health = await checkTtsHealth(config);
  if (health.ok) {
    logFn(`✅ 声エンジン (${health.engine}) はすでに起動しています。`);
    return { started: false };
  }

  const engine = config?.tts?.engine || 'openjtalk';
  if (engine === 'openjtalk') {
    const pyScript = findOpenJtalkScript(config);
    if (!pyScript) {
      throw new Error('OpenJTalk (studio.py) が見つかりません。先に OpenJTalk を起動してください。');
    }
    logFn(`\n🔊 OpenJTalk をバックグラウンド起動中 (${pyScript})...`);
    const pyDir = path.dirname(pyScript);
    spawnedChild = spawn('python', ['studio.py', '--no-browser'], { cwd: pyDir, windowsHide: true, shell: true });
    spawnedEngine = 'openjtalk';
    for (let sec = 0; sec < 30; sec += 2) {
      await sleep(2000);
      const h = await checkTtsHealth(config);
      if (h.ok) {
        logFn('✅ OpenJTalk の準備が完了しました！');
        return { started: true, engine };
      }
    }
    stopAutoStartedTts();
    throw new Error('OpenJTalk の自動起動がタイムアウトしました。');
  }

  if (engine === 'irodori') {
    const iroDir = findIrodoriDir(config);
    if (!iroDir) {
      throw new Error('Irodori-TTS-Server が見つかりません。先に 声サーバー を起動してから実行してください。');
    }
    logFn(`\n🔊 Irodori-TTS を自動で起動しています (${iroDir})...`);
    const cacheParent = path.dirname(iroDir);
    const cacheRoot = path.join(cacheParent, 'cache');
    const logFile = path.join(TMP_DIR, 'tts_auto_server.log');
    const logStream = fs.createWriteStream(logFile, { flags: 'w' });

    const env = {
      ...process.env,
      HF_HOME: path.join(cacheRoot, 'huggingface'),
      UV_CACHE_DIR: path.join(cacheRoot, 'uv'),
      UV_PYTHON_INSTALL_DIR: path.join(cacheRoot, 'uv_python'),
      TORCH_HOME: path.join(cacheRoot, 'torch'),
      TEMP: TMP_DIR,
      TMP: TMP_DIR,
      IRODORI_HOST: '127.0.0.1',
      IRODORI_PORT: '8088',
      IRODORI_HF_CHECKPOINT: 'Aratako/Irodori-TTS-v4.1-Small-MF',
      IRODORI_MODEL_PRECISION: 'bf16',
      IRODORI_CODEC_PRECISION: 'bf16',
      IRODORI_PRELOAD: 'true',
      IRODORI_SDPA_CUDNN: '0',
      IRODORI_EMPTY_CACHE_INTERVAL: '1',
      IRODORI_DEFAULT_CHUNK_MIN_CHARS: '45',
      PYTORCH_CUDA_ALLOC_CONF: 'max_split_size_mb:128'
    };

    let exitedEarly = false;
    spawnedChild = spawn('uv', ['run', '--no-sync', 'python', '-m', 'irodori_openai_tts', '--host', '127.0.0.1', '--port', '8088'], {
      cwd: iroDir, env, windowsHide: true, shell: true
    });
    spawnedEngine = 'irodori';
    spawnedChild.stdout.pipe(logStream);
    spawnedChild.stderr.pipe(logStream);
    spawnedChild.on('exit', () => { exitedEarly = true; });

    for (let sec = 0; sec < 300; sec += 3) {
      if (exitedEarly) {
        let tail = '';
        try { tail = fs.readFileSync(logFile, 'utf8').slice(-400); } catch {}
        throw new Error(`Irodori-TTS が起動途中で終了しました:\n${tail}`);
      }
      const h = await checkTtsHealth(config);
      if (h.ok) {
        logFn(`\n✅ Irodori-TTS の起動が完了しました (${sec}秒)！`);
        return { started: true, engine };
      }
      if (process.stdout?.isTTY) process.stdout.write(`\r   モデル読み込み中... (${sec}秒経過)`);
      await sleep(3000);
    }
    stopAutoStartedTts();
    throw new Error('Irodori-TTS の起動が5分以内に完了しませんでした。');
  }

  throw new Error('VOICEVOX が起動していません。VOICEVOX を開いてから再実行してください。');
}