from __future__ import annotations

import uuid
from pathlib import Path
from typing import Callable, Optional

from ..models import BassTabProject, Measure, ProjectMeta, TabNote
from .audio import normalize_to_wav
from .fretboard import assign_fretboard_dp
from .quantizer import estimate_beats_and_quantize
from .separator import separate_bass
from .transcriber import transcribe_bass_notes

ProgressCallback = Callable[[int, str], None]


def analyze_audio(
    input_path: Path,
    work_dir: Path,
    title: str,
    tuning: list[int] | None = None,
    frets: int = 24,
    skip_separation: bool = False,
    quantize_subdiv: int = 4,
    forced_bpm: Optional[float] = None,
    progress_cb: Optional[ProgressCallback] = None,
) -> tuple[BassTabProject, Path, Path]:
    """
    mp3/wav 入力から BassTabProject・正規化原曲WAV・分離ベースWAVを生成して返す。
    """
    def report(pct: int, step: str) -> None:
        if progress_cb is not None:
            progress_cb(pct, step)

    tuning_list = list(tuning) if tuning else [28, 33, 38, 43]
    work_dir.mkdir(parents=True, exist_ok=True)
    original_wav = work_dir / "original.wav"
    bass_wav = work_dir / "bass.wav"

    report(10, "音声ファイルを正規化中")
    duration_sec = normalize_to_wav(input_path, original_wav, sr=44100)

    report(25, "ベース音源を分離中" if not skip_separation else "ベース音源を準備中")
    sep_method = separate_bass(
        input_wav=original_wav,
        output_bass_wav=bass_wav,
        work_dir=work_dir,
        skip_separation=skip_separation,
    )

    report(55, "ベース音程と発音タイミングを検出中")
    min_midi = min(tuning_list)
    max_midi = max(tuning_list) + frets
    raw_notes = transcribe_bass_notes(
        bass_wav=bass_wav,
        min_midi=min_midi,
        max_midi=max_midi,
    )

    report(75, "BPM・拍グリッド推定とクオンタイズ中")
    bpm, beat_map, quantized_notes, num_measures = estimate_beats_and_quantize(
        audio_wav=bass_wav,
        raw_notes=raw_notes,
        quantize_subdiv=quantize_subdiv,
        forced_bpm=forced_bpm,
    )

    report(90, "運指（弦・フレット）を最適化中")
    assigned = assign_fretboard_dp(quantized_notes, tuning=tuning_list, max_fret=frets)

    measures: list[Measure] = [Measure(index=i, notes=[]) for i in range(num_measures)]
    for item in assigned:
        m_idx = int(item["measureIndex"])
        while m_idx >= len(measures):
            measures.append(Measure(index=len(measures), notes=[]))
        measures[m_idx].notes.append(
            TabNote(
                id=uuid.uuid4().hex[:10],
                startTick=int(item["startTick"]),
                durationTick=int(item["durationTick"]),
                string=int(item["string"]),
                fret=int(item["fret"]),
                midi=int(item["midi"]),
                ghost=False,
                tiedToNext=bool(item.get("tiedToNext", False)),
                confidence=float(item.get("confidence", 1.0)),
            )
        )

    for m in measures:
        m.notes.sort(key=lambda n: n.startTick)

    project = BassTabProject(
        version="1.0",
        meta=ProjectMeta(
            title=title,
            durationSec=round(duration_sec, 3),
            bpm=bpm,
            timeSignature=[4, 4],
            tuning=tuning_list,
            frets=frets,
            separationMethod=sep_method,
        ),
        beatMap=beat_map,
        measures=measures,
    )

    report(100, "解析完了")
    return project, original_wav, bass_wav
