"""Train an offline fusion candidate with synthetic augmentation and grouped evaluation."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
from pathlib import Path
from random import Random

from train_gbdt_pipeline import (
    CLASS_LABELS,
    FEATURE_NAMES,
    compute_evaluation_metrics,
    compute_missing_stats,
    extract_feature_vector,
    train_gbdt_model,
)

SPLITS = ('TRAIN', 'VALIDATION', 'TEST')
SEEDS = {'TRAIN': 81011, 'VALIDATION': 92131, 'TEST': 145139}
SESSION_COUNTS = {'TRAIN': 80, 'VALIDATION': 32, 'TEST': 64}
SAMPLES_PER_CLASS = 3
PROFILES = (
    'normal', 'weak_rfid', 'reflective_rack', 'delayed_ble',
    'ble_dropout', 'ir_dropout', 'antenna_bias',
)
TEST_ONLY_PROFILE = 'dual_sensor_dropout'
# Estimators, learning rate, depth, minimum samples per leaf, and L2 weight.
CONFIGS = [(12, .12, 1, 10, 4), (24, .10, 2, 8, 3), (36, .08, 2, 8, 3),
           (28, .09, 3, 8, 4), (42, .07, 3, 6, 3)]
VERSION = 'gbdt-fusion-synthetic-v2'


def clamp(value, lower, upper):
    return round(max(lower, min(upper, value)), 4)


def generate_sessions(split, *, seed=None, session_count=None, group_prefix='SYNTH'):
    rng = Random(SEEDS[split] if seed is None else seed)
    profiles = PROFILES + (TEST_ONLY_PROFILE,) if split == 'TEST' else PROFILES
    noise = 1.30 if split == 'TEST' else 1.0
    records = []
    for session in range(SESSION_COUNTS[split] if session_count is None else session_count):
        group = f'{group_prefix}-{split}-{session + 1:03d}'
        profile = profiles[session % len(profiles)]
        weak_rfid = profile == 'weak_rfid'
        reflective = profile == 'reflective_rack'
        ble_outage = profile in ('ble_dropout', TEST_ONLY_PROFILE)
        ir_outage = profile in ('ir_dropout', TEST_ONLY_PROFILE)
        rssi_offset = rng.gauss(-9 if weak_rfid else 5 if reflective else 0, 4.5 * noise)
        antenna_offset = rng.gauss(-.2 if profile == 'antenna_bias' else 0, .09 * noise)
        gateway_delay = rng.uniform(2, 6) if profile == 'delayed_ble' else rng.uniform(0, .55 * noise)
        for sample in range(SAMPLES_PER_CLASS):
            for label in CLASS_LABELS:
                scenario = rng.choice({
                    'GENUINE_CROSSING': ('cart_crossing', 'slow_crossing', 'stop_and_go'),
                    'STATIONARY_STRAY': ('rack_read', 'strong_backscatter', 'rack_vibration'),
                    'UNCERTAIN': ('conflicting_motion', 'stale_mapping', 'partial_passage'),
                }[label])
                crossing = label == 'GENUINE_CROSSING'
                stray = label == 'STATIONARY_STRAY'
                movement = rng.uniform(.53, 1) if crossing else rng.uniform(0, .34) if stray else rng.uniform(.17, .78)
                if scenario in ('slow_crossing', 'stop_and_go'):
                    movement *= rng.uniform(.55, .8)
                direction = rng.choice((-1, 1))
                rssi = clamp(-71 + 15 * movement + rssi_offset + rng.gauss(0, 4 * noise)
                             + (10 if scenario == 'strong_backscatter' else 0), -99, -31)
                progression = clamp(.13 + .73 * movement + antenna_offset + rng.gauss(0, .12 * noise)
                                    + (.17 if scenario == 'strong_backscatter' else 0), 0, 1)
                stale = scenario == 'stale_mapping'
                ble_missing = ble_outage or rng.random() < .09 * noise
                ir_missing = ir_outage or rng.random() < .07 * noise
                ir_confirmed = rng.random() < (.93 if crossing else .05 if stray else .30)
                vibration = .32 if scenario == 'rack_vibration' else .25 if scenario == 'conflicting_motion' else 0
                features = {
                    'rssiMeanDbm': rssi,
                    'rssiMaxDbm': clamp(rssi + rng.uniform(1, 9), rssi, -29),
                    'rssiTimeSlopeDbmPerSec': clamp(direction * movement * 3.4 + rng.gauss(0, .75 * noise), -7, 7),
                    'readCount': round(clamp(2 + 9 * movement + rng.gauss(-2 if weak_rfid else 0, 2.1 * noise), 1, 22)),
                    'antennaDiversity': round(clamp(1 + 2.8 * progression + rng.gauss(0, .56 * noise), 1, 4)),
                    'antennaProgressionScore': progression,
                    'bleMotionEnergy': None if ble_missing else clamp(movement * .72 + vibration + rng.gauss(0, .12 * noise), 0, 1.4),
                    'blePacketFreshnessSec': None if ble_missing else clamp(gateway_delay + rng.expovariate(1.6) + (5 if stale else 0), .05, 20),
                    'epcBleMappingConfidence': None if ble_missing else clamp(rng.gauss(.47 if stale else .88, .11 * noise), .05, 1),
                    'irGateConfirmed': None if ir_missing else int(ir_confirmed),
                    'irDirectionScore': None if ir_missing else int(ir_confirmed),
                    'phaseDeltaRad': None if rng.random() < .15 else clamp(direction * movement * 2.5 + rng.gauss(0, .5 * noise), -3.14, 3.14),
                    'dopplerHz': None if rng.random() < .18 else clamp(direction * movement * 17 + rng.gauss(0, 3 * noise), -34, 34),
                }
                records.append({
                    'event_id': f'{group}-{sample + 1}-{label}', 'group_key': group, 'split': split,
                    'label': label, 'source_mode': 'SYNTHETIC_EXPERIMENT', 'scenario': scenario, 'profile': profile,
                    'features': features,
                })
    return records


def feature_signature(row):
    features = extract_feature_vector(row['features'])
    return tuple(features[name] for name in FEATURE_NAMES)


def prepare_calibration_records(records):
    grouped_features = defaultdict(set)
    distinct_training = {}
    for row in records:
        signature = feature_signature(row)
        grouped_features[signature].add(row['split'])
        if row['split'] == 'TRAIN':
            distinct_training.setdefault(signature, {**row, 'source_mode': 'BOOTSTRAP_CALIBRATION'})
    return list(distinct_training.values()), sum(len(splits) > 1 for splits in grouped_features.values())


def validate_dataset(records):
    groups = {}
    signatures = set()
    event_ids = set()
    by_split_and_class = defaultdict(Counter)
    for row in records:
        split = row['split']
        group = row['group_key']
        signature = feature_signature(row)
        if groups.setdefault(group, split) != split:
            raise ValueError(f'Session {group} crosses split boundaries.')
        if row['event_id'] in event_ids or signature in signatures:
            raise ValueError(f'Duplicate event or feature vector in {row["event_id"]}.')
        if row.get('profile') == TEST_ONLY_PROFILE and split != 'TEST':
            raise ValueError('The reserved sensor profile crossed the test boundary.')
        event_ids.add(row['event_id'])
        signatures.add(signature)
        by_split_and_class[split][row['label']] += 1
    if any(set(by_split_and_class[split]) != set(CLASS_LABELS) for split in SPLITS):
        raise ValueError('Every class must be represented in each split.')
    return {
        split: {
            'events': sum(by_split_and_class[split].values()),
            'sessions': sum(value == split for value in groups.values()),
            'classCounts': dict(by_split_and_class[split]),
            'sourceCounts': dict(Counter(row['source_mode'] for row in records if row['split'] == split)),
        }
        for split in SPLITS
    }


def unpack(records):
    return ([extract_feature_vector(row['features']) for row in records],
            [CLASS_LABELS.index(row['label']) for row in records])


def evaluate(model, records, name):
    metrics = compute_evaluation_metrics(model, *unpack(records), name, VERSION, VERSION)
    keys = ('sampleCount', 'accuracy', 'macroF1', 'falseAcceptanceRate', 'falseRejectionRate',
            'brierScore', 'ece', 'perClass', 'confidenceIntervals', 'confusionMatrix')
    return {key: metrics[key] for key in keys}


def config_dict(config):
    return dict(zip(('nEstimators', 'learningRate', 'maxDepth', 'minSamplesLeaf', 'l2Regularization'), config))


def fit_candidates(train, validation):
    x, y = unpack(train)
    best = None
    trials = []
    for config in CONFIGS:
        model = train_gbdt_model(x, y, *config)
        train_metrics = evaluate(model, train, 'TRAIN')
        metrics = evaluate(model, validation, 'VALIDATION')
        score = metrics['macroF1'] - .15 * metrics['falseAcceptanceRate']
        trials.append({'hyperparameters': config_dict(config), 'validationScore': round(score, 5),
                       'trainMacroF1': train_metrics['macroF1'], 'validation': metrics})
        if best is None or score > best[0] + .005:
            best = (score, model, config, trials[-1])
    return best[1], best[2], best[3], trials


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', required=True, type=Path)
    parser.add_argument('--output-dir', required=True, type=Path)
    args = parser.parse_args()
    source = json.loads(args.dataset.read_text(encoding='utf-8-sig'))
    if any(not row['event_id'].startswith('CAL-EVT-') for row in source['records']):
        raise ValueError('This experiment expects the built-in calibration fixture dataset.')
    source_train, reused_signatures = prepare_calibration_records(source['records'])
    if {row['label'] for row in source_train} != set(CLASS_LABELS):
        raise ValueError('Every class must be represented in the calibration training records.')
    synthetic = {split: generate_sessions(split) for split in SPLITS}
    augmented_train = source_train + synthetic['TRAIN']
    combined = augmented_train + synthetic['VALIDATION'] + synthetic['TEST']
    split_summary = validate_dataset(combined)

    models = {}
    reports = {}
    for name, train in (('original_only', source_train), ('synthetic_augmented', augmented_train)):
        model, config, selected, trials = fit_candidates(train, synthetic['VALIDATION'])
        models[name] = model
        reports[name] = {'selected': selected, 'trials': trials, 'selectedParameters': config_dict(config)}

    # Choose using validation only. Test metrics are calculated after this decision.
    recommend = max(reports, key=lambda name: reports[name]['selected']['validationScore'])
    for name, model in models.items():
        reports[name]['syntheticStressTest'] = evaluate(model, synthetic['TEST'], 'SYNTHETIC_STRESS_TEST')
        reports[name]['testByProfile'] = {
            profile: evaluate(model, [row for row in synthetic['TEST'] if row['profile'] == profile], profile)
            for profile in PROFILES + (TEST_ONLY_PROFILE,)
        }

    output = args.output_dir
    output.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(timezone.utc).isoformat()
    experiment_id = f'{source["manifest"]["datasetVersionId"]}-SYNTHETIC-V2'
    write_json(output / 'augmented-dataset.json', {
        'manifest': {
            'datasetVersionId': experiment_id, 'createdAt': timestamp,
            'sourceDataset': source['manifest']['datasetVersionId'], 'sourceFilter': 'OFFLINE_EXPERIMENT',
            'totalEligibleRecords': len(combined), 'trainCount': len(augmented_train),
            'validationCount': len(synthetic['VALIDATION']), 'testCount': len(synthetic['TEST']),
            'seeds': SEEDS, 'splits': split_summary, 'testOnlyProfile': TEST_ONLY_PROFILE,
            'calibrationSourceRows': len(source['records']), 'calibrationTrainingRowsRetained': len(source_train),
            'originalCrossSplitFeatureVectors': reused_signatures,
            'notes': 'Bootstrapped calibration fixtures are training-only. Validation and test use separate synthetic sessions.',
        },
        'records': combined,
    })
    artifact = {
        'model_version': VERSION, 'model_name': 'D5 GBDT synthetic-augmented candidate',
        'run_id': VERSION, 'dataset_version_id': experiment_id, 'trained_at': timestamp,
        'algorithm': 'Multi-class softmax GBDT with native missing branches',
        'feature_names': FEATURE_NAMES, 'class_labels': CLASS_LABELS,
        **models['synthetic_augmented'],
        'hyperparameters': reports['synthetic_augmented']['selectedParameters'],
        'training_stats': compute_missing_stats(unpack(augmented_train)[0]),
        'evaluation_scope': 'Bootstrapped calibration and synthetic training data. Synthetic validation and test.',
        'split_counts': {'train': len(augmented_train), 'validation': len(synthetic['VALIDATION']), 'test': len(synthetic['TEST'])},
    }
    write_json(output / f'{VERSION}.json', artifact)
    write_json(output / 'evaluation.json', {
        'sourceDataset': source['manifest']['datasetVersionId'], 'createdAt': timestamp,
        'splits': split_summary,
        'selectionRule': 'Synthetic validation macro F1 minus 0.15 × validation false acceptance rate. Prefer earlier configurations within 0.005.',
        'selectedApproachByValidation': recommend, 'models': reports,
    })
    print(json.dumps({name: {'parameters': report['selectedParameters'],
                             'trainF1': report['selected']['trainMacroF1'],
                             'syntheticValF1': report['selected']['validation']['macroF1'],
                             'syntheticTestF1': report['syntheticStressTest']['macroF1'],
                             'syntheticTestFAR': report['syntheticStressTest']['falseAcceptanceRate']}
                      for name, report in reports.items()}, indent=2))


if __name__ == '__main__':
    main()
