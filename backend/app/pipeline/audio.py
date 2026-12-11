from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf


def find_ffmpeg() -> str:
    for candidate in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"):
        found = shutil.which(candidate)
        if found:
            return found
    raise RuntimeError("FFmpeg が見つかりません。ffmpeg をインストールしてください。")


def normalize_to_wav(input_path: Path, output_path: Path, sr: int = 44100) -> float:
    """任意の音声ファイルをステレオ WAV に変換し、再生時間（秒）を返す。"""
    ffmpeg = find_ffmpeg()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "2",
        "-ar",
        str(sr),
        "-c:a",
        "pcm_s16le",
        str(output_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg 変換エラー: {res.stderr.strip()}")
    info = sf.info(str(output_path))
    return float(info.duration)


def _synth_bass_note(midi: int, duration_sec: float, sr: int) -> np.ndarray:
    """基音＋倍音＋プラック減衰を持つリアルな合成ベース音を生成する。"""
    n_samples = max(1, int(round(duration_sec * sr)))
    t = np.arange(n_samples, dtype=np.float64) / sr
    freq = 440.0 * (2.0 ** ((midi - 69) / 12.0))

    # ベースらしい倍音構成（基音強め + 2, 3, 4次倍音は早く減衰）
    wave = (
        1.00 * np.sin(2.0 * np.pi * freq * t)
        + 0.48 * np.sin(2.0 * np.pi * 2.0 * freq * t) * np.exp(-3.2 * t)
        + 0.22 * np.sin(2.0 * np.pi * 3.0 * freq * t) * np.exp(-6.0 * t)
        + 0.10 * np.sin(2.0 * np.pi * 4.0 * freq * t) * np.exp(-9.5 * t)
    )

    # エンベロープ（立ち上がり 8ms、自然減衰、末尾 20ms フェードアウト）
    attack_len = max(1, int(0.008 * sr))
    release_len = max(1, int(0.020 * sr))
    env = np.exp(-2.0 * t)
    if attack_len < n_samples:
        env[:attack_len] *= np.linspace(0.0, 1.0, attack_len)
    if release_len < n_samples:
        env[-release_len:] *= np.linspace(1.0, 0.0, release_len)

    return (wave * env).astype(np.float32)


def generate_demo_bass_wav(output_path: Path, sr: int = 22050) -> dict[str, Any]:
    """
    検証＆ブラウザデモ用のベースリフ音源（120 BPM, 4小節）を生成する。
    返り値に正解ノート列とメタ情報を含む。
    """
    bpm = 120.0
    beat_sec = 60.0 / bpm  # 0.5s
    # 4小節（16拍）のグルーヴィなロック/ファンク風ベースライン
    # (開始拍, 長さ[拍], MIDI)
    # E1=28, G1=31, A1=33, B1=35, D2=38, E2=40
    pattern: list[tuple[float, float, int]] = [
        # Measure 1: E1 - E1 - G1 - A1
        (0.0, 0.85, 28),
        (1.0, 0.85, 28),
        (2.0, 0.85, 31),
        (3.0, 0.85, 33),
        # Measure 2: B1 - A1 - G1 - E1
        (4.0, 0.85, 35),
        (5.0, 0.85, 33),
        (6.0, 0.85, 31),
        (7.0, 0.85, 28),
        # Measure 3: A1 - A1 - B1 - D2
        (8.0, 0.85, 33),
        (9.0, 0.85, 33),
        (10.0, 0.85, 35),
        (11.0, 0.85, 38),
        # Measure 4: E2 - D2 - B1 - A1 - G1
        (12.0, 0.85, 40),
        (13.0, 0.85, 38),
        (14.0, 0.45, 35),
        (14.5, 0.45, 33),
        (15.0, 0.85, 31),
    ]

    total_beats = 16.0
    total_sec = total_beats * beat_sec
    n_total = int(round((total_sec + 0.2) * sr))
    buf = np.zeros(n_total, dtype=np.float32)

    for start_beat, dur_beat, midi in pattern:
        start_idx = int(round(start_beat * beat_sec * sr))
        note_audio = _synth_bass_note(midi, dur_beat * beat_sec, sr)
        end_idx = min(n_total, start_idx + len(note_audio))
        buf[start_idx:end_idx] += note_audio[: end_idx - start_idx]

    peak = float(np.max(np.abs(buf)))
    if peak > 0:
        buf = (buf / peak) * 0.85

    output_path.parent.mkdir(parents=True, exist_ok=True)
    # ステレオWAVとして書き出し
    stereo = np.stack([buf, buf], axis=1)
    sf.write(str(output_path), stereo, sr, subtype="PCM_16")

    return {
        "title": "Demo Bass Groove (120 BPM)",
        "bpm": bpm,
        "duration_sec": float(n_total / sr),
        "expected_midis": [p[2] for p in pattern],
        "pattern": pattern,
    }
