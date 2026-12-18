# Demo 5 — Hybrid BLE + UHF RFID Dock-Door & Aisle Telemetry Fusion Pipeline

Industrial AIoT engineering prototype combining passive EPC Gen2 UHF RFID observations, 3-axis IMU BLE beacon telemetry, and dual IR optical gate ground truth through a calibrated Gradient-Boosted Decision Tree (GBDT) sensor fusion pipeline.

## Hardware Architecture
- **4-port UHF RFID fixed reader** (`RDR-PORTAL-01`) with **4 circularly polarized panel antennas** (`ANT-1`..`ANT-4`) mounted on a **2.0 m × 2.4 m modular portal arch**
- **1–2 GAO BLE gateways** (`GW-BLE-01` portal zone, `GW-BLE-02` rack/aisle zone)
- **15 dual-tagged plastic totes** (`TOTE-01`..`TOTE-15`): 6 moving on a rolling cart, 9 stationary on a steel rack (~2.5 m standoff)
- **2 IR optical gate sensors** (`IR-GATE-1`, `IR-GATE-2`) for independent passage and direction ground truth
- **Network PoE switch + Edge PC** running SQLite persistence, REST/WebSocket APIs, and the AI fusion engine

## Running Locally
1. Install Node.js dependencies:
   ```bash
   npm install
   ```
2. Start the Edge PC server (Express + WebSockets + Vite on port `3000`):
   ```bash
   npm run dev
   ```
3. For production build and execution:
   ```bash
   npm run build
   npm start
   ```
4. Optional Python 3.11 Edge MQTT Acquisition Bridge (`edge_python/`):
   ```bash
   pip install -r edge_python/requirements.txt
   python3 edge_python/edge_acquisition.py
   ```

## Vercel Services

The [Vercel configuration](vercel.json) routes browser requests to the Vite `app` and routes `/api` and `/api/*` to the Express `api`. The private `edge_python` service runs model training. Vercel injects `EDGE_PYTHON_URL` into Express at runtime. Leave that variable out of project environment settings.

Run `vercel dev --local` to exercise the services together. The API starts with a separate demo database under `.vercel/warehouse-dev` unless you provide `DATA_DIR`. The browser uses HTTP updates for this entry point. The regular `npm run dev` command continues to use local Python and WebSockets. The optional MQTT acquisition script still uses `DEMO5_EDGE_API` to reach the warehouse ingest routes.

Set the project's framework preset to **Services** before deploying this configuration. For a protected Vercel Preview, enable `WAREHOUSE_VERCEL_PREVIEW=1` in the Preview environment. Preview SQLite data, operator accounts, and model artifacts are temporary and can differ between function instances. The production API stays disabled until durable SQL and model artifact storage are implemented.

## Local Storage

The server stores inventory, telemetry, fusion events, operator accounts and sessions, and warehouse settings in SQLite at `data/demo5_telemetry.db`. Set `DATA_DIR` to use another directory. Sign in with a local email and password. The first local account receives the Admin role. If you use the email of an existing operator during first-run setup, the operator's history stays linked to that account.

## Live Hardware Ingestion Endpoints
When operating in **Live Hardware Mode**, adapters never fabricate connectivity. Real hardware services or the Python MQTT bridge post validated JSON payloads to:
- `POST /api/ingest/rfid` (`epc`, `readerId`, `antennaId`, `rssiDbm`, `readCount`)
- `POST /api/ingest/ble` (`bleDeviceId`, `gatewayId`, `accelX`, `accelY`, `accelZ`, optional `externalTempC`, `externalHumidityPct`)
- `POST /api/ingest/ir` (`gateSequence`, `direction`, `passageConfirmed`, `durationMs`)

## Deploying to Render with Docker
The repository includes a multi-stage `Dockerfile`, `.dockerignore`, and `render.yaml` Blueprint:

1. **Blueprint Deploy (Recommended)**:
   - Push this repository to GitHub/GitLab.
   - In Render Dashboard, click **New -> Blueprint** and select your repository; Render reads `render.yaml` (`runtime: docker`, health check `/api/health`).
2. **Manual Docker Web Service**:
   - Click **New -> Web Service**, select your repository, and choose **Docker** as the runtime.
   - Health Check Path: `/api/health`
   - Environment variables: `NODE_ENV=production`, `PORT=10000`, `DATA_DIR=/app/data` (or `/var/data` if attaching a Render Persistent Disk on a paid plan).
3. **Local Docker Verification**:
   ```bash
   docker build -t demo5-telemetry-fusion .
   docker run --rm -p 10000:10000 -e PORT=10000 demo5-telemetry-fusion
   ```

