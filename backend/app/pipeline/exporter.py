from __future__ import annotations

import io
from typing import Iterable

import guitarpro
import pretty_midi

from ..models import BassTabProject, BeatPoint, PPQ, TabNote

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def midi_to_string_label(midi: int) -> str:
    return NOTE_NAMES[midi % 12]


def _tick_to_time_sec(
    measure_index: int,
    start_tick: int,
    beat_map: list[BeatPoint],
    bpm: float,
    beats_per_measure: int = 4,
) -> float:
    abs_beat = measure_index * beats_per_measure + (start_tick / float(PPQ))
    if not beat_map:
        return abs_beat * (60.0 / bpm)

    idx = int(abs_beat)
    frac = abs_beat - idx
    if idx < 0:
        return 0.0
    if idx >= len(beat_map) - 1:
        last = beat_map[-1]
        last_beat = last.measureIndex * beats_per_measure + last.beat
        return last.timeSec + (abs_beat - last_beat) * (60.0 / bpm)

    t0 = beat_map[idx].timeSec
    t1 = beat_map[idx + 1].timeSec
    return t0 + frac * (t1 - t0)


def export_ascii(project: BassTabProject, measures_per_line: int = 4) -> str:
    """小節単位の16分グリッドで読みやすいASCII TAB文字列を生成する。"""
    tuning = project.meta.tuning
    n_strings = len(tuning)
    beats_per_measure = project.meta.timeSignature[0] if project.meta.timeSignature else 4
    slots_per_measure = beats_per_measure * 4  # 16分音符グリッド
    step_tick = PPQ // 4  # 120 ticks

    lines: list[str] = [
        f"# {project.meta.title}",
        f"# BPM: {project.meta.bpm:.1f} | Time: {project.meta.timeSignature[0]}/{project.meta.timeSignature[1]}",
        "",
    ]

    # 高音弦（インデックス大）を上に表示
    string_order = list(reversed(range(n_strings)))
    labels = [midi_to_string_label(tuning[s]).ljust(2) for s in string_order]

    measures = project.measures
    for start_m in range(0, len(measures), measures_per_line):
        chunk = measures[start_m : start_m + measures_per_line]
        # 小節番号ヘッダ
        header_parts = ["   "]
        for m in chunk:
            seg_width = slots_per_measure * 2 + 1
            header_parts.append(f"M{m.index + 1}".ljust(seg_width))
        lines.append("".join(header_parts).rstrip())

        for row_idx, s_idx in enumerate(string_order):
            row = [f"{labels[row_idx]}|"]
            for m in chunk:
                slot_map: dict[int, TabNote] = {}
                for note in m.notes:
                    if note.string == s_idx:
                        slot = min(slots_per_measure - 1, max(0, int(round(note.startTick / step_tick))))
                        slot_map[slot] = note

                chars: list[str] = []
                for slot in range(slots_per_measure):
                    n = slot_map.get(slot)
                    if n is None:
                        chars.append("--")
                    elif n.ghost:
                        chars.append("x-")
                    else:
                        fret_str = str(n.fret)
                        chars.append(fret_str if len(fret_str) >= 2 else f"{fret_str}-")
                row.append("".join(chars) + "|")
            lines.append("".join(row))
        lines.append("")

    return "\n".join(lines)


def export_midi(project: BassTabProject) -> bytes:
    """PrettyMIDI でベースMIDIファイル（bytes）を生成する。"""
    bpm = project.meta.bpm or 120.0
    beats_per_measure = project.meta.timeSignature[0] if project.meta.timeSignature else 4
    pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)
    bass = pretty_midi.Instrument(program=33, name="Electric Bass (Finger)")

    for m in project.measures:
        for n in m.notes:
            start_sec = _tick_to_time_sec(m.index, n.startTick, project.beatMap, bpm, beats_per_measure)
            end_sec = _tick_to_time_sec(
                m.index, n.startTick + n.durationTick, project.beatMap, bpm, beats_per_measure
            )
            if end_sec <= start_sec:
                end_sec = start_sec + 0.08
            velocity = 45 if n.ghost else 95
            bass.notes.append(
                pretty_midi.Note(
                    velocity=velocity,
                    pitch=int(max(0, min(127, n.midi))),
                    start=float(start_sec),
                    end=float(end_sec),
                )
            )

    pm.instruments.append(bass)
    buf = io.BytesIO()
    pm.write(buf)
    return buf.getvalue()


def _decompose_ticks(ticks: int) -> Iterable[int]:
    """任意のTick長を標準的な音価（全=1920, 2分=960, 4分=480, 8分=240, 16分=120）へ分解する。"""
    remaining = max(0, int(ticks))
    units = (1920, 960, 480, 240, 120)
    while remaining >= 120:
        matched = False
        for u in units:
            if remaining >= u:
                yield u
                remaining -= u
                matched = True
                break
        if not matched:
            break


def _tick_to_gp_duration(ticks: int) -> guitarpro.Duration:
    mapping = {
        1920: guitarpro.Duration.whole,
        960: guitarpro.Duration.half,
        480: guitarpro.Duration.quarter,
        240: guitarpro.Duration.eighth,
        120: guitarpro.Duration.sixteenth,
    }
    val = mapping.get(ticks, guitarpro.Duration.sixteenth)
    return guitarpro.Duration(value=val)


def export_gp5(project: BassTabProject) -> bytes:
    """PyGuitarPro で .gp5 バイナリを生成する。"""
    song = guitarpro.Song()
    song.title = project.meta.title
    song.tempo = int(round(project.meta.bpm or 120.0))

    beats_num = project.meta.timeSignature[0] if project.meta.timeSignature else 4
    beats_den = project.meta.timeSignature[1] if project.meta.timeSignature else 4
    measure_ticks = beats_num * PPQ

    track = song.tracks[0]
    track.name = "Bass"
    track.isPercussionTrack = False
    track.channel.instrument = 33  # Electric Bass (finger)

    # PyGuitarPro は 1弦（最高音弦）→ N弦（最低音弦）の順
    tuning = project.meta.tuning
    n_strings = len(tuning)
    track.strings = [
        guitarpro.GuitarString(number=i + 1, value=int(tuning[n_strings - 1 - i]))
        for i in range(n_strings)
    ]

    # 小節ヘッダと小節コンテナを初期化
    song.measureHeaders = []
    track.measures = []

    measures_src = project.measures or []
    total_measures = max(1, len(measures_src))

    for m_idx in range(total_measures):
        header = guitarpro.MeasureHeader()
        header.number = m_idx + 1
        header.start = 960 + m_idx * measure_ticks * 2
        header.timeSignature = guitarpro.TimeSignature(
            numerator=beats_num,
            denominator=guitarpro.Duration(value=beats_den),
        )
        song.measureHeaders.append(header)

        gp_measure = guitarpro.Measure(track=track, header=header)
        voice = gp_measure.voices[0]
        voice.beats = []

        notes_in_measure = sorted(
            measures_src[m_idx].notes if m_idx < len(measures_src) else [],
            key=lambda n: n.startTick,
        )

        cursor = 0
        for n in notes_in_measure:
            n_start = min(measure_ticks - 120, max(cursor, (n.startTick // 120) * 120))
            # ノート前の空白を休符で埋める
            if n_start > cursor:
                for rest_u in _decompose_ticks(n_start - cursor):
                    rest_beat = guitarpro.Beat(
                        voice=voice,
                        status=guitarpro.BeatStatus.rest,
                        duration=_tick_to_gp_duration(rest_u),
                    )
                    voice.beats.append(rest_beat)
                cursor = n_start

            avail = measure_ticks - cursor
            if avail < 120:
                break
            dur_ticks = min(avail, max(120, (n.durationTick // 120) * 120))
            parts = list(_decompose_ticks(dur_ticks))
            if not parts:
                parts = [120]

            # string: project では 0=最低音弦、GP では 1=最高音弦
            gp_string_num = n_strings - n.string
            for p_idx, part_u in enumerate(parts):
                beat = guitarpro.Beat(
                    voice=voice,
                    status=guitarpro.BeatStatus.normal,
                    duration=_tick_to_gp_duration(part_u),
                )
                gp_note = guitarpro.Note(
                    beat=beat,
                    value=int(n.fret),
                    velocity=50 if n.ghost else 95,
                    string=gp_string_num,
                    type=(
                        guitarpro.NoteType.tie
                        if p_idx > 0
                        else (guitarpro.NoteType.dead if n.ghost else guitarpro.NoteType.normal)
                    ),
                )
                beat.notes.append(gp_note)
                voice.beats.append(beat)
                cursor += part_u

        # 小節末までの残りを休符で埋める
        if cursor < measure_ticks:
            for rest_u in _decompose_ticks(measure_ticks - cursor):
                rest_beat = guitarpro.Beat(
                    voice=voice,
                    status=guitarpro.BeatStatus.rest,
                    duration=_tick_to_gp_duration(rest_u),
                )
                voice.beats.append(rest_beat)

        track.measures.append(gp_measure)

    buf = io.BytesIO()
    guitarpro.write(song, buf, version=(5, 1, 0))
    return buf.getvalue()
