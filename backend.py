# backend.py
from pathlib import Path

import cv2
import joblib
import mediapipe as mp
import numpy as np
import torch
import torch.nn as nn
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from torchvision import models

MODEL_DIR = Path("models")
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

#load the models once when the backend starts
cnn_info = torch.load(
    MODEL_DIR / "asl_resnet18.pt",
    map_location=DEVICE,
    weights_only=True,
)
cnn = models.resnet18(weights=None)
cnn.fc = nn.Linear(cnn.fc.in_features, len(cnn_info["class_names"]))
cnn.load_state_dict(cnn_info["model_state_dict"])
cnn.eval()
cnn_classes = cnn_info["class_names"]
cnn_transform = getattr(
    models.ResNet18_Weights, cnn_info["weights_name"]
).transforms()

knn_info = joblib.load(MODEL_DIR / "asl_knn.joblib")
knn = knn_info["pipeline"]
knn_classes = knn_info["class_names"]

options = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(
        model_asset_path=str(MODEL_DIR / "hand_landmarker.task")
    ),
    running_mode=mp.tasks.vision.RunningMode.IMAGE,
    num_hands=1,
)
landmarker = mp.tasks.vision.HandLandmarker.create_from_options(options)


def extract_hand_features(image_bgr):
    #yoinked feature extraction from the notebook. uses mediapipe
    image_rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    mp_image = mp.Image(
        image_format=mp.ImageFormat.SRGB,
        data=np.ascontiguousarray(image_rgb),
    )
    result = landmarker.detect(mp_image)

    if not result.hand_landmarks:
        return None

    points = np.array(
        [[p.x, p.y, p.z] for p in result.hand_landmarks[0]],
        dtype=np.float32,
    )
    points -= points[0]  # move wrist to origin
    scale = np.linalg.norm(points[9, :2])
    if scale < 1e-6:
        return None

    return (points / scale).reshape(-1)


#set up rest api to receive posted frame image from frontend application

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.post("/predict/{method}")
async def predict(method: str, frame: UploadFile = File(...)):
    #browser post requests webcam frames to backend
    raw_bytes = await frame.read()
    image_bgr = cv2.imdecode(
        np.frombuffer(raw_bytes, dtype=np.uint8),
        cv2.IMREAD_COLOR,
    )
    if image_bgr is None:
        raise HTTPException(status_code=400, detail="Could not decode image")

    #feed into cnn model
    if method == "cnn":
        image_rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        tensor = cnn_transform(Image.fromarray(image_rgb)).unsqueeze(0).to(DEVICE)
        with torch.inference_mode():
            class_id = cnn(tensor).argmax(dim=1).item()
        return {"status": "ok", "letter": cnn_classes[class_id]}

    #do mediapipe preprocessing and run through knn
    if method == "knn":
        features = extract_hand_features(image_bgr)
        if features is None:
            return {"status": "no_hand"}
        class_id = int(knn.predict([features])[0])
        return {"status": "ok", "letter": knn_classes[class_id]}

    raise HTTPException(status_code=404, detail="Unknown method")