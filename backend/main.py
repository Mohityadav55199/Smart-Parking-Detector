"""FastAPI backend for Smart Parking Detector (deployable on Render)."""

import base64
import io
import json
import os
import sqlite3
import threading
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, List, Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel, Field

if TYPE_CHECKING:  # pragma: no cover
    from ultralytics import YOLO

ROOT_DIR = Path(__file__).resolve().parent.parent
MODEL_PATH = Path(os.getenv("MODEL_PATH", str(ROOT_DIR / "yolov8n.pt")))
DB_PATH = Path(os.getenv("DB_PATH", str(ROOT_DIR / "parking.db")))

MAX_IMAGE_DIM = int(os.getenv("MAX_IMAGE_DIM", "1280"))
FALLBACK_FILL_THRESHOLD = float(os.getenv("FALLBACK_FILL_THRESHOLD", "0.35"))
YOLO_IMGSZ = int(os.getenv("YOLO_IMGSZ", "1280"))

CAR_CLASSES = {2, 3, 5, 7}  # COCO: car, motorcycle, bus, truck


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Preload YOLOv8 in the background so /health responds immediately."""
    threading.Thread(target=get_model, daemon=True).start()
    yield


app = FastAPI(
    title="Smart Parking Detector API",
    version="1.0.0",
    description="YOLOv8 + OpenCV parking occupancy detection and SQLite vehicle registration API.",
    lifespan=lifespan,
)

raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
allowed_origins = (
    ["*"] if raw_origins == "*" else [o.strip() for o in raw_origins.split(",") if o.strip()]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_model_lock = threading.Lock()
_model: Optional[Any] = None


def get_model() -> "YOLO":
    """Lazy-load and cache the YOLOv8 model."""
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                from ultralytics import YOLO  # imported lazily to keep startup memory low

                _model = YOLO(str(MODEL_PATH))
    return _model


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def init_database() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with get_db_connection() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS vehicles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner_name TEXT NOT NULL,
                mobile TEXT NOT NULL,
                email TEXT,
                vehicle_number TEXT NOT NULL UNIQUE,
                vehicle_type TEXT NOT NULL,
                vehicle_model TEXT,
                vehicle_color TEXT,
                parking_slot TEXT,
                entry_time TEXT NOT NULL
            )
            """)
        conn.commit()


init_database()


class SpaceBox(BaseModel):
    x: int = Field(..., ge=0)
    y: int = Field(..., ge=0)
    width: int = Field(..., gt=0)
    height: int = Field(..., gt=0)


class VehicleCreate(BaseModel):
    owner_name: str
    mobile: str
    email: Optional[str] = ""
    vehicle_number: str
    vehicle_type: str
    vehicle_model: str
    vehicle_color: str
    parking_slot: str


def validate_mobile(mobile: str) -> bool:
    return mobile.isdigit() and len(mobile) == 10


def validate_vehicle_number(number: str) -> bool:
    cleaned = number.replace(" ", "").upper()
    return 8 <= len(cleaned) <= 12 and cleaned.isalnum()


def vehicle_center_in_space(vbox: tuple, x: int, y: int, w: int, h: int) -> bool:
    """True if the centre of a detected vehicle box lies inside the parking space."""
    x1, y1, x2, y2 = vbox
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    return x <= cx <= x + w and y <= cy <= y + h


def decide_occupied(yolo_occupied: bool, filled_ratio: float, yolo_found_any: bool) -> bool:
    """Trust YOLO when it found vehicles; otherwise use a strict texture fallback."""
    if yolo_found_any:
        return yolo_occupied
    return filled_ratio > FALLBACK_FILL_THRESHOLD


@app.get("/health")
def health_check():
    """Health check endpoint used by Render and the frontend wake-up banner."""
    return {"status": "ok", "model_loaded": _model is not None}


@app.post("/api/detect")
async def detect_parking(
    file: UploadFile = File(...),
    spaces: str = Form(...),
    confidence: float = Form(0.15),
):
    """Detect occupied vs free parking spaces in an uploaded image."""
    if not 0.05 <= confidence <= 0.95:
        raise HTTPException(status_code=400, detail="Confidence must be between 0.05 and 0.95.")

    try:
        raw_spaces = json.loads(spaces)
        parsed_spaces = [SpaceBox(**item) for item in raw_spaces]
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid spaces payload: {exc}") from exc

    if not parsed_spaces:
        raise HTTPException(status_code=400, detail="At least one parking space box is required.")

    contents = await file.read()
    try:
        image = Image.open(io.BytesIO(contents)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc

    orig_w, orig_h = image.size
    scale = 1.0
    if max(orig_w, orig_h) > MAX_IMAGE_DIM:
        scale = MAX_IMAGE_DIM / float(max(orig_w, orig_h))
        new_size = (
            max(1, int(round(orig_w * scale))),
            max(1, int(round(orig_h * scale))),
        )
        image = image.resize(new_size, Image.Resampling.LANCZOS)

    img_array = np.array(image)
    img_h, img_w = img_array.shape[:2]

    model = get_model()
    results = model(img_array, conf=confidence, imgsz=YOLO_IMGSZ)[0]
    vehicle_boxes = [b for b in results.boxes if int(b.cls) in CAR_CLASSES]

    gray = cv2.cvtColor(img_array, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (3, 3), 1)
    thresh = cv2.adaptiveThreshold(
        blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 16
    )
    median = cv2.medianBlur(thresh, 5)
    kernel = np.ones((3, 3), np.uint8)
    dilated = cv2.dilate(median, kernel, iterations=1)

    output_img = img_array.copy()
    space_records = []

    for idx, box_def in enumerate(parsed_spaces, start=1):
        x = max(0, min(int(round(box_def.x * scale)), img_w - 1))
        y = max(0, min(int(round(box_def.y * scale)), img_h - 1))
        w = max(1, min(int(round(box_def.width * scale)), img_w - x))
        h = max(1, min(int(round(box_def.height * scale)), img_h - y))

        yolo_occupied = any(
            vehicle_center_in_space(tuple(map(int, vbox.xyxy[0])), x, y, w, h)
            for vbox in vehicle_boxes
        )

        crop = dilated[y : y + h, x : x + w]
        filled_ratio = cv2.countNonZero(crop) / float(w * h) if w * h > 0 else 0.0
        occupied = decide_occupied(yolo_occupied, filled_ratio, bool(vehicle_boxes))

        color = (239, 68, 68) if occupied else (34, 197, 94)
        cv2.rectangle(output_img, (x, y), (x + w, y + h), color, 3)
        cv2.putText(
            output_img,
            f"#{idx}",
            (x + 4, max(y + 18, 18)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            color,
            2,
            cv2.LINE_AA,
        )

        space_records.append(
            {
                "id": idx,
                "x": x,
                "y": y,
                "width": w,
                "height": h,
                "status": "Occupied" if occupied else "Free",
                "filled_ratio": round(filled_ratio, 3),
            }
        )

    out_pil = Image.fromarray(output_img)
    buf = io.BytesIO()
    out_pil.save(buf, format="PNG")
    encoded_img = base64.b64encode(buf.getvalue()).decode("ascii")

    occupied_count = sum(1 for r in space_records if r["status"] == "Occupied")
    total_spaces = len(space_records)
    free_count = total_spaces - occupied_count
    occupancy_rate = round((occupied_count / total_spaces) * 100, 1) if total_spaces else 0.0

    return {
        "total_spaces": total_spaces,
        "occupied_count": occupied_count,
        "free_count": free_count,
        "occupancy_rate": occupancy_rate,
        "vehicles_detected": len(vehicle_boxes),
        "low_confidence": len(vehicle_boxes) == 0,
        "spaces": space_records,
        "annotated_image_base64": f"data:image/png;base64,{encoded_img}",
    }


@app.get("/api/vehicles")
def list_vehicles(search: str = ""):
    """List registered vehicles, optionally filtered by search text."""
    search_clean = search.strip()
    with get_db_connection() as conn:
        if search_clean:
            like = f"%{search_clean}%"
            rows = conn.execute(
                """
                SELECT id, owner_name, mobile, email, vehicle_number,
                       vehicle_type, vehicle_model, vehicle_color,
                       parking_slot, entry_time
                FROM vehicles
                WHERE owner_name LIKE ? OR mobile LIKE ? OR vehicle_number LIKE ?
                   OR vehicle_model LIKE ? OR parking_slot LIKE ?
                ORDER BY id DESC
                """,
                (like, like, like, like, like),
            ).fetchall()
        else:
            rows = conn.execute("""
                SELECT id, owner_name, mobile, email, vehicle_number,
                       vehicle_type, vehicle_model, vehicle_color,
                       parking_slot, entry_time
                FROM vehicles
                ORDER BY id DESC
                """).fetchall()
    return {"vehicles": [dict(r) for r in rows]}


@app.post("/api/vehicles", status_code=201)
def register_vehicle(payload: VehicleCreate):
    """Register a vehicle against a parking slot."""
    owner_name = payload.owner_name.strip()
    mobile = payload.mobile.strip()
    email = (payload.email or "").strip()
    vnum = payload.vehicle_number.strip().upper().replace(" ", "")
    vehicle_type = payload.vehicle_type.strip()
    vehicle_model = payload.vehicle_model.strip()
    vehicle_color = payload.vehicle_color.strip()
    parking_slot = payload.parking_slot.strip()

    errors: List[str] = []
    if not owner_name:
        errors.append("Owner name is required.")
    if not validate_mobile(mobile):
        errors.append("Mobile number must be exactly 10 digits.")
    if not validate_vehicle_number(vnum):
        errors.append("Vehicle registration number must be 8-12 alphanumeric characters.")
    if not vehicle_type:
        errors.append("Vehicle type is required.")
    if not vehicle_model:
        errors.append("Vehicle model is required.")
    if not vehicle_color:
        errors.append("Vehicle color is required.")
    if not parking_slot:
        errors.append("Parking slot is required.")

    if errors:
        raise HTTPException(status_code=422, detail=" ".join(errors))

    entry_time = datetime.now().strftime("%d-%m-%Y %I:%M:%S %p")
    with get_db_connection() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO vehicles
                    (owner_name, mobile, email, vehicle_number, vehicle_type,
                     vehicle_model, vehicle_color, parking_slot, entry_time)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    owner_name,
                    mobile,
                    email,
                    vnum,
                    vehicle_type,
                    vehicle_model,
                    vehicle_color,
                    parking_slot,
                    entry_time,
                ),
            )
            conn.commit()
            vehicle_id = cur.lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409,
                detail=f"Vehicle {vnum} is already registered.",
            )

        row = conn.execute(
            """
            SELECT id, owner_name, mobile, email, vehicle_number,
                   vehicle_type, vehicle_model, vehicle_color,
                   parking_slot, entry_time
            FROM vehicles WHERE id = ?
            """,
            (vehicle_id,),
        ).fetchone()

    return {"vehicle": dict(row)}


@app.delete("/api/vehicles/{vehicle_id}")
def remove_vehicle(vehicle_id: int):
    """Delete a registered vehicle by ID."""
    with get_db_connection() as conn:
        cur = conn.execute("DELETE FROM vehicles WHERE id = ?", (vehicle_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Vehicle not found.")
    return {"deleted": True, "id": vehicle_id}
