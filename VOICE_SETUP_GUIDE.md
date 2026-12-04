---
title: しゃべかみ 声エンジン導入 ＆ 連携ガイド
toc: true
---

# しゃべかみ 声エンジン導入 ＆ 連携ガイド

本ガイドは **2026年11月時点** の情報をもとに、『しゃべかみ』に対応している3種類の音声合成エンジンの準備と連携方法をまとめたものです。
各ソフト本体の最新インストール手順やトラブル対策は、必ず各公式サイトや検索情報もあわせてご確認ください。

---

## どれを選ぶ？（早見表）

| 声エンジン | 導入の手軽さ | 特徴・向いている用途 | 連携ポート |
| :--- | :--- | :--- | :--- |
| **VOICEVOX** | ★☆☆（とても簡単） | **初心者・まず動かしたい方向け**。ソフトを入れて起動するだけで即繋がります。 | `50021` |
| **Irodori-TTS** | ★★☆（中級） | 感情絵文字に対応した自然なAI音声。NVIDIA製GPU（CUDA）搭載PC推奨。 | `8088` |
| **OpenJTalk** | ★★★（上級者向け） | 超軽量でPC負荷が少ない。DLL＋音響モデル＋Python簡易HTTPサーバーの構築が必要。 | `5050` |

---

## 1. VOICEVOX の導入と連携（一番おすすめ）

設定やコマンド操作なしで一番手軽に始められます。

### 導入手順
1. **公式サイト**（ [https://voicevox.hiroshiba.jp/](https://voicevox.hiroshiba.jp/) ）から Windows版（インストーラ版またはZIP版）をダウンロードして起動します。
2. 起動時に利用規約の確認が出たら内容を確認して進めます。
3. **起動している状態のまま** にしておきます（裏で自動的に `http://127.0.0.1:50021` のAPIサーバーが立ち上がります）。

### しゃべかみとの連携
1. しゃべかみ Studio 右上の「声エンジン (TTS)」で **VOICEVOX** を選びます。
2. 画面上部の「🔄 再確認」を押すと、緑色の「VOICEVOX 接続OK」になり、声の種類（スピーカー）が選べるようになります。

### 注意点・ハマりどころ
* 動画や音声を公開する際は、VOICEVOX本体および**使用したキャラクターごとの利用規約（クレジット表記など）**を必ず守ってください。
* グラフィックボード非搭載のPC等で動作が重い場合は、VOICEVOX画面の「設定 → エンジン」から CPU モードへ切り替えてお試しください。

---

## 2. Irodori-TTS-Server の導入と連携

感情表現が豊かなローカルAI音声を使いたい場合の選択肢です（NVIDIA GPU搭載PC推奨／Git・FFmpeg・`uv` が必要です）。

### 事前準備：`uv`（Python環境ツール）を入れる
PowerShell で以下を実行して `uv` を導入します（導入後は PowerShell を一度閉じて開き直してください）。公式手順は [https://docs.astral.sh/uv/getting-started/installation/](https://docs.astral.sh/uv/getting-started/installation/) を参照してください。

~~~powershell
winget install --id=astral-sh.uv -e
~~~

### 導入手順（Windows + CUDA 12.8環境の例）
1. **公式リポジトリ**（ [https://github.com/Aratako/Irodori-TTS-Server](https://github.com/Aratako/Irodori-TTS-Server) ）の案内を確認しながら、作業フォルダで以下を実行します（お使いのCUDA環境に合わせて `--extra` 指定は公式READMEに従ってください）。

~~~powershell
git clone https://github.com/Aratako/Irodori-TTS-Server.git
cd Irodori-TTS-Server
uv sync --extra cu128
copy .env.example .env
~~~

2. 以下のコマンドでサーバーを起動します（初回はモデルデータの自動ダウンロードに数分かかります）。

~~~powershell
uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088
~~~

### しゃべかみとの連携
* スタジオ右上の「声エンジン (TTS)」で **Irodori-TTS**（`http://127.0.0.1:8088`）を選び、「🔄 再確認」を押します。
* 「Irodori-TTS-Server フォルダ」欄にパスを指定するか、`shabekami` フォルダ内に配置しておくと、`C_全自動ファクトリー.bat` 等から自動起動・自動終了もできるようになります。

### ハマりどころ
* VRAM容量が少なめ（6GB程度）のGPUで長い台本を一括収録するとメモリ不足になる場合があります。環境変数で `bf16` 精度指定やチャンク間キャッシュ解放（`IRODORI_EMPTY_CACHE_INTERVAL=1` 等）を有効にすると安定しやすくなります。

---

## 3. OpenJTalk の導入と連携（上級者向け）

OpenJTalk は VOICEVOX や Irodori-TTS と違い、**単体の「音声合成エンジン（DLL / コマンド）」であり、HTTP APIサーバー機能（`:5050`）を標準では持っていません。**
そのため、以下の **3点セット** をご自身で揃えて繋ぐ必要があります。

### 必要な3点セット
1. **OpenJTalk 本体（または jtalkDLL）**
   * 本家 OpenJTalk（ [https://open-jtalk.sourceforge.net/](https://open-jtalk.sourceforge.net/) ）または、各種プログラムから呼び出しやすい **jtalkDLL**（ [https://github.com/rosmarinus/jtalkdll](https://github.com/rosmarinus/jtalkdll) ）を用意します。
   * Windows 環境では、64bit版の `jtalk.dll` と同梱の辞書フォルダ（`dic_utf_8` 等）を配置します（配布版バイナリがない場合は Visual Studio 等でのビルドが必要になります）。
2. **音響モデル（`.htsvoice` ファイル）**
   * 声の種類を増やすには `.htsvoice` ファイルを入手します。
   * 代表的な配布元：
     * **MMDAgent「Mei」**（ [http://www.mmdagent.jp/](http://www.mmdagent.jp/) ）
     * **東北大学 伊藤・能勢研究室「tohoku-f01」**（ [https://github.com/icn-lab/htsvoice-tohoku-f01](https://github.com/icn-lab/htsvoice-tohoku-f01) ）
   * ※ 音響モデルごとにライセンス（CC BY 3.0 / CC BY 4.0 等）やクレジット表記ルールが異なるため、必ず同梱の規約をご確認ください。
3. **Python 簡易 HTTP サーバー（しゃべかみとの橋渡し役）**
   * `http://127.0.0.1:5050` で待機し、次の2つの窓口に応答するサーバー（例：`studio.py`）を用意します。

~~~text
[GET  /info]
  返却JSON例: {"voices": ["mei_normal.htsvoice", "tohoku-f01-neutral.htsvoice"]}

[POST /synthesize]
  受信JSON例: {"text": "こんにちは", "voice_a": "mei_normal.htsvoice", "half_tone": 3.0, "alpha": 0.45, "gv_weight": 0.5, "speed": 0.95}
  返却データ: audio/wav（WAV音声バイナリ）
~~~

### OpenJTalk で詰まりやすいポイント（メモ）
* **32bit / 64bit の不一致**：使う Python が 64bit 版なら、`jtalk.dll` も必ず 64bit 版（x64）を使わないと読み込みエラーになります。
* **パスに日本語・スペースを入れない**：辞書フォルダや `.htsvoice` の保存先パスに日本語や全角記号が入っていると読み込みに失敗しやすいため、`C:\openjtalk\` のような半角英数字のみの浅い階層に置くのが安全です。
* **文字コードのズレ**：Windows のコマンドプロンプトや `jtalkDLL` 呼び出し時は、UTF-8 用の関数・辞書（`dic_utf_8`）を使うなど文字コードを揃えてください。