from __future__ import annotations

from pathlib import Path
from typing import Any, Optional

import librosa
import numpy as np
import soundfile as sf

from ..models import BeatPoint, PPQ
from .transcriber import RawNote


def _normalize_bpm(bpm: float) -> float:
    if bpm <= 0 or np.isnan(bpm):
        return 120.0
    while bpm < 65.0:
        bpm *= 2.0
    while bpm > 185.0:
        bpm /= 2.0
    return round(float(bpm), 1)


def _build_beat_map(
    duration_sec: float,
    bpm: float,
    anchor_sec: float,
    beats_per_measure: int = 4,
) -> list[BeatPoint]:
    beat_sec = 60.0 / bpm
    # anchor_sec から 0.0 付近へ巻き戻して最初の小節頭を決める
    start_sec = anchor_sec
    while start_sec - beat_sec >= 0.0:
        start_sec -= beat_sec
    if start_sec < 0.0:
        start_sec = 0.0

    beat_points: list[BeatPoint] = []
    t = start_sec
    beat_idx = 0
    # 曲末より1小節分余裕を持って生成
    limit_sec = duration_sec + beat_sec * beats_per_measure
    while t <= limit_sec:
        beat_points.append(
            BeatPoint(
                measureIndex=beat_idx // beats_per_measure,
                beat=beat_idx % beats_per_measure,
                timeSec=round(t, 4),
            )
        )
        t += beat_sec
        beat_idx += 1

    # 末尾を小節境界まで埋める
    while len(beat_points) % beats_per_measure != 0:
        beat_points.append(
            BeatPoint(
                measureIndex=beat_idx // beats_per_measure,
                beat=beat_idx % beats_per_measure,
                timeSec=round(t, 4),
            )
        )
        t += beat_sec
        beat_idx += 1

    return beat_points


def _time_to_abs_tick(time_sec: float, beat_map: list[BeatPoint], bpm: float) -> float:
    if not beat_map:
        return max(0.0, time_sec * (bpm / 60.0) * PPQ)
    times = np.array([bp.timeSec for bp in beat_map], dtype=np.float64)
    ticks = np.arange(len(beat_map), dtype=np.float64) * PPQ
    if time_sec <= times[0]:
        return 0.0
    if time_sec >= times[-1]:
        extra = (time_sec - times[-1]) * (bpm / 60.0) * PPQ
        return float(ticks[-1] + extra)
    return float(np.interp(time_sec, times, ticks))


def estimate_beats_and_quantize(
    audio_wav: Path,
    raw_notes: list[RawNote],
    quantize_subdiv: int = 4,
    forced_bpm: Optional[float] = None,
    beats_per_measure: int = 4,
) -> tuple[float, list[BeatPoint], list[dict[str, Any]], int]:
    """
    BPM・ビートマップを推定し、RawNote列を480 PPQグリッドへクオンタイズする。
    返り値: (bpm, beat_map, flat_quantized_notes, num_measures)
    """
    info = sf.info(str(audio_wav))
    duration_sec = float(info.duration)

    if forced_bpm is not None and forced_bpm > 0:
        bpm = round(float(forced_bpm), 1)
        anchor_sec = raw_notes[0].start_sec if raw_notes else 0.0
    else:
        y, sr = librosa.load(str(audio_wav), sr=22050, mono=True)
        tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
        if isinstance(tempo, np.ndarray):
            tempo_val = float(tempo[0]) if len(tempo) > 0 else 120.0
        else:
            tempo_val = float(tempo)
        bpm = _normalize_bpm(tempo_val)
        if len(beat_frames) > 0:
            beat_times = librosa.frames_to_time(beat_frames, sr=sr)
            anchor_sec = float(beat_times[0])
        elif raw_notes:
            anchor_sec = raw_notes[0].start_sec
        else:
            anchor_sec = 0.0

        # 最初の発音が 0.0 に非常に近い場合は 0.0 にスナップして小節頭を綺麗に揃える
        if raw_notes and raw_notes[0].start_sec < 0.08:
            anchor_sec = 0.0

    beat_map = _build_beat_map(duration_sec, bpm, anchor_sec, beats_per_measure)
    measure_ticks = beats_per_measure * PPQ
    step = max(60, PPQ // max(1, quantize_subdiv))  # 16分音符 = 120 ticks

    snapped: list[dict[str, Any]] = []
    for rn in raw_notes:
        s_tick_f = _time_to_abs_tick(rn.start_sec, beat_map, bpm)
        e_tick_f = _time_to_abs_tick(rn.end_sec, beat_map, bpm)

        s_tick = int(round(s_tick_f / step) * step)
        e_tick = int(round(e_tick_f / step) * step)
        if e_tick <= s_tick:
            e_tick = s_tick + step

        snapped.append(
            {
                "absStartTick": s_tick,
                "absEndTick": e_tick,
                "midi": rn.midi,
                "confidence": rn.confidence,
            }
        )

    # 開始Tick順にソートし、同一開始Tickの重複は信頼度が高い方を残す
    snapped.sort(key=lambda x: (x["absStartTick"], -x["confidence"]))
    deduped: list[dict[str, Any]] = []
    for item in snapped:
        if deduped and deduped[-1]["absStartTick"] == item["absStartTick"]:
            continue
        deduped.append(item)

    # 次のノートと重ならないよう duration をトリム
    for i in range(len(deduped) - 1):
        next_start = deduped[i + 1]["absStartTick"]
        if deduped[i]["absEndTick"] > next_start:
            deduped[i]["absEndTick"] = max(deduped[i]["absStartTick"] + step, next_start)

    # 小節をまたぐノートを分割して tiedToNext を付与
    split_notes: list[dict[str, Any]] = []
    max_measure_idx = max(0, (len(beat_map) // beats_per_measure) - 1)

    for item in deduped:
        cur_start = item["absStartTick"]
        end_tick = item["absEndTick"]
        while cur_start < end_tick:
            m_idx = cur_start // measure_ticks
            m_end = (m_idx + 1) * measure_ticks
            seg_end = min(end_tick, m_end)
            tied = seg_end < end_tick
            split_notes.append(
                {
                    "measureIndex": m_idx,
                    "startTick": cur_start - m_idx * measure_ticks,
                    "durationTick": seg_end - cur_start,
                    "midi": item["midi"],
                    "confidence": item["confidence"],
                    "tiedToNext": tied,
                }
            )
            if m_idx > max_measure_idx:
                max_measure_idx = m_idx
            cur_start = seg_end

    # 末尾の完全無音小節が多すぎる場合は少し整理（最低4小節は残す）
    if split_notes:
        last_note_measure = max(n["measureIndex"] for n in split_notes)
        num_measures = max(4, last_note_measure + 1)
    else:
        num_measures = max(4, max_measure_idx + 1)

    return bpm, beat_map, split_notes, num_measures
