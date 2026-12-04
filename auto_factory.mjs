import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn } from 'node:child_process';
import {
  BASE_DIR,
  DONE_DIR,
  SCRIPTS_DIR,
  ensureWorkspaceDirs,
  loadConfig,
  loadJson,
  saveConfig,
  saveJson,
  scanWorkspaceAssets,
  sleep
} from './lib/utils.mjs';
import { buildModelList, fetchLocalModels } from './lib/llm.mjs';
import {
  generateFullScript,
  guessSectionIndex,
  parseTopicsMd,
  pickTopicWithoutRepeat
} from './lib/script_gen.mjs';
import { ensureTtsReadyForAuto, stopAutoStartedTts } from './lib/tts_engine.mjs';
import { bakeScriptToFile, hasFfmpeg } from './lib/audio_bake.mjs';
import { convertTimelineToMp4 } from './lib/video_maker.mjs';

ensureWorkspaceDirs();

process.on('SIGINT', () => {
  console.log('\n🛑 中断されました。自動起動した声エンジンをお片付けします...');
  stopAutoStartedTts();
  process.exit(1);
});

function parseScheduleTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, target: null };
  const hm = s.match(/^(\d{1,2})[:：](\d{2})$/);
  if (hm) {
    const h = Number(hm[1]), m = Number(hm[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      const now = new Date();
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
      if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
      return { ok: true, target };
    }
  }
  const rel = s.match(/^(\d+)\s*(m|min|分)?$/i);
  if (rel) {
    const mins = Number(rel[1]);
    if (mins > 0) return { ok: true, target: new Date(Date.now() + mins * 60000) };
  }
  return { ok: false };
}

async function chooseLlmConfig(rl, savedLlm) {
  const llm = {
    provider: savedLlm?.provider || 'gemini',
    baseUrl: savedLlm?.baseUrl || 'http://127.0.0.1:1234/v1',
    apiKey: savedLlm?.apiKey || '',
    model: savedLlm?.model || 'gemini-4-hydrogen, gemini-3.8-flash, gemini-3.6-flash',
    useEmoji: savedLlm?.useEmoji !== false
  };

  console.log('\n【AIエンジン選択】');
  console.log(`  現在: ${llm.provider === 'gemini' ? 'Google Gemini API' : `ローカルLLM (${llm.baseUrl})`}`);
  console.log('  [Enter] このまま  [1] Gemini API  [2] ローカルLLM (LM Studio / Ollama)');
  const eAns = (await rl.question('選択: ')).trim();
  if (eAns === '1') llm.provider = 'gemini';
  else if (eAns === '2') llm.provider = 'openai';

  if (llm.provider !== 'gemini') {
    const curUrl = llm.baseUrl || 'http://127.0.0.1:1234/v1';
    console.log(`\n  接続先: [Enter] ${curUrl}  [1] 1234  [2] 1235  [3] Ollama(11434)`);
    const uAns = (await rl.question('番号またはURL: ')).trim();
    if (uAns === '1') llm.baseUrl = 'http://127.0.0.1:1234/v1';
    else if (uAns === '2') llm.baseUrl = 'http://127.0.0.1:1235/v1';
    else if (uAns === '3') llm.baseUrl = 'http://127.0.0.1:11434/v1';
    else if (uAns.startsWith('http')) llm.baseUrl = uAns;

    const found = await fetchLocalModels(llm.baseUrl);
    if (found.length > 0) {
      found.forEach((m, i) => console.log(`  [${i + 1}] ${m}`));
      const mAns = (await rl.question(`モデル番号 (Enter＝1): `)).trim();
      llm.model = found[mAns ? Math.max(0, Math.min(found.length - 1, Number(mAns) - 1)) : 0];
    } else {
      const defM = (llm.model && !llm.model.includes('gemini')) ? llm.model : 'local-model';
      llm.model = (await rl.question(`モデル名 (Enter＝${defM}): `)).trim() || defM;
    }
  }
  return llm;
}

async function waitBreakMinutes(mins, label) {
  console.log(`\n☕ ${label}：${mins}分間待機しています...`);
  for (let rem = mins; rem > 0; rem--) {
    process.stdout.write(`\r   [${new Date().toLocaleTimeString('ja-JP')}] あと約 ${rem} 分...   `);
    await sleep(60 * 1000);
  }
  console.log('\n🔄 待機完了！再開します。');
}

async function openPlayerAfterFinish(timelineFile) {
  let serverAlive = false;
  try {
    const r = await fetch('http://127.0.0.1:3895/api/config', { signal: AbortSignal.timeout(1500) });
    serverAlive = r.ok;
  } catch {}

  if (!serverAlive) {
    console.log('🌐 しゃべかみスタジオサーバーを起動しています...');
    spawn('cmd', ['/c', 'start', '"しゃべかみ Studio"', 'node', 'server.mjs'], {
      cwd: BASE_DIR,
      windowsHide: false
    });
    for (let i = 0; i < 15; i++) {
      await sleep(800);
      try {
        const r = await fetch('http://127.0.0.1:3895/api/config', { signal: AbortSignal.timeout(1000) });
        if (r.ok) { serverAlive = true; break; }
      } catch {}
    }
  }

  const targetUrl = timelineFile
    ? `http://127.0.0.1:3895/player?file=${encodeURIComponent(timelineFile)}`
    : 'http://127.0.0.1:3895/player';
  console.log(`🎬 紙芝居プレイヤーを開きます: ${targetUrl}`);
  spawn('cmd', ['/c', 'start', '""', targetUrl], { windowsHide: true });
}

async function main() {
  const config = loadConfig();
  const assets = scanWorkspaceAssets();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  let llm = config.llm;
  let mode = 'radio';
  let preset = config.presets[config.activePreset || 0];
  let topicMode = 'manual';
  let chosenSection = null;
  let manualTopic = '';
  let docFile = '';
  let parts = 5;
  let totalBooks = 1;
  let rateLimitPolicy = 'wait';
  let breakBetweenBooks = false;
  let targetTime = null;
  let afterAction = 'audio'; // 'audio' | 'mp4' | 'player'
  let bgFile = '';

  try {
    console.log('======================================================');
    console.log('  しゃべかみ 全自動ファクトリー');
    console.log('  (タイマー -> 台本 -> 声起動 -> 収録 -> 動画/プレイヤー)');
    console.log('======================================================');

    console.log(`\n【声エンジン】現在: ${config.tts.engine}`);
    console.log('  [Enter] このまま  [1] OpenJTalk  [2] Irodori-TTS  [3] VOICEVOX');
    const ttsAns = (await rl.question('選択: ')).trim();
    if (ttsAns === '1') config.tts.engine = 'openjtalk';
    else if (ttsAns === '2') config.tts.engine = 'irodori';
    else if (ttsAns === '3') config.tts.engine = 'voicevox';

    console.log('\n【台本の種類 ＆ 本数】');
    console.log('  [Enter / 1] 新しく台本を作って収録する');
    console.log('  [0] 新規台本は作らず、今 scripts/ にある台本の収録から進める');
    const stepAns = (await rl.question('選択 (Enter＝1): ')).trim();

    if (stepAns === '0') {
      totalBooks = 0;
    } else {
      console.log('\n  種類: [1] 雑談ラジオ  [2] 解説・紹介動画(docs/資料)  [3] カスタム');
      const mAns = (await rl.question('  番号 (Enter＝1): ')).trim() || '1';
      mode = mAns === '2' ? 'explain' : (mAns === '3' ? 'custom' : 'radio');

      llm = await chooseLlmConfig(rl, config.llm);
      if (llm.provider === 'gemini' && !llm.apiKey) {
        console.log('❌ Gemini APIキーが未保存です。1_スタジオ起動.bat から設定保存してください。');
        return;
      }

      console.log('\n【出演ペアを選択】');
      config.presets.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.title} (${p.charA?.name} × ${p.charB?.name})`));
      const pAns = (await rl.question(`番号 (デフォルト ${(config.activePreset || 0) + 1}): `)).trim();
      preset = config.presets[pAns ? Math.max(0, Math.min(config.presets.length - 1, Number(pAns) - 1)) : (config.activePreset || 0)];

      if (mode === 'explain' || mode === 'custom') {
        const docFiles = [...assets.docs, ...assets.chars];
        if (docFiles.length > 0) {
          console.log('\n【解説・参考資料 (docs/ または chars/)】');
          console.log('  [0] ファイルなし（テーマ入力のみ）');
          docFiles.forEach((d, i) => console.log(`  [${i + 1}] ${d.filename}`));
          const dAns = (await rl.question('番号 (Enter＝1): ')).trim();
          if (dAns !== '0') docFile = docFiles[dAns ? Math.max(0, Math.min(docFiles.length - 1, Number(dAns) - 1)) : 0].filename;
        }
        manualTopic = (await rl.question('\nテーマ・切り口（Enterで資料におまかせ）: ')).trim();
      } else {
        const sections = parseTopicsMd();
        if (sections.length > 0) {
          const defSecIdx = guessSectionIndex(sections, preset);
          console.log('\n【話題ソース (topics.md)】');
          sections.forEach((s, i) => console.log(`  [${i + 1}] #${s.title} (${s.items.length}件)${i === defSecIdx ? ' ★おすすめ' : ''}`));
          console.log('  [0] 手入力テーマ / 設定おまかせ');
          const tAns = (await rl.question(`番号 (Enter＝${defSecIdx + 1}): `)).trim();
          if (tAns === '0') manualTopic = (await rl.question('テーマ (空Enter＝設定おまかせ): ')).trim();
          else {
            chosenSection = sections[tAns ? Math.max(0, Math.min(sections.length - 1, Number(tAns) - 1)) : defSecIdx];
            topicMode = 'section';
            preset.topicSection = chosenSection.title;
            saveConfig(config);
          }
        } else {
          manualTopic = (await rl.question('\nテーマ (空Enter＝設定おまかせ): ')).trim();
        }
      }

      console.log('\n【長さ】 [1] 短め(約5〜10分)  [2] 中(約15〜20分)  [3] 長め(約30分)');
      const lenAns = (await rl.question('番号 (Enter＝3): ')).trim() || '3';
      parts = lenAns === '1' ? 1 : (lenAns === '2' ? 3 : 5);

      console.log('\n【生成モード（制限対策）】');
      console.log('  [1] 指定本数をそのまま連続生成（全モデル429時は15分待機）');
      console.log('  [2] 1本できたら15分休憩してから次を作る');
      console.log('  [3] 登録モデルが全部429で枯渇するまで作り溜めて収録へ進む');
      const polAns = (await rl.question('番号 (Enter＝1): ')).trim() || '1';

      if (polAns === '3') {
        const maxAns = (await rl.question('最大上限本数 (Enter＝10本): ')).trim();
        totalBooks = Math.max(1, Math.min(30, Number(maxAns) || 10));
        rateLimitPolicy = 'stop_on_all_429';
      } else {
        const cntAns = (await rl.question('何本作りますか？ (Enter＝1本): ')).trim();
        totalBooks = Math.max(1, Math.min(20, Number(cntAns) || 1));
        rateLimitPolicy = 'wait';
        breakBetweenBooks = (polAns === '2');
      }
    }

    console.log('\n【収録が終わった後の仕上げ】');
    console.log('  [1] 音声(MP3)とタイムライン保存までで終了');
    console.log('  [2] 続けて MP4動画 へ一括書き出しまで行う');
    console.log('  [3] 続けて 紙芝居プレイヤー を自動で開く');
    const actAns = (await rl.question('番号 (Enter＝1): ')).trim() || '1';
    afterAction = actAns === '2' ? 'mp4' : (actAns === '3' ? 'player' : 'audio');

    if (afterAction === 'mp4' && assets.backgrounds.length > 0) {
      console.log('\n【動画の背景画像 (backgrounds/)】');
      console.log('  [0] 背景なし（ダークスタジオ）');
      assets.backgrounds.forEach((b, i) => console.log(`  [${i + 1}] ${b}`));
      const bgAns = (await rl.question(`番号 (Enter＝1の ${assets.backgrounds[0]}): `)).trim();
      if (bgAns !== '0') {
        bgFile = assets.backgrounds[bgAns ? Math.max(0, Math.min(assets.backgrounds.length - 1, Number(bgAns) - 1)) : 0];
      }
    }

    while (true) {
      const timeAns = await rl.question('\n【開始タイマー】Enter＝今すぐ / 例 22:30 / 例 30m : ');
      const parsed = parseScheduleTime(timeAns);
      if (parsed.ok) { targetTime = parsed.target; break; }
      console.log('  形式を確認してください（例: 22:30、45m、またはEnter）');
    }
  } finally {
    rl.close();
  }

  if (targetTime) {
    console.log(`\n⏰ 予約完了！ ${targetTime.toLocaleString('ja-JP')} にスタートします（スリープにご注意ください）。`);
    while (Date.now() < targetTime.getTime()) {
      const remMin = Math.ceil((targetTime.getTime() - Date.now()) / 60000);
      process.stdout.write(`\r   ⏳ あと約 ${remMin} 分待機中... (${new Date().toLocaleTimeString('ja-JP')})   `);
      await sleep(Math.min(30000, Math.max(1000, targetTime.getTime() - Date.now())));
    }
    console.log('\n🚀 予約時刻になりました！全自動処理を開始します！');
  }

  let autoTts = { started: false };
  const bakedTimelines = [];

  try {
    // ステップ1：台本生成
    if (totalBooks > 0) {
      console.log('\n--- ステップ1：台本生成 ---');
      for (let b = 1; b <= totalBooks; b++) {
        let topicText = manualTopic;
        const isAutoChar = (mode === 'radio' && topicMode === 'manual' && !manualTopic);
        if (mode === 'radio' && topicMode === 'section' && chosenSection) {
          const pick = pickTopicWithoutRepeat(chosenSection);
          topicText = pick.picked;
          console.log(`\n📻 [番組 ${b}/${totalBooks}] ランダムお題選定済 (未消化 ${pick.remaining}件)`);
        } else {
          console.log(`\n📝 [台本 ${b}/${totalBooks}] 生成開始`);
        }

        const res = await generateFullScript({
          llm, preset, mode, topic: topicText, docFile, isAutoFromCharMd: isAutoChar, parts, rateLimitPolicy,
          onProgress: (ev) => {
            if (ev.stage === 'part_start') process.stdout.write(`   ${ev.label} 生成中... `);
            if (ev.stage === 'part_done') console.log(`完了！ [${ev.usedModel}] (${ev.addedCount}セリフ)`);
          }
        });

        if (res.exhausted) {
          console.log('\n🛑 全モデルが429制限に達したため台本生成を切り上げ、収録ステップへ進みます！');
          break;
        }

        const now = new Date();
        const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
        const safeTitle = String(manualTopic || docFile || preset.title || 'shabekami').replace(/[\\/:*?"<>|]/g, '_').slice(0, 24);
        const fileName = `${stamp}_${safeTitle}_${b}.json`;

        saveJson(path.join(SCRIPTS_DIR, fileName), {
          version: 2, createdAt: now.toISOString(), mode,
          title: manualTopic || preset.title, topic: topicText || '(おまかせ)',
          charAName: preset.charA.name, charBName: preset.charB.name,
          charA: preset.charA, charB: preset.charB, lines: res.lines
        });
        console.log(`   💾 台本保存: scripts\\${fileName}`);

        if (breakBetweenBooks && b < totalBooks) {
          await waitBreakMinutes(15, '連続制限予防');
        }
      }
    }

    // ステップ2：声エンジン準備 ＆ 一括収録
    const scriptFiles = fs.readdirSync(SCRIPTS_DIR).filter((f) => /\.json$/i.test(f)).sort();
    if (!scriptFiles.length) {
      console.log('\n📭 scripts\\ に収録対象の台本がありませんでした。処理を終了します。');
      return;
    }

    console.log(`\n--- ステップ2：声エンジン準備 (${config.tts.engine}) ＆ 一括収録 (${scriptFiles.length}本) ---`);
    autoTts = await ensureTtsReadyForAuto(config);

    for (let idx = 0; idx < scriptFiles.length; idx++) {
      const file = scriptFiles[idx];
      const fullPath = path.join(SCRIPTS_DIR, file);
      const script = loadJson(fullPath, null);
      if (!script || !Array.isArray(script.lines) || !script.lines.length) continue;

      console.log(`\n🎙️ [収録 ${idx + 1}/${scriptFiles.length}] ${script.title || file} (全${script.lines.length}セリフ)`);
      const res = await bakeScriptToFile({
        script,
        config,
        onProgress: ({ done, total, speakerName }) => {
          if (done < total) process.stdout.write(`\r   音声生成中: ${done + 1} / ${total} (${speakerName})   `);
          else console.log('\n   ✅ 音声パーツ完成！仕上げ中...');
        }
      });

      console.log(`   💾 音声保存: recordings\\${res.audioFile}`);
      console.log(`   🎬 タイムライン: recordings\\${res.timelineFile}`);
      bakedTimelines.push(res.timelineFile);
      fs.renameSync(fullPath, path.join(DONE_DIR, file));
    }
  } finally {
    if (autoTts.started) {
      console.log('\n🧹 自動起動した声エンジンを終了してメモリを解放しています...');
      stopAutoStartedTts();
    }
  }

  // ステップ3：仕上げ（MP4動画化 / 紙芝居プレイヤー起動）
  if (afterAction === 'mp4' && bakedTimelines.length > 0) {
    if (hasFfmpeg()) {
      console.log('\n--- ステップ3：MP4動画書き出し ---');
      for (const tlFile of bakedTimelines) {
        convertTimelineToMp4({ timelineFile: tlFile, bgFile, config });
      }
    } else {
      console.log('\n⚠️ ffmpeg が見つからないため動画化をスキップしました。');
    }
  } else if (afterAction === 'player' && bakedTimelines.length > 0) {
    console.log('\n--- ステップ3：紙芝居プレイヤー起動 ---');
    await openPlayerAfterFinish(bakedTimelines[bakedTimelines.length - 1]);
  }

  console.log('\n🎉 すべての全自動工程が完了しました！');
}

main().catch((err) => {
  console.error('\n❌ エラー終了:', err.message);
  stopAutoStartedTts();
});