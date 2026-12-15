"""Tests for the FastAPI backend (backend/main.py)."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import main as backend_main


@pytest.fixture()
def client(tmp_path, monkeypatch):
    test_db = tmp_path / "test_parking.db"
    monkeypatch.setattr(backend_main, "DB_PATH", test_db)
    backend_main.init_database()
    return TestClient(backend_main.app)


def test_health_endpoint(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert "model_loaded" in data


def test_vehicle_crud_flow(client):
    # Empty initially
    res = client.get("/api/vehicles")
    assert res.status_code == 200
    assert res.json()["vehicles"] == []

    # Create vehicle
    payload = {
        "owner_name": "Alice Test",
        "mobile": "9876543210",
        "email": "alice@example.com",
        "vehicle_number": "UP78AB1234",
        "vehicle_type": "Car",
        "vehicle_model": "Swift",
        "vehicle_color": "White",
        "parking_slot": "Slot 1",
    }
    create_res = client.post("/api/vehicles", json=payload)
    assert create_res.status_code == 201
    created = create_res.json()["vehicle"]
    assert created["vehicle_number"] == "UP78AB1234"
    vehicle_id = created["id"]

    # Duplicate plate rejected
    dup_res = client.post("/api/vehicles", json=payload)
    assert dup_res.status_code == 409

    # Search works
    search_res = client.get("/api/vehicles?search=Alice")
    assert search_res.status_code == 200
    assert len(search_res.json()["vehicles"]) == 1

    # Delete works
    del_res = client.delete(f"/api/vehicles/{vehicle_id}")
    assert del_res.status_code == 200
    assert client.get("/api/vehicles").json()["vehicles"] == []


def test_detect_parking_endpoint(client):
    img_path = Path(__file__).resolve().parent.parent / "carParkImg.jpg"
    assert img_path.exists()

    spaces = [
        {"x": 40, "y": 90, "width": 100, "height": 45},
        {"x": 160, "y": 90, "width": 100, "height": 45},
    ]
    with img_path.open("rb") as f:
        res = client.post(
            "/api/detect",
            files={"file": ("carParkImg.jpg", f, "image/jpeg")},
            data={"spaces": json.dumps(spaces), "confidence": "0.3"},
        )

    assert res.status_code == 200
    data = res.json()
    assert data["total_spaces"] == 2
    assert data["occupied_count"] + data["free_count"] == 2
    assert len(data["spaces"]) == 2
    assert data["annotated_image_base64"].startswith("data:image/png;base64,")


def test_vehicle_center_in_space():
    # Neighbouring car overlapping by a few pixels must not count.
    assert backend_main.vehicle_center_in_space((90, 0, 190, 50), 0, 0, 100, 50) is False
    assert backend_main.vehicle_center_in_space((10, 5, 90, 45), 0, 0, 100, 50) is True


def test_decide_occupied_trusts_yolo_when_vehicles_found():
    # Noisy texture must not mark a space occupied when YOLO sees cars elsewhere.
    assert backend_main.decide_occupied(False, 0.9, True) is False
    assert backend_main.decide_occupied(True, 0.0, True) is True


def test_decide_occupied_fallback_is_strict():
    assert backend_main.decide_occupied(False, 0.25, False) is False
    assert backend_main.decide_occupied(False, 0.5, False) is True
