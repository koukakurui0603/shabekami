import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  BACKGROUNDS_DIR,
  BASE_DIR,
  BGM_DIR,
  CHARS_DIR,
  DICT_FILE,
  DOCS_DIR,
  IMAGES_DIR,
  REC_DIR,
  SCRIPTS_DIR,
  TMP_DIR,
  cleanDisplayText,
  ensureWorkspaceDirs,
  loadConfig,
  loadDictRules,
  processRubyTags,
  saveConfig,
  saveJson,
  scanWorkspaceAssets
} from './lib/utils.mjs';
import { generateSinglePart } from './lib/script_gen.mjs';
import { checkTtsHealth, synthesizeSpeech } from './lib/tts_engine.mjs';
import { bakeScriptToFile } from './lib/audio_bake.mjs';

const PORT = 3895;
const STUDIO_HTML = path.join(BASE_DIR, 'public', 'studio.html');
const PLAYER_HTML = path.join(BASE_DIR, 'public', 'player.html');

const SLOT_KEYS = ['normal', 'smile', 'smirk', 'angry', 'sad', 'surprised', 'annoyed', 'think'];
const ALLOWED_IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const ALLOWED_BGM_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac']);

ensureWorkspaceDirs();

const MIME_MAP = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.json': 'application/json; charset=utf-8'
};

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => { chunks.push(chunk); });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes = 150 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('ファイルサイズが大きすぎます（150MB上限）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStaticFile(req, res, fullPath) {
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  const range = req.headers.range;
  if (range) {
    const [sStr, eStr] = range.replace(/bytes=/, '').split('-');
    const start = parseInt(sStr, 10) || 0;
    let end = eStr ? parseInt(eStr, 10) : stat.size - 1;
    if (isNaN(end) || end >= stat.size) end = stat.size - 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': (end - start) + 1,
      'Content-Type': mime
    });
    return fs.createReadStream(fullPath, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  return fs.createReadStream(fullPath).pipe(res);
}

function saveCharacterSlotImages({ dirName, slots }) {
  const safeDir = path.basename(String(dirName || '').trim()).replace(/[\\/:*?"<>|]/g, '_');
  if (!safeDir) throw new Error('保存先フォルダ名が空です。');
  const targetDir = path.join(IMAGES_DIR, safeDir);
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

  const tmpStage = path.join(TMP_DIR, `img_stage_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(tmpStage, { recursive: true });

  try {
    const stagedFiles = [];
    const usedExisting = new Set();

    for (const key of SLOT_KEYS) {
      const slot = slots?.[key];
      if (!slot) continue;

      if (slot.sourceType === 'existing' && slot.existingFile) {
        const safeFile = path.basename(String(slot.existingFile));
        const srcPath = path.join(targetDir, safeFile);
        if (fs.existsSync(srcPath) && fs.statSync(srcPath).isFile()) {
          const ext = path.extname(safeFile).toLowerCase();
          const safeExt = ALLOWED_IMG_EXTS.has(ext) ? ext : '.png';
          const stageName = `${key}${safeExt}`;
          fs.copyFileSync(srcPath, path.join(tmpStage, stageName));
          stagedFiles.push(stageName);
          usedExisting.add(safeFile);
        }
      } else if (slot.sourceType === 'upload' && slot.dataBase64) {
        const rawExt = path.extname(String(slot.origName || '')).toLowerCase();
        const safeExt = ALLOWED_IMG_EXTS.has(rawExt) ? rawExt : '.png';
        const stageName = `${key}${safeExt}`;
        const buf = Buffer.from(String(slot.dataBase64), 'base64');
        fs.writeFileSync(path.join(tmpStage, stageName), buf);
        stagedFiles.push(stageName);
      }
    }

    for (const f of fs.readdirSync(targetDir)) {
      const stem = f.replace(/\.[^.]+$/, '').toLowerCase();
      if (SLOT_KEYS.includes(stem) || usedExisting.has(f)) {
        try { fs.unlinkSync(path.join(targetDir, f)); } catch {}
      }
    }
    for (const f of stagedFiles) {
      fs.copyFileSync(path.join(tmpStage, f), path.join(targetDir, f));
    }
    return safeDir;
  } finally {
    try { fs.rmSync(tmpStage, { recursive: true, force: true }); } catch {}
  }
}

function cleanupOldTempBgms() {
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(TMP_DIR)) {
      if (!f.startsWith('bgm_sel_')) continue;
      const p = path.join(TMP_DIR, f);
      const st = fs.statSync(p);
      if (now - st.mtimeMs > 6 * 60 * 60 * 1000) fs.unlinkSync(p);
    }
  } catch {}
}

let recJob = {
  active: false, cancelRequested: false, done: 0, total: 0,
  statusText: '待機中', savedFile: '', timelineFile: '', error: ''
};

let videoJob = {
  active: false, statusText: '待機中',
  timelineFile: '', mp4File: '', error: ''
};

async function startRecordJob(body) {
  const cfg = body.configOverride ? { ...loadConfig(), ...body.configOverride } : loadConfig();
  const script = {
    title: body.title || 'しゃべかみ',
    charAName: body.charA?.name || 'A',
    charBName: body.charB?.name || 'B',
    charA: body.charA,
    charB: body.charB,
    stage: body.stage,
    lines: body.lines
  };

  let bgmPath = '';
  if (body.bgmMode === 'file') {
    if (body.bgmTempFile) {
      const cand = path.join(TMP_DIR, path.basename(String(body.bgmTempFile)));
      if (fs.existsSync(cand)) bgmPath = cand;
    } else if (body.bgmFile) {
      const cand = path.join(BGM_DIR, path.basename(String(body.bgmFile)));
      if (fs.existsSync(cand)) bgmPath = cand;
    }
  }

  try {
    const result = await bakeScriptToFile({
      script,
      config: cfg,
      pauseMs: Number(body.pauseMs) || 350,
      bgmMode: body.bgmMode,
      bgmPath,
      bgmDisplayName: body.bgmDisplayName || '',
      stage: body.stage,
      shouldCancel: () => recJob.cancelRequested,
      onProgress: ({ done, total, speakerName }) => {
        recJob.done = done;
        recJob.total = total;
        recJob.statusText = done < total
          ? `収録中 (${done + 1} / ${total}): ${speakerName}`
          : '音量揃え＆仕上げ中...';
      },
      logFn: (msg) => console.log(msg)
    });

    if (result.cancelled) {
      recJob.statusText = '収録を中断しました。';
    } else {
      recJob.savedFile = result.audioFile;
      recJob.timelineFile = result.timelineFile;
      recJob.statusText = `収録完了！ ${result.audioFile} (${Math.floor(result.durationSec / 60)}分${Math.round(result.durationSec % 60)}秒)`;
    }
  } catch (err) {
    recJob.error = err.message;
    recJob.statusText = `収録エラー: ${err.message}`;
  } finally {
    recJob.active = false;
  }
}

function startVideoJob(body) {
  const tlFile = path.basename(String(body.timelineFile || ''));
  const baseName = tlFile.replace(/\.timeline\.json$/i, '');
  const jobPayload = {
    timelineFile: tlFile,
    bgFile: body.bgFile,
    scaleA: body.scaleA,
    scaleB: body.scaleB,
    shadow: body.shadow
  };

  videoJob = {
    active: true,
    statusText: `MP4書き出し準備中 (${tlFile})...`,
    timelineFile: tlFile,
    mp4File: '',
    error: ''
  };

  const child = spawn(process.execPath, ['cli_make_video.mjs'], {
    cwd: BASE_DIR,
    env: { ...process.env, SHABEKAMI_VIDEO_JOB: JSON.stringify(jobPayload) },
    windowsHide: true
  });

  const handleChunk = (buf) => {
    const text = buf.toString('utf8');
    process.stdout.write(text);
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length > 0) {
      const last = lines[lines.length - 1];
      if (!last.startsWith('frame=') && !last.startsWith('[')) {
        videoJob.statusText = last.slice(0, 120);
      } else if (last.startsWith('frame=')) {
        videoJob.statusText = `MP4エンコード中... (${last.slice(0, 60)})`;
      }
    }
  };
  child.stdout.on('data', handleChunk);
  child.stderr.on('data', handleChunk);

  child.on('close', (code) => {
    videoJob.active = false;
    if (code === 0) {
      videoJob.mp4File = `${baseName}.mp4`;
      videoJob.statusText = `MP4書き出し完了！ recordings\\${videoJob.mp4File}`;
    } else {
      videoJob.error = `動画書き出しエラー (コード ${code})`;
      videoJob.statusText = videoJob.error;
    }
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && pathname === '/') {
    if (!fs.existsSync(STUDIO_HTML)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('public/studio.html が見つかりません。');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(STUDIO_HTML).pipe(res);
  }
  if (req.method === 'GET' && pathname === '/player') {
    if (!fs.existsSync(PLAYER_HTML)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('public/player.html が見つかりません。');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(PLAYER_HTML).pipe(res);
  }
  if (req.method === 'GET' && pathname === '/studio.css') {
    return serveStaticFile(req, res, path.join(BASE_DIR, 'public', 'studio.css'));
  }
  if (req.method === 'GET' && pathname.startsWith('/js/')) {
    const fileName = path.basename(decodeURIComponent(pathname.slice('/js/'.length)));
    return serveStaticFile(req, res, path.join(BASE_DIR, 'public', 'js', fileName));
  }

  if (req.method === 'GET' && pathname === '/api/config') return sendJson(res, 200, loadConfig());
  if (req.method === 'POST' && pathname === '/api/config') {
    try { saveConfig(await readBody(req)); return sendJson(res, 200, { ok: true }); }
    catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'GET' && pathname === '/api/assets') {
    return sendJson(res, 200, { ...scanWorkspaceAssets(), dictRules: loadDictRules() });
  }
  if (req.method === 'POST' && pathname === '/api/images/save') {
    try {
      const savedDir = saveCharacterSlotImages(await readBody(req));
      const ast = scanWorkspaceAssets();
      return sendJson(res, 200, { ok: true, dirName: savedDir, dirNames: ast.dirNames, imageDirs: ast.imageDirs });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'POST' && pathname === '/api/backgrounds/upload') {
    try {
      const { filename, dataBase64 } = await readBody(req);
      const rawName = path.basename(String(filename || 'bg.png')).replace(/[\\/:*?"<>|]/g, '_');
      const ext = path.extname(rawName).toLowerCase();
      const safeExt = ALLOWED_IMG_EXTS.has(ext) ? ext : '.png';
      const stem = rawName.replace(/\.[^.]+$/, '') || 'bg';
      const finalName = `${stem}${safeExt}`;
      fs.writeFileSync(path.join(BACKGROUNDS_DIR, finalName), Buffer.from(String(dataBase64 || ''), 'base64'));
      const ast = scanWorkspaceAssets();
      return sendJson(res, 200, { ok: true, filename: finalName, backgrounds: ast.backgrounds });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'POST' && pathname === '/api/bgm/upload-temp') {
    try {
      cleanupOldTempBgms();
      const rawName = decodeURIComponent(String(req.headers['x-filename'] || 'bgm.mp3'));
      const cleanName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_');
      const ext = path.extname(cleanName).toLowerCase();
      if (!ALLOWED_BGM_EXTS.has(ext)) {
        return sendJson(res, 400, { error: '対応していない音声拡張子です（mp3 / wav / m4a / ogg / flac / aac）。' });
      }
      const buf = await readRawBody(req);
      const tempFile = `bgm_sel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`;
      fs.writeFileSync(path.join(TMP_DIR, tempFile), buf);
      return sendJson(res, 200, { ok: true, tempFile, originalName: cleanName });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    const cfg = loadConfig();
    const qEng = reqUrl.searchParams.get('engine');
    if (qEng) cfg.tts.engine = qEng;
    return sendJson(res, 200, await checkTtsHealth(cfg));
  }

  if (req.method === 'POST' && pathname === '/api/chars') {
    try {
      const { filename, content } = await readBody(req);
      const safe = path.basename(String(filename || 'char.md')).replace(/[\\/:*?"<>|]/g, '_');
      const finalName = /\.(md|txt)$/i.test(safe) ? safe : `${safe}.md`;
      fs.writeFileSync(path.join(CHARS_DIR, finalName), String(content || ''), 'utf8');
      return sendJson(res, 200, { ok: true, filename: finalName, chars: scanWorkspaceAssets().chars });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'POST' && pathname === '/api/docs') {
    try {
      const { filename, content } = await readBody(req);
      const safe = path.basename(String(filename || 'doc.md')).replace(/[\\/:*?"<>|]/g, '_');
      const finalName = /\.(md|txt)$/i.test(safe) ? safe : `${safe}.md`;
      fs.writeFileSync(path.join(DOCS_DIR, finalName), String(content || ''), 'utf8');
      return sendJson(res, 200, { ok: true, filename: finalName, docs: scanWorkspaceAssets().docs });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }

  if (req.method === 'GET' && pathname === '/api/dict') {
    const content = fs.existsSync(DICT_FILE) ? fs.readFileSync(DICT_FILE, 'utf8') : '';
    return sendJson(res, 200, { content });
  }
  if (req.method === 'POST' && pathname === '/api/dict') {
    try {
      const { content } = await readBody(req);
      fs.writeFileSync(DICT_FILE, String(content || ''), 'utf8');
      return sendJson(res, 200, { ok: true });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'POST' && pathname === '/api/dict/parse-ruby') {
    try {
      const { text } = await readBody(req);
      const resRuby = processRubyTags(text, true);
      return sendJson(res, 200, {
        display: cleanDisplayText(resRuby.display),
        speech: resRuby.speech,
        addedDict: resRuby.addedDict
      });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }

  if (req.method === 'POST' && pathname === '/api/scripts/save') {
    try {
      const body = await readBody(req);
      const lines = Array.isArray(body.lines) ? body.lines : [];
      if (!lines.length) return sendJson(res, 400, { error: '台本が空です。' });

      const addedAll = [];
      const cleanedLines = lines.map((l) => {
        const sp = String(l.speaker || '').toUpperCase() === 'B' ? 'B' : 'A';
        const dRes = processRubyTags(l.display ?? l.text ?? l.speech ?? '', true);
        const sRes = processRubyTags(l.speech ?? l.text ?? l.display ?? '', true);
        addedAll.push(...dRes.addedDict, ...sRes.addedDict);
        const display = cleanDisplayText(dRes.display) || cleanDisplayText(sRes.display);
        const speech = sRes.speech || dRes.speech || display;
        const item = { speaker: sp, display, speech };
        if (l.bg) item.bg = String(l.bg).trim();
        return item;
      });

      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const safeTitle = String(body.title || 'script').replace(/[\\/:*?"<>|]/g, '_').slice(0, 26);
      const fileName = `${stamp}_${safeTitle}.json`;

      saveJson(path.join(SCRIPTS_DIR, fileName), {
        version: 2, createdAt: now.toISOString(), title: body.title || safeTitle,
        charAName: body.charA?.name || 'A', charBName: body.charB?.name || 'B',
        charA: body.charA, charB: body.charB, lines: cleanedLines
      });
      return sendJson(res, 200, { ok: true, filename: fileName, addedDict: addedAll });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }

  if (req.method === 'POST' && pathname === '/api/tts') {
    try {
      const body = await readBody(req);
      const cfg = loadConfig();
      if (body.ttsOverride) cfg.tts = { ...cfg.tts, ...body.ttsOverride };
      const buf = await synthesizeSpeech({ config: cfg, charInfo: body.charInfo || body, text: body.text || '' });
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': buf.length });
      return res.end(buf);
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }

  if (req.method === 'POST' && pathname === '/api/generate-dialogue') {
    try {
      const b = await readBody(req);
      console.log(`\n📝 [スタジオ] AI台本生成リクエスト (${b.mode || 'radio'} / 約${Number(b.linesCount) || 16}セリフ)`);
      const result = await generateSinglePart({
        llm: b.llm, preset: b.preset, mode: b.mode || 'radio',
        topic: b.topic || '', docText: b.docText || '', docFile: b.docFile || '',
        otayori: b.otayori || '', isAutoFromCharMd: Boolean(b.isAutoFromCharMd),
        history: b.history || [], linesCount: Number(b.linesCount) || 16,
        sectionHint: b.sectionHint || '', rateLimitPolicy: 'fail_fast'
      });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, err.retryable ? 503 : 500, {
        error: err.message,
        retryable: Boolean(err.retryable)
      });
    }
  }

  if (req.method === 'POST' && pathname === '/api/record-start') {
    if (recJob.active) return sendJson(res, 409, { error: '現在すでに収録中です。' });
    try {
      const body = await readBody(req);
      if (!Array.isArray(body.lines) || !body.lines.length) return sendJson(res, 400, { error: '台本が空です。' });
      recJob = {
        active: true, cancelRequested: false, done: 0, total: body.lines.length,
        statusText: '収録を開始します...', savedFile: '', timelineFile: '', error: ''
      };
      startRecordJob(body);
      return sendJson(res, 200, { ok: true });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'GET' && pathname === '/api/record-status') {
    return sendJson(res, 200, { ...recJob, recordings: scanWorkspaceAssets().recordings });
  }
  if (req.method === 'POST' && pathname === '/api/record-cancel') {
    recJob.cancelRequested = true;
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && pathname === '/api/video/make') {
    if (videoJob.active) return sendJson(res, 409, { error: '現在別の動画を書き出し中です。' });
    try {
      const body = await readBody(req);
      if (!body.timelineFile) return sendJson(res, 400, { error: 'タイムラインファイルが指定されていません。' });
      startVideoJob(body);
      return sendJson(res, 200, { ok: true });
    } catch (err) { return sendJson(res, 500, { error: err.message }); }
  }
  if (req.method === 'GET' && pathname === '/api/video/status') {
    return sendJson(res, 200, { ...videoJob, recordings: scanWorkspaceAssets().recordings });
  }

  if (req.method === 'GET' && pathname.startsWith('/recordings/')) {
    const fileName = path.basename(decodeURIComponent(pathname.slice('/recordings/'.length)));
    return serveStaticFile(req, res, path.join(REC_DIR, fileName));
  }
  if (req.method === 'GET' && pathname.startsWith('/backgrounds/')) {
    const fileName = path.basename(decodeURIComponent(pathname.slice('/backgrounds/'.length)));
    return serveStaticFile(req, res, path.join(BACKGROUNDS_DIR, fileName));
  }
  if (req.method === 'GET' && pathname.startsWith('/bgm/')) {
    const fileName = path.basename(decodeURIComponent(pathname.slice('/bgm/'.length)));
    return serveStaticFile(req, res, path.join(BGM_DIR, fileName));
  }
  if (req.method === 'GET' && pathname.startsWith('/images/')) {
    const parts = pathname.slice('/images/'.length).split('/').filter(Boolean);
    if (parts.length === 2) {
      const dir = path.basename(decodeURIComponent(parts[0]));
      const file = path.basename(decodeURIComponent(parts[1]));
      return serveStaticFile(req, res, path.join(IMAGES_DIR, dir, file));
    }
    res.writeHead(404);
    return res.end('Not Found');
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`しゃべかみ Studio running at http://127.0.0.1:${PORT}`);
});