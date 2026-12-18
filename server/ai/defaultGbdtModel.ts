// Bundled pre-trained Python GBDT model artifact for serverless cold starts.
export const DEFAULT_GBDT_MODEL = {
  "model_version": "gbdt-fusion-v2.1.2612081646",
  "model_name": "D5 Cross-Modal GBDT Fusion",
  "run_id": "RUN-1796748365001-FE0A",
  "dataset_version_id": "DSV-20261208164604-FF66",
  "algorithm": "Multi-Class Softmax GBDT (Native Missing-Branch CART, Python 3.11)",
  "trained_at": "2026-12-08T16:46:07.142705+00:00",
  "feature_names": [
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
    "dopplerHz"
  ],
  "class_labels": [
    "GENUINE_CROSSING",
    "STATIONARY_STRAY",
    "UNCERTAIN"
  ],
  "base_scores": [
    -1.098612,
    -1.098612,
    -1.098612
  ],
  "learning_rate": 0.14,
  "trees_per_round": [
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.674157
        },
        "right": {
          "leaf_value": 1.22449
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 1.22449
        },
        "right": {
          "leaf_value": -0.674157
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 1.22449
        },
        "right": {
          "leaf_value": -0.674157
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.641031
        },
        "right": {
          "leaf_value": 1.047395
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 1.047395
        },
        "right": {
          "leaf_value": -0.641031
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.641031
        },
        "right": {
          "leaf_value": 1.047395
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.611613
        },
        "right": {
          "leaf_value": 0.919602
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.919602
        },
        "right": {
          "leaf_value": -0.611613
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.919602
        },
        "right": {
          "leaf_value": -0.611613
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.585404
        },
        "right": {
          "leaf_value": 0.823672
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.823672
        },
        "right": {
          "leaf_value": -0.585404
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.585404
        },
        "right": {
          "leaf_value": 0.823672
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.561911
        },
        "right": {
          "leaf_value": 0.749294
        }
      },
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.078,
        "missing_goes_left": false,
        "left": {
          "leaf_value": 0.749294
        },
        "right": {
          "leaf_value": -0.561911
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.749294
        },
        "right": {
          "leaf_value": -0.561911
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.540679
        },
        "right": {
          "leaf_value": 0.690019
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.690019
        },
        "right": {
          "leaf_value": -0.540679
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.540679
        },
        "right": {
          "leaf_value": 0.690019
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.521305
        },
        "right": {
          "leaf_value": 0.641628
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.641628
        },
        "right": {
          "leaf_value": -0.521305
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.641628
        },
        "right": {
          "leaf_value": -0.521305
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.503445
        },
        "right": {
          "leaf_value": 0.601261
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.601261
        },
        "right": {
          "leaf_value": -0.503445
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.601261
        },
        "right": {
          "leaf_value": -0.503445
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.486804
        },
        "right": {
          "leaf_value": 0.566915
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.566915
        },
        "right": {
          "leaf_value": -0.486804
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.486804
        },
        "right": {
          "leaf_value": 0.566915
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.471141
        },
        "right": {
          "leaf_value": 0.537157
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.537157
        },
        "right": {
          "leaf_value": -0.471141
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.471141
        },
        "right": {
          "leaf_value": 0.537157
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.456256
        },
        "right": {
          "leaf_value": 0.510938
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.510938
        },
        "right": {
          "leaf_value": -0.456256
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.510938
        },
        "right": {
          "leaf_value": -0.456256
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.441989
        },
        "right": {
          "leaf_value": 0.487479
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.487479
        },
        "right": {
          "leaf_value": -0.441989
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.441989
        },
        "right": {
          "leaf_value": 0.487479
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.428213
        },
        "right": {
          "leaf_value": 0.466198
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.466198
        },
        "right": {
          "leaf_value": -0.428213
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.466198
        },
        "right": {
          "leaf_value": -0.428213
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.414834
        },
        "right": {
          "leaf_value": 0.446652
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.446652
        },
        "right": {
          "leaf_value": -0.414834
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.446652
        },
        "right": {
          "leaf_value": -0.414834
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.401782
        },
        "right": {
          "leaf_value": 0.42851
        }
      },
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.078,
        "missing_goes_left": false,
        "left": {
          "leaf_value": 0.42851
        },
        "right": {
          "leaf_value": -0.401782
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.401782
        },
        "right": {
          "leaf_value": 0.42851
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.38901
        },
        "right": {
          "leaf_value": 0.411518
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.411518
        },
        "right": {
          "leaf_value": -0.38901
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.38901
        },
        "right": {
          "leaf_value": 0.411518
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.376489
        },
        "right": {
          "leaf_value": 0.395488
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.395488
        },
        "right": {
          "leaf_value": -0.376489
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.395488
        },
        "right": {
          "leaf_value": -0.376489
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.364204
        },
        "right": {
          "leaf_value": 0.380276
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.380276
        },
        "right": {
          "leaf_value": -0.364204
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.364204
        },
        "right": {
          "leaf_value": 0.380276
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.352155
        },
        "right": {
          "leaf_value": 0.365779
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.365779
        },
        "right": {
          "leaf_value": -0.352155
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.365779
        },
        "right": {
          "leaf_value": -0.352155
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.340345
        },
        "right": {
          "leaf_value": 0.35192
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.35192
        },
        "right": {
          "leaf_value": -0.340345
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.340345
        },
        "right": {
          "leaf_value": 0.35192
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.328789
        },
        "right": {
          "leaf_value": 0.338643
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.338643
        },
        "right": {
          "leaf_value": -0.328789
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.328789
        },
        "right": {
          "leaf_value": 0.338643
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.317501
        },
        "right": {
          "leaf_value": 0.325908
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.325908
        },
        "right": {
          "leaf_value": -0.317501
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.317501
        },
        "right": {
          "leaf_value": 0.325908
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.306498
        },
        "right": {
          "leaf_value": 0.313687
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.313687
        },
        "right": {
          "leaf_value": -0.306498
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.306498
        },
        "right": {
          "leaf_value": 0.313687
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.295797
        },
        "right": {
          "leaf_value": 0.301958
        }
      },
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.078,
        "missing_goes_left": false,
        "left": {
          "leaf_value": 0.301958
        },
        "right": {
          "leaf_value": -0.295797
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.301958
        },
        "right": {
          "leaf_value": -0.295797
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.285413
        },
        "right": {
          "leaf_value": 0.290707
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.290707
        },
        "right": {
          "leaf_value": -0.285413
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.285413
        },
        "right": {
          "leaf_value": 0.290707
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.27536
        },
        "right": {
          "leaf_value": 0.279919
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.279919
        },
        "right": {
          "leaf_value": -0.27536
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.27536
        },
        "right": {
          "leaf_value": 0.279919
        }
      }
    ],
    [
      {
        "feature": "bleMotionEnergy",
        "threshold": 0.355,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.265648
        },
        "right": {
          "leaf_value": 0.269584
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.269584
        },
        "right": {
          "leaf_value": -0.265648
        }
      },
      {
        "feature": "epcBleMappingConfidence",
        "threshold": 0.68,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.269584
        },
        "right": {
          "leaf_value": -0.265648
        }
      }
    ],
    [
      {
        "feature": "rssiMeanDbm",
        "threshold": -59.65,
        "missing_goes_left": true,
        "left": {
          "leaf_value": -0.256283
        },
        "right": {
          "leaf_value": 0.259691
        }
      },
      {
        "feature": "rssiMeanDbm",
        "threshold": -66.05,
        "missing_goes_left": true,
        "left": {
          "leaf_value": 0.259691
        },
        "right": {
          "leaf_value": -0.256283
        }
      },
      {
        "feature": "blePacketFreshnessSec",
        "threshold": 4.725,
        "missing_goes_left": false,
        "left": {
          "leaf_value": -0.256283
        },
        "right": {
          "leaf_value": 0.259691
        }
      }
    ]
  ],
  "hyperparameters": {
    "nEstimators": 28,
    "learningRate": 0.14,
    "maxDepth": 3,
    "l2Regularization": 1.2,
    "minSamplesLeaf": 2,
    "tuneHyperparameters": true
  },
  "training_stats": {
    "rssiMeanDbm": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": -63.2,
      "observed_mean": -63.3417,
      "observed_std": 5.5058
    },
    "rssiMaxDbm": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": -60.4,
      "observed_mean": -60.0306,
      "observed_std": 6.0936
    },
    "rssiTimeSlopeDbmPerSec": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 0.65,
      "observed_mean": 1.1769,
      "observed_std": 1.3363
    },
    "readCount": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 3.0,
      "observed_mean": 4.5278,
      "observed_std": 2.4093
    },
    "antennaDiversity": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 1.0,
      "observed_mean": 1.7222,
      "observed_std": 0.837
    },
    "antennaProgressionScore": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 0.42,
      "observed_mean": 0.4808,
      "observed_std": 0.2811
    },
    "bleMotionEnergy": {
      "missing_count": 6,
      "missing_rate": 0.1667,
      "observed_median": 0.18,
      "observed_mean": 0.2998,
      "observed_std": 0.2857
    },
    "blePacketFreshnessSec": {
      "missing_count": 6,
      "missing_rate": 0.1667,
      "observed_median": 0.75,
      "observed_mean": 2.47,
      "observed_std": 3.6268
    },
    "epcBleMappingConfidence": {
      "missing_count": 6,
      "missing_rate": 0.1667,
      "observed_median": 0.9,
      "observed_mean": 0.824,
      "observed_std": 0.1825
    },
    "irGateConfirmed": {
      "missing_count": 10,
      "missing_rate": 0.2778,
      "observed_median": 0.0,
      "observed_mean": 0.3077,
      "observed_std": 0.4615
    },
    "irDirectionScore": {
      "missing_count": 10,
      "missing_rate": 0.2778,
      "observed_median": 0.0,
      "observed_mean": 0.3077,
      "observed_std": 0.4615
    },
    "phaseDeltaRad": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 0.85,
      "observed_mean": 1.0567,
      "observed_std": 0.7813
    },
    "dopplerHz": {
      "missing_count": 0,
      "missing_rate": 0.0,
      "observed_median": 4.2,
      "observed_mean": 6.6,
      "observed_std": 5.7277
    },
    "_rssi_distribution": {
      "count": 36,
      "mean": -63.3417,
      "std": 5.5058,
      "bins": [
        {
          "label": "<-72 dBm",
          "count": 2,
          "share": 0.0556
        },
        {
          "label": "-72..-65 dBm",
          "count": 13,
          "share": 0.3611
        },
        {
          "label": "-65..-58 dBm",
          "count": 12,
          "share": 0.3333
        },
        {
          "label": ">-58 dBm",
          "count": 9,
          "share": 0.25
        }
      ]
    }
  },
  "split_counts": {
    "train": 36,
    "validation": 12,
    "test": 12
  },
  "validation_metrics": {
    "modelVersion": "gbdt-fusion-v2.1.2612081646",
    "runId": "RUN-1796748365001-FE0A",
    "splitName": "VALIDATION",
    "sampleCount": 12,
    "accuracy": 1.0,
    "macroPrecision": 1.0,
    "macroRecall": 1.0,
    "macroF1": 1.0,
    "falseAcceptanceRate": 0.0,
    "falseRejectionRate": 0.0,
    "confusionMatrix": {
      "labels": [
        "GENUINE_CROSSING",
        "STATIONARY_STRAY",
        "UNCERTAIN"
      ],
      "matrix": [
        [
          4,
          0,
          0
        ],
        [
          0,
          4,
          0
        ],
        [
          0,
          0,
          4
        ]
      ]
    },
    "perClass": [
      {
        "label": "GENUINE_CROSSING",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      },
      {
        "label": "STATIONARY_STRAY",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      },
      {
        "label": "UNCERTAIN",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      }
    ],
    "confidenceIntervals": {
      "accuracy": {
        "estimate": 1.0,
        "lower": 0.7575,
        "upper": 1.0,
        "sampleCount": 12
      },
      "far": {
        "estimate": 0.0,
        "lower": 0.0,
        "upper": 0.3244,
        "sampleCount": 8
      },
      "frr": {
        "estimate": 0.0,
        "lower": 0.0,
        "upper": 0.4899,
        "sampleCount": 4
      }
    },
    "brierScore": 0.0011,
    "ece": 0.0478,
    "calibrationBins": [
      {
        "binLabel": "0.00-0.55",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.55-0.75",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.75-0.90",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.90-1.00",
        "meanPredictedConf": 0.9522,
        "empiricalAccuracy": 1.0,
        "count": 12
      }
    ],
    "abstentionCurve": [
      {
        "confidenceThreshold": 0.4,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.55,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.65,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.75,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.85,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.92,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      }
    ],
    "evaluatedAt": "2026-12-08T16:46:06.442859+00:00"
  },
  "test_metrics": {
    "modelVersion": "gbdt-fusion-v2.1.2612081646",
    "runId": "RUN-1796748365001-FE0A",
    "splitName": "TEST",
    "sampleCount": 12,
    "accuracy": 1.0,
    "macroPrecision": 1.0,
    "macroRecall": 1.0,
    "macroF1": 1.0,
    "falseAcceptanceRate": 0.0,
    "falseRejectionRate": 0.0,
    "confusionMatrix": {
      "labels": [
        "GENUINE_CROSSING",
        "STATIONARY_STRAY",
        "UNCERTAIN"
      ],
      "matrix": [
        [
          4,
          0,
          0
        ],
        [
          0,
          4,
          0
        ],
        [
          0,
          0,
          4
        ]
      ]
    },
    "perClass": [
      {
        "label": "GENUINE_CROSSING",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      },
      {
        "label": "STATIONARY_STRAY",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      },
      {
        "label": "UNCERTAIN",
        "support": 4,
        "precision": 1.0,
        "recall": 1.0,
        "f1Score": 1.0
      }
    ],
    "confidenceIntervals": {
      "accuracy": {
        "estimate": 1.0,
        "lower": 0.7575,
        "upper": 1.0,
        "sampleCount": 12
      },
      "far": {
        "estimate": 0.0,
        "lower": 0.0,
        "upper": 0.3244,
        "sampleCount": 8
      },
      "frr": {
        "estimate": 0.0,
        "lower": 0.0,
        "upper": 0.4899,
        "sampleCount": 4
      }
    },
    "brierScore": 0.0011,
    "ece": 0.0478,
    "calibrationBins": [
      {
        "binLabel": "0.00-0.55",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.55-0.75",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.75-0.90",
        "meanPredictedConf": 0.0,
        "empiricalAccuracy": 0.0,
        "count": 0
      },
      {
        "binLabel": "0.90-1.00",
        "meanPredictedConf": 0.9522,
        "empiricalAccuracy": 1.0,
        "count": 12
      }
    ],
    "abstentionCurve": [
      {
        "confidenceThreshold": 0.4,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.55,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.65,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.75,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.85,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      },
      {
        "confidenceThreshold": 0.92,
        "coverage": 1.0,
        "acceptedCount": 12,
        "totalCount": 12,
        "accuracyOnAccepted": 1.0,
        "macroF1OnAccepted": 1.0
      }
    ],
    "evaluatedAt": "2026-12-08T16:46:07.071978+00:00",
    "baselines": [
      {
        "baselineId": "MAJORITY_CLASS",
        "label": "Majority Class Baseline",
        "sampleCount": 12,
        "accuracy": 0.3333,
        "accuracyCi95": {
          "estimate": 0.3333,
          "lower": 0.1381,
          "upper": 0.6094,
          "sampleCount": 12
        },
        "macroF1": 0.1667,
        "far": 1.0,
        "frr": 0.0
      },
      {
        "baselineId": "RAW_UHF_RFID",
        "label": "Raw UHF RFID Presence",
        "sampleCount": 12,
        "accuracy": 0.3333,
        "accuracyCi95": {
          "estimate": 0.3333,
          "lower": 0.1381,
          "upper": 0.6094,
          "sampleCount": 12
        },
        "macroF1": 0.1667,
        "far": 1.0,
        "frr": 0.0
      },
      {
        "baselineId": "DETERMINISTIC_RF_IR",
        "label": "Deterministic RF + IR Rule",
        "sampleCount": 12,
        "accuracy": 0.5833,
        "accuracyCi95": {
          "estimate": 0.5833,
          "lower": 0.3195,
          "upper": 0.8067,
          "sampleCount": 12
        },
        "macroF1": 0.4908,
        "far": 0.0,
        "frr": 0.25
      },
      {
        "baselineId": "TRAINED_GBDT",
        "label": "Trained GBDT Fusion",
        "sampleCount": 12,
        "accuracy": 1.0,
        "accuracyCi95": {
          "estimate": 1.0,
          "lower": 0.7575,
          "upper": 1.0,
          "sampleCount": 12
        },
        "macroF1": 1.0,
        "far": 0.0,
        "frr": 0.0
      }
    ],
    "robustnessScenarios": [
      {
        "scenarioId": "CLEAN",
        "label": "Clean Unseen Test Split",
        "sampleCount": 12,
        "accuracy": 1.0,
        "macroF1": 1.0,
        "far": 0.0,
        "frr": 0.0,
        "accuracyDelta": 0.0
      },
      {
        "scenarioId": "RSSI_NOISE_4DB",
        "label": "Gaussian RSSI Perturbation (\u00b14 dB)",
        "sampleCount": 12,
        "accuracy": 1.0,
        "macroF1": 1.0,
        "far": 0.0,
        "frr": 0.0,
        "accuracyDelta": 0.0
      },
      {
        "scenarioId": "BLE_DROPOUT",
        "label": "BLE IMU Dropout (100% Missing)",
        "sampleCount": 12,
        "accuracy": 0.3333,
        "macroF1": 0.1667,
        "far": 0.0,
        "frr": 1.0,
        "accuracyDelta": -0.6667
      },
      {
        "scenarioId": "IR_DROPOUT",
        "label": "IR Optical Gate Dropout (100% Missing)",
        "sampleCount": 12,
        "accuracy": 1.0,
        "macroF1": 1.0,
        "far": 0.0,
        "frr": 0.0,
        "accuracyDelta": 0.0
      }
    ]
  }
};
