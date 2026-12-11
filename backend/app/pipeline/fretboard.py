from __future__ import annotations

from typing import Any


def _candidates_for_midi(midi: int, tuning: list[int], max_fret: int) -> tuple[int, list[tuple[int, int]]]:
    """
    指定MIDIノートを弾ける (string, fret) 候補を列挙する。
    範囲外の場合はオクターブシフトして最も近い弾ける音程に丸める。
    """
    low_bound = min(tuning)
    high_bound = max(tuning) + max_fret
    adj_midi = midi
    while adj_midi < low_bound:
        adj_midi += 12
    while adj_midi > high_bound:
        adj_midi -= 12

    cands: list[tuple[int, int]] = []
    for s_idx, open_midi in enumerate(tuning):
        fret = adj_midi - open_midi
        if 0 <= fret <= max_fret:
            cands.append((s_idx, fret))

    if not cands:
        # 万が一候補が空なら最も近い弦・フレットへフォールバック
        best_s = min(range(len(tuning)), key=lambda i: abs(adj_midi - tuning[i]))
        best_f = max(0, min(max_fret, adj_midi - tuning[best_s]))
        cands.append((best_s, best_f))
        adj_midi = tuning[best_s] + best_f

    return adj_midi, cands


def _single_cost(fret: int) -> float:
    if fret == 0:
        return 0.0
    if fret <= 12:
        return 0.15 * fret
    return 1.8 + 0.35 * (fret - 12)


def _transition_cost(prev: tuple[int, int], curr: tuple[int, int]) -> float:
    s_prev, f_prev = prev
    s_curr, f_curr = curr
    string_jump = abs(s_curr - s_prev)

    if f_prev == 0 or f_curr == 0:
        return 0.4 + 0.35 * string_jump

    fret_diff = abs(f_curr - f_prev)
    if fret_diff <= 3:
        # ボックスポジション（4フレット以内）は自然な運指として優遇
        return 0.35 * fret_diff + 0.55 * string_jump
    return 0.9 * fret_diff + 0.55 * string_jump


def assign_fretboard_dp(
    notes: list[dict[str, Any]],
    tuning: list[int],
    max_fret: int = 24,
) -> list[dict[str, Any]]:
    """
    動的計画法（DP）で手の移動距離とポジションの自然さを最適化した (string, fret) を割り当てる。
    """
    if not notes:
        return []

    all_cands: list[list[tuple[int, int]]] = []
    adjusted_midis: list[int] = []

    for n in notes:
        adj_midi, cands = _candidates_for_midi(int(n["midi"]), tuning, max_fret)
        adjusted_midis.append(adj_midi)
        all_cands.append(cands)

    n_len = len(notes)
    dp: list[list[float]] = []
    parent: list[list[int]] = []

    # 初期化
    dp.append([_single_cost(f) for (_, f) in all_cands[0]])
    parent.append([-1] * len(all_cands[0]))

    for i in range(1, n_len):
        cur_costs: list[float] = []
        cur_parents: list[int] = []
        prev_cands = all_cands[i - 1]
        prev_dp = dp[i - 1]

        for curr_pos in all_cands[i]:
            s_cost = _single_cost(curr_pos[1])
            best_val = float("inf")
            best_p = 0
            for p_idx, prev_pos in enumerate(prev_cands):
                val = prev_dp[p_idx] + _transition_cost(prev_pos, curr_pos) + s_cost
                if val < best_val:
                    best_val = val
                    best_p = p_idx
            cur_costs.append(best_val)
            cur_parents.append(best_p)

        dp.append(cur_costs)
        parent.append(cur_parents)

    # バックトラック
    best_last = int(min(range(len(dp[-1])), key=lambda k: dp[-1][k]))
    chosen: list[tuple[int, int]] = [(0, 0)] * n_len
    idx = best_last
    for i in range(n_len - 1, -1, -1):
        chosen[i] = all_cands[i][idx]
        idx = parent[i][idx]

    result: list[dict[str, Any]] = []
    for i, n in enumerate(notes):
        s_idx, fret = chosen[i]
        updated = dict(n)
        updated["string"] = s_idx
        updated["fret"] = fret
        updated["midi"] = adjusted_midis[i]
        result.append(updated)

    return result
