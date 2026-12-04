# しゃべかみ (shabekami)

**生成AI（クラウド・ローカルLLM）による台本制作機能付き 簡易ボイスラジオ・紙芝居作成ツール**

https://github.com/user-attachments/assets/9e2e2427-fd15-4404-8123-a9775f4e8360

2人のキャラクターが掛け合う台本の制作から、音声合成、BGMの音量バランス自動調整ミックス、ネタバレ防止付き紙芝居プレイヤーでの再生、さらにMP4動画の書き出しまでを1つにまとめた Windows 向けローカルツールです。

---

## 主な機能

* **3つの台本制作モード**
  * **解説・紹介動画**：`docs/` の資料や貼り付けたメモをもとに掛け合い台本を作成
  * **雑談・キャラ語りラジオ**：`chars/` の設定や `topics.md` のお題から自然な雑談を生成
  * **カスタム**：自由な指示で作成（AIを使わず手動入力・テキスト読込だけでも収録可能）
* **クラウドAI / ローカルLLM 両対応**
  * **Google Gemini API**（モデル指定・429/503混雑時の自動フォールバック＆15分待機リトライ対応）
  * **LM Studio / Ollama** 等のローカルLLM（完全オフライン対応）
* **3種類の声エンジンを切替可能**
  * **VOICEVOX** / **OpenJTalk** / **Irodori-TTS** をスタジオ画面からそのまま切り替えられます。
* **立ち絵・背景・BGMの簡単演出**
  * 立ち絵画像のドラッグ＆ドロップ一括設定、感情絵文字に合わせた表情自動切替
  * キャラ別の立ち絵サイズ（%）調整・ドロップシャドウON/OFF
  * セリフ行ごとの途中背景切替
  * 全セリフの声量自動揃え＋BGM自動バランスミックス
* **紙芝居再生 ＆ 高速MP4出力**
  * 未来のセリフを隠せる「ネタバレ防止バックログ付きプレイヤー」搭載
  * NVIDIA GPU（NVENC）対応の MP4 書き出し（非対応環境では自動で CPU 出力へ切替）
* **タイマー・一括自動化バッチ**
  * ブラウザを開かずに予約生成〜自動収録〜動画化まで行うコマンド版（`.bat`）も同梱

---

## 必要な環境

1. **Node.js（LTS版推奨）**
   * [公式サイト](https://nodejs.org/en/download) からインストーラ（`.msi`）を導入してください。
2. **FFmpeg**
   * 音声のMP3化・BGM合成・MP4動画出力に必要です。
   * Windows の PowerShell で以下を実行するか、[配布サイト（gyan.dev）](https://www.gyan.dev/ffmpeg/builds/) から導入し PATH を通してください。

~~~powershell
winget install "FFmpeg (Essentials Build)"
~~~

3. **声エンジン（以下のいずれか1つ）**
   * **VOICEVOX**（一番手軽でおすすめ）：[公式サイト](https://voicevox.hiroshiba.jp/)
   * **Irodori-TTS-Server**：[GitHub](https://github.com/Aratako/Irodori-TTS-Server)
   * **OpenJTalk**：[公式サイト](https://open-jtalk.sourceforge.net/) 等
   * 詳しい準備・連携方法は **[声エンジン導入・連携ガイド](./VOICE_SETUP_GUIDE.md)** をご覧ください。
4. **台本生成用AI（使いたい場合のみ）**
   * **Google Gemini API**：[Google AI Studio](https://aistudio.google.com/apikey) で APIキーを取得
   * **ローカルLLM**：[LM Studio](https://lmstudio.ai/) または [Ollama](https://ollama.com/)

---

## 使い方（最短3ステップ）

1. 本リポジトリをダウンロード（または `git clone`）して、お好きなフォルダに配置します（相対パス設計のためフォルダ移動も自由です）。
2. お好みの声エンジン（まずは VOICEVOX が簡単です）を起動しておきます。
3. **`1_スタジオ起動.bat`** をダブルクリックすると、ブラウザでスタジオ画面（`http://127.0.0.1:3895`）が開きます。

操作手順の詳細は **[取扱説明書 (MANUAL.md)](./MANUAL.md)** をご確認ください。

---

## 同梱ガイド・資料

* **[MANUAL.md](./MANUAL.md)**：スタジオ画面や各 `.bat` の詳しい操作マニュアル
* **[VOICE_SETUP_GUIDE.md](./VOICE_SETUP_GUIDE.md)**：VOICEVOX / Irodori-TTS / OpenJTalk の導入・連携ガイド

---

## カスタマイズ・いわゆる「ゆっくり音声」について

* 商用利用・動画収益化時のライセンス規定（有償ライセンス要否の判定等）への配慮から、AquesTalk系ライブラリ（いわゆる「ゆっくり音声」）には標準対応していません。
* 他の音声合成ソフトと連携させたい場合や、UI・機能の改造を行いたい場合は、ぜひ **フォークして `lib/tts_engine.mjs` 等をご自由に拡張** してください。

---

## ご注意

* 画面で保存したAPIキーなどの設定は `config.json` に保存されます。**ご自身の環境を他者へ共有・再公開する際は `config.json` を含めないよう十分ご注意ください**（本リポジトリの `.gitignore` では除外設定済みです）。
* 作成した音声や動画を公開する際は、使用した音声エンジン・キャラクター・立ち絵・BGM・フォントそれぞれの利用規約およびクレジット表記ルールに従ってください。
