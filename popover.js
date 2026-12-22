import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3";
import { META_KEY, normalizeConfig, bakeConfigUpdate } from "./shared.js?v=5";

const params = new URLSearchParams(window.location.search);
const itemId = params.get("itemId");

const els = {
  enabled: document.getElementById("enabled"),
  panel: document.getElementById("panel"),
  pauseBtn: document.getElementById("pauseBtn"),
  resetBtn: document.getElementById("resetBtn"),
  speedNum: document.getElementById("speedNum"),
  speedRange: document.getElementById("speedRange"),
  angleNum: document.getElementById("angleNum"),
  angleRange: document.getElementById("angleRange"),
  compass: document.getElementById("compass"),
  reverseBtn: document.getElementById("reverseBtn"),
  maskEnabled: document.getElementById("maskEnabled"),
  maskColor: document.getElementById("maskColor"),
  maskAutoBtn: document.getElementById("maskAutoBtn"),
};

let themeBg = "#1e2231";
let currentConfig = normalizeConfig(null);
let throttleTimer = null;
let pendingPatch = null;

function applyTheme(theme) {
  themeBg = theme.background?.default || "#1e2231";
  document.documentElement.style.setProperty("--bg", themeBg);
  document.documentElement.style.setProperty("--paper", theme.background?.paper || "#2c3147");
  document.documentElement.style.setProperty("--text", theme.text?.primary || "#f3f4f6");
  document.documentElement.style.setProperty("--muted", theme.text?.secondary || "#9ca3af");
  document.documentElement.style.setProperty("--accent", theme.primary?.main || "#bb99ff");
}

function renderUI(cfg) {
  currentConfig = cfg;
  els.enabled.checked = Boolean(cfg.enabled);
  els.panel.classList.toggle("controls-disabled", !cfg.enabled);

  els.pauseBtn.textContent = cfg.paused ? "Продолжить" : "Пауза";
  els.speedNum.value = cfg.speed;
  els.speedRange.value = Math.min(10, Math.max(0, cfg.speed));

  const normAngle = ((Math.round(cfg.angle) % 360) + 360) % 360;
  els.angleNum.value = normAngle;
  els.angleRange.value = normAngle;

  for (const btn of els.compass.querySelectorAll("button[data-angle]")) {
    btn.classList.toggle("active", Number(btn.dataset.angle) === normAngle);
  }

  els.maskEnabled.checked = Boolean(cfg.maskEnabled);
  const isAuto = !cfg.maskColor || cfg.maskColor === "auto";
  els.maskAutoBtn.classList.toggle("active", isAuto);
  els.maskColor.value = isAuto ? themeBg : cfg.maskColor;
}

async function commitPatch(patch) {
  if (!itemId) return;
  try {
    const dpi = await OBR.scene.grid.getDpi();
    await OBR.scene.items.updateItems([itemId], (items) => {
      const item = items[0];
      if (!item) return;
      const prev = normalizeConfig(item.metadata?.[META_KEY]);
      const next = bakeConfigUpdate(prev, patch, item, dpi);
      if (patch.resetOffset) {
        next.baseOffsetX = 0;
        next.baseOffsetY = 0;
        delete next.resetOffset;
      }
      item.metadata[META_KEY] = next;
    });
  } catch (err) {
    console.error("[Map Scroller v5] save error:", err);
  }
}

function schedulePatch(patch) {
  pendingPatch = { ...(pendingPatch || {}), ...patch };
  if (throttleTimer) return;
  throttleTimer = setTimeout(async () => {
    const toSend = pendingPatch;
    pendingPatch = null;
    throttleTimer = null;
    if (toSend) await commitPatch(toSend);
  }, 60);
}

OBR.onReady(async () => {
  applyTheme(await OBR.theme.getTheme());
  OBR.theme.onChange(applyTheme);

  if (!itemId) return;

  const [item] = await OBR.scene.items.getItems([itemId]);
  if (item) renderUI(normalizeConfig(item.metadata?.[META_KEY]));

  OBR.scene.items.onChange((items) => {
    const found = items.find((i) => i.id === itemId);
    if (found) renderUI(normalizeConfig(found.metadata?.[META_KEY]));
  });

  els.enabled.addEventListener("change", () => {
    const enabled = els.enabled.checked;
    renderUI({ ...currentConfig, enabled });
    void commitPatch({ enabled });
  });

  els.pauseBtn.addEventListener("click", () => {
    const paused = !currentConfig.paused;
    renderUI({ ...currentConfig, paused });
    void commitPatch({ paused });
  });

  els.resetBtn.addEventListener("click", () => {
    void commitPatch({ resetOffset: true });
  });

  const onSpeedInput = (val) => {
    const speed = Math.max(0, Number(val) || 0);
    renderUI({ ...currentConfig, speed });
    schedulePatch({ speed });
  };
  els.speedRange.addEventListener("input", (e) => onSpeedInput(e.target.value));
  els.speedNum.addEventListener("input", (e) => onSpeedInput(e.target.value));

  const onAngleInput = (val) => {
    const angle = (((Number(val) || 0) % 360) + 360) % 360;
    renderUI({ ...currentConfig, angle });
    schedulePatch({ angle });
  };
  els.angleRange.addEventListener("input", (e) => onAngleInput(e.target.value));
  els.angleNum.addEventListener("input", (e) => onAngleInput(e.target.value));

  els.compass.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-angle]");
    if (!btn) return;
    const angle = Number(btn.dataset.angle);
    renderUI({ ...currentConfig, angle });
    void commitPatch({ angle });
  });

  els.reverseBtn.addEventListener("click", () => {
    const angle = (Number(currentConfig.angle || 0) + 180) % 360;
    renderUI({ ...currentConfig, angle });
    void commitPatch({ angle });
  });

  els.maskEnabled.addEventListener("change", () => {
    const maskEnabled = els.maskEnabled.checked;
    renderUI({ ...currentConfig, maskEnabled });
    void commitPatch({ maskEnabled });
  });

  els.maskColor.addEventListener("input", (e) => {
    const maskColor = e.target.value;
    renderUI({ ...currentConfig, maskColor });
    schedulePatch({ maskColor });
  });

  els.maskAutoBtn.addEventListener("click", () => {
    renderUI({ ...currentConfig, maskColor: "auto" });
    void commitPatch({ maskColor: "auto" });
  });
});
