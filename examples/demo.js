const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map((element) => [element.id, element]));
const settingsKey = "local-speech.demo.v1";
const preload = new AbortController();
const sampleUrl = new URL("./sample.wav", import.meta.url);
const samples = new Float32Array(112);
const waveContext = ui.waveform.getContext("2d");
const languageFilter = new Set();
let Speech;
let languages;
let models;
let browserLanguage;
let speechLanguage;
let speech;
let mode = "starting";
let volume = 0;
let speaking = false;
let clock;
let sampleFile;
let samplePlayer;
let finalTranscript;
let settledText = "";
let partialText = "";
let settledWords = [];
let partialWords = [];

function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(settingsKey)) ?? {};
  } catch {
    return {};
  }
}

function recognitionOptions() {
  const weight = ui["vocabulary-weight"].valueAsNumber;
  return {
    languageMode: ui["language-mode"].value,
    quality: ui.quality.value,
    lowCpu: ui["low-cpu"].checked,
    vocabularyWeight: weight > 0 ? weight : 1.5,
    context: ui.context.value
  };
}

function saveSettings() {
  try {
    localStorage.setItem(settingsKey, JSON.stringify({
      ...recognitionOptions(),
      languageFilter: [...languageFilter],
      language: ui["browser-language"].checked ? "browser" : ui.language.value,
      vocabulary: ui.vocabulary.value,
      threshold: ui["threshold-range"].valueAsNumber,
      secondPass: ui["second-pass"].checked,
      timestamps: ui.timestamps.checked
    }));
  } catch {
    // The controls still work if storage is blocked or full.
  }
}

function updateConnection() {
  ui.connection.hidden = navigator.onLine;
}

function setMode(nextMode) {
  mode = nextMode;
  const idle = mode === "idle";
  const recording = mode === "recording";
  ui.record.disabled = !idle && !recording;
  ui.record.toggleAttribute("data-recording", recording || mode === "stopping");
  ui.record.textContent = recording ? "Stop recording" : mode === "stopping" ? "Finishing…" : "Record";
  ui["open-file"].disabled = !idle;
  ui["detect-language"].disabled = !idle;
  ui["speech-options"].disabled = !idle;
  if (!idle) ui["language-result"].hidden = true;
  ui.sample.disabled = !idle;
  ui.language.disabled = !idle || ui["browser-language"].checked;
  ui.threshold.disabled = !idle;
  ui["second-pass"].disabled = !idle;
  ui["browser-language"].disabled = !idle || !browserLanguage;
  for (const button of ui.storage.querySelectorAll("button")) button.disabled = !idle;
  if (!idle && ui.picker.matches(":popover-open")) ui.picker.hidePopover();
  if (!idle && ui["threshold-panel"].matches(":popover-open")) ui["threshold-panel"].hidePopover();
  ui.benchmark.disabled = !idle;
  ui.benchmark.textContent = mode === "benchmark" ? "Running…" : "Benchmark";
  if (idle) {
    closeSample();
    ui.download.hidden = true;
    ui.transcribing.hidden = true;
  }
}

function showPhase(message) {
  if (mode === "benchmark") ui["benchmark-result"].textContent = message;
  else ui["placeholder-text"].textContent = message;
}

function beginRecognition() {
  if (ui.language.value === "auto") showPhase("Detecting language…");
  else showPhase(mode === "recording" ? "Listening…" : "Transcribing…");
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

function setSignal(label) {
  ui["signal-label"].textContent = label;
}

function drawWaveform() {
  if (!waveContext) return;
  const { width, height } = ui.waveform;
  waveContext.clearRect(0, 0, width, height);
  const count = Math.max(1, Math.min(samples.length, Math.floor(width / (4 * devicePixelRatio))));
  const step = width / count;
  waveContext.fillStyle = "black";
  const bar = Math.max(1, Math.round(step * .48));
  for (let i = 0; i < count; i++) {
    const first = Math.floor(i * samples.length / count);
    const last = Math.floor((i + 1) * samples.length / count);
    const rms = Math.max(...samples.subarray(first, last));
    const level = Math.max(0, Math.min(1, 1 + Math.log10(rms || 0.001) / 3));
    const h = Math.max(bar, Math.round(height * level));
    waveContext.fillRect(Math.round((i + .5) * step - bar / 2), Math.round((height - h) / 2), bar, h);
  }
}

function resizeWaveform() {
  const bounds = ui.waveform.getBoundingClientRect();
  ui.waveform.width = Math.max(1, Math.round(bounds.width * devicePixelRatio));
  ui.waveform.height = Math.max(1, Math.round(bounds.height * devicePixelRatio));
  drawWaveform();
}

function timeLabel(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  const parts = [Math.floor(whole / 60) % 60, whole % 60];
  if (whole >= 3600) parts.unshift(Math.floor(whole / 3600));
  return parts.map(n => String(n).padStart(2, "0")).join(":");
}

function startMeter() {
  if (clock !== undefined) return;
  samples.fill(0);
  drawWaveform();
  const startedAt = performance.now();
  setSignal("Listening");
  ui["record-time"].textContent = "00:00";
  clock = setInterval(() => {
    samples.copyWithin(0, 1);
    samples[samples.length - 1] = volume;
    const db = Math.max(-60, Math.min(0, Math.round(20 * Math.log10(volume))));
    ui.level.textContent = db + " dB";
    ui.level.setAttribute("aria-valuenow", db);
    volume = 0;
    drawWaveform();
    ui["record-time"].textContent = timeLabel((performance.now() - startedAt) / 1000);
  }, 65);
}

function stopMeter() {
  clearInterval(clock);
  clock = undefined;
  volume = 0;
  setSignal("Mic level");
  ui.level.textContent = "— dB";
  ui.level.setAttribute("aria-valuenow", -60);
  drawWaveform();
}

function appendResult({text, words}) {
  for (const word of words) settledWords.push(word);
  const part = text?.trim();
  if (part) settledText = settledText ? `${settledText}\n${part}` : part;
  partialText = "";
  partialWords = [];
  renderTranscript();
}

function showWords(element, text, words) {
  if (!ui.timestamps.checked || !words.length) {
    element.textContent = text;
    return;
  }
  const rows = document.createDocumentFragment();
  let line, previous;
  for (const word of words) {
    if (!previous || word.breakBefore || word.start - previous.end >= 0.75 ||
        /[.!?…。！？]["'»”)]*$/u.test(previous.text)) {
      const row = document.createElement("span");
      row.className = word.breakBefore === "paragraph" ? "timed paragraph" : "timed";
      const time = document.createElement("time");
      time.textContent = timeLabel(word.start);
      time.dateTime = "PT" + word.start + "S";
      time.title = word.start.toFixed(2) + " s";
      line = document.createElement("span");
      line.dir = "auto";
      row.append(time, line);
      rows.append(row);
    }
    line.append((line.hasChildNodes() && !word.join ? " " : "") + word.text);
    previous = word;
  }
  element.replaceChildren(rows);
}

function renderTranscript(partialOnly = false) {
  ui.transcript.hidden = false;
  const wrapper = ui["transcript-content"];
  const atBottom = wrapper.scrollHeight - wrapper.scrollTop - wrapper.clientHeight < 28;
  const hasText = Boolean(settledText || partialText);
  wrapper.hidden = !hasText;
  ui.placeholder.hidden = hasText;
  if (!partialOnly) showWords(ui["transcript-text"], settledText, settledWords);
  showWords(ui["partial-text"], partialText, partialWords);
  if (atBottom) wrapper.scrollTop = wrapper.scrollHeight;
  ui.copy.disabled = !finalTranscript?.text?.trim();
  ui.srt.disabled = ui.copy.disabled;
  ui.vtt.disabled = ui.copy.disabled;
}

function beginTranscript(state, hint) {
  finalTranscript = undefined;
  settledText = "";
  partialText = "";
  settledWords = [];
  partialWords = [];
  ui["transcript-state"].textContent = state;
  ui["placeholder-text"].textContent = hint;
  ui["export-message"].textContent = "";
  renderTranscript();
}

function languageLabel(language, confidence) {
  const name = languages[language] || language;
  if (!Number.isFinite(confidence)) return name;
  const percent = confidence > 0 && confidence < 0.01 ? "<1" : Math.round(confidence * 100);
  return `${name} · ${percent}%`;
}

function finishTranscript(transcript) {
  ui.download.hidden = true;
  finalTranscript = transcript;
  settledText = transcript.text;
  settledWords = transcript.words;
  partialText = "";
  partialWords = [];
  ui["transcript-state"].textContent = transcript.text.trim()
    ? languageLabel(transcript.language, transcript.languageConfidence) : "Complete";
  ui["placeholder-text"].textContent = "No speech was detected.";
  renderTranscript();
}

function bytesLabel(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.round(bytes / 1024)} KiB`;
}

function positionPicker() {
  const panel = document.querySelector("[popover]:popover-open");
  if (!panel) return;
  const view = window.visualViewport;
  const top = (view?.offsetTop || 0) + 12;
  const bottom = top + (view?.height || innerHeight) - 24;
  const anchor = (panel === ui.picker ? ui.language : ui.threshold).getBoundingClientRect();
  const down = bottom - anchor.bottom >= 210 || anchor.top - top < 210;
  const room = down ? bottom - anchor.bottom : anchor.top - top;
  panel.style.maxHeight = Math.min(360, room < 210 ? bottom - top : room) + "px";
  panel.style.top = (room < 210 ? top : down ? anchor.bottom : anchor.top - panel.offsetHeight) + "px";
}

function updateLanguageLabel() {
  const count = languageFilter.size;
  ui["language-limit"].textContent = count ? count + " selected" : "All languages";
  ui["language-label"].textContent = languages[ui.language.value] || (count ? "Auto-detect (" + count + ")" : "Auto-detect");
}

function selectLanguage(code, useBrowser = false) {
  ui.language.value = code;
  ui.threshold.hidden = code !== "auto";
  updateLanguageLabel();
  ui["browser-language"].checked = useBrowser;
  ui.language.disabled = useBrowser || mode !== "idle";
  if (useBrowser && ui.picker.matches(":popover-open")) ui.picker.hidePopover();
  clearError();
  if (mode === "idle") {
    saveSettings();
    ui["benchmark-result"].hidden = true;
  }
}

function setupLanguageFilter(options, normalize) {
  const checks = options.map(({code, terms}) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = code;
    box.checked = languageFilter.has(code);
    box.addEventListener("input", () => {
      if (box.checked) languageFilter.add(code);
      else languageFilter.delete(code);
      updateLanguageLabel();
    });
    const tag = document.createElement("small");
    tag.textContent = code;
    label.append(box, languages[code], tag);
    ui["language-options"].append(label);
    return {box, label, terms};
  });
  function filter() {
    const query = normalize(ui["filter-search"].value.trim());
    for (const {label, terms} of checks) label.hidden = !terms.some(term => term.startsWith(query));
    ui["filter-empty"].hidden = checks.some(({label}) => !label.hidden);
  }
  ui["filter-search"].addEventListener("input", filter);
  ui["clear-filter"].addEventListener("click", () => {
    languageFilter.clear();
    for (const {box} of checks) box.checked = false;
    ui["filter-search"].value = "";
    filter();
    updateLanguageLabel();
    optionsChanged();
  });
}

function setupLanguages() {
  const normalize = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const names = new Map();
  function localName(locale, code) {
    try {
      if (!names.has(locale)) names.set(locale, new Intl.DisplayNames([locale], {type:"language"}));
      return names.get(locale).of(code);
    } catch { return ""; }
  }
  const entries = Object.entries(languages).sort((a, b) => a[1].localeCompare(b[1], "en"));
  entries.unshift(["auto", "Auto-detect"]);
  const options = entries.map(([code, label]) => {
    const base = code.split(/[-_]/)[0];
    const aliases = code === "auto" ? ["авто", "TinyLID"] :
      [base, navigator.language, "ru"].map(locale => localName(locale, base));
    const row = document.createElement("div");
    row.role = "option";
    row.id = "choice-" + code;
    row.setAttribute("aria-label", label);
    const title = document.createElement("span");
    title.textContent = label;
    const tag = document.createElement("small");
    tag.textContent = code === "auto" ? "TinyLID" : code;
    row.append(title, tag);
    row.addEventListener("click", () => {
      selectLanguage(code);
      ui.picker.hidePopover();
      ui.language.focus({preventScroll:true});
    });
    row.addEventListener("pointermove", e => {
      if (e.pointerType === "mouse") activate(row, false);
    });
    const terms = [code, label, ...aliases].map(normalize);
    return {code, row, terms: [...terms, ...terms.flatMap(term => term.split(/[\s(_,\-]+/))]};
  });
  setupLanguageFilter(options.slice(1), normalize);
  let active;
  function activate(row, scroll = true) {
    active?.classList.remove("active");
    active = row;
    if (!active) return ui.search.removeAttribute("aria-activedescendant");
    active.classList.add("active");
    ui.search.setAttribute("aria-activedescendant", active.id);
    if (scroll) active.scrollIntoView({block:"nearest"});
  }
  function filter() {
    const query = normalize(ui.search.value.trim());
    const matches = options.filter(item => item.terms.some(term => term.startsWith(query)));
    if (query) matches.sort((a, b) => Number(b.terms.includes(query)) - Number(a.terms.includes(query)));
    for (const {code, row} of matches) row.setAttribute("aria-selected", String(code === ui.language.value));
    ui.choices.replaceChildren(...matches.map(item => item.row));
    ui["no-match"].hidden = matches.length > 0;
    ui.choices.hidden = !matches.length;
    ui.choices.scrollTop = 0;
    positionPicker();
    const preferred = matches.find(item => item.code.toLowerCase() === (query || ui.language.value.toLowerCase()));
    activate((preferred || matches[0])?.row);
  }
  ui.picker.addEventListener("beforetoggle", e => {
    if (e.newState !== "open") return;
    ui.search.value = "";
    filter();
  });
  ui.picker.addEventListener("toggle", e => {
    if (e.newState !== "open") return;
    positionPicker();
    active?.scrollIntoView({block:"nearest"});
  });
  ui.search.addEventListener("input", filter);
  ui.search.addEventListener("keydown", e => {
    if (!active || e.isComposing) return;
    if (e.key === "Enter") active.click();
    else if (e.key === "ArrowDown") activate(active.nextElementSibling || ui.choices.firstElementChild);
    else if (e.key === "ArrowUp") activate(active.previousElementSibling || ui.choices.lastElementChild);
    else return;
    e.preventDefault();
  });
}

async function removeModels(id, name) {
  if (mode !== "idle") return;
  const target = id ? name : "all downloaded models";
  if (!confirm(`Delete ${target} from this browser?`)) return;
  setMode("deleting");
  clearError();
  resetSpeech();
  try {
    if (id) await models.remove(id);
    else {
      preload.abort();
      await models.clear();
    }
  } catch (error) {
    showError(error);
  } finally {
    await updateModels();
    setMode("idle");
  }
}

const modelNames = {"silero-vad": "Silero VAD", tinylid: "TinyLID", tinypar: "TinyPar"};

function modelRow({id, file, size, languages: codes}) {
  const labels = codes.map(code => languages[code].split(" (")[0]);
  const name = modelNames[id] || [...new Set(labels)].join(", ") || file;
  const row = ui["model-row"].content.firstElementChild.cloneNode(true);
  row.title = file;
  row.querySelector(".model-name").textContent = name;
  row.querySelector(".model-size").textContent = bytesLabel(size);
  const remove = row.querySelector("button");
  remove.title = "Delete " + name;
  remove.setAttribute("aria-label", remove.title);
  remove.disabled = mode !== "idle";
  remove.addEventListener("click", () => removeModels(id, name));
  return row;
}

let storageCheck = 0;
async function updateModels() {
  const check = ++storageCheck;
  const list = ui["model-list"];
  const total = ui["model-total"];
  const message = ui["model-message"];
  try {
    const saved = (await models.list()).filter(model => model.cached);
    if (check !== storageCheck) return saved;
    list.replaceChildren(...saved.map(modelRow));
    total.textContent = bytesLabel(saved.reduce((n, m) => n + m.size, 0));
    ui["clear-models"].hidden = !saved.length;
    message.hidden = saved.length > 0;
    message.textContent = "No models saved in this browser.";
    return saved;
  } catch {
    if (check !== storageCheck) return;
    ui["clear-models"].hidden = true;
    list.replaceChildren();
    total.textContent = "";
    message.hidden = false;
    message.textContent = "Browser storage is unavailable.";
  }
}

function showProgress(instance, { file, loaded, total, percent }) {
  if (percent === 100) void updateModels();
  if (mode === "idle" || instance !== speech) return;
  if (samplePlayer) {
    if (file.endsWith(".tzf.gz") && percent !== 100) showPhase("Loading speech model…");
    return;
  }
  if (!file.endsWith(".tzf.gz")) {
    if (mode === "starting" && ui.language.value === "auto") showPhase("Preparing language detection…");
    return;
  }
  ui.download.hidden = percent === 100;
  if (mode === "file" && ui.language.value === "auto" && (percent === 0 || percent === 100)) {
    showPhase(percent === 100 ? "Transcribing…" : "Language detected.");
  }
  const percentage = Number.isFinite(percent) ? percent : total > 0 ? (loaded / total) * 100 : undefined;
  if (percentage === undefined) {
    ui["download-bar"].removeAttribute("value");
  } else {
    ui["download-bar"].max = 100;
    ui["download-bar"].value = percentage;
  }
  const size = total > 0 ? `${bytesLabel(loaded)} of ${bytesLabel(total)}` : bytesLabel(loaded);
  ui["download-message"].textContent = `Loading speech model · ${size}`;
}

function sessionFor(code) {
  if (speech && code === speechLanguage) return speech;
  speech?.dispose();
  speechLanguage = code;
  const language = code === "auto" && languageFilter.size ? [...languageFilter] : code;
  const vocabulary = ui.vocabulary.value.split(/[,\n]/);
  const instance = new Speech({language, vocabulary, ...recognitionOptions()});
  instance.on("progress", progress => showProgress(instance, progress));
  instance.on("transcribing", ({percent, position, duration}) => {
    if (samplePlayer || (mode !== "file" && mode !== "stopping")) return;
    const phase = mode === "file" ? "Transcribing" : "Second pass";
    ui.transcribing.hidden = false;
    ui["transcribing-bar"].value = percent;
    ui["transcribing-message"].textContent =
      `${phase} · ${Math.floor(percent)}% · ${timeLabel(position)} / ${timeLabel(duration)}`;
  });
  instance.on("detecting", ({ language, confidence }) => {
    showPhase("Still detecting the language. Keep speaking…");
    ui["transcript-state"].textContent = "Possible match · " + languageLabel(language, confidence);
  });
  instance.on("language", ({ language, confidence }) => {
    const label = languageLabel(language, confidence);
    if (mode !== "benchmark") ui["transcript-state"].textContent = label;
    if (ui.language.value === "auto") {
      showPhase(mode === "benchmark" ? label + " detected · Transcribing…" :
        mode === "recording" ? "Listening…" : "Transcribing…");
    }
  });
  instance.on("level", ({ rms }) => {
    if (speech !== instance || (mode !== "starting" && mode !== "recording")) return;
    startMeter();
    if (Number.isFinite(rms)) volume = Math.max(volume, rms);
  });
  instance.on("speechstart", () => {
    speaking = true;
    if (mode === "recording") setSignal("Speech detected");
  });
  instance.on("speechend", ({confidence}) => {
    speaking = false;
    if (mode === "recording") {
      setSignal(Number.isFinite(confidence) ? `End of turn · ${Math.round(confidence * 100)}%` : "Listening");
    }
  });
  instance.on("partial", ({ text, words }) => {
    if (mode === "recording" || mode === "stopping" || mode === "file") {
      partialText = text;
      partialWords = words;
      renderTranscript(true);
    }
  });
  instance.on("result", segment => {
    if (mode === "recording" || mode === "stopping" || mode === "file") appendResult(segment);
  });
  instance.on("refining", live => {
    settledText = live.text;
    settledWords = live.words;
    partialText = "";
    partialWords = [];
    ui["transcript-state"].textContent = "Refining transcript…";
    showPhase("Running second pass…");
    renderTranscript();
  });
  instance.on("warning", ({message}) => {
    ui.warning.hidden = false;
    ui.warning.textContent = message;
  });
  // Awaited operations handle their own errors.
  instance.on("error", error => {
    if (speech === instance && mode === "recording") failOperation(error);
  });
  return instance;
}

async function preloadModels() {
  const saved = await updateModels();
  if (!saved) return;
  const ids = Object.keys(modelNames);
  if (browserLanguage) ids.push(browserLanguage);
  for (const id of ids) {
    if (saved.some(model => model.id === id || model.languages.includes(id))) continue;
    models.download(id, {signal: preload.signal}).then(updateModels, error => {
      // Recognition can still load missing models without persistent storage.
      if (error.code === "UNSUPPORTED") ui["model-message"].textContent = "Browser storage is unavailable.";
    });
  }
}

async function prepareSpeech(sample = false) {
  const code = ui.language.value;
  // The bundled sample is English. Don't change the user's choice for their next recording.
  speech = sessionFor(sample && code !== "auto" ? "en" : code);
  if (speech.state !== "ready") showPhase(ui.language.value === "auto"
    ? "Preparing language detection…" : "Preparing speech model…");
  await speech.prepare();
  ui.download.hidden = true;
}

function clearError() {
  ui.error.hidden = true;
  ui.error.textContent = "";
  ui.warning.hidden = true;
  ui.warning.textContent = "";
}

function resetSpeech() {
  speech?.dispose();
  speech = undefined;
  speaking = false;
  ui.download.hidden = true;
}

function failOperation(error) {
  showError(error);
  resetSpeech();
  stopMeter();
  if (mode !== "benchmark") {
    partialText = "";
    partialWords = [];
    ui["transcript-state"].textContent = "Interrupted";
    ui["placeholder-text"].textContent = "Choose an input to try again.";
    renderTranscript();
  }
  setMode("idle");
}

async function stopRecording() {
  if (mode !== "recording") return;
  setMode("stopping");
  if (samplePlayer) {
    samplePlayer.source.onended = null;
    samplePlayer.source.disconnect();
  }
  stopMeter();
  ui["transcript-state"].textContent = "Finishing…";
  try {
    finishTranscript(await speech.stop());
    setMode("idle");
  } catch (error) {
    failOperation(error);
  }
}

async function record(useSample = false) {
  if (mode !== "idle") return;
  clearError();
  if (!useSample && !navigator.mediaDevices?.getUserMedia) {
    showError(new Error("Microphone recording requires HTTPS or localhost and a browser with microphone support."));
    return;
  }
  setMode("starting");
  beginTranscript(useSample ? "Starting sample" : "Starting microphone", "Waiting for audio…");
  try {
    if (useSample) {
      await Promise.all([prepareSample(), prepareSpeech(true)]);
    } else {
      speech = sessionFor(ui.language.value);
      if (speech.state !== "ready") showPhase(ui.language.value === "auto"
        ? "Preparing language detection…" : "Preparing speech model…");
    }
    await speech.start(useSample ? samplePlayer.stream : undefined, {
      secondPass:ui["second-pass"].checked,
      languageThreshold:ui["threshold-range"].valueAsNumber / 100
    });
    ui.download.hidden = true;
    setMode("recording");
    beginRecognition();
    startMeter();
    setSignal(speaking ? "Speech detected" : "Listening");
    if (ui.language.value === "auto") ui["transcript-state"].textContent = "";
    samplePlayer?.source.start();
  } catch (error) {
    failOperation(error);
  }
}

async function prepareSample() {
  const context = new AudioContext();
  const source = context.createBufferSource();
  const output = context.createMediaStreamDestination();
  samplePlayer = {source, stream:output.stream};
  source.connect(output);
  source.connect(context.destination);
  source.onended = stopRecording;
  await context.resume();
  const file = await getSample();
  source.buffer = await context.decodeAudioData(await file.arrayBuffer());
}

function closeSample() {
  if (!samplePlayer) return;
  const {source, stream} = samplePlayer;
  samplePlayer = undefined;
  source.onended = null;
  for (const track of stream.getTracks()) track.stop();
  void source.context.close();
}

async function getSample() {
  if (!sampleFile) {
    const response = await fetch(sampleUrl);
    if (!response.ok) throw new Error(`The sample audio could not be opened (HTTP ${response.status}).`);
    sampleFile = new File([await response.blob()], "sample.wav", { type: "audio/wav" });
  }
  return sampleFile;
}

async function detectLanguage(file) {
  if (mode !== "idle") return;
  clearError();
  setMode("detecting");
  const result = ui["language-result"];
  result.hidden = false;
  result.textContent = "Detecting language…";
  result.scrollIntoView({block:"nearest"});
  try {
    const detection = await Speech.detectLanguage(file, {
      languageMode: ui["language-mode"].value,
      language: languageFilter.size ? [...languageFilter] : undefined
    });
    if (detection) {
      const others = detection.candidates.filter(item => item.language !== detection.language);
      result.textContent = [detection, ...others.slice(0, 2)]
        .map(item => languageLabel(item.language, item.confidence)).join(" / ");
    } else {
      result.textContent = "No speech was detected.";
    }
  } catch (error) {
    result.hidden = true;
    showError(error);
  } finally {
    setMode("idle");
    void updateModels();
  }
}

async function transcribeFile(file) {
  if (mode !== "idle") return;
  clearError();
  setMode("file");
  beginTranscript("", "Preparing your audio…");
  try {
    await prepareSpeech();
    beginRecognition();
    finishTranscript(await speech.transcribe(file));
    setMode("idle");
  } catch (error) {
    failOperation(error);
  }
}

async function sampleDuration(file) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(await file.arrayBuffer());
  return audio.duration;
}

async function benchmark() {
  if (mode !== "idle") return;
  clearError();
  setMode("benchmark");
  ui["benchmark-result"].hidden = false;
  ui["benchmark-result"].textContent = "Preparing sample…";
  try {
    const file = await getSample();
    await prepareSpeech(true);
    const duration = await sampleDuration(file).catch(() => undefined);
    beginRecognition();
    await speech.transcribe(file);
    ui.download.hidden = true;
    beginRecognition();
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

ui.record.addEventListener("click", () => mode === "recording" ? stopRecording() : record());
ui["detect-language"].addEventListener("click", () => ui["detect-file"].click());
ui["detect-file"].addEventListener("change", () => {
  const [file] = ui["detect-file"].files;
  ui["detect-file"].value = "";
  if (file) void detectLanguage(file);
});
ui["open-file"].addEventListener("click", () => ui["audio-file"].click());
ui["audio-file"].addEventListener("change", () => {
  const [file] = ui["audio-file"].files;
  ui["audio-file"].value = "";
  if (file) void transcribeFile(file);
});
ui.sample.addEventListener("click", () => record(true));
ui.copy.addEventListener("click", copyText);
ui.srt.addEventListener("click", () => downloadCaptions("srt"));
ui.vtt.addEventListener("click", () => downloadCaptions("vtt"));
ui.benchmark.addEventListener("click", benchmark);
ui["clear-models"].addEventListener("click", () => removeModels());
function updateThreshold(save = false) {
  if (save) saveSettings();
  const label = ui["threshold-range"].value + "%";
  ui["threshold-label"].textContent = label;
  ui["threshold-value"].value = label;
  ui["threshold-range"].setAttribute("aria-valuetext", label);
  for (const button of ui["threshold-presets"].querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === ui["threshold-range"].value));
  }
}
ui["threshold-panel"].addEventListener("toggle", positionPicker);
ui["threshold-range"].addEventListener("input", () => updateThreshold(true));
ui["threshold-presets"].addEventListener("click", event => {
  if (!event.target.matches("button")) return;
  ui["threshold-range"].value = event.target.value;
  updateThreshold(true);
  ui["threshold-panel"].hidePopover();
  ui.threshold.focus({preventScroll:true});
});
ui["second-pass"].addEventListener("change", saveSettings);
function optionsChanged() {
  resetSpeech();
  ui["benchmark-result"].hidden = true;
  ui["language-result"].hidden = true;
  saveSettings();
}
ui["context-info"].addEventListener("click", () => {
  const help = ui["context-help"];
  help.hidden = !help.hidden;
  ui["context-info"].setAttribute("aria-expanded", String(!help.hidden));
});
ui["speech-options"].addEventListener("input", event => {
  if (event.target !== ui["filter-search"]) optionsChanged();
});
ui["vocabulary-weight"].addEventListener("change", event => {
  event.target.value = recognitionOptions().vocabularyWeight;
});
ui.timestamps.addEventListener("change", () => {
  saveSettings();
  if (!ui.transcript.hidden) renderTranscript();
});
ui["browser-language"].addEventListener("change", () => {
  const checked = ui["browser-language"].checked;
  selectLanguage(checked ? browserLanguage : "auto", checked);
});

window.addEventListener("resize", positionPicker);
window.addEventListener("scroll", positionPicker);
window.visualViewport?.addEventListener("resize", positionPicker);
window.visualViewport?.addEventListener("scroll", positionPicker);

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
  void transcribeFile(file);
});

if (location.hostname === "yunikeil.github.io") {
  const source = document.querySelector(".source-link");
  source.href = "https://github.com/yunikeil/local-speech";
  source.textContent = "GitHub";
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
window.addEventListener("pagehide", event => {
  if (!event.persisted) {
    preload.abort();
    speech?.dispose();
    closeSample();
  }
});
updateConnection();
if ("ResizeObserver" in window) {
  new ResizeObserver(resizeWaveform).observe(ui.waveform);
}
window.addEventListener("resize", resizeWaveform);
resizeWaveform();

try {
  const sdk = await import("../dist/index.js");
  ({ Speech, languages, models } = sdk);
  browserLanguage = sdk.languageForLocale(navigator.language);
  const settings = readSettings();
  if (typeof settings.vocabulary === "string") ui.vocabulary.value = settings.vocabulary;
  if (typeof settings.context === "string") ui.context.value = settings.context;
  if (Number.isFinite(settings.vocabularyWeight) && settings.vocabularyWeight > 0) {
    ui["vocabulary-weight"].value = settings.vocabularyWeight;
  }
  ui.quality.value = ["fast", "high"].includes(settings.quality) ? settings.quality : "balanced";
  ui["language-mode"].value = settings.languageMode === "accurate" ? "accurate" : "fast";
  ui["low-cpu"].checked = settings.lowCpu === true;
  if (Array.isArray(settings.languageFilter)) {
    for (const code of settings.languageFilter) {
      if (typeof code === "string" && Object.hasOwn(languages, code)) languageFilter.add(code);
    }
  }
  ui.timestamps.checked = settings.timestamps === true;
  ui["second-pass"].checked = settings.secondPass === true;
  const { threshold, language } = settings;
  if (Number.isInteger(threshold) && threshold >= 1 && threshold <= 100) ui["threshold-range"].value = threshold;
  updateThreshold();
  if (browserLanguage) {
    ui["browser-option"].hidden = false;
    ui["browser-option"].title = "Use " + languages[browserLanguage] + " without detecting speech language";
  }
  if (language === "auto" || (typeof language === "string" && Object.hasOwn(languages, language))) {
    selectLanguage(language);
  } else {
    selectLanguage(browserLanguage || "auto", Boolean(browserLanguage));
  }
  setupLanguages();
  void preloadModels();
  window.addEventListener("focus", updateModels);
  setMode("idle");
} catch (error) {
  showError(new Error(`Could not load the speech engine. Build Local Speech and serve the project over HTTP or HTTPS. ${error.message}`));
}
