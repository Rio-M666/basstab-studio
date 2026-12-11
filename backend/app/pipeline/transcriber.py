from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
from scipy.signal import butter, sosfiltfilt


@dataclass
class RawNote:
    start_sec: float
    end_sec: float
    midi: int
    confidence: float


def _bandpass_bass(y: np.ndarray, sr: int, low_hz: float = 28.0, high_hz: float = 800.0) -> np.ndarray:
    nyq = sr * 0.5
    low = max(low_hz / nyq, 0.0005)
    high = min(high_hz / nyq, 0.95)
    sos = butter(4, [low, high], btype="bandpass", output="sos")
    return sosfiltfilt(sos, y).astype(np.float32)


def transcribe_bass_notes(
    bass_wav: Path,
    min_midi: int = 23,
    max_midi: int = 67,
    sr: int = 22050,
    hop_length: int = 512,
    frame_length: int = 4096,
) -> list[RawNote]:
    """
    ベース単体WAVからモノフォニックピッチ（pYIN）＋オンセット／RMS分割でノート列を抽出する。
    """
    y, sr_loaded = librosa.load(str(bass_wav), sr=sr, mono=True)
    if len(y) == 0:
        return []

    y_filt = _bandpass_bass(y, sr_loaded)

    # 低域に高い分解能を持つ frame_length=4096 で pYIN ピッチ推定
    fmin = float(librosa.midi_to_hz(max(20, min_midi - 2)))
    fmax = float(librosa.midi_to_hz(min(72, max_midi + 2)))
    f0, voiced_flag, voiced_probs = librosa.pyin(
        y_filt,
        fmin=fmin,
        fmax=fmax,
        sr=sr_loaded,
        frame_length=frame_length,
        hop_length=hop_length,
    )

    n_frames = len(f0)
    if n_frames == 0:
        return []

    rms = librosa.feature.rms(y=y_filt, frame_length=2048, hop_length=hop_length)[0]
    rms = rms[:n_frames]
    rms_peak = float(np.max(rms)) if len(rms) else 0.0
    if rms_peak <= 1e-6:
        return []

    silence_thresh = rms_peak * 0.08
    is_active = (rms >= silence_thresh) & (~np.isnan(f0)) & (voiced_probs >= 0.15)

    # オンセット検出で発音境界を補強
    onset_frames = set(
        int(f)
        for f in librosa.onset.onset_detect(
            y=y_filt,
            sr=sr_loaded,
            hop_length=hop_length,
            backtrack=True,
            units="frames",
        )
        if 0 <= int(f) < n_frames
    )

    # MIDI連続値に変換
    midi_frames = np.full(n_frames, np.nan, dtype=np.float64)
    valid_mask = ~np.isnan(f0)
    midi_frames[valid_mask] = librosa.hz_to_midi(f0[valid_mask])

    # フレーム走査してノート区間を構築
    raw_segments: list[tuple[int, int]] = []
    seg_start: int | None = None
    ref_midi: float | None = None
    pitch_change_streak = 0

    for idx in range(n_frames):
        active = bool(is_active[idx])
        if not active:
            if seg_start is not None:
                raw_segments.append((seg_start, idx))
                seg_start = None
                ref_midi = None
                pitch_change_streak = 0
            continue

        cur_m = float(midi_frames[idx])

        if seg_start is None:
            seg_start = idx
            ref_midi = cur_m
            pitch_change_streak = 0
            continue

        # オンセット境界（直前の開始から最低3フレーム以上離れている場合）
        if idx in onset_frames and (idx - seg_start) >= 3:
            raw_segments.append((seg_start, idx))
            seg_start = idx
            ref_midi = cur_m
            pitch_change_streak = 0
            continue

        # スラー・レガート等のピッチ変化（半音0.8以上変化が2フレーム連続）
        if ref_midi is not None and abs(cur_m - ref_midi) >= 0.8:
            pitch_change_streak += 1
            if pitch_change_streak >= 2:
                split_idx = idx - 1
                if split_idx > seg_start:
                    raw_segments.append((seg_start, split_idx))
                seg_start = split_idx
                ref_midi = cur_m
                pitch_change_streak = 0
        else:
            pitch_change_streak = 0
            if ref_midi is not None:
                ref_midi = 0.85 * ref_midi + 0.15 * cur_m

    if seg_start is not None:
        raw_segments.append((seg_start, n_frames))

    frame_sec = hop_length / float(sr_loaded)
    min_dur_sec = 0.055
    notes: list[RawNote] = []

    for s_idx, e_idx in raw_segments:
        dur_sec = (e_idx - s_idx) * frame_sec
        if dur_sec < min_dur_sec:
            continue

        seg_midis = midi_frames[s_idx:e_idx]
        seg_probs = voiced_probs[s_idx:e_idx]
        seg_rms = rms[s_idx:e_idx]

        valid = ~np.isnan(seg_midis)
        if not np.any(valid):
            continue

        # 区間のピークRMSが小さすぎるノイズを除外
        if float(np.max(seg_rms)) < rms_peak * 0.12:
            continue

        # 立ち上がり直後のピッチ不安定を避けるため中央付近〜全体の中央値を取る
        valid_midis = seg_midis[valid]
        if len(valid_midis) >= 4:
            est_midi = int(round(float(np.median(valid_midis[1:]))))
        else:
            est_midi = int(round(float(np.median(valid_midis))))

        # 範囲外のオクターブ外れ値を軽く補正
        while est_midi < min_midi:
            est_midi += 12
        while est_midi > max_midi:
            est_midi -= 12

        conf = float(np.clip(np.mean(seg_probs[valid]), 0.0, 1.0))
        notes.append(
            RawNote(
                start_sec=round(s_idx * frame_sec, 4),
                end_sec=round(e_idx * frame_sec, 4),
                midi=est_midi,
                confidence=round(conf, 3),
            )
        )

    return notes
