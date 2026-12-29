const key = "local-speech.demo.v1";

export function readSettings() {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Invalid preferences or storage blocked by the browser.
  }
  return {};
}

export function saveSettings(changes) {
  try {
    localStorage.setItem(key, JSON.stringify({...readSettings(), ...changes}));
  } catch {
    // Keep the controls usable even when storage is disabled or full.
  }
}
