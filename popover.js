import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3";
import { META_KEY, normalizeConfig, syncMapEffect } from "./shared.js?v=3";

const params = new URLSearchParams(window.location.search);
const itemId = params.get("itemId");

const els = {
  enabled: document.getElementById("enabled"),
  panel: document.getElementById("panel"),
  pauseBtn: document.getElementById("pauseBtn"),
  speedNum: document.getElementById("speedNum"),
  speedRange: document.getElementById("speedRange"),
  angleNum: document.getElementById("angleNum"),
  angleRange: document.getElementById("angleRange"),
  compass: document.getElementById("compass"),
  reverseBtn: document.getElementById("reverseBtn"),
};

let currentConfig = normalizeConfig(null);
let isCommitting = false;
let queuedPatch = null;
let throttleTimer = null;
let pendingThrottlePatch = null;

function applyTheme(theme) {
  document.documentElement.style.setProperty("--bg", theme.background?.default || "#1e2231");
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
}

async function commitPatch(patch) {
  if (!itemId) return;
  queuedPatch = { ...(queuedPatch || {}), ...patch };
  if (isCommitting) return;

  isCommitting = true;
  try {
    while (queuedPatch) {
      const nextPatch = queuedPatch;
      queuedPatch = null;

      const dpi = await OBR.scene.grid.getDpi();
      let nextConfig = null;

      await OBR.scene.items.updateItems([itemId], (items) => {
        const item = items[0];
        if (!item) return;
        const prev = normalizeConfig(item.metadata?.[META_KEY]);
        nextConfig = { ...prev, ...nextPatch };
        item.metadata[META_KEY] = nextConfig;
      });

      const [updatedMap] = await OBR.scene.items.getItems([itemId]);
      if (updatedMap && nextConfig) {
        await syncMapEffect(updatedMap, nextConfig, dpi);
      }
    }
  } finally {
    isCommitting = false;
  }
}

function schedulePatch(patch) {
  pendingThrottlePatch = { ...(pendingThrottlePatch || {}), ...patch };
  if (throttleTimer) return;
  throttleTimer = setTimeout(() => {
    const toSend = pendingThrottlePatch;
    pendingThrottlePatch = null;
    throttleTimer = null;
    if (toSend) void commitPatch(toSend);
  }, 80);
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
});
