# 🚗 Smart Parking Detector ![Python](https://img.shields.io/badge/Python-3.8%2B-blue.svg) ![OpenCV](https://img.shields.io/badge/OpenCV-4.5%2B-green.svg) ![YOLOv8](https://img.shields.io/badge/YOLOv8-Latest-orange.svg) ![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688.svg) ![React](https://img.shields.io/badge/React-Vercel-black.svg) ![Streamlit](https://img.shields.io/badge/Streamlit-Web%20App-red.svg) ![License](https://img.shields.io/badge/License-MIT-yellow.svg)

**An intelligent parking space occupancy detection & vehicle registration system, combining classical computer vision and YOLOv8 deep learning — deployed on Vercel + Render and also runnable via Streamlit or desktop CLI.**

🌐 **Live Web App:** [smartparkingdetector.vercel.app](https://smartparkingdetector.vercel.app/) • ⚙️ **API:** [smart-parking-detector-api.onrender.com/health](https://smart-parking-detector-api.onrender.com/health)

[Live Demo](#-live-deployment-vercel--render) • [Features](#-features) • [Quick Start](#-quick-start) • [How It Works](#-how-it-works) • [Project Structure](#-project-structure)

---

## 🎓 About This Project

This is an intelligent **Smart Parking Detector** project by **Mohit Yadav**, combining classical computer vision and YOLOv8 deep learning to detect parking space occupancy in both a desktop application and a browser-based web app.

**Key highlights:**
- 🌐 A full **Streamlit web interface** (`app_streamlit.py`) — upload an image, draw parking spaces
  directly in the browser, and get instant results
- 🔀 A **hybrid detection pipeline** for the web app: YOLOv8 for direct vehicle detection, combined
  with a classical pixel-density fallback — since pretrained COCO-based models like YOLOv8n are
  trained almost entirely on street-level photos and struggle to recognize vehicles from a straight-down
  aerial camera angle
- 🖥️ A **desktop application** (`run.py`) with interactive OpenCV space selection, video stream
  processing, visual dashboards, and CSV/text reporting

---

## 🎯 What Does This Do?

Given a photo (or video) of a parking lot, the system:
1. Lets you mark where the parking spaces are (drag boxes over them — either in a desktop OpenCV window, or directly in your browser)
2. Detects vehicles in those spaces using a combination of deep learning and classical image processing
3. Marks each space green (empty) or red (occupied)
4. Generates a visual dashboard, a text report, and a downloadable CSV

```
Input:  Photo of a parking lot with 46 marked spaces
Output: "13 occupied, 6 free — 68.4% occupancy"
        + Annotated image showing which exact spots are free
        + Pie chart + bar chart dashboard
        + CSV export for further analysis
```

---

## 🌐 Live Deployment (Vercel + Render)

- **Frontend (Vercel):** [https://smartparkingdetector.vercel.app/](https://smartparkingdetector.vercel.app/) — Vite + React SPA (`frontend/`) with interactive HTML5 canvas space marking, sample image loader, vehicle registration UI, CSV export, and a **Render wake-up banner** that polls `/health` while the free-tier backend spins up.
- **Backend API (Render):** [https://smart-parking-detector-api.onrender.com](https://smart-parking-detector-api.onrender.com) — FastAPI service (`backend/main.py`, configured via `render.yaml`) running CPU-only PyTorch + YOLOv8n + OpenCV + SQLite, with automatic image downscaling (`MAX_IMAGE_DIM=1280`) and background model preloading.
- **CI/CD (GitHub Actions):** `.github/workflows/ci.yml` runs `black`/`isort` checks, `pytest` backend API tests, `frontend` Vite production build, and optional Render/Vercel deploy hooks on `main`.

---

## 🌟 Features

### Desktop Application (`run.py`)
- 🖱️ Drag-and-select multiple parking spaces on a saved layout
- 🤖 YOLOv8-based vehicle detection (car, motorcycle, bus, truck)
- 🎥 Works on both static images and video streams
- ↩️ Undo/reset selections, keyboard-driven controls
- 📊 Auto-generates a visual dashboard (bar chart, pie chart, occupancy comparison) + text report + CSV log

### Web Application (`app_streamlit.py`)
- 🌐 Runs entirely in the browser — no desktop window, no OpenCV mouse-coordinate quirks
- 🖊️ Draw parking spaces directly on the uploaded image using an interactive canvas
- 🔀 Hybrid detection: YOLOv8 + classical pixel-threshold analysis, so it works reliably even on
  straight-down aerial photos where pure YOLO detection fails
- 📈 Live metrics panel (total/occupied/free/occupancy rate), pie chart, per-space data table
- ⬇️ One-click CSV export of results

---

## 🚀 Quick Start

### Option A — Run the React + FastAPI stack locally

**Backend (FastAPI):**
```bash
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

**Frontend (Vite + React):**
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

### Option B — Run the Streamlit web app locally

```bash
git clone https://github.com/Mohityadav55199/Smart-Parking-Detector.git
cd Smart-Parking-Detector
pip install -r requirements_web.txt
streamlit run app_streamlit.py
```

### Option C — Run the desktop application

```bash
pip install -r requirements.txt
python run.py --image carParkImg.jpg
```

**Desktop app keyboard shortcuts:**
- `D` — Detect vehicles & generate reports
- `S` — Save parking layout
- `R` — Reset all selections
- `Z` — Undo last selection
- `Q` — Quit application

---

## 🔍 How It Works

### Detection Pipeline

1. **Space marking** — either drag-select in the OpenCV desktop window, or draw rectangles on the
   browser canvas (web app)
2. **YOLOv8 inference** — detects vehicle bounding boxes (car/motorcycle/bus/truck classes from COCO)
3. **Classical CV fallback** (web app) — grayscale → Gaussian blur → adaptive threshold → dilation,
   then measures the proportion of "edge" pixels inside each marked space. This mirrors the technique
   the original desktop `main.py` uses, and is what makes detection reliable on aerial parking-lot photos
   specifically, where YOLO's COCO training data (almost entirely street-level photography) doesn't
   transfer well
4. **Decision** — a space is marked occupied if either signal (YOLO overlap or classical pixel density)
   flags it
5. **Reporting** — annotated image, stats panel, charts, and CSV export

### Why two detection methods?

Pretrained object detectors like YOLOv8n are trained on datasets (COCO) made up almost entirely of
ground-level and oblique-angle photos. A true bird's-eye/top-down parking lot photo looks nothing like
that training data — cars appear as small, flat rectangular shapes rather than the recognizable side/front
profiles YOLO expects. In testing, YOLOv8n consistently detected **zero** vehicles on the sample aerial
image included in this repo, regardless of confidence threshold or input resolution. Adding the classical
pixel-density method (used successfully in the original desktop app) restores reliable detection for this
camera angle, while keeping YOLO active as the primary method for any future images taken from a more
standard angle.

---

## 📁 Project Structure

```
smart-parking-detector/
├── backend/
│   ├── main.py                    # FastAPI backend (YOLOv8 + OpenCV + SQLite)
│   └── requirements.txt           # Backend dependencies for Render
├── frontend/
│   ├── src/App.jsx                # React UI + canvas drawing + Render wake-up banner
│   ├── public/sample-parking.jpg  # Built-in sample parking lot image
│   ├── vercel.json                # Vercel SPA rewrite & build config
│   └── package.json               # Vite + React dependencies
├── .github/workflows/ci.yml       # GitHub Actions CI/CD pipeline
├── render.yaml                    # Render Blueprint for backend deployment
├── app_streamlit.py               # Standalone Streamlit web app
├── requirements_web.txt           # Dependencies for Streamlit app
├── enhanced_parking_detector.py   # Desktop app detection logic
├── car_detector.py                # YOLOv8-based vehicle detection
├── run.py                         # Desktop app CLI entry point
├── main.py                        # Basic classical-CV-only entry point
├── config.py                      # Centralized configuration
├── requirements.txt               # Desktop app dependencies
├── tests/                         # Unit, integration, and FastAPI backend tests
├── carParkImg.jpg / carPark.mp4   # Sample data
├── reports/                       # Generated reports (image mode)
└── data/                          # CSV occupancy logs
```

---

## 🙏 Acknowledgments

- **YOLOv8 model**: [Ultralytics](https://github.com/ultralytics/ultralytics)
- **Computer Vision**: [OpenCV](https://opencv.org/)
- **Web framework**: [Streamlit](https://streamlit.io/)

## 📄 License

This project is licensed under the MIT License — see [LICENSE](LICENSE) for details.

---

<div align="center">

**Mohit Yadav** · [GitHub](https://github.com/Mohityadav55199)

</div>
