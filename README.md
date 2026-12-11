# BassTab Studio (`v0.1.0-demo`)

`.mp3` / `.wav` 音源からベースラインを自動抽出・採譜し、ブラウザ上で **Guitar Pro 風の小節型TAB譜** として同期再生・編集・書き出しができる 100% OSS の Web アプリ（Demo版プロトタイプ）です。

![BassTab Studio 小節型TABエディタ画面](docs/images/editor-screen.png)

<details>
<summary>音源アップロード画面を見る</summary>

![BassTab Studio 音源アップロード画面](docs/images/upload-screen.png)

</details>

## 主な機能

- **音源アップロード & 自動採譜**
  - `.mp3` / `.wav` 対応（FFmpeg による正規化）
  - **Demucs** (`htdemucs`) によるベース単体トラック分離（ベース単体音源の場合はスキップ可能）
  - 低域特化 `pYIN` + オンセット/RMS分割によるピッチ・発音検出
  - BPM・ビートマップ推定および 480 PPQ 16分/8分グリッドへのクオンタイズ
  - 動的計画法（DP）による自然なベース運指（弦・フレット）の自動割り当て
- **3トラック同期プレイヤー**
  - 「原曲」「分離ベース単体」「TABシンセ再生音」の独立音量ミキサー
  - 再生速度変更（`0.5x` / `0.75x` / `1.0x`）、A-B区間ループ、波形クリックシーク
- **小節型SVG TABエディタ**
  - 4弦標準 / Drop D / 半音下げ / 5弦標準チューニング対応
  - クリック＆キーボードでのフレット直接入力（2桁フレット対応）
  - 同音程のまま隣接弦へ移動、オクターブ上下シフト、ゴーストノート、小節ズレ一括補正（`±半拍`）、Undo/Redo
  - AI低信頼度ノートの控えめなハイライト表示
- **エクスポート & 保存**
  - Guitar Pro (`.gp5`) / MIDI (`.mid`) / ASCII TAB (`.txt`) / プロジェクトJSON (`.json`)

---

## 起動方法

### Docker Compose で起動する（おすすめ）

Docker が入っていれば、プロジェクトルートで 1 コマンドだけで起動できます（Demucs のモデルキャッシュもボリュームに永続化されます）。

```bash
git clone https://github.com/Rio-M666/basstab-studio.git
cd basstab-studio
docker compose up --build
```

2回目以降は以下だけで起動します（バックグラウンド起動したい場合は `-d` を付与）：

```bash
docker compose up -d
```

ブラウザで `http://localhost:5173` を開くと利用できます。手元の音源がなくても「**デモ音源を自動採譜して試す**」ボタンから全機能をすぐ試せます。

停止するときは以下を実行します：

```bash
docker compose down
```

---

### ローカル環境で直接起動する場合（開発向け）

#### 前提環境
- Python 3.11+（`backend/.venv` にセットアップ済み）
- Node.js 22+
- FFmpeg

### 1. Backend API サーバー起動（ポート 8000）
```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 2. Frontend 開発サーバー起動（ポート 5173）
別ターミナルで実行します：
```bash
cd frontend
npm ci
npm run dev
```

ブラウザで `http://localhost:5173` を開くと利用できます。手元の音源がなくても「**デモ音源を自動採譜して試す**」ボタンから全機能をすぐ試せます。

### 3. CLI での単体実行
```bash
cd backend
# デモ音源で試す
PYTHONPATH=. .venv/bin/python cli.py --demo --output ./out_demo

# 手元の mp3 / wav を解析する
PYTHONPATH=. .venv/bin/python cli.py /path/to/song.mp3 --output ./out_song --tuning standard_4
```

---

## エディタのキーボードショートカット

| キー | 動作 |
| :--- | :--- |
| `←` `→` `↑` `↓` | グリッド・弦カーソル移動 |
| `0` 〜 `9` | フレット番号入力（連続入力で `10`〜`24` の2桁対応） |
| `Shift + ↑` / `Shift + ↓` | 同音程のまま高音弦／低音弦へ移動 |
| `[` / `]` | 選択ノートを 1オクターブ下げる／上げる |
| `x` | ゴーストノート切替 |
| `Delete` / `Backspace` | 選択ノートを削除 |
| `Space` | 再生 / 一時停止 |
| `Cmd/Ctrl + Z` | 元に戻す（Undo） |
| `Shift + Cmd/Ctrl + Z` | やり直す（Redo） |

---

## アーキテクチャ概要

- **`backend/`**: FastAPI + `Demucs` + `librosa` (`pYIN`, `beat_track`) + DP運指最適化 + `PyGuitarPro` / `pretty_midi`
- **`frontend/`**: React + Vite + TypeScript + 自前SVG小節型TABエディタ + Web Audio API 3トラック同期再生エンジン

---

## ライセンス

[MIT License](LICENSE)
