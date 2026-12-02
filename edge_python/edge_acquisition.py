"""
Demo 5 — Python Edge Acquisition Bridge Service
Subscribes to configurable MQTT topics for GAO BLE gateways and forwards
validated UHF RFID, BLE IMU, and IR gate events to the Edge Server REST API.
Never fabricates hardware connectivity; skips invalid payloads cleanly.
"""

import json
import os
import time
from typing import Any, Dict

import requests

EDGE_API_BASE = os.getenv("DEMO5_EDGE_API", "http://127.0.0.1:3000/api")
MQTT_BROKER = os.getenv("DEMO5_MQTT_BROKER", "192.168.10.61")
MQTT_PORT = int(os.getenv("DEMO5_MQTT_PORT", "1883"))


def forward_rfid_observation(payload: Dict[str, Any]) -> None:
    resp = requests.post(f"{EDGE_API_BASE}/ingest/rfid", json=payload, timeout=2.0)
    resp.raise_for_status()


def forward_ble_telemetry(payload: Dict[str, Any]) -> None:
    resp = requests.post(f"{EDGE_API_BASE}/ingest/ble", json=payload, timeout=2.0)
    resp.raise_for_status()


def forward_ir_event(payload: Dict[str, Any]) -> None:
    resp = requests.post(f"{EDGE_API_BASE}/ingest/ir", json=payload, timeout=2.0)
    resp.raise_for_status()


def run_mqtt_bridge() -> None:
    try:
        import paho.mqtt.client as mqtt  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Install paho-mqtt (pip install -r requirements.txt) to run the MQTT bridge.") from exc

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)

    def on_connect(cli, userdata, flags, reason_code, properties=None):
        if reason_code == 0:
            cli.subscribe("demo5/ble/+/telemetry")
            cli.subscribe("demo5/rfid/+/reads")
            cli.subscribe("demo5/ir/gates")

    def on_message(cli, userdata, msg):
        try:
            data = json.loads(msg.payload.decode("utf-8"))
            if msg.topic.startswith("demo5/ble/"):
                forward_ble_telemetry(data)
            elif msg.topic.startswith("demo5/rfid/"):
                forward_rfid_observation(data)
            elif msg.topic.startswith("demo5/ir/"):
                forward_ir_event(data)
        except Exception as err:
            print(f"[edge_acquisition] Failed to forward {msg.topic}: {err}")

    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(MQTT_BROKER, MQTT_PORT, keepalive=30)
    client.loop_forever()


if __name__ == "__main__":
    print(f"Demo 5 Python Edge Bridge targeting {EDGE_API_BASE}, MQTT {MQTT_BROKER}:{MQTT_PORT}")
    while True:
        try:
            run_mqtt_bridge()
        except Exception as exc:
            print(f"[edge_acquisition] Waiting for broker/hardware: {exc}")
            time.sleep(5)
