import React, { useCallback, useEffect, useRef, useState } from "react";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");

const VEHICLE_TYPES = [
  "Car",
  "SUV",
  "Sedan",
  "Hatchback",
  "Motorcycle",
  "Scooter",
  "Bus",
  "Truck",
  "Other",
];

const SLOTS = Array.from({ length: 64 }, (_, i) => `Slot ${i + 1}`);

function downloadCsv(filename, headers, rows) {
  const escape = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
  const lines = [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [activeTab, setActiveTab] = useState("detect");

  // Render wake-up state
  const [serverStatus, setServerStatus] = useState("waking"); // "waking" | "online"
  const [wakeSeconds, setWakeSeconds] = useState(0);

  // Detection state
  const [imageFile, setImageFile] = useState(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imageObj, setImageObj] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [draftBox, setDraftBox] = useState(null);
  const [confidence, setConfidence] = useState(0.15);
  const [detectLoading, setDetectLoading] = useState(false);
  const [detectError, setDetectError] = useState("");
  const [detectResult, setDetectResult] = useState(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const canvasRef = useRef(null);
  const dragStartRef = useRef(null);

  // Vehicle registration state
  const [vehicles, setVehicles] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [regError, setRegError] = useState("");
  const [regSuccess, setRegSuccess] = useState("");
  const [formState, setFormState] = useState({
    owner_name: "",
    mobile: "",
    email: "",
    vehicle_number: "",
    vehicle_type: "",
    vehicle_model: "",
    vehicle_color: "",
    parking_slot: "",
  });

  const checkHealth = useCallback(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
      if (res.ok) {
        setServerStatus("online");
        return true;
      }
    } catch {
      // Server still waking up or unreachable
    } finally {
      clearTimeout(timer);
    }
    setServerStatus("waking");
    return false;
  }, []);

  // Poll /health while server is waking up
  useEffect(() => {
    let active = true;
    let pollId = null;

    const poll = async () => {
      const ok = await checkHealth();
      if (active && !ok) {
        pollId = setTimeout(poll, 3000);
      }
    };

    poll();
    return () => {
      active = false;
      if (pollId) clearTimeout(pollId);
    };
  }, [checkHealth]);

  // Elapsed timer while waking up
  useEffect(() => {
    if (serverStatus !== "waking") {
      setWakeSeconds(0);
      return;
    }
    const id = setInterval(() => setWakeSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [serverStatus]);

  const fetchVehicles = useCallback(
    async (query = "") => {
      setVehiclesLoading(true);
      try {
        const res = await fetch(`${API_BASE}/api/vehicles?search=${encodeURIComponent(query)}`);
        if (!res.ok) throw new Error("Failed to load vehicles");
        const data = await res.json();
        setVehicles(data.vehicles || []);
        setServerStatus("online");
      } catch {
        setServerStatus("waking");
      } finally {
        setVehiclesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === "register" && serverStatus === "online") {
      fetchVehicles(searchText);
    }
  }, [activeTab, serverStatus, searchText, fetchVehicles]);

  // Load image into an HTMLImageElement whenever imageUrl changes
  useEffect(() => {
    if (!imageUrl) {
      setImageObj(null);
      return;
    }
    const img = new Image();
    img.onload = () => setImageObj(img);
    img.src = imageUrl;
  }, [imageUrl]);

  // Redraw canvas whenever image, spaces, or draftBox changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageObj) return;
    canvas.width = imageObj.naturalWidth;
    canvas.height = imageObj.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imageObj, 0, 0);

    const drawBox = (box, idx, isDraft = false) => {
      ctx.save();
      ctx.strokeStyle = isDraft ? "#f59e0b" : "#ec4899";
      ctx.fillStyle = isDraft ? "rgba(245, 158, 11, 0.18)" : "rgba(236, 72, 153, 0.22)";
      ctx.lineWidth = Math.max(2, Math.round(canvas.width / 350));
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      if (!isDraft) {
        const fontSize = Math.max(13, Math.round(canvas.width / 58));
        ctx.font = `bold ${fontSize}px sans-serif`;
        const label = `#${idx + 1}`;
        const textW = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
        ctx.fillRect(box.x + 4, box.y + 4, textW + 10, fontSize + 8);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, box.x + 9, box.y + fontSize + 7);
      }
      ctx.restore();
    };

    spaces.forEach((box, idx) => drawBox(box, idx, false));
    if (draftBox) drawBox(draftBox, spaces.length, true);
  }, [imageObj, spaces, draftBox]);

  const getCanvasCoords = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: Math.max(0, Math.min(canvas.width, Math.round((e.clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(canvas.height, Math.round((e.clientY - rect.top) * scaleY))),
    };
  };

  const handlePointerDown = (e) => {
    if (!imageObj) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasCoords(e);
    dragStartRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e) => {
    if (!dragStartRef.current) return;
    const pt = getCanvasCoords(e);
    const start = dragStartRef.current;
    setDraftBox({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      width: Math.abs(pt.x - start.x),
      height: Math.abs(pt.y - start.y),
    });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    if (draftBox && draftBox.width > 8 && draftBox.height > 8) {
      setSpaces((prev) => [...prev, draftBox]);
    }
    dragStartRef.current = null;
    setDraftBox(null);
  };

  const loadUploadedFile = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    if (imageUrl && imageUrl.startsWith("blob:")) {
      URL.revokeObjectURL(imageUrl);
    }
    setImageFile(file);
    setImageUrl(URL.createObjectURL(file));
    setSpaces([]);
    setDetectResult(null);
    setDetectError("");
  };

  const handleFileChange = (e) => {
    loadUploadedFile(e.target.files?.[0]);
  };

  const handleDropFile = (e) => {
    e.preventDefault();
    setIsDraggingFile(false);
    loadUploadedFile(e.dataTransfer.files?.[0]);
  };

  const handleLoadSample = async () => {
    setDetectError("");
    try {
      const res = await fetch("/sample-parking.jpg");
      const blob = await res.blob();
      const file = new File([blob], "sample-parking.jpg", { type: blob.type || "image/jpeg" });
      if (imageUrl && imageUrl.startsWith("blob:")) {
        URL.revokeObjectURL(imageUrl);
      }
      setImageFile(file);
      setImageUrl(URL.createObjectURL(blob));
      setSpaces([]);
      setDetectResult(null);
    } catch {
      setDetectError("Could not load sample image.");
    }
  };

  const handleRunDetection = async () => {
    if (!imageFile || spaces.length === 0) return;
    setDetectLoading(true);
    setDetectError("");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const body = new FormData();
      body.append("file", imageFile);
      body.append("spaces", JSON.stringify(spaces));
      body.append("confidence", String(confidence));

      const res = await fetch(`${API_BASE}/api/detect`, {
        method: "POST",
        body,
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Detection failed.");
      }
      setServerStatus("online");
      setDetectResult(data);
    } catch (err) {
      if (err.name === "AbortError") {
        setDetectError(
          "Detection timed out after 90s. The server may still be warming up — please try again."
        );
      } else {
        setDetectError(err.message || "Request failed. Render server may be waking up.");
      }
      checkHealth();
    } finally {
      clearTimeout(timer);
      setDetectLoading(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setRegError("");
    setRegSuccess("");
    try {
      const res = await fetch(`${API_BASE}/api/vehicles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formState),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Failed to register vehicle.");
      }
      setRegSuccess(
        `Vehicle ${data.vehicle.vehicle_number} registered in ${data.vehicle.parking_slot}.`
      );
      setFormState({
        owner_name: "",
        mobile: "",
        email: "",
        vehicle_number: "",
        vehicle_type: "",
        vehicle_model: "",
        vehicle_color: "",
        parking_slot: "",
      });
      fetchVehicles(searchText);
    } catch (err) {
      setRegError(err.message || "Failed to register vehicle.");
    }
  };

  const handleDeleteVehicle = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/api/vehicles/${id}`, { method: "DELETE" });
      if (res.ok) {
        fetchVehicles(searchText);
      }
    } catch {
      setRegError("Failed to delete vehicle.");
    }
  };

  return (
    <>
      {serverStatus === "waking" && (
        <div className="wakeup-banner" role="status" aria-live="polite">
          <div className="wakeup-left">
            <div className="spinner" />
            <div>
              <div className="wakeup-title">
                Render server is waking up... ({wakeSeconds}s)
              </div>
              <div className="wakeup-sub">
                Free-tier Render instances sleep after inactivity and usually take 30–60 seconds to
                boot.
              </div>
            </div>
          </div>
          <button className="btn" onClick={checkHealth}>
            Retry now
          </button>
        </div>
      )}

      <div className="container">
        <header className="header">
          <div className="brand">
            <img src="/favicon.svg" alt="Smart Parking Detector" className="brand-icon" />
            <div>
              <h1>Smart Parking Detector</h1>
              <p>
                Powered by YOLOv8 + OpenCV · Detect free/occupied spaces and manage vehicle
                registrations.
              </p>
            </div>
          </div>
          <div className="status-pill">
            <span className={`status-dot ${serverStatus === "online" ? "online" : "waking"}`} />
            {serverStatus === "online" ? "Render API Online" : "Waking Render API..."}
          </div>
        </header>

        <nav className="tabs">
          <button
            className={`tab-btn ${activeTab === "detect" ? "active" : ""}`}
            onClick={() => setActiveTab("detect")}
          >
            🅿️ Parking Detection
          </button>
          <button
            className={`tab-btn ${activeTab === "register" ? "active" : ""}`}
            onClick={() => setActiveTab("register")}
          >
            🚗 Vehicle Registration
          </button>
        </nav>

        {activeTab === "detect" && (
          <div>
            <div className="card">
              <div className="controls-row">
                <label className="btn btn-primary">
                  📁 Upload Parking Image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    onChange={handleFileChange}
                    hidden
                  />
                </label>

                <button className="btn" onClick={handleLoadSample}>
                  🖼️ Load Sample Image
                </button>

                <div className="slider-wrap">
                  <label htmlFor="conf-slider" style={{ fontSize: "0.86rem", color: "#94a3b8" }}>
                    Confidence: <strong style={{ color: "#f8fafc" }}>{confidence.toFixed(2)}</strong>
                  </label>
                  <input
                    id="conf-slider"
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.05"
                    value={confidence}
                    onChange={(e) => setConfidence(parseFloat(e.target.value))}
                  />
                </div>
              </div>
            </div>

            {!imageObj && (
              <div
                className={`dropzone ${isDraggingFile ? "dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDropFile}
              >
                <h2>Drop a parking lot photo here</h2>
                <p>
                  Upload a JPG, PNG or WebP from your device, or load the built-in sample parking lot to
                  try YOLOv8 + OpenCV space detection right away.
                </p>
                <div className="controls-row" style={{ justifyContent: "center" }}>
                  <label className="btn btn-primary">
                    📁 Choose Image
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/jpg,image/webp"
                      onChange={handleFileChange}
                      hidden
                    />
                  </label>
                  <button className="btn" onClick={handleLoadSample}>
                    🖼️ Try Sample Parking Lot
                  </button>
                </div>
                <div className="steps-strip">
                  <div className="step-item">
                    <strong>1. Upload Image</strong>
                    Any aerial or angled parking lot photo.
                  </div>
                  <div className="step-item">
                    <strong>2. Mark Spaces</strong>
                    Click and drag rectangles over parking spots.
                  </div>
                  <div className="step-item">
                    <strong>3. Detect & Export</strong>
                    Get instant occupancy stats and CSV logs.
                  </div>
                </div>
              </div>
            )}

            {imageObj && (
              <div className="card">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    marginBottom: 12,
                  }}
                >
                  <div>
                    <strong>Step 1 — Mark Parking Spaces</strong>
                    <div style={{ fontSize: "0.85rem", color: "#94a3b8" }}>
                      Click and drag on the image to draw boxes over parking spots. Marked:{" "}
                      <strong>{spaces.length}</strong>
                    </div>
                  </div>
                  <div className="controls-row">
                    <button
                      className="btn"
                      disabled={spaces.length === 0}
                      onClick={() => setSpaces((prev) => prev.slice(0, -1))}
                    >
                      ↩️ Undo Last
                    </button>
                    <button
                      className="btn"
                      disabled={spaces.length === 0}
                      onClick={() => {
                        setSpaces([]);
                        setDetectResult(null);
                      }}
                    >
                      🧹 Clear All
                    </button>
                    <button
                      className="btn btn-primary"
                      disabled={spaces.length === 0 || detectLoading}
                      onClick={handleRunDetection}
                    >
                      {detectLoading ? "Detecting (first run ~25s)..." : "🚗 Run Detection"}
                    </button>
                  </div>
                </div>

                {detectError && <div className="alert alert-error">{detectError}</div>}

                <div className="canvas-wrapper">
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                  />
                </div>
              </div>
            )}

            {detectResult && (
              <div className="card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 14,
                  }}
                >
                  <strong>Step 2 — Detection Results</strong>
                  <button
                    className="btn"
                    onClick={() =>
                      downloadCsv(
                        "parking_status.csv",
                        ["Space", "X", "Y", "Width", "Height", "Status", "Filled Ratio"],
                        detectResult.spaces.map((s) => [
                          `#${s.id}`,
                          s.x,
                          s.y,
                          s.width,
                          s.height,
                          s.status,
                          s.filled_ratio,
                        ])
                      )
                    }
                  >
                    ⬇️ Download CSV
                  </button>
                </div>

                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">Total Spaces</div>
                    <div className="kpi-value">{detectResult.total_spaces}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Occupied</div>
                    <div className="kpi-value" style={{ color: "#ef4444" }}>
                      {detectResult.occupied_count}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Free</div>
                    <div className="kpi-value" style={{ color: "#22c55e" }}>
                      {detectResult.free_count}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Occupancy Rate</div>
                    <div className="kpi-value">{detectResult.occupancy_rate}%</div>
                  </div>
                </div>

                <div className="occupancy-bar-wrap">
                  <div className="occupancy-bar">
                    <div
                      className="occupancy-fill"
                      style={{ width: `${detectResult.occupancy_rate}%` }}
                    />
                  </div>
                  <div className="occupancy-legend">
                    <span>Occupied: {detectResult.occupied_count}</span>
                    <span>Vehicles detected by YOLO: {detectResult.vehicles_detected}</span>
                    <span>Free: {detectResult.free_count}</span>
                  </div>
                  {detectResult.low_confidence && (
                    <p className="hint">
                      No vehicles were detected by YOLO, so results use a basic image check and may
                      be unreliable.
                    </p>
                  )}
                </div>

                <div className="results-grid">
                  <div>
                    <img
                      src={detectResult.annotated_image_base64}
                      alt="Annotated parking detection result"
                      className="result-img"
                    />
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Space</th>
                          <th>Status</th>
                          <th>Coords</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detectResult.spaces.map((s) => (
                          <tr key={s.id}>
                            <td>#{s.id}</td>
                            <td>
                              <span
                                className={`badge ${
                                  s.status === "Occupied" ? "badge-occupied" : "badge-free"
                                }`}
                              >
                                {s.status}
                              </span>
                            </td>
                            <td>
                              {s.x}, {s.y} ({s.width}×{s.height})
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "register" && (
          <div>
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: "1.15rem" }}>Register a Vehicle</h2>
              {regError && <div className="alert alert-error">{regError}</div>}
              {regSuccess && <div className="alert alert-success">{regSuccess}</div>}

              <form onSubmit={handleRegisterSubmit}>
                <div className="form-grid">
                  <div className="field">
                    <label>Owner Name *</label>
                    <input
                      required
                      value={formState.owner_name}
                      onChange={(e) => setFormState({ ...formState, owner_name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Mobile Number (10 digits) *</label>
                    <input
                      required
                      value={formState.mobile}
                      onChange={(e) => setFormState({ ...formState, mobile: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Email Address</label>
                    <input
                      type="email"
                      value={formState.email}
                      onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Registration Number *</label>
                    <input
                      required
                      placeholder="e.g. UP78AB1234"
                      value={formState.vehicle_number}
                      onChange={(e) =>
                        setFormState({ ...formState, vehicle_number: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Vehicle Type *</label>
                    <select
                      required
                      value={formState.vehicle_type}
                      onChange={(e) => setFormState({ ...formState, vehicle_type: e.target.value })}
                    >
                      <option value="">Select type</option>
                      {VEHICLE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Parking Slot *</label>
                    <select
                      required
                      value={formState.parking_slot}
                      onChange={(e) => setFormState({ ...formState, parking_slot: e.target.value })}
                    >
                      <option value="">Select slot</option>
                      {SLOTS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Vehicle Model *</label>
                    <input
                      required
                      value={formState.vehicle_model}
                      onChange={(e) =>
                        setFormState({ ...formState, vehicle_model: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Vehicle Color *</label>
                    <input
                      required
                      value={formState.vehicle_color}
                      onChange={(e) =>
                        setFormState({ ...formState, vehicle_color: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div style={{ marginTop: 16 }}>
                  <button type="submit" className="btn btn-primary">
                    ✓ Register Vehicle
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  marginBottom: 14,
                }}
              >
                <h2 style={{ margin: 0, fontSize: "1.15rem" }}>
                  Registered Vehicles ({vehicles.length})
                </h2>
                <div className="controls-row">
                  <input
                    className="search-input"
                    placeholder="🔎 Search name, mobile, plate, slot..."
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    style={{ width: "260px" }}
                  />
                  <button
                    className="btn"
                    disabled={vehicles.length === 0}
                    onClick={() =>
                      downloadCsv(
                        "registered_vehicles.csv",
                        [
                          "Owner",
                          "Mobile",
                          "Email",
                          "Vehicle No",
                          "Type",
                          "Model",
                          "Color",
                          "Slot",
                          "Entry Time",
                        ],
                        vehicles.map((v) => [
                          v.owner_name,
                          v.mobile,
                          v.email,
                          v.vehicle_number,
                          v.vehicle_type,
                          v.vehicle_model,
                          v.vehicle_color,
                          v.parking_slot,
                          v.entry_time,
                        ])
                      )
                    }
                  >
                    ⬇️ Download CSV
                  </button>
                </div>
              </div>

              {vehiclesLoading ? (
                <p style={{ color: "#94a3b8" }}>Loading registered vehicles...</p>
              ) : vehicles.length === 0 ? (
                <p style={{ color: "#94a3b8" }}>No vehicles registered yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Vehicle No</th>
                        <th>Owner</th>
                        <th>Mobile</th>
                        <th>Type / Model</th>
                        <th>Slot</th>
                        <th>Entry Time</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {vehicles.map((v) => (
                        <tr key={v.id}>
                          <td>
                            <strong>{v.vehicle_number}</strong>
                          </td>
                          <td>{v.owner_name}</td>
                          <td>{v.mobile}</td>
                          <td>
                            {v.vehicle_type} · {v.vehicle_model} ({v.vehicle_color})
                          </td>
                          <td>{v.parking_slot}</td>
                          <td>{v.entry_time}</td>
                          <td>
                            <button
                              className="btn btn-danger"
                              onClick={() => handleDeleteVehicle(v.id)}
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
