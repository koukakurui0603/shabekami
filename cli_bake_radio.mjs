import fs from 'node:fs';
import path from 'node:path';
import {
  DONE_DIR,
  SCRIPTS_DIR,
  ensureWorkspaceDirs,
  loadConfig,
  loadJson
} from './lib/utils.mjs';
import { ensureTtsReadyForAuto, stopAutoStartedTts } from './lib/tts_engine.mjs';
import { bakeScriptToFile, hasFfmpeg, listBgmPaths } from './lib/audio_bake.mjs';

ensureWorkspaceDirs();

process.on('SIGINT', () => {
  console.log('\n🛑 中断されました。自動起動した声エンジンを終了します...');
  stopAutoStartedTts();
  process.exit(1);
});

async function main() {
  console.log('======================================================');
  console.log('  しゃべかみ 一括収録・BGMミックス＆タイムライン出力');
  console.log('======================================================');

  const config = loadConfig();
  const files = fs.readdirSync(SCRIPTS_DIR).filter((f) => /\.json$/i.test(f)).sort();
  if (!files.length) {
    console.log('\n📭 scripts\\ フォルダに未収録の台本がありません。先に A_台本を作る.bat かスタジオで台本を保存してください。');
    return;
  }

  console.log(`声エンジン: ${config.tts.engine} / ffmpeg: ${hasFfmpeg() ? 'OK' : '未検出'} / BGM候補: ${listBgmPaths().length}曲`);
  console.log(`未収録台本: ${files.length}本`);

  const autoTts = await ensureTtsReadyForAuto(config);
  try {
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      const fullPath = path.join(SCRIPTS_DIR, file);
      const script = loadJson(fullPath, null);
      if (!script || !Array.isArray(script.lines) || !script.lines.length) {
        console.log(`\n⚠️ [${idx + 1}/${files.length}] ${file} は有効な台本ではないためスキップします。`);
        continue;
      }

      console.log(`\n🎙️ [番組 ${idx + 1}/${files.length}] ${script.title || file} (全${script.lines.length}セリフ)`);
      const res = await bakeScriptToFile({
        script,
        config,
        onProgress: ({ done, total, speakerName }) => {
          if (done < total) {
            process.stdout.write(`\r  音声生成中: ${done + 1} / ${total} (${speakerName})   `);
          } else {
            console.log('\n  ✅ 音声パーツが揃いました！仕上げています...');
          }
        }
      });

      console.log(`  💾 音声保存: recordings\\${res.audioFile} (約${Math.floor(res.durationSec / 60)}分${Math.round(res.durationSec % 60)}秒)`);
      console.log(`  🎬 タイムライン保存: recordings\\${res.timelineFile}`);
      fs.renameSync(fullPath, path.join(DONE_DIR, file));
    }

    console.log('\n🎉 すべての収録が完了しました！');
  } finally {
    if (autoTts.started) {
      console.log('🧹 自動起動した声エンジンをお片付けしています...');
      stopAutoStartedTts();
    }
  }
}

main().catch((err) => {
  console.error('\n❌ エラー終了:', err.message);
  stopAutoStartedTts();
});