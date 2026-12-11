from __future__ import annotations

import importlib.util
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt


def is_demucs_available() -> bool:
    return importlib.util.find_spec("demucs") is not None


def _lowpass_bass_fallback(input_wav: Path, output_bass_wav: Path) -> None:
    """Demucs が利用できない場合のゼロ位相バンドパス（30Hz〜350Hz）による簡易ベース抽出。"""
    data, sr = sf.read(str(input_wav), always_2d=True)
    mono = np.mean(data, axis=1).astype(np.float64)

    nyq = sr * 0.5
    low = max(20.0 / nyq, 0.0005)
    high = min(350.0 / nyq, 0.95)
    sos = butter(4, [low, high], btype="bandpass", output="sos")
    filtered = sosfiltfilt(sos, mono)

    peak = float(np.max(np.abs(filtered)))
    if peak > 0:
        filtered = (filtered / peak) * 0.85

    stereo = np.stack([filtered, filtered], axis=1).astype(np.float32)
    output_bass_wav.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output_bass_wav), stereo, sr, subtype="PCM_16")


def separate_bass(
    input_wav: Path,
    output_bass_wav: Path,
    work_dir: Path,
    skip_separation: bool = False,
) -> str:
    """
    入力WAVからベース単体トラックを抽出して output_bass_wav に保存する。
    戻り値: "skipped" | "demucs" | "lowpass_fallback"
    """
    output_bass_wav.parent.mkdir(parents=True, exist_ok=True)
    if skip_separation:
        shutil.copy2(input_wav, output_bass_wav)
        return "skipped"

    if is_demucs_available():
        demucs_out = work_dir / "demucs_out"
        demucs_out.mkdir(parents=True, exist_ok=True)

        # まずデフォルトデバイス（MPS/CUDA/CPU）、失敗したら CPU へフォールバック
        for device_args in ([], ["-d", "cpu"]):
            cmd = [
                sys.executable,
                "-m",
                "demucs.separate",
                "-n",
                "htdemucs",
                "--two-stems=bass",
                "-o",
                str(demucs_out),
                *device_args,
                str(input_wav),
            ]
            res = subprocess.run(cmd, capture_output=True, text=True)
            if res.returncode == 0:
                stem_path = demucs_out / "htdemucs" / input_wav.stem / "bass.wav"
                if stem_path.exists():
                    shutil.copy2(stem_path, output_bass_wav)
                    return "demucs"

    _lowpass_bass_fallback(input_wav, output_bass_wav)
    return "lowpass_fallback"
