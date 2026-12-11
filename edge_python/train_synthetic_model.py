"""Select an offline model using synthetic training and validation, then test on fresh sessions."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from train_gbdt_pipeline import CLASS_LABELS, FEATURE_NAMES, compute_evaluation_metrics
from train_gbdt_pipeline import compute_missing_stats, train_gbdt_model
from train_synthetic_candidate import (
    PROFILES, TEST_ONLY_PROFILE, config_dict, generate_sessions, unpack, validate_dataset, write_json,
)

VERSION = 'gbdt-fusion-synthetic-v3'
SPLITS = {
    'TRAIN': {'seed': 327641, 'session_count': 196},
    'VALIDATION': {'seed': 446869, 'session_count': 70},
    'TEST': {'seed': 581221, 'session_count': 128},
}
CONFIGS = (
    (24, .10, 2, 18, 5),
    (44, .08, 2, 16, 5),
    (42, .08, 3, 16, 5),
    (64, .065, 3, 18, 6),
    (60, .06, 4, 22, 7),
)


def evaluate(model, records, split, version=VERSION):
    return compute_evaluation_metrics(model, *unpack(records), split, version, VERSION)


def evaluate_profiles(model, records, profiles, version=VERSION):
    return {
        profile: evaluate(model, [row for row in records if row['profile'] == profile], profile, version)
        for profile in profiles
    }


def generate_split(split):
    return generate_sessions(split, group_prefix='SYNTH-V3', **SPLITS[split])


def select_model(training, validation):
    features, labels = unpack(training)
    trials = []
    best_score = float('-inf')
    best = None
    for config in CONFIGS:
        model = train_gbdt_model(features, labels, *config)
        validation_metrics = evaluate(model, validation, 'VALIDATION')
        profiles = evaluate_profiles(model, validation, PROFILES)
        worst_profile_f1 = min(metrics['macroF1'] for metrics in profiles.values())
        score = 0.8 * validation_metrics['macroF1'] + 0.2 * worst_profile_f1 - 0.25 * validation_metrics['falseAcceptanceRate']
        trial = {
            'hyperparameters': config_dict(config),
            'selectionScore': score,
            'accuracy': validation_metrics['accuracy'],
            'macroF1': validation_metrics['macroF1'],
            'worstProfileMacroF1': worst_profile_f1,
            'falseAcceptanceRate': validation_metrics['falseAcceptanceRate'],
        }
        trials.append(trial)
        if score > best_score + 0.002:
            best_score = score
            best = model, trial, validation_metrics
        print(json.dumps(trial), flush=True)
    if best is None:
        raise RuntimeError('No training configuration selected.')
    return *best, trials


def metrics_summary(metrics):
    return {key: metrics[key] for key in ('sampleCount', 'accuracy', 'macroF1', 'falseAcceptanceRate', 'falseRejectionRate')}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', required=True, type=Path)
    parser.add_argument('--reference-model', action='append', default=[], type=Path)
    args = parser.parse_args()

    training = generate_split('TRAIN')
    validation = generate_split('VALIDATION')
    model, selected, validation_metrics, trials = select_model(training, validation)
    # Generate and score the test set only after configuration selection.
    test = generate_split('TEST')
    records = training + validation + test
    split_summary = validate_dataset(records)
    test_metrics = evaluate(model, test, 'TEST')
    test_by_profile = evaluate_profiles(model, test, PROFILES + (TEST_ONLY_PROFILE,))
    training_metrics = evaluate(model, training, 'TRAIN')
    comparisons = {}
    for path in args.reference_model:
        reference = json.loads(path.read_text(encoding='utf-8'))
        if reference['class_labels'] != CLASS_LABELS or reference['feature_names'] != FEATURE_NAMES:
            raise ValueError(f'Incompatible class or feature order in {path.name}.')
        version = reference['model_version']
        comparisons[version] = metrics_summary(evaluate(reference, test, 'TEST', version))

    timestamp = datetime.now(timezone.utc).isoformat()
    manifest = {
        'datasetVersionId': 'SYNTH-WAREHOUSE-V3',
        'createdAt': timestamp,
        'sourceFilter': 'SYNTHETIC_EXPERIMENT',
        'splits': split_summary,
        'generation': SPLITS,
        'testOnlyProfile': TEST_ONLY_PROFILE,
    }
    args.output_dir.mkdir(parents=True, exist_ok=True)
    write_json(args.output_dir / 'synthetic-dataset.json', {'manifest': manifest, 'records': records})
    write_json(args.output_dir / f'{VERSION}.json', {
        'model_version': VERSION,
        'model_name': 'D5 GBDT synthetic-only candidate',
        'dataset_version_id': manifest['datasetVersionId'],
        'run_id': VERSION,
        'trained_at': timestamp,
        'algorithm': 'Multi-class softmax GBDT with native missing branches',
        'class_labels': CLASS_LABELS,
        'feature_names': FEATURE_NAMES,
        **model,
        'hyperparameters': selected['hyperparameters'],
        'training_stats': compute_missing_stats(unpack(training)[0]),
        'split_counts': {'train': len(training), 'validation': len(validation), 'test': len(test)},
        'validation_metrics': validation_metrics,
        'test_metrics': test_metrics,
        'evaluation_scope': 'Synthetic only. No independently labeled real warehouse runs.',
    })
    write_json(args.output_dir / 'evaluation.json', {
        'modelVersion': VERSION,
        'dataset': manifest,
        'selectionRule': '0.8 × validation macro F1 + 0.2 × worst-profile validation macro F1 − 0.25 × validation false acceptance rate.',
        'trials': trials,
        'selected': selected,
        'training': metrics_summary(training_metrics),
        'validation': metrics_summary(validation_metrics),
        'test': test_metrics,
        'testByProfile': test_by_profile,
        'referenceModelsOnSameTest': comparisons,
    })
    print(json.dumps({
        'training': metrics_summary(training_metrics),
        'validation': metrics_summary(validation_metrics),
        'test': metrics_summary(test_metrics),
        'testByProfile': {profile: metrics_summary(metrics) for profile, metrics in test_by_profile.items()},
        'referenceModelsOnSameTest': comparisons,
    }, indent=2))


if __name__ == '__main__':
    main()
