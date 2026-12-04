import {
  $,
  appState,
  uiHooks,
  escapeHtml,
  getCurPreset,
  collectStageFromForm,
  collectFormIntoConfig,
  fetchTtsUrl
} from './state.js';
import { getCurrentLines, parsePlainTextToLines } from './script_editor.js';

let recPollTimer = null;
let videoPollTimer = null;
let tempBgmObjectUrl = '';

const playState = {
  running: false, mode: 'script', sessionId: 0,
  queue: [], cursor: 0, history: [], otayoriQueue: [],
  prefetchMap: new Map(), currentAudio: null, skipResolve: null, isGeneratingBatch: false
};

function getTargetTimelineFile() {
  if (appState.latestTimelineFile) return appState.latestTimelineFile;
  const first = (appState.assets?.recordings || []).find((r) => r.hasTimeline);
  return first ? first.timelineFile : '';
}

function updateOutputButtonsUi(videoActive = false) {
  const targetTl = getTargetTimelineFile();
  const hasAnyTl = Boolean(targetTl);
  if ($('btn-open-player-main')) {
    $('btn-open-player-main').title = hasAnyTl
      ? `対象: ${targetTl}`
      : '紙芝居プレイヤーを開きます';
  }
  if ($('btn-make-mp4-main')) {
    $('btn-make-mp4-main').disabled = videoActive || !hasAnyTl;
    $('btn-make-mp4-main').title = hasAnyTl
      ? `対象: ${targetTl}（現在の背景・キャラ設定でMP4出力）`
      : '先に一括収録でタイムラインを作成してください';
  }
}

export function syncBgmSelectOptions() {
  const sel = $('bgm-mode-select');
  const label = $('bgm-selected-label');
  const toggleBtn = $('btn-bgm-toggle');
  const bgmAudio = $('bgm-audio');
  if (!sel || !label || !toggleBtn || !bgmAudio) return;

  const bgms = appState.assets?.bgms || [];
  const bs = appState.bgmSelection;

  const opts = [
    `<option value="random">🎲 bgm/ フォルダからランダム (${bgms.length}曲)</option>`,
    `<option value="none">🔇 BGMなし</option>`,
    ...bgms.map((b) => `<option value="dir:${escapeHtml(b)}">🎵 bgm/${escapeHtml(b)}</option>`)
  ];
  if (bs.source === 'temp' && bs.tempFile) {
    opts.push(`<option value="temp">📂 選択中: ${escapeHtml(bs.displayName)}</option>`);
  }
  sel.innerHTML = opts.join('');

  if (bs.source === 'none') sel.value = 'none';
  else if (bs.source === 'temp') sel.value = 'temp';
  else if (bs.source === 'dir' && bgms.includes(bs.file)) sel.value = `dir:${bs.file}`;
  else sel.value = 'random';

  label.textContent = `選択中: ${bs.displayName}`;

  if (bs.source === 'none') {
    bgmAudio.pause();
    bgmAudio.removeAttribute('src');
    toggleBtn.disabled = true;
    toggleBtn.textContent = '▶ 試聴';
  } else if (bs.source === 'dir') {
    const nextUrl = `/bgm/${encodeURIComponent(bs.file)}`;
    if (!bgmAudio.src.endsWith(nextUrl)) {
      bgmAudio.pause();
      bgmAudio.src = nextUrl;
      toggleBtn.textContent = '▶ 試聴';
    }
    toggleBtn.disabled = false;
  } else if (bs.source === 'temp') {
    if (tempBgmObjectUrl && bgmAudio.src !== tempBgmObjectUrl) {
      bgmAudio.pause();
      bgmAudio.src = tempBgmObjectUrl;
      toggleBtn.textContent = '▶ 試聴';
    }
    toggleBtn.disabled = !tempBgmObjectUrl;
  } else {
    if (bgms.length > 0) {
      toggleBtn.disabled = false;
    } else {
      bgmAudio.pause();
      bgmAudio.removeAttribute('src');
      toggleBtn.disabled = true;
      toggleBtn.textContent = '▶ 試聴';
    }
  }
}

uiHooks.syncBgmSelectOptions = syncBgmSelectOptions;

export function updateRecUi(st) {
  $('rec-status-text').textContent = st.statusText || '待機中';
  $('rec-count-text').textContent = `${st.done || 0} / ${st.total || 0}`;
  $('rec-prog-fill').style.width = `${st.total > 0 ? Math.round((st.done / st.total) * 100) : 0}%`;
  $('btn-rec-start').disabled = !!st.active;
  $('btn-rec-cancel').disabled = !st.active;

  if (st.timelineFile) {
    appState.latestTimelineFile = st.timelineFile;
  }

  if (Array.isArray(st.recordings)) {
    appState.assets.recordings = st.recordings;
    $('rec-list').innerHTML = st.recordings.length ? st.recordings.map((f) => `
      <div class="rec-item">
        <div class="rec-head">
          <span class="rec-title" title="${escapeHtml(f.filename)}">
            📻 ${escapeHtml(f.filename)} (${f.sizeMB}MB)
          </span>
          ${f.hasMp4 ? '<span class="badge-mp4">MP4済</span>' : ''}
        </div>
        <div class="rec-actions-row">
          <div class="rec-group">
            <span class="rec-group-lbl">ブラウザ</span>
            ${f.hasTimeline
              ? `<button type="button" class="rec-mini-btn" style="background:#4f46e5; border-color:#4f46e5; color:#fff;" data-open-player="${escapeHtml(f.timelineFile)}">🎬 紙芝居</button>`
              : `<button type="button" class="rec-mini-btn" disabled>🎬 紙芝居</button>`}
          </div>
          <div class="rec-group">
            <span class="rec-group-lbl">MP4</span>
            ${f.hasTimeline
              ? `<button type="button" class="rec-mini-btn rec-mp4-btn" data-make-mp4="${escapeHtml(f.timelineFile)}">${f.hasMp4 ? '🎥 再作成' : '🎥 作成'}</button>`
              : `<button type="button" class="rec-mini-btn rec-mp4-btn" disabled>🎥 作成</button>`}
            ${f.hasMp4
              ? `<a href="/recordings/${encodeURIComponent(f.mp4File)}" download style="text-decoration:none; display:inline-flex;"><button type="button" class="rec-mini-btn rec-dl-btn" style="border-color:var(--ok); color:var(--ok);">⬇ 保存</button></a>`
              : `<button type="button" class="rec-mini-btn rec-dl-btn" disabled title="先に「🎥 作成」を押してください">⬇ 保存</button>`}
          </div>
          <div class="rec-group">
            <span class="rec-group-lbl">MP3</span>
            <button type="button" class="rec-mini-btn" data-play-rec="${escapeHtml(f.filename)}">▶ 再生</button>
            <a href="/recordings/${encodeURIComponent(f.filename)}" download style="text-decoration:none; display:inline-flex;"><button type="button" class="rec-mini-btn rec-dl-btn">⬇ 保存</button></a>
          </div>
        </div>
      </div>`).join('') : '<div style="font-size:12px; color:var(--muted);">まだ収録済みファイルはありません。</div>';
  }
  updateOutputButtonsUi(false);
}

export function startRecPolling() {
  if (recPollTimer) clearInterval(recPollTimer);
  recPollTimer = setInterval(async () => {
    try {
      const st = await fetch('/api/record-status').then((r) => r.json());
      updateRecUi(st);
      if (!st.active) {
        clearInterval(recPollTimer);
        recPollTimer = null;
        if (st.savedFile) {
          $('rec-player').src = `/recordings/${encodeURIComponent(st.savedFile)}`;
          $('status-line').textContent = `収録完了！ ${st.savedFile} ができました（「🎬 紙芝居プレイヤーで再生する」または「🎥 MP4動画に書き出す」へ進めます）。`;
        }
      }
    } catch {}
  }, 1000);
}

function updateVideoUi(vst) {
  if ($('video-status-line')) {
    $('video-status-line').textContent = vst.statusText && vst.statusText !== '待機中' ? vst.statusText : '';
    $('video-status-line').style.color = vst.error ? 'var(--a-col)' : 'var(--ok)';
  }
  if (Array.isArray(vst.recordings)) {
    updateRecUi({ ...vst, done: Number($('rec-count-text').textContent.split('/')[0]) || 0, total: Number($('rec-count-text').textContent.split('/')[1]) || 0, statusText: $('rec-status-text').textContent, active: $('btn-rec-start').disabled });
  }
  updateOutputButtonsUi(Boolean(vst.active));
}

function startVideoPolling() {
  if (videoPollTimer) clearInterval(videoPollTimer);
  videoPollTimer = setInterval(async () => {
    try {
      const vst = await fetch('/api/video/status').then((r) => r.json());
      updateVideoUi(vst);
      if (!vst.active) {
        clearInterval(videoPollTimer);
        videoPollTimer = null;
        if (vst.mp4File) {
          $('status-line').textContent = `MP4動画が完成しました！ recordings\\${vst.mp4File}`;
        }
      }
    } catch {}
  }, 1000);
}

async function triggerVideoMake(timelineFile) {
  const tl = timelineFile || getTargetTimelineFile();
  if (!tl) return alert('動画化するタイムライン付き番組が見つかりません。先に一括収録を行ってください。');

  const stage = collectStageFromForm();
  const res = await fetch('/api/video/make', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      timelineFile: tl,
      bgFile: stage.bgFile,
      scaleA: stage.scaleA,
      scaleB: stage.scaleB,
      shadow: stage.shadow
    })
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error || 'MP4書き出し開始に失敗しました');

  $('video-status-line').style.color = 'var(--ok)';
  $('video-status-line').textContent = `MP4書き出しを開始しました (${tl})...`;
  updateOutputButtonsUi(true);
  startVideoPolling();
}

function openPlayerWindow(timelineFile) {
  const tl = timelineFile || getTargetTimelineFile();
  const stage = collectStageFromForm();
  const params = new URLSearchParams();
  if (tl) params.set('file', tl);
  params.set('bg', stage.bgFile || '');
  params.set('sa', String(stage.scaleA));
  params.set('sb', String(stage.scaleB));
  params.set('sh', stage.shadow ? '1' : '0');
  window.open(`/player?${params.toString()}`, '_blank');
}

async function testCharVoice(speaker) {
  collectFormIntoConfig();
  const p = getCurPreset();
  const name = speaker === 'A' ? p.charA.name : p.charB.name;
  $('status-line').textContent = `${name} の試聴音声を作成中...`;
  try {
    const url = await fetchTtsUrl(speaker, `${name}です。音声テストはしっかり聞こえていますか？ 😄`);
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    await a.play();
    $('status-line').textContent = `${name} を再生中`;
  } catch (e) {
    $('status-line').textContent = '試聴エラー: ' + e.message;
  }
}

function prefetchAhead(sid) {
  for (let i = playState.cursor; i < Math.min(playState.queue.length, playState.cursor + 3); i++) {
    if (!playState.prefetchMap.has(i)) {
      const it = playState.queue[i];
      playState.prefetchMap.set(i, fetchTtsUrl(it.speaker, it.speech || it.display).catch((e) => ({ error: e.message })));
    }
  }
}

async function generateMoreLive(sid) {
  if (playState.isGeneratingBatch || !playState.running || playState.sessionId !== sid) return;
  playState.isGeneratingBatch = true;
  collectFormIntoConfig();
  const p = getCurPreset();
  const otayori = playState.otayoriQueue.shift() || '';
  try {
    const res = await fetch('/api/generate-dialogue', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        llm: appState.config.llm, preset: p, mode: $('gen-mode').value,
        topic: $('theme-input').value.trim(), docFile: $('doc-file').value, docText: $('doc-text').value,
        otayori, history: playState.history, linesCount: 6
      })
    }).then((r) => r.json());
    if (res.error) throw new Error(res.error);
    if (playState.sessionId !== sid || !playState.running) return;
    for (const l of res.lines) {
      playState.queue.push(l);
      playState.history.push({ speakerName: l.speaker === 'A' ? p.charA.name : p.charB.name, text: l.display });
    }
    if (playState.history.length > 20) playState.history = playState.history.slice(-16);
    prefetchAhead(sid);
  } catch (err) {
    if (playState.sessionId === sid) { $('status-line').textContent = '停止: ' + err.message; stopLive(); }
  } finally {
    playState.isGeneratingBatch = false;
  }
}

async function runLiveLoop(sid) {
  while (playState.running && playState.sessionId === sid) {
    if (playState.mode === 'auto' && playState.queue.length - playState.cursor <= 2) generateMoreLive(sid);
    if (playState.cursor >= playState.queue.length) {
      if (playState.mode === 'script') { stopLive(); $('status-line').textContent = '再生完了しました。'; return; }
      await new Promise((r) => setTimeout(r, 400));
      continue;
    }
    const idx = playState.cursor, it = playState.queue[idx];
    prefetchAhead(sid);
    const p = getCurPreset(), ch = it.speaker === 'A' ? p.charA : p.charB;
    const audioOrErr = await playState.prefetchMap.get(idx);
    if (!playState.running || playState.sessionId !== sid) break;
    if (audioOrErr?.error) { $('status-line').textContent = 'TTSエラー: ' + audioOrErr.error; stopLive(); return; }

    const div = document.createElement('div');
    div.className = 'msg speaking';
    div.style.borderLeft = `4px solid ${ch.color || '#38bdf8'}`;
    div.innerHTML = `<div class="msg-head" style="color:${escapeHtml(ch.color)}">${escapeHtml(ch.name)}</div><div>${escapeHtml(it.display)}</div>`;
    $('log-area').querySelectorAll('.speaking').forEach((e) => e.classList.remove('speaking'));
    $('log-area').appendChild(div);
    $('log-area').scrollTop = $('log-area').scrollHeight;
    $('status-line').textContent = `🎙️ ${ch.name} が話しています`;

    await new Promise((resolve) => {
      const a = new Audio(audioOrErr);
      playState.currentAudio = a;
      playState.skipResolve = resolve;
      a.onended = resolve;
      a.onerror = resolve;
      a.play().catch(resolve);
    });
    URL.revokeObjectURL(audioOrErr);
    playState.prefetchMap.delete(idx);
    playState.cursor++;
    if (playState.running && playState.sessionId === sid) await new Promise((r) => setTimeout(r, 300));
  }
}

function stopLive() {
  playState.running = false;
  playState.sessionId++;
  if (playState.currentAudio) { playState.currentAudio.pause(); playState.currentAudio = null; }
  if (playState.skipResolve) { playState.skipResolve(); playState.skipResolve = null; }
  playState.prefetchMap.clear();
  ['btn-play-script', 'btn-play-auto'].forEach((id) => $(id).disabled = false);
  ['btn-stop-1', 'btn-skip-1', 'btn-stop-2', 'btn-skip-2'].forEach((id) => $(id).disabled = true);
}

async function loadDictContent() {
  const res = await fetch('/api/dict').then((r) => r.json());
  $('dict-editor').value = res.content || '';
}

function switchTab(name) {
  ['batch', 'script', 'auto', 'dict'].forEach((t) => {
    $(`tab-${t}`).classList.toggle('active', t === name);
    $(`panel-${t}`).style.display = (t === name) ? 'flex' : 'none';
  });
  $('log-area').style.display = (name === 'script' || name === 'auto') ? 'flex' : 'none';
  if (name === 'dict') loadDictContent();
}

export function initPlayerAndLiveEvents() {
  $('rec-list').addEventListener('click', (e) => {
    const playBtn = e.target.closest('[data-play-rec]');
    if (playBtn) {
      const p = $('rec-player');
      p.src = `/recordings/${encodeURIComponent(playBtn.dataset.playRec)}`;
      p.play();
      return;
    }
    const openBtn = e.target.closest('[data-open-player]');
    if (openBtn) {
      openPlayerWindow(openBtn.dataset.openPlayer);
      return;
    }
    const mp4Btn = e.target.closest('[data-make-mp4]');
    if (mp4Btn) {
      triggerVideoMake(mp4Btn.dataset.makeMp4);
    }
  });

  $('btn-open-player-main')?.addEventListener('click', () => openPlayerWindow());
  $('btn-make-mp4-main')?.addEventListener('click', () => triggerVideoMake());

  $('btn-rec-start').addEventListener('click', async () => {
    const lines = getCurrentLines();
    if (!lines.length) return alert('収録する台本がありません。');
    collectFormIntoConfig();
    const p = getCurPreset();
    const bs = appState.bgmSelection;
    const stage = collectStageFromForm();

    const res = await fetch('/api/record-start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: $('batch-theme').value.trim() || p.title,
        lines,
        charA: p.charA,
        charB: p.charB,
        pauseMs: 350,
        bgmMode: bs.mode,
        bgmFile: bs.source === 'dir' ? bs.file : '',
        bgmTempFile: bs.source === 'temp' ? bs.tempFile : '',
        bgmDisplayName: bs.displayName,
        stage,
        configOverride: appState.config
      })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || '収録エラー');
    startRecPolling();
  });
  $('btn-rec-cancel').addEventListener('click', () => fetch('/api/record-cancel', { method: 'POST' }));

  $('btn-test-a').addEventListener('click', () => testCharVoice('A'));
  $('btn-test-b').addEventListener('click', () => testCharVoice('B'));

  $('btn-play-script').addEventListener('click', () => {
    const lines = parsePlainTextToLines($('script-input').value);
    if (!lines.length) return;
    stopLive();
    $('log-area').innerHTML = '';
    playState.mode = 'script'; playState.queue = lines; playState.cursor = 0; playState.running = true;
    ['btn-play-script', 'btn-play-auto'].forEach((id) => $(id).disabled = true);
    ['btn-stop-1', 'btn-skip-1'].forEach((id) => $(id).disabled = false);
    runLiveLoop(playState.sessionId);
  });

  $('btn-play-auto').addEventListener('click', async () => {
    stopLive();
    $('log-area').innerHTML = '';
    playState.mode = 'auto'; playState.queue = []; playState.cursor = 0; playState.history = []; playState.running = true;
    ['btn-play-script', 'btn-play-auto'].forEach((id) => $(id).disabled = true);
    ['btn-stop-2', 'btn-skip-2'].forEach((id) => $(id).disabled = false);
    await generateMoreLive(playState.sessionId);
    if (playState.running) runLiveLoop(playState.sessionId);
  });

  [$('btn-stop-1'), $('btn-stop-2')].forEach((b) => b.addEventListener('click', stopLive));
  [$('btn-skip-1'), $('btn-skip-2')].forEach((b) => b.addEventListener('click', () => {
    if (playState.currentAudio) playState.currentAudio.pause();
    if (playState.skipResolve) playState.skipResolve();
  }));

  $('btn-send-otayori').addEventListener('click', () => {
    const v = $('otayori-input').value.trim();
    if (!v) return;
    playState.otayoriQueue.push(v);
    $('otayori-input').value = '';
    $('status-line').textContent = 'お便りを受け付けました。';
  });

  $('tab-batch').addEventListener('click', () => switchTab('batch'));
  $('tab-script').addEventListener('click', () => switchTab('script'));
  $('tab-auto').addEventListener('click', () => switchTab('auto'));
  $('tab-dict').addEventListener('click', () => switchTab('dict'));

  $('btn-load-dict').addEventListener('click', loadDictContent);
  $('btn-save-dict').addEventListener('click', async () => {
    await fetch('/api/dict', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: $('dict-editor').value })
    });
    $('status-line').textContent = 'dict.txt を保存しました。';
  });

  $('bgm-mode-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    const bgm = $('bgm-audio');
    bgm.pause();
    $('btn-bgm-toggle').textContent = '▶ 試聴';

    if (val === 'none') {
      appState.bgmSelection = { mode: 'none', source: 'none', file: '', tempFile: '', displayName: 'BGMなし' };
    } else if (val.startsWith('dir:')) {
      const f = val.slice(4);
      appState.bgmSelection = { mode: 'file', source: 'dir', file: f, tempFile: '', displayName: f };
    } else if (val === 'temp' && appState.bgmSelection.tempFile) {
      appState.bgmSelection.mode = 'file';
      appState.bgmSelection.source = 'temp';
    } else {
      appState.bgmSelection = { mode: 'random', source: 'random', file: '', tempFile: '', displayName: 'bgm/ フォルダからランダム' };
    }
    syncBgmSelectOptions();
  });

  $('bgm-input').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const bgm = $('bgm-audio');
    bgm.pause();
    $('btn-bgm-toggle').textContent = '▶ 試聴';

    if (tempBgmObjectUrl) URL.revokeObjectURL(tempBgmObjectUrl);
    tempBgmObjectUrl = URL.createObjectURL(f);
    bgm.src = tempBgmObjectUrl;
    bgm.volume = Number($('bgm-vol').value);

    $('status-line').textContent = `BGM「${f.name}」を読み込み中...`;
    try {
      const res = await fetch('/api/bgm/upload-temp', {
        method: 'POST',
        headers: { 'X-Filename': encodeURIComponent(f.name) },
        body: f
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || 'BGM読込に失敗しました');
      appState.bgmSelection = {
        mode: 'file',
        source: 'temp',
        file: '',
        tempFile: res.tempFile,
        displayName: res.originalName
      };
      syncBgmSelectOptions();
      $('status-line').textContent = `BGM「${res.originalName}」をセットしました（「▶ 試聴」で確認、このまま収録できます）。`;
    } catch (err) {
      alert(err.message);
    }
    e.target.value = '';
  });

  $('btn-bgm-toggle').addEventListener('click', () => {
    const bgm = $('bgm-audio');
    const bs = appState.bgmSelection;
    if (bs.source === 'random' && !bgm.src) {
      const bgms = appState.assets?.bgms || [];
      if (!bgms.length) return;
      const picked = bgms[Math.floor(Math.random() * bgms.length)];
      bgm.src = `/bgm/${encodeURIComponent(picked)}`;
    }
    if (!bgm.src) return;
    bgm.volume = Number($('bgm-vol').value);
    if (bgm.paused) { bgm.play(); $('btn-bgm-toggle').textContent = '⏸ 停止'; }
    else { bgm.pause(); $('btn-bgm-toggle').textContent = '▶ 試聴'; }
  });
  $('bgm-vol').addEventListener('input', (e) => { $('bgm-audio').volume = Number(e.target.value); });
}