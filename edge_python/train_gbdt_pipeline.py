"""
D5 Real Multi-Class Gradient-Boosted Decision Tree (GBDT) Training Pipeline
Pure Python 3.11 standard library implementation with:
- Native missing-value split routing (missing BLE/IR values are never fabricated)
- Leakage-free Train / Validation / Test split enforcement
- Validation hyperparameter tuning & unseen Test evaluation
- Persistent JSON artifact serialization compatible with Python and Node.js edge inference
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Tuple

CLASS_LABELS: List[str] = ["GENUINE_CROSSING", "STATIONARY_STRAY", "UNCERTAIN"]
FEATURE_NAMES: List[str] = [
    "rssiMeanDbm",
    "rssiMaxDbm",
    "rssiTimeSlopeDbmPerSec",
    "readCount",
    "antennaDiversity",
    "antennaProgressionScore",
    "bleMotionEnergy",
    "blePacketFreshnessSec",
    "epcBleMappingConfidence",
    "irGateConfirmed",
    "irDirectionScore",
    "phaseDeltaRad",
    "dopplerHz",
]


def to_float_or_none(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return float(value) if isinstance(value, bool) else None
    try:
        num = float(value)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def extract_feature_vector(features_dict: Dict[str, Any]) -> Dict[str, Optional[float]]:
    return {name: to_float_or_none(features_dict.get(name)) for name in FEATURE_NAMES}


def softmax(logits: List[float]) -> List[float]:
    max_l = max(logits)
    exps = [math.exp(max(-35.0, min(35.0, x - max_l))) for x in logits]
    denom = sum(exps) or 1.0
    return [v / denom for v in exps]


def build_regression_tree(
    samples: List[Dict[str, Optional[float]]],
    grads: List[float],
    hess: List[float],
    indices: List[int],
    depth: int,
    max_depth: int,
    min_samples_leaf: int,
    l2_reg: float,
) -> Dict[str, Any]:
    sum_g = sum(grads[i] for i in indices)
    sum_h = sum(hess[i] for i in indices)
    leaf_val = -sum_g / (sum_h + l2_reg) if (sum_h + l2_reg) > 0 else 0.0

    if depth >= max_depth or len(indices) < max(2, min_samples_leaf * 2):
        return {"leaf_value": round(leaf_val, 6)}

    parent_score = (sum_g * sum_g) / (sum_h + l2_reg)
    best_gain = 1e-6
    best_split: Optional[Tuple[str, float, bool, List[int], List[int]]] = None

    for feat in FEATURE_NAMES:
        valid_pairs: List[Tuple[float, int]] = []
        missing_idx: List[int] = []
        for idx in indices:
            val = samples[idx].get(feat)
            if val is None:
                missing_idx.append(idx)
            else:
                valid_pairs.append((val, idx))

        if len(valid_pairs) < 2:
            continue

        valid_pairs.sort(key=lambda x: x[0])
        total_valid_g = sum(grads[idx] for _, idx in valid_pairs)
        total_valid_h = sum(hess[idx] for _, idx in valid_pairs)
        miss_g = sum(grads[idx] for idx in missing_idx)
        miss_h = sum(hess[idx] for idx in missing_idx)

        left_g = 0.0
        left_h = 0.0
        n_valid = len(valid_pairs)

        for pos in range(n_valid - 1):
            v_cur, idx_cur = valid_pairs[pos]
            left_g += grads[idx_cur]
            left_h += hess[idx_cur]
            v_next = valid_pairs[pos + 1][0]

            if v_cur == v_next:
                continue

            right_g = total_valid_g - left_g
            right_h = total_valid_h - left_h
            threshold = 0.5 * (v_cur + v_next)

            for missing_goes_left in ([True, False] if missing_idx else [True]):
                if missing_goes_left:
                    n_left = (pos + 1) + len(missing_idx)
                    n_right = n_valid - (pos + 1)
                    lg, lh = left_g + miss_g, left_h + miss_h
                    rg, rh = right_g, right_h
                else:
                    n_left = pos + 1
                    n_right = (n_valid - (pos + 1)) + len(missing_idx)
                    lg, lh = left_g, left_h
                    rg, rh = right_g + miss_g, right_h + miss_h

                if n_left < min_samples_leaf or n_right < min_samples_leaf:
                    continue

                gain = (lg * lg) / (lh + l2_reg) + (rg * rg) / (rh + l2_reg) - parent_score
                if gain > best_gain:
                    best_gain = gain
                    left_ids = [idx for _, idx in valid_pairs[: pos + 1]] + (missing_idx if missing_goes_left else [])
                    right_ids = [idx for _, idx in valid_pairs[pos + 1 :]] + ([] if missing_goes_left else missing_idx)
                    best_split = (feat, threshold, missing_goes_left, left_ids, right_ids)

    if best_split is None:
        return {"leaf_value": round(leaf_val, 6)}

    feat, threshold, missing_goes_left, left_ids, right_ids = best_split
    return {
        "feature": feat,
        "threshold": round(threshold, 6),
        "missing_goes_left": missing_goes_left,
        "left": build_regression_tree(
            samples, grads, hess, left_ids, depth + 1, max_depth, min_samples_leaf, l2_reg
        ),
        "right": build_regression_tree(
            samples, grads, hess, right_ids, depth + 1, max_depth, min_samples_leaf, l2_reg
        ),
    }


def eval_tree(node: Dict[str, Any], feat_vec: Dict[str, Optional[float]]) -> float:
    if "leaf_value" in node:
        return float(node["leaf_value"])
    val = feat_vec.get(node["feature"])
    if val is None:
        go_left = bool(node.get("missing_goes_left", True))
    else:
        go_left = val <= float(node["threshold"])
    branch = node["left"] if go_left else node["right"]
    return eval_tree(branch, feat_vec)


def train_gbdt_model(
    train_x: List[Dict[str, Optional[float]]],
    train_y: List[int],
    n_estimators: int,
    learning_rate: float,
    max_depth: int,
    min_samples_leaf: int,
    l2_reg: float,
) -> Dict[str, Any]:
    n = len(train_x)
    k = len(CLASS_LABELS)
    counts = [0] * k
    for lbl in train_y:
        counts[lbl] += 1

    # Inverse-frequency class weights capped reasonably so minority classes remain learnable
    weights = [
        min(4.0, n / (k * c)) if c > 0 else 0.0
        for c in counts
    ]

    # Base logits from smoothed log-priors; absent classes receive -12.0 so they never randomly fire
    base_scores = [
        round(math.log((counts[c] + 0.5) / (n + 0.5 * k)), 6) if counts[c] > 0 else -12.0
        for c in range(k)
    ]

    raw_scores = [list(base_scores) for _ in range(n)]
    rounds: List[List[Dict[str, Any]]] = []
    all_indices = list(range(n))

    for _round_idx in range(n_estimators):
        probs = [softmax(s) for s in raw_scores]
        round_trees: List[Dict[str, Any]] = []

        for c in range(k):
            if counts[c] == 0:
                round_trees.append({"leaf_value": 0.0})
                continue

            grads: List[float] = []
            hess: List[float] = []
            for i in range(n):
                w = weights[train_y[i]]
                y_ic = 1.0 if train_y[i] == c else 0.0
                p_ic = probs[i][c]
                grads.append((p_ic - y_ic) * w)
                hess.append(max(1e-4, 2.0 * p_ic * (1.0 - p_ic) * w))

            tree = build_regression_tree(
                samples=train_x,
                grads=grads,
                hess=hess,
                indices=all_indices,
                depth=0,
                max_depth=max_depth,
                min_samples_leaf=min_samples_leaf,
                l2_reg=l2_reg,
            )
            round_trees.append(tree)

            for i in range(n):
                raw_scores[i][c] += learning_rate * eval_tree(tree, train_x[i])

        rounds.append(round_trees)

    return {
        "base_scores": base_scores,
        "learning_rate": learning_rate,
        "trees_per_round": rounds,
    }


def predict_batch(model: Dict[str, Any], samples: List[Dict[str, Optional[float]]]) -> List[Tuple[int, List[float]]]:
    base_scores = [float(x) for x in model["base_scores"]]
    lr = float(model["learning_rate"])
    rounds = model["trees_per_round"]
    out: List[Tuple[int, List[float]]] = []

    for vec in samples:
        logits = list(base_scores)
        for round_trees in rounds:
            for c, tree in enumerate(round_trees):
                logits[c] += lr * eval_tree(tree, vec)
        probs = softmax(logits)
        best_c = max(range(len(probs)), key=lambda idx: probs[idx])
        out.append((best_c, probs))
    return out


def wilson_ci(successes: int, total: int, z: float = 1.96) -> Dict[str, Any]:
    if total <= 0:
        return {"estimate": 0.0, "lower": 0.0, "upper": 0.0, "sampleCount": 0}
    p = successes / total
    denom = 1.0 + (z * z) / total
    center = (p + (z * z) / (2.0 * total)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * total)) / total)) / denom
    return {
        "estimate": round(p, 4),
        "lower": round(max(0.0, center - half), 4),
        "upper": round(min(1.0, center + half), 4),
        "sampleCount": total,
    }


def eval_discrete_predictions(
    truths: List[int],
    pred_indices: List[int],
) -> Tuple[float, float, float, float, int, int, int, int, int]:
    k = len(CLASS_LABELS)
    matrix = [[0 for _ in range(k)] for _ in range(k)]
    correct = 0
    for truth, pred in zip(truths, pred_indices):
        matrix[truth][pred] += 1
        if truth == pred:
            correct += 1
    total = len(truths)
    acc = correct / max(1, total)

    macro_f1_sum = 0.0
    active = 0
    for c_idx in range(k):
        tp = matrix[c_idx][c_idx]
        fp = sum(matrix[r][c_idx] for r in range(k) if r != c_idx)
        fn = sum(matrix[c_idx][col] for col in range(k) if col != c_idx)
        support = sum(matrix[c_idx])
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec) / (prec + rec) if (prec + rec) > 0 else 0.0
        if support > 0:
            macro_f1_sum += f1
            active += 1

    non_cross = sum(sum(matrix[r]) for r in range(k) if r != 0)
    fa = sum(matrix[r][0] for r in range(k) if r != 0)
    far = fa / non_cross if non_cross > 0 else 0.0

    cross_total = sum(matrix[0])
    fr = sum(matrix[0][c] for c in range(k) if c != 0)
    frr = fr / cross_total if cross_total > 0 else 0.0

    return (
        round(acc, 4),
        round(macro_f1_sum / max(1, active), 4),
        round(far, 4),
        round(frr, 4),
        correct,
        fa,
        non_cross,
        fr,
        cross_total,
    )


def compute_baselines(
    samples: List[Dict[str, Optional[float]]],
    labels: List[int],
    majority_class_idx: int,
    gbdt_preds: List[Tuple[int, List[float]]],
) -> List[Dict[str, Any]]:
    total = len(labels)
    baseline_defs: List[Tuple[str, str, List[int]]] = [
        ("MAJORITY_CLASS", "Majority Class Baseline", [majority_class_idx for _ in samples]),
        (
            "RAW_UHF_RFID",
            "Raw UHF RFID Presence",
            [0 if (s.get("readCount") or 0) >= 1 else 1 for s in samples],
        ),
        (
            "DETERMINISTIC_RF_IR",
            "Deterministic RF + IR Rule",
            [
                0
                if (
                    (s.get("rssiMaxDbm") is not None and float(s["rssiMaxDbm"]) >= -62.0)
                    and (s.get("readCount") is not None and float(s["readCount"]) >= 4.0)
                    and (s.get("irGateConfirmed") is not None and float(s["irGateConfirmed"]) >= 0.5)
                )
                else 1
                for s in samples
            ],
        ),
        ("TRAINED_GBDT", "Trained GBDT Fusion", [idx for idx, _ in gbdt_preds]),
    ]

    out: List[Dict[str, Any]] = []
    for bid, lbl, pred_list in baseline_defs:
        acc, macro_f1, far, frr, correct, _, _, _, _ = eval_discrete_predictions(labels, pred_list)
        out.append({
            "baselineId": bid,
            "label": lbl,
            "sampleCount": total,
            "accuracy": acc,
            "accuracyCi95": wilson_ci(correct, total),
            "macroF1": macro_f1,
            "far": far,
            "frr": frr,
        })
    return out


def compute_calibration_and_abstention(
    labels: List[int],
    preds: List[Tuple[int, List[float]]],
) -> Tuple[float, float, List[Dict[str, Any]], List[Dict[str, Any]]]:
    total = max(1, len(labels))
    brier_sum = 0.0
    for truth, (_pred_idx, probs) in zip(labels, preds):
        for c in range(len(CLASS_LABELS)):
            y_c = 1.0 if truth == c else 0.0
            brier_sum += (probs[c] - y_c) ** 2
    brier = round(brier_sum / (total * len(CLASS_LABELS)), 4)

    bin_defs = [
        ("0.00-0.55", 0.0, 0.55),
        ("0.55-0.75", 0.55, 0.75),
        ("0.75-0.90", 0.75, 0.90),
        ("0.90-1.00", 0.90, 1.01),
    ]
    ece = 0.0
    cal_bins: List[Dict[str, Any]] = []
    for label, bmin, bmax in bin_defs:
        bucket = [
            (truth, pred_idx, probs[pred_idx])
            for truth, (pred_idx, probs) in zip(labels, preds)
            if bmin <= probs[pred_idx] < bmax
        ]
        if not bucket:
            cal_bins.append({
                "binLabel": label,
                "meanPredictedConf": 0.0,
                "empiricalAccuracy": 0.0,
                "count": 0,
            })
            continue
        mean_conf = sum(x[2] for x in bucket) / len(bucket)
        emp_acc = sum(1 for t, p, _ in bucket if t == p) / len(bucket)
        ece += (len(bucket) / total) * abs(emp_acc - mean_conf)
        cal_bins.append({
            "binLabel": label,
            "meanPredictedConf": round(mean_conf, 4),
            "empiricalAccuracy": round(emp_acc, 4),
            "count": len(bucket),
        })

    thresholds = [0.4, 0.55, 0.65, 0.75, 0.85, 0.92]
    abstention_curve: List[Dict[str, Any]] = []
    for thr in thresholds:
        accepted_truths: List[int] = []
        accepted_preds: List[int] = []
        for truth, (pred_idx, probs) in zip(labels, preds):
            if probs[pred_idx] >= thr:
                accepted_truths.append(truth)
                accepted_preds.append(pred_idx)
        n_acc = len(accepted_truths)
        if n_acc > 0:
            acc, f1, _, _, _, _, _, _, _ = eval_discrete_predictions(accepted_truths, accepted_preds)
        else:
            acc, f1 = None, None
        abstention_curve.append({
            "confidenceThreshold": thr,
            "coverage": round(n_acc / total, 4),
            "acceptedCount": n_acc,
            "totalCount": len(labels),
            "accuracyOnAccepted": acc,
            "macroF1OnAccepted": f1,
        })

    return brier, round(ece, 4), cal_bins, abstention_curve


def compute_robustness_scenarios(
    model: Dict[str, Any],
    test_x: List[Dict[str, Optional[float]]],
    test_y: List[int],
    clean_acc: float,
) -> List[Dict[str, Any]]:
    import random

    rng = random.Random(42)
    noisy_samples: List[Dict[str, Optional[float]]] = []
    ble_drop_samples: List[Dict[str, Optional[float]]] = []
    ir_drop_samples: List[Dict[str, Optional[float]]] = []

    for vec in test_x:
        noisy = dict(vec)
        noise = rng.gauss(0.0, 4.0)
        if noisy.get("rssiMeanDbm") is not None:
            noisy["rssiMeanDbm"] = round(float(noisy["rssiMeanDbm"]) + noise, 3)
        if noisy.get("rssiMaxDbm") is not None:
            noisy["rssiMaxDbm"] = round(float(noisy["rssiMaxDbm"]) + noise, 3)
        noisy_samples.append(noisy)

        ble_drop = dict(vec)
        ble_drop["bleMotionEnergy"] = None
        ble_drop["blePacketFreshnessSec"] = None
        ble_drop["epcBleMappingConfidence"] = None
        ble_drop_samples.append(ble_drop)

        ir_drop = dict(vec)
        ir_drop["irGateConfirmed"] = None
        ir_drop["irDirectionScore"] = None
        ir_drop_samples.append(ir_drop)

    scenario_specs = [
        ("CLEAN", "Clean Unseen Test Split", test_x),
        ("RSSI_NOISE_4DB", "Gaussian RSSI Perturbation (±4 dB)", noisy_samples),
        ("BLE_DROPOUT", "BLE IMU Dropout (100% Missing)", ble_drop_samples),
        ("IR_DROPOUT", "IR Optical Gate Dropout (100% Missing)", ir_drop_samples),
    ]

    results: List[Dict[str, Any]] = []
    for sid, label, s_vecs in scenario_specs:
        s_preds = [idx for idx, _ in predict_batch(model, s_vecs)]
        acc, macro_f1, far, frr, _, _, _, _, _ = eval_discrete_predictions(test_y, s_preds)
        results.append({
            "scenarioId": sid,
            "label": label,
            "sampleCount": len(test_y),
            "accuracy": acc,
            "macroF1": macro_f1,
            "far": far,
            "frr": frr,
            "accuracyDelta": round(acc - clean_acc, 4),
        })
    return results


def compute_evaluation_metrics(
    model: Dict[str, Any],
    samples: List[Dict[str, Optional[float]]],
    labels: List[int],
    split_name: str,
    model_version: str,
    run_id: str,
    majority_class_idx: int = 0,
    include_test_diagnostics: bool = False,
) -> Dict[str, Any]:
    k = len(CLASS_LABELS)
    matrix = [[0 for _ in range(k)] for _ in range(k)]
    preds = predict_batch(model, samples)

    correct = 0
    for truth, (pred_idx, _probs) in zip(labels, preds):
        matrix[truth][pred_idx] += 1
        if truth == pred_idx:
            correct += 1

    total = max(1, len(labels))
    accuracy = round(correct / total, 4)

    per_class = []
    macro_p_sum = 0.0
    macro_r_sum = 0.0
    macro_f1_sum = 0.0
    active_classes = 0

    for c_idx, label_name in enumerate(CLASS_LABELS):
        tp = matrix[c_idx][c_idx]
        fp = sum(matrix[r][c_idx] for r in range(k) if r != c_idx)
        fn = sum(matrix[c_idx][col] for col in range(k) if col != c_idx)
        support = sum(matrix[c_idx])

        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec) / (prec + rec) if (prec + rec) > 0 else 0.0

        if support > 0:
            macro_p_sum += prec
            macro_r_sum += rec
            macro_f1_sum += f1
            active_classes += 1

        per_class.append({
            "label": label_name,
            "support": support,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1Score": round(f1, 4),
        })

    denom_classes = max(1, active_classes)
    non_crossing_total = sum(sum(matrix[r]) for r in range(k) if r != 0)
    false_accepts = sum(matrix[r][0] for r in range(k) if r != 0)
    far = round(false_accepts / non_crossing_total, 4) if non_crossing_total > 0 else 0.0

    crossing_total = sum(matrix[0])
    false_rejects = sum(matrix[0][c] for c in range(k) if c != 0)
    frr = round(false_rejects / crossing_total, 4) if crossing_total > 0 else 0.0

    brier, ece, cal_bins, abstention_curve = compute_calibration_and_abstention(labels, preds)

    out: Dict[str, Any] = {
        "modelVersion": model_version,
        "runId": run_id,
        "splitName": split_name,
        "sampleCount": len(labels),
        "accuracy": accuracy,
        "macroPrecision": round(macro_p_sum / denom_classes, 4),
        "macroRecall": round(macro_r_sum / denom_classes, 4),
        "macroF1": round(macro_f1_sum / denom_classes, 4),
        "falseAcceptanceRate": far,
        "falseRejectionRate": frr,
        "confusionMatrix": {
            "labels": CLASS_LABELS,
            "matrix": matrix,
        },
        "perClass": per_class,
        "confidenceIntervals": {
            "accuracy": wilson_ci(correct, len(labels)),
            "far": wilson_ci(false_accepts, non_crossing_total),
            "frr": wilson_ci(false_rejects, crossing_total),
        },
        "brierScore": brier,
        "ece": ece,
        "calibrationBins": cal_bins,
        "abstentionCurve": abstention_curve,
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
    }

    if include_test_diagnostics:
        out["baselines"] = compute_baselines(samples, labels, majority_class_idx, preds)
        out["robustnessScenarios"] = compute_robustness_scenarios(model, samples, labels, accuracy)

    return out


def compute_missing_stats(samples: List[Dict[str, Optional[float]]]) -> Dict[str, Any]:
    n = max(1, len(samples))
    stats: Dict[str, Any] = {}
    for feat in FEATURE_NAMES:
        vals = sorted([float(s[feat]) for s in samples if s.get(feat) is not None])
        missing_count = len(samples) - len(vals)
        median = vals[len(vals) // 2] if vals else None
        mean = (sum(vals) / len(vals)) if vals else None
        std = (
            math.sqrt(sum((v - mean) ** 2 for v in vals) / len(vals))
            if (vals and mean is not None)
            else None
        )
        stats[feat] = {
            "missing_count": missing_count,
            "missing_rate": round(missing_count / n, 4),
            "observed_median": round(median, 4) if median is not None else None,
            "observed_mean": round(mean, 4) if mean is not None else None,
            "observed_std": round(std, 4) if std is not None else None,
        }

    rssi_vals = [float(s["rssiMeanDbm"]) for s in samples if s.get("rssiMeanDbm") is not None]
    hist_bins = [
        ("<-72 dBm", lambda v: v < -72.0),
        ("-72..-65 dBm", lambda v: -72.0 <= v < -65.0),
        ("-65..-58 dBm", lambda v: -65.0 <= v < -58.0),
        (">-58 dBm", lambda v: v >= -58.0),
    ]
    rssi_n = max(1, len(rssi_vals))
    stats["_rssi_distribution"] = {
        "count": len(rssi_vals),
        "mean": round(sum(rssi_vals) / rssi_n, 4) if rssi_vals else None,
        "std": round(
            math.sqrt(sum((v - (sum(rssi_vals) / rssi_n)) ** 2 for v in rssi_vals) / rssi_n),
            4,
        )
        if rssi_vals
        else None,
        "bins": [
            {
                "label": lbl,
                "count": sum(1 for v in rssi_vals if pred(v)),
                "share": round(sum(1 for v in rssi_vals if pred(v)) / rssi_n, 4),
            }
            for lbl, pred in hist_bins
        ],
    }
    return stats


class TrainingDatasetError(ValueError):
    def __init__(self, message: str, exit_code: int):
        super().__init__(message)
        self.exit_code = exit_code


def parse_cli_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train D5 Multi-Class GBDT Sensor Fusion Model")
    parser.add_argument("--dataset", required=True, help="Path to prepared dataset JSON")
    parser.add_argument("--output-model", required=True, help="Path to write trained model artifact JSON")
    parser.add_argument("--model-version", required=True, help="Target model version string")
    parser.add_argument("--model-name", required=True, help="Model display name")
    parser.add_argument("--run-id", required=True, help="Training run ID")
    parser.add_argument("--n-estimators", type=int, default=24)
    parser.add_argument("--learning-rate", type=float, default=0.14)
    parser.add_argument("--max-depth", type=int, default=3)
    parser.add_argument("--l2-reg", type=float, default=1.2)
    parser.add_argument("--min-samples-leaf", type=int, default=2)
    parser.add_argument("--tune", action="store_true", help="Run hyperparameter tuning on validation split")
    return parser.parse_args()


def train_dataset(payload: Dict[str, Any], args: argparse.Namespace) -> tuple[Dict[str, Any], Dict[str, Any]]:
    manifest = payload.get("manifest", {})
    records = payload.get("records", [])

    if len(records) < 12:
        raise TrainingDatasetError(f"Insufficient labelled records ({len(records)}). At least 12 required.", 3)

    label_to_idx = {name: i for i, name in enumerate(CLASS_LABELS)}
    splits: Dict[str, Tuple[List[Dict[str, Optional[float]]], List[int]]] = {
        "TRAIN": ([], []),
        "VALIDATION": ([], []),
        "TEST": ([], []),
    }

    for rec in records:
        lbl = rec.get("label")
        split = rec.get("split")
        if lbl not in label_to_idx or split not in splits:
            continue
        vec = extract_feature_vector(rec.get("features") or {})
        splits[split][0].append(vec)
        splits[split][1].append(label_to_idx[lbl])

    train_x, train_y = splits["TRAIN"]
    val_x, val_y = splits["VALIDATION"]
    test_x, test_y = splits["TEST"]

    if not train_x or not val_x or not test_x:
        raise TrainingDatasetError(
            f"Non-empty TRAIN ({len(train_x)}), VALIDATION ({len(val_x)}), "
            f"and TEST ({len(test_x)}) splits are all required.", 4,
        )

    distinct_train = len(set(train_y))
    if distinct_train < 2:
        raise TrainingDatasetError("Training split must contain at least 2 distinct ground-truth classes.", 5)

    train_class_counts = [train_y.count(c) for c in range(len(CLASS_LABELS))]
    majority_class_idx = max(range(len(CLASS_LABELS)), key=lambda idx: train_class_counts[idx])

    base_n = max(4, min(80, args.n_estimators))
    base_lr = max(0.02, min(0.5, args.learning_rate))
    base_depth = max(1, min(6, args.max_depth))
    base_l2 = max(0.1, min(20.0, args.l2_reg))
    base_leaf = max(1, min(10, args.min_samples_leaf))

    candidates = [(base_n, base_lr, base_depth, base_l2, base_leaf)]
    if args.tune:
        candidates.extend([
            (min(80, base_n + 12), max(0.04, round(base_lr * 0.75, 4)), base_depth, base_l2, base_leaf),
            (base_n, base_lr, max(2, base_depth - 1), round(base_l2 * 1.5, 4), base_leaf),
            (min(80, base_n + 16), min(0.28, round(base_lr * 1.2, 4)), min(4, base_depth + 1), base_l2, base_leaf),
        ])

    best_model: Optional[Dict[str, Any]] = None
    best_val_metrics: Optional[Dict[str, Any]] = None
    best_params = candidates[0]
    best_score = -1.0

    for cand in candidates:
        c_n, c_lr, c_depth, c_l2, c_leaf = cand
        model = train_gbdt_model(train_x, train_y, c_n, c_lr, c_depth, c_leaf, c_l2)
        val_m = compute_evaluation_metrics(
            model,
            val_x,
            val_y,
            "VALIDATION",
            args.model_version,
            args.run_id,
            majority_class_idx=majority_class_idx,
            include_test_diagnostics=False,
        )
        score = 0.65 * float(val_m["macroF1"]) + 0.35 * float(val_m["accuracy"])
        if score > best_score:
            best_score = score
            best_model = model
            best_val_metrics = val_m
            best_params = cand

    assert best_model is not None and best_val_metrics is not None
    test_metrics = compute_evaluation_metrics(
        best_model,
        test_x,
        test_y,
        "TEST",
        args.model_version,
        args.run_id,
        majority_class_idx=majority_class_idx,
        include_test_diagnostics=True,
    )

    artifact = {
        "model_version": args.model_version,
        "model_name": args.model_name,
        "run_id": args.run_id,
        "dataset_version_id": manifest.get("datasetVersionId"),
        "algorithm": "Multi-Class Softmax GBDT (Native Missing-Branch CART, Python 3.11)",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "feature_names": FEATURE_NAMES,
        "class_labels": CLASS_LABELS,
        "base_scores": best_model["base_scores"],
        "learning_rate": best_model["learning_rate"],
        "trees_per_round": best_model["trees_per_round"],
        "hyperparameters": {
            "nEstimators": best_params[0],
            "learningRate": best_params[1],
            "maxDepth": best_params[2],
            "l2Regularization": best_params[3],
            "minSamplesLeaf": best_params[4],
            "tuneHyperparameters": bool(args.tune),
        },
        "training_stats": compute_missing_stats(train_x),
        "split_counts": {
            "train": len(train_x),
            "validation": len(val_x),
            "test": len(test_x),
        },
        "validation_metrics": best_val_metrics,
        "test_metrics": test_metrics,
    }

    summary = {
        "ok": True,
        "modelVersion": args.model_version,
        "algorithm": artifact["algorithm"],
        "selectedHyperparameters": artifact["hyperparameters"],
        "validationMetrics": best_val_metrics,
        "testMetrics": test_metrics,
    }
    return summary, artifact


def main() -> int:
    args = parse_cli_args()
    dataset_path = Path(args.dataset)
    if not dataset_path.exists():
        print(json.dumps({"error": f"Prepared dataset file not found: {dataset_path}"}), file=sys.stderr)
        return 2

    payload = json.loads(dataset_path.read_text(encoding="utf-8"))
    try:
        summary, artifact = train_dataset(payload, args)
    except TrainingDatasetError as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return error.exit_code

    output_path = Path(args.output_model)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(artifact, indent=2), encoding="utf-8")
    print(json.dumps({**summary, "artifactPath": str(output_path)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
