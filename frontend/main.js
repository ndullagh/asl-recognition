import * as THREE from "three";

const API_BASE = "http://localhost:8000";

const video = document.querySelector("#webcam");
const canvas = document.querySelector("#scene");
const viewer = document.querySelector("#viewer");
const startButton = document.querySelector("#start");
const stopButton = document.querySelector("#stop");
const modelSelect = document.querySelector("#model");
const statusText = document.querySelector("#status");
const predictionText = document.querySelector("#prediction");

const latencyText = document.querySelector("#latency");
let latestResult = null;

// Minimal Three.js scene showing the webcam as a textured plane.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202020);

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
camera.position.z = 2;

const videoMaterial = new THREE.MeshBasicMaterial({ color: 0x444444 });
const videoPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  videoMaterial
);
scene.add(videoPlane);

function resizeScene() {
  const width = viewer.clientWidth;
  const height = viewer.clientHeight;
  const viewAspect = width / height;

  renderer.setSize(width, height);

  camera.left = -viewAspect;
  camera.right = viewAspect;
  camera.top = 1;
  camera.bottom = -1;
  camera.updateProjectionMatrix();

  // Scale the plane to fill the view without distorting the video.
  const videoAspect =
    video.videoWidth && video.videoHeight
      ? video.videoWidth / video.videoHeight
      : 4 / 3;

  const planeWidth = Math.max(2 * viewAspect, 2 * videoAspect);
  const planeHeight = Math.max(2, (2 * viewAspect) / videoAspect);
  videoPlane.scale.set(planeWidth / 2, planeHeight / 2, 1);
}

function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);
}

window.addEventListener("resize", resizeScene);
resizeScene();
animate();

let stream = null;
let cameraRunning = false;
let texture = null;
const captureCanvas = document.createElement("canvas");
const captureContext = captureCanvas.getContext("2d");

startButton.addEventListener("click", startCamera);
stopButton.addEventListener("click", stopCamera);

async function startCamera() {
  try {
    statusText.textContent = "Requesting camera…";

    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });

    video.srcObject = stream;
    await video.play();

    texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    videoMaterial.map = texture;
    videoMaterial.color.set(0xffffff);
    videoMaterial.needsUpdate = true;

    resizeScene();

    cameraRunning = true;
    startButton.disabled = true;
    stopButton.disabled = false;
    statusText.textContent = "Camera running.";
    predictionText.textContent = "—";

    sendFrames();
  } catch (error) {
    statusText.textContent = `Could not start camera: ${error.message}`;
  }
}

function stopCamera() {
  cameraRunning = false;

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  video.srcObject = null;

  if (texture) {
    texture.dispose();
    texture = null;
  }

  videoMaterial.map = null;
  videoMaterial.needsUpdate = true;

  startButton.disabled = false;
  stopButton.disabled = true;
  statusText.textContent = "Camera is off.";
  predictionText.textContent = "—";
}

async function sendFrames() {
  if (!cameraRunning) return;

  try {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const maxWidth = 640;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      captureCanvas.width = Math.round(video.videoWidth * scale);
      captureCanvas.height = Math.round(video.videoHeight * scale);

      captureContext.drawImage(
        video,
        0,
        0,
        captureCanvas.width,
        captureCanvas.height
      );

      const blob = await new Promise((resolve) =>
        captureCanvas.toBlob(resolve, "image/jpeg", 0.85)
      );

      if (!blob) throw new Error("Could not encode webcam frame.");

      const form = new FormData();
      form.append("frame", blob, "frame.jpg");

      const started = performance.now();
      //const response = await fetch(url, options);
      //const result = await response.json();
      

      const method = modelSelect.value;
      const response = await fetch(`${API_BASE}/predict/${method}`, {
        method: "POST",
        body: form,
      });

      if (!response.ok) {
        throw new Error(`Backend returned HTTP ${response.status}`);
      }



      const result = await response.json();

      /*if (result.status === "no_hand") {
        predictionText.textContent = "No hand detected";
      } else {
        predictionText.textContent = result.letter ?? "No prediction";
      }*/

      const requestMs = performance.now() - started;

      latestResult = {
        model: method,
        prediction: result.letter ?? "NO_HAND",
        requestMs: Number(requestMs.toFixed(1)),
      };

      predictionText.textContent = latestResult.prediction;
      latencyText.textContent = `${latestResult.requestMs} ms`;


      

      statusText.textContent = `Connected — using ${method.toUpperCase()}.`;
    }
  } catch (error) {
    statusText.textContent = `Prediction request failed: ${error.message}`;
  } finally {
    // Wait for each request to finish before sending another.
    if (cameraRunning) {
      setTimeout(sendFrames, 250);
    }
  }
}