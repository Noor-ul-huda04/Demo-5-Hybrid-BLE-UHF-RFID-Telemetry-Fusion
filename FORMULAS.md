# D5 Fusion Formula Reference

This reference explains the calculations used to train and test the synthetic model, combine sensor readings, and display warehouse activity. Scores are fractions from 0 to 1 unless marked as percentages. `clamp(x, min, max)` limits a value to that range. `floor` rounds down and `ceil` rounds up.

## Model training

The trainer builds one tree per class in each boosting round. Each tree adjusts the score for crossing, stationary read, or uncertain. Here, `N` is the number of training examples, `K` is the number of classes, and `n[c]` is the number of examples in class `c`.

### Class weight and starting score

`w[c] = min(4, N / (K × n[c]))`. `base[c] = ln((n[c] + 0.5) / (N + 0.5 × K))`. An absent class uses weight `0` and base score `−12`.

Training gives more weight to mistakes on less common classes. The initial score reflects how often each class appears.

### Softmax

`e[c] = exp(clamp(score[c] − max(score), −35, 35))`. `p[c] = e[c] / sum(e)`.

Converts the class scores into probabilities that sum to one before rounding.

### Gradient and curvature

`g = w × (p − y)`. `h = max(0.0001, 2 × w × p × (1 − p))`. Here `y` is 1 for the true class and 0 otherwise, and `w` is the weight of the example’s true class.

The gradient gives the direction of the correction. The curvature helps determine the size.

### Split threshold and leaf value

The threshold is halfway between two adjacent distinct feature values. `leaf value = −G / (H + λ)`, where `G = sum(g)` and `H = sum(h)` for the leaf.

Each leaf contributes a score adjustment. Regularization `λ` limits the size of that adjustment.

### Split gain

`gain = G_left²/(H_left + λ) + G_right²/(H_right + λ) − G_parent²/(H_parent + λ)`.

Compares the two new groups with the original group. Training also tests which branch should receive missing values.

### Boosting update

`new score = previous score + learning rate × tree output`.

At a learning rate of 0.065, a tree output of 2 adds 0.13 to the score.

### Synthetic configuration selection

`score = 0.80 × validation macro F1 + 0.20 × worst-profile validation macro F1 − 0.25 × validation false acceptance rate`. A new configuration replaces the best only when the score improves by more than 0.002.

Favors balanced validation performance and penalizes false crossings.

The synthetic trainer calls the tree fitter at [train_synthetic_model.py](edge_python/train_synthetic_model.py#L50). Configuration scoring is in the [same trainer](edge_python/train_synthetic_model.py#L54), and the held-out test is generated and evaluated after selection at [line 87](edge_python/train_synthetic_model.py#L87). See [softmax](edge_python/train_gbdt_pipeline.py#L52), [tree fitting](edge_python/train_gbdt_pipeline.py#L59), and the [boosting update](edge_python/train_gbdt_pipeline.py#L229).

## Sensor readings

### RFID signal strength

`mean RSSI = sum(RSSI) / observation count`. `maximum RSSI = max(RSSI)`. Both model inputs use −78 dBm when the window has no RFID observations.

For −60 and −70 dBm, the mean is −65 dBm and the stronger reading is −60 dBm. RSSI is received signal strength.

### RFID signal change and read counts

`slope proxy = (last RSSI − first RSSI) / max(0.4, 0.25 × observation count)`. It is zero with fewer than two observations. `read count = sum(readCount)`. Antenna diversity counts distinct antenna IDs.

Captures whether signal strength changed and how many panels saw the tag. The slope uses an estimated time window.

### Antenna progression

Score is `0.92` when both the entry group (ANT‑1 or ANT‑2) and exit group (ANT‑3 or ANT‑4) see the tag, `0.56` when at least two antennas in one group see it, and `0.12` otherwise.

Gives more weight to observations spread across the portal.

### BLE movement

`motion energy = abs(sqrt(ax² + ay² + az²) − 1)`, with acceleration measured in g. Demo uses `max(0.01, motion energy + adjustment)`, where the adjustment is `0.42 × cart speed / 1.15` for a moving tote and `0.015` otherwise.

Subtracting one g from the acceleration magnitude estimates movement. Demo applies its own simulated motion adjustment.

### BLE packet age

`age in seconds = (current time in ms − last packet time in ms) / 1,000`.

Shows how recent a beacon reading is.

### IR gate evidence

Passage confirmation is `1` when the IR passage is confirmed. Direction evidence is `1` when a reported direction is inbound or outbound. Otherwise those inputs are `0`.

Supplies independent evidence that the cart crossed the door.

### Optional phase and Doppler

`phase delta = abs(last phase − first phase)`. `Doppler feature = mean(abs(Doppler samples))`.

Adds RF movement evidence when the reader supports it and provides enough samples.

Sources include [RFID and sensor features](server/ai/gbdtFusionEngine.ts#L343), [BLE packet age](server/simulation/engine.ts#L728), [simulated BLE movement](server/simulation/engine.ts#L847), and [direct BLE packet movement](server/simulation/engine.ts#L1489).

## Reliability and event decisions

### RFID stability

`std = sqrt(sum((RSSI − mean RSSI)²) / observations)`. `stability = clamp(1 − std / 24, 0.35, 0.99)`. One observation uses `0.62` and zero observations use `0.25`.

Larger changes in signal strength reduce this reliability input.

### Sensor reliability

`R = clamp(0.22 × RFID stability + 0.26 × BLE freshness score + 0.22 × gateway connectivity score + 0.15 × EPC-to-BLE mapping score + 0.15 × IR availability score − 0.25 × BLE missing penalty, 0.15, 0.99)`.

Combines sensor quality, connection state, and the carton-to-tote match.

### Class score

`logit[c] = base[c] + learning rate × sum(tree outputs for class c)`.

Adds the contribution of every tree for one class.

### Reliability-adjusted probabilities

`T = 1 + 0.45 × (1 − R)` when a trained artifact is active, otherwise `T = 1`. `e[c] = exp(clamp((logit[c] − max(logit)) / T, −35, 35))`. Softmax divides each exponential by their sum.

Lower reliability raises the temperature and spreads probability across the classes. The runtime rounds the crossing and stationary probabilities and computes the uncertain probability from their remainder.

### Confidence safeguards

A stationary prediction with missing BLE motion becomes uncertain with confidence `min(0.62, max(P(uncertain), 0.48))`. Otherwise, with a trained artifact, reliability below 0.62 and confidence above 0.72, `adjusted confidence = confidence × (0.68 + 0.30 × R)`. The class becomes uncertain if the adjusted confidence falls below the acceptance threshold.

Weak or missing evidence can move an event to review.

### Confidence bands

High requires confidence at least the acceptance threshold and `R ≥ 0.78`. Medium requires confidence at least `max(0.60, acceptance threshold − 0.14)` and `R ≥ 0.60`. Both require a trained model, available BLE motion, and a non-uncertain class. Other cases need a check.

The band reflects confidence and the quality of the supporting evidence.

### Decision

A trained crossing prediction at or above the acceptance threshold is accepted. A trained stationary prediction at or above the rejection threshold is rejected. All other cases go to review in this decision function.

The class and configured threshold determine the action.

### Response time

`inference time = max(0.05 ms, measured inference time)`, rounded to two decimals. `end-to-end time = inference time + measured gateway transport time`. The transport term is zero when no valid measurement is supplied.

Separates decision time from data transport time.

Sources include [confidence bands](server/ai/gbdtFusionEngine.ts#L150), [reliability inputs](server/ai/gbdtFusionEngine.ts#L211), [probabilities and decisions](server/ai/gbdtFusionEngine.ts#L418), and [inference and transport timing](server/ai/gbdtFusionEngine.ts#L569).

## Dashboard and Analytics

### Decision counts and shares

`review = total − accepted − rejected`. `share (%) = category count / total × 100`.

If 30 out of 100 decisions were accepted, the acceptance share is 30%.

### Event activity

`bucket seconds = max(1, ceil((elapsed seconds since local midnight + 1) / 6))`. `bucket index = floor(event seconds since midnight / bucket seconds)`. `bar height (%) = bucket count / chart scale × 100`.

The Dashboard starts at local midnight and counts saved decisions for the selected source through the latest snapshot. A zero means that the window has no recorded decisions for the selected filter.

### Gateway totals and freshness

RFID totals sum record counts, using one when a count is missing. Unique tags count distinct EPCs. BLE totals count normalized records. `freshness = seconds since receipt`.

A single tag can produce multiple reads.

### Average confidence, reliability, and response

`mean confidence (%) = sum(model confidences) / trained-model decision count × 100`. `mean reliability (%) = sum(reliability scores) / decision count × 100`. `average response = sum(end-to-end times) / decision count`.

Confidence uses decisions with trained-model output. Reliability and response time use the relevant decision set.

### Inference percentiles

Sort `N` inference times. For percentile fraction `q`, use the zero-based entry at `min(N − 1, floor(N × q))`.

The 95th and 99th percentiles show how long the slower decisions took.

### Antenna and inventory totals

Antenna totals sum read counts by movement flag. `mean antenna RSSI = sum(observed RSSI) / antenna observations`. `stationary totes = max(0, total totes − moving totes)`.

Inventory uses recorded tote location and eligible motion evidence to count moving, dock, and rack totals.

### Crossing precision and recall

`precision (%) = correct accepted crossings / all labeled accepted decisions × 100`. `recall (%) = correct accepted crossings / all true labeled crossings × 100`. `false-read reduction (%) = (raw false accepts − model false accepts) / raw false accepts × 100`.

Uses labeled events. Precision measures how many accepted crossings were genuine, and recall measures how many genuine crossings were caught.

### Confidence and accuracy chart

`verified accuracy (%) = correct verified model predictions / verified model predictions × 100`. `confidence range share (%) = events in range / chart events × 100`. Average confidence is the mean score of those chart events × 100.

The chart uses verified scored events for both measures when available. Otherwise it displays the confidence distribution of scored events.

### Trend and donut charts

`trend batch size = max(1, ceil(filtered prediction count / 8))`. `arc length = (share percentage / 100) × 2πr`.

Groups decisions into chart points and sizes each donut segment by its decision share.

Sources include [today’s SQL aggregation](server/db.ts#L1185), [local midnight and data source](server/simulation/engine.ts#L1568), [shared percentages and summaries](src/lib/fusionMetrics.ts#L15), [Event activity rendering](src/components/EventActivityChart.tsx#L75), [gateway normalization](server/hardware/gatewayClient.ts#L580), [inventory totals](src/components/InventoryPage.tsx#L87), [Analytics scores and trend](src/components/AnalyticsPage.tsx#L48), and the [Confidence and accuracy chart](src/components/ConfidenceAccuracyCard.tsx#L17).

## Held-out test metrics

Here, `TP` counts correct predictions for the class being measured, `FP` counts predictions of that class when the label was different, and `FN` counts true examples of that class that were missed.

### Accuracy

`correct predictions / all test events`.

The saved synthetic run got `(321 + 325 + 177) / 1,152 ≈ 71.4%`.

### Precision and recall

`precision = TP / (TP + FP)`. `recall = TP / (TP + FN)`.

Each class can be measured separately.

### F1 and macro F1

`F1 = 2 × precision × recall / (precision + recall)`. Macro F1 averages F1 across classes represented in the test data.

Balances precision and recall and gives the represented classes equal weight.

### False acceptance rate

`non-crossing or uncertain events predicted as crossings / all non-crossing and uncertain events`.

In the saved synthetic run, `138 / 768 ≈ 18.0%`.

### False rejection rate

`true crossings predicted as another class / all true crossings`.

In the saved synthetic run, `63 / 384 ≈ 16.4%`.

### Brier score

`sum((predicted probability − true-class indicator)²) / (event count × class count)`. The indicator is 1 for the true class and 0 otherwise.

Measures probability errors across all classes.

### Expected calibration error

`ECE = sum((bin count / total count) × abs(accuracy in bin − average confidence in bin))`.

Checks whether events with similar confidence are correct about as often as the scores suggest.

### Coverage

`predictions at or above the confidence threshold / all predictions`.

Shows how many events would retain a model decision at a chosen threshold.

### Wilson 95% interval

`p = successes / N`, `z = 1.96`, `A = 1 + z²/N`. `center = (p + z²/(2N)) / A`. `half-width = z × sqrt(p(1−p)/N + z²/(4N²)) / A`. Bounds are center minus and plus the half-width, clipped to 0 and 1.

Describes sampling uncertainty around an observed rate.

See the [synthetic evaluation report](data/experiments/warehouse-synthetic-v3/evaluation.json), [test metrics implementation](edge_python/train_gbdt_pipeline.py#L495), [calibration and coverage](edge_python/train_gbdt_pipeline.py#L368), and the [Wilson interval](edge_python/train_gbdt_pipeline.py#L257). The reported results come from held-out synthetic sessions.

## Read quality and review priority

### Estimated missed-read risk

`miss risk (%) = clamp(7 + angle penalty + speed penalty + weak-signal penalty, 4, 94)`. `angle penalty = 38 × abs(sin(tag angle in radians))`. Moving cart totes use `speed penalty = max(0, 24 × (speed in m/s − 1.1))`, otherwise zero. `weak-signal penalty = 2.1 × max(0, −66 − mean RSSI)`.

Flags conditions that can make RFID tags harder to read.

### Temperature and shock

`deviation = external temperature − baseline temperature`. `temperature score = min(0.99, abs(deviation) / 10)`. `shock score = min(0.99, (peak g − 1) / 3.5)`.

Expresses the size of a deviation when the corresponding alert rule fires.

### Inventory mismatch risk

`mismatch risk = tote criticality × (1 − confidence + 0.25)`. The reported risk is capped at 0.99.

Gives more weight to important totes and uncertain decisions.

### Review priority

`priority = 0.42 × min(1, mismatch risk) + 0.28 × (1 − confidence) + 0.18 × min(1, affected units / 30) + 0.12 × rescan factor`. The rescan factor is `1` when recommended and `0.3` otherwise.

Ranks exceptions using risk, confidence, affected quantity, and the need for a rescan.

### Review time and rescan

`verification minutes = 1.5 + 4.2 × (1 − confidence)`. Recommend a rescan when RFID reads are below 3 or the BLE freshness score is below 0.5.

Allows more checking time for lower-confidence decisions.

Sources include [RFID read forecasts](server/ai/gbdtFusionEngine.ts#L611), [temperature and shock](server/ai/gbdtFusionEngine.ts#L673), and [exception priority and verification](server/ai/gbdtFusionEngine.ts#L735).
