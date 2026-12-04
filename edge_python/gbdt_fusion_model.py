"""
Demo 5 — Python GBDT Cross-Modal Sensor Fusion Model Reference
Trains or evaluates a Gradient-Boosted Decision Tree classifier over
UHF RFID, BLE IMU, and IR optical gate features without requiring RF phase/Doppler.
"""

from dataclasses import dataclass
from typing import Dict, List, Optional
import math


@dataclass
class FusionFeatures:
    rssi_mean_dbm: float
    rssi_max_dbm: float
    rssi_slope_dbm_per_s: float
    read_count: int
    antenna_diversity: int
    antenna_progression_score: float
    ble_motion_energy: float
    ble_packet_freshness_s: float
    epc_ble_mapping_confidence: float
    ir_gate_confirmed: float
    ir_direction_score: float
    phase_delta_rad: Optional[float] = None
    doppler_hz: Optional[float] = None


def calibrate_softmax(logits: List[float], temperature: float = 1.15) -> List[float]:
    max_l = max(logits)
    exps = [math.exp((x - max_l) / temperature) for x in logits]
    denom = sum(exps)
    return [round(v / denom, 4) for v in exps]


def predict_fusion(features: FusionFeatures) -> Dict[str, object]:
    """
    Lightweight pure-Python GBDT inference matching gbdt-fusion-v1.4.0.
    Falls back gracefully to UNCERTAIN when BLE telemetry is stale/missing.
    """
    ble_usable = features.ble_packet_freshness_s <= 5.0
    logit_cross = 0.0
    logit_stray = 0.0
    logit_uncertain = 0.0

    if features.antenna_progression_score > 0.45 and features.ble_motion_energy > 0.28:
        logit_cross += 1.45 if features.rssi_max_dbm > -64 else 0.65
    elif features.ir_gate_confirmed >= 0.5 and features.ble_motion_energy > 0.30:
        logit_cross += 0.72
    else:
        logit_cross -= 0.85

    if ble_usable and features.ble_motion_energy <= 0.14 and features.ir_gate_confirmed < 0.5:
        logit_stray += 1.75 if features.antenna_progression_score <= 0.30 else 0.45
    elif not ble_usable:
        logit_stray -= 0.45
        logit_uncertain += 1.55

    if features.epc_ble_mapping_confidence < 0.72:
        logit_uncertain += 1.25

    if features.phase_delta_rad is not None and features.doppler_hz is not None:
        if features.doppler_hz > 4.5 and features.phase_delta_rad > 0.6:
            logit_cross += 0.28
        elif features.doppler_hz < 0.8:
            logit_stray += 0.22

    probs = calibrate_softmax([logit_cross, logit_stray, logit_uncertain])
    labels = ["GENUINE_CROSSING", "STATIONARY_STRAY", "UNCERTAIN"]
    best_idx = probs.index(max(probs))
    return {
        "model_version": "gbdt-fusion-v1.4.0",
        "predicted_class": labels[best_idx],
        "calibrated_confidence": probs[best_idx],
        "probabilities": dict(zip(labels, probs)),
    }


def _eval_serialized_tree(node: Dict[str, object], feature_map: Dict[str, Optional[float]]) -> float:
    if "leaf_value" in node:
        return float(node["leaf_value"])  # type: ignore[arg-type]
    feat_name = str(node["feature"])
    val = feature_map.get(feat_name)
    if val is None:
        go_left = bool(node.get("missing_goes_left", True))
    else:
        go_left = float(val) <= float(node["threshold"])  # type: ignore[arg-type]
    branch = node["left"] if go_left else node["right"]
    return _eval_serialized_tree(branch, feature_map)  # type: ignore[arg-type]


def predict_from_artifact(artifact_path: str, feature_map: Dict[str, Optional[float]]) -> Dict[str, object]:
    """Execute a trained JSON model artifact saved by train_gbdt_pipeline.py."""
    import json
    from pathlib import Path

    artifact = json.loads(Path(artifact_path).read_text(encoding="utf-8"))
    labels: List[str] = list(artifact["class_labels"])
    logits: List[float] = [float(x) for x in artifact["base_scores"]]
    lr = float(artifact["learning_rate"])

    for round_trees in artifact["trees_per_round"]:
        for c_idx, tree in enumerate(round_trees):
            logits[c_idx] += lr * _eval_serialized_tree(tree, feature_map)

    probs = calibrate_softmax(logits, temperature=1.0)
    best_idx = probs.index(max(probs))
    return {
        "model_version": artifact["model_version"],
        "predicted_class": labels[best_idx],
        "calibrated_confidence": probs[best_idx],
        "probabilities": dict(zip(labels, probs)),
    }

