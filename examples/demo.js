const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map((element) => [element.id, element]));
const modelBaseUrl = ["127.0.0.1", "localhost"].includes(location.hostname)
  ? new URL("../models/", import.meta.url).href
  : undefined;
const sampleUrl = new URL("./sample.wav", import.meta.url);
const samples = new Float32Array(60);
const waveContext = ui.waveform.getContext("2d");
let Speech;
let languages;
let speech;
let prepared = false;
let mode = "starting";
let volume = 0;
let speaking = false;
let clock;
let sampleFile;
let finalTranscript;
let settledText = "";
let partialText = "";

function updateConnection() {
  const offline = !navigator.onLine;
  ui.connection.textContent = offline ? "Network offline" : "Network online";
  ui["connection-dot"].toggleAttribute("data-offline", offline);
}

function setMode(nextMode) {
  mode = nextMode;
  const idle = mode === "idle";
  const recording = mode === "recording";
  ui.record.disabled = !idle && !recording;
  ui.record.toggleAttribute("data-recording", recording);
  ui["record-text"].textContent = recording ? "Stop recording" : mode === "stopping" ? "Finishing…" : "Record";
  ui["open-file"].disabled = !idle;
  ui.sample.disabled = !idle;
  ui.language.disabled = !idle;
  ui.benchmark.disabled = !idle;
  ui.benchmark.textContent = mode === "benchmark" ? "Running…" : "Run benchmark";
}

function setModelStatus(message, state) {
  ui["model-message"].textContent = message;
  ui["model-dot"].dataset.state = state;
}

function showError(error) {
  const code = error?.code;
  const name = error?.name;
  let message = error?.message || String(error);
  if (name === "NotAllowedError" || code === "PERMISSION") {
    message = "Allow microphone access in your browser and try recording again.";
  } else if (name === "NotFoundError") {
    message = "No microphone was found. Connect a microphone or open an audio file.";
  }
  ui.error.textContent = message;
  ui.error.hidden = false;
}

function setSignal(label, active = false) {
  ui["signal-label"].textContent = label;
  ui["signal-light"].toggleAttribute("data-active", active);
}

function drawWaveform() {
  if (!waveContext) return;
  const { width, height } = ui.waveform;
  waveContext.clearRect(0, 0, width, height);
  const step = width / samples.length;
  const unit = Math.max(1, devicePixelRatio);
  const barWidth = Math.max(unit, step * 0.39);
  const mid = height * 0.47;
  const active = mode === "recording" || mode === "stopping" || samples.some(value => value > 0);
  for (let index = 0; index < samples.length; index += 1) {
    const level = Math.min(1, Math.sqrt(samples[index]) * 2.4);
    const barHeight = Math.max(active ? 2 * unit : unit, level * height * 0.76);
    waveContext.fillStyle = level > 0.05 ? "#cdfba8" : "#6e8d7e";
    waveContext.fillRect((index + 0.5) * step - barWidth / 2, mid - barHeight / 2, barWidth, barHeight);
  }
}

function resizeWaveform() {
  const bounds = ui.waveform.getBoundingClientRect();
  ui.waveform.width = Math.max(1, Math.round(bounds.width * devicePixelRatio));
  ui.waveform.height = Math.max(1, Math.round(bounds.height * devicePixelRatio));
  drawWaveform();
}

function startMeter() {
  const startedAt = performance.now();
  ui["record-time"].hidden = false;
  ui["record-time"].textContent = "00:00";
  clock = setInterval(() => {
    samples.copyWithin(0, 1);
    samples[samples.length - 1] = volume;
    volume = 0;
    drawWaveform();
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
    ui["record-time"].textContent = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  }, 65);
}

function stopMeter() {
  clearInterval(clock);
  volume = 0;
  samples.fill(0);
  ui["record-time"].hidden = true;
  drawWaveform();
}

function appendResult(text) {
  const part = text?.trim();
  if (part) settledText = settledText ? `${settledText}\n${part}` : part;
  partialText = "";
  renderTranscript();
}

function renderTranscript() {
  const wrapper = ui["transcript-content"];
  const atBottom = wrapper.scrollHeight - wrapper.scrollTop - wrapper.clientHeight < 28;
  const hasText = Boolean(settledText || partialText);
  wrapper.hidden = !hasText;
  ui.placeholder.hidden = hasText;
  ui["transcript-text"].textContent = settledText;
  ui["partial-text"].textContent = partialText;
  if (atBottom) wrapper.scrollTop = wrapper.scrollHeight;
  ui.copy.disabled = !finalTranscript?.text?.trim();
  ui.srt.disabled = ui.copy.disabled;
  ui.vtt.disabled = ui.copy.disabled;
}

function beginTranscript(state, hint) {
  finalTranscript = undefined;
  settledText = "";
  partialText = "";
  ui["transcript-state"].textContent = state;
  ui["placeholder-text"].textContent = hint;
  ui["export-message"].textContent = "";
  renderTranscript();
}

function finishTranscript(transcript) {
  setModelStatus("Processed locally · " + speech.threads + (speech.threads === 1 ? " thread" : " threads"), "ready");
  ui.download.hidden = true;
  finalTranscript = transcript;
  settledText = transcript.text;
  partialText = "";
  const language = languages[transcript.language];
  ui["transcript-state"].textContent = transcript.text.trim() ? language || "Complete" : "Complete";
  ui["placeholder-text"].textContent = "No speech was detected.";
  renderTranscript();
}

function bytesLabel(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.round(bytes / 1024)} KiB`;
}

function showProgress({ loaded, total, percent, file }) {
  ui.download.hidden = false;
  const displayFile = file?.split(/[/\\]/).filter(Boolean).at(-1) || "Model files";
  const percentage = Number.isFinite(percent) ? percent : total > 0 ? (loaded / total) * 100 : undefined;
  if (percentage === undefined) {
    ui["download-bar"].removeAttribute("value");
  } else {
    ui["download-bar"].max = 100;
    ui["download-bar"].value = percentage;
  }
  const size = total > 0 ? `${bytesLabel(loaded)} of ${bytesLabel(total)}` : bytesLabel(loaded);
  ui["download-message"].textContent = `${displayFile} · ${size}`;
}

function createSpeech() {
  const instance = new Speech({ language: ui.language.value, modelBaseUrl, threads: "auto" });
  instance.on("progress", showProgress);
  instance.on("level", ({ rms }) => {
    if (Number.isFinite(rms)) volume = Math.max(volume, rms);
  });
  instance.on("speechstart", () => {
    speaking = true;
    if (mode === "recording") setSignal("Speech detected", true);
  });
  instance.on("speechend", () => {
    speaking = false;
    if (mode === "recording") setSignal("Listening", true);
  });
  instance.on("partial", ({ text }) => {
    if (mode === "recording" || mode === "stopping" || mode === "file") {
      partialText = text;
      renderTranscript();
    }
  });
  instance.on("result", ({ text }) => {
    if (mode === "recording" || mode === "stopping" || mode === "file") appendResult(text);
  });
  instance.on("error", error => mode === "recording" ? failOperation(error) : showError(error));
  return instance;
}

async function prepareSpeech() {
  if (prepared) return;
  setModelStatus("Preparing the speech engine…", "working");
  speech ??= createSpeech();
  await speech.prepare();
  ui.download.hidden = true;
  prepared = true;
  setModelStatus(ui.language.value === "auto" ? "Language detector ready" : "Model ready on this device", "ready");
}

function clearError() {
  ui.error.hidden = true;
  ui.error.textContent = "";
}

function resetSpeech() {
  speech?.dispose();
  speech = undefined;
  prepared = false;
  speaking = false;
  ui.download.hidden = true;
}

function failOperation(error) {
  showError(error);
  resetSpeech();
  setModelStatus("Try the input again", "error");
  stopMeter();
  setSignal("No input");
  if (mode !== "benchmark") {
    partialText = "";
    ui["transcript-state"].textContent = "Interrupted";
    ui["placeholder-text"].textContent = "Choose an input to try again.";
    renderTranscript();
  }
  setMode("idle");
}

async function record() {
  if (mode === "recording") {
    setMode("stopping");
    setSignal("Finishing recording", true);
    ui["transcript-state"].textContent = "Finishing…";
    try {
      finishTranscript(await speech.stop());
      stopMeter();
      setSignal("Recording complete");
      setMode("idle");
    } catch (error) {
      failOperation(error);
    }
    return;
  }
  if (mode !== "idle") return;
  clearError();
  if (!navigator.mediaDevices?.getUserMedia) {
    showError(new Error("Microphone recording requires HTTPS or localhost and a browser with microphone support."));
    return;
  }
  setMode("starting");
  beginTranscript("Starting microphone", "Waiting for audio…");
  setSignal("Getting ready");
  try {
    speech ??= createSpeech();
    setSignal("Waiting for microphone");
    await speech.start();
    prepared = true;
    ui.download.hidden = true;
    setModelStatus("Listening on this device", "ready");
    setMode("recording");
    startMeter();
    setSignal(speaking ? "Speech detected" : "Listening", true);
    ui["transcript-state"].textContent = "Recording";
  } catch (error) {
    failOperation(error);
  }
}

async function getSample() {
  if (!sampleFile) {
    const response = await fetch(sampleUrl);
    if (!response.ok) throw new Error(`The sample audio could not be opened (HTTP ${response.status}).`);
    sampleFile = new File([await response.blob()], "sample.wav", { type: "audio/wav" });
  }
  return sampleFile;
}

function selectSampleLanguage() {
  if (ui.language.value === "auto" || ui.language.value === "en") return;
  ui.language.value = "en";
  resetSpeech();
}

async function transcribeFile(file, signalLabel) {
  if (mode !== "idle") return;
  clearError();
  setMode("file");
  beginTranscript("Transcribing", "Preparing your audio…");
  setSignal(signalLabel);
  try {
    if (!file) selectSampleLanguage();
    const input = file || await getSample();
    await prepareSpeech();
    setSignal("Processing audio", true);
    ui["placeholder-text"].textContent = "Listening to the audio file…";
    finishTranscript(await speech.transcribe(input));
    if (!file) await sampleDuration(input, true).catch(() => undefined);
    else { samples.fill(0); drawWaveform(); }
    setSignal("Audio processed");
    setMode("idle");
  } catch (error) {
    failOperation(error);
  }
}

async function sampleDuration(file, draw = false) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(await file.arrayBuffer());
  if (draw) {
    const channel = audio.getChannelData(0);
    const step = Math.floor(channel.length / samples.length);
    for (let i = 0; i < samples.length; i++) {
      let sum = 0;
      for (let j = i * step; j < (i + 1) * step; j++) sum += channel[j] ** 2;
      samples[i] = Math.sqrt(sum / step);
    }
    drawWaveform();
  }
  return audio.duration;
}

async function benchmark() {
  if (mode !== "idle") return;
  clearError();
  setMode("benchmark");
  ui["benchmark-result"].hidden = false;
  ui["benchmark-result"].textContent = "Preparing sample…";
  try {
    selectSampleLanguage();
    const file = await getSample();
    await prepareSpeech();
    const duration = await sampleDuration(file).catch(() => undefined);
    ui["benchmark-result"].textContent = "Warming up…";
    await speech.transcribe(file);
    ui.download.hidden = true;
    ui["benchmark-result"].textContent = "Running transcription…";
    const start = performance.now();
    await speech.transcribe(file);
    const seconds = (performance.now() - start) / 1000;
    const metrics = [seconds >= 1 ? `${seconds.toFixed(2)} s` : `${Math.round(seconds * 1000)} ms`];
    if (duration > 0 && seconds > 0) metrics.push(`${(duration / seconds).toFixed(1)}× real time`);
    if (speech.threads > 0) metrics.push(`${speech.threads} thread${speech.threads === 1 ? "" : "s"}`);
    ui["benchmark-result"].textContent = metrics.join(" · ");
    setMode("idle");
  } catch (error) {
    ui["benchmark-result"].textContent = "Benchmark interrupted";
    failOperation(error);
  }
}

async function copyText() {
  const text = finalTranscript?.text;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    ui["export-message"].textContent = "Transcript copied.";
    ui["copy-label"].textContent = "Copied";
    setTimeout(() => { ui["copy-label"].textContent = "Copy text"; }, 1600);
  } catch {
    const range = document.createRange();
    range.selectNodeContents(ui["transcript-text"]);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    ui["export-message"].textContent = "Text selected. Use your browser’s copy command.";
  }
}

function downloadCaptions(format) {
  if (!finalTranscript?.text) return;
  const isSrt = format === "srt";
  const captions = isSrt ? finalTranscript.toSRT() : finalTranscript.toVTT();
  const blob = new Blob([captions], { type: isSrt ? "application/x-subrip" : "text/vtt;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `transcript.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ui["export-message"].textContent = `${format.toUpperCase()} captions downloaded.`;
}

ui.record.addEventListener("click", record);
ui["open-file"].addEventListener("click", () => ui["audio-file"].click());
ui["audio-file"].addEventListener("change", () => {
  const [file] = ui["audio-file"].files;
  ui["audio-file"].value = "";
  if (file) void transcribeFile(file, "Audio file");
});
ui.sample.addEventListener("click", () => transcribeFile(undefined, "Built-in sample"));
ui.copy.addEventListener("click", copyText);
ui.srt.addEventListener("click", () => downloadCaptions("srt"));
ui.vtt.addEventListener("click", () => downloadCaptions("vtt"));
ui.benchmark.addEventListener("click", benchmark);
ui.language.addEventListener("change", () => {
  resetSpeech();
  clearError();
  ui["benchmark-result"].hidden = true;
  setModelStatus("Model loads on first use", "idle");
});

const inputPanel = ui["input-panel"];
inputPanel.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = mode === "idle" ? "copy" : "none";
  inputPanel.classList.toggle("is-drop-target", mode === "idle");
});
inputPanel.addEventListener("dragleave", (event) => {
  if (!inputPanel.contains(event.relatedTarget)) inputPanel.classList.remove("is-drop-target");
});
inputPanel.addEventListener("drop", (event) => {
  const [file] = event.dataTransfer.files;
  if (!file) return;
  event.preventDefault();
  inputPanel.classList.remove("is-drop-target");
  void transcribeFile(file, "Audio file");
});

if (location.hostname === "yunikeil.github.io") {
  document.querySelector(".source-link").href = "https://github.com/yunikeil/local-speech";
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
updateConnection();
if ("ResizeObserver" in window) {
  new ResizeObserver(resizeWaveform).observe(ui.waveform);
}
window.addEventListener("resize", resizeWaveform);
resizeWaveform();

try {
  ({ Speech, languages } = await import("../dist/index.js"));
  const sortedLanguages = Object.entries(languages).sort((left, right) => left[1].localeCompare(right[1]));
  for (const [value, label] of sortedLanguages) {
    if (value !== "auto") ui.language.add(new Option(label, value));
  }
  setMode("idle");
  setModelStatus("Model loads on first use", "idle");
} catch (error) {
  setModelStatus("Speech engine unavailable", "error");
  showError(new Error(`Could not load the speech engine. Build Local Speech and serve the project over HTTP or HTTPS. ${error.message}`));
}
