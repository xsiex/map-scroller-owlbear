export const ID = "com.custom.map-scroller";
export const META_KEY = `${ID}/config`;
export const LOCAL_TAG = `${ID}/local`;
export const EFFECT_TAG = `${ID}/effect`;
export const POPOVER_ID = `${ID}/popover`;

export const DEFAULT_CONFIG = {
  enabled: false,
  paused: false,
  speed: 1.0,        // клеток сетки в секунду
  angle: 180,        // градусы: 0 = вправо, 90 = вниз, 180 = влево, 270 = вверх
  maskEnabled: true,
  maskColor: "auto", // "auto" (фон темы OBR) или "#rrggbb"
  baseOffsetX: 0,
  baseOffsetY: 0,
  anchorTime: 0,
};

export function normalizeConfig(raw) {
  return { ...DEFAULT_CONFIG, ...(raw || {}) };
}

export function wrap(value, max) {
  if (!max || max <= 0) return 0;
  return ((value % max) + max) % max;
}

export function localToWorld(origin, lx, ly, rad) {
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: origin.x + lx * cos - ly * sin,
    y: origin.y + lx * sin + ly * cos,
  };
}

export function getMapGeometry(mapItem, sceneDpi) {
  const imgW = mapItem.image?.width || 0;
  const imgH = mapItem.image?.height || 0;
  const imgDpi = mapItem.grid?.dpi || sceneDpi || 150;
  const dpiScale = (sceneDpi || 150) / imgDpi;

  const sx = mapItem.scale?.x ?? 1;
  const sy = mapItem.scale?.y ?? 1;
  const ox = mapItem.grid?.offset?.x ?? 0;
  const oy = mapItem.grid?.offset?.y ?? 0;

  const x1 = -ox * dpiScale * sx;
  const x2 = (imgW - ox) * dpiScale * sx;
  const y1 = -oy * dpiScale * sy;
  const y2 = (imgH - oy) * dpiScale * sy;

  const localMinX = Math.min(x1, x2);
  const localMaxX = Math.max(x1, x2);
  const localMinY = Math.min(y1, y2);
  const localMaxY = Math.max(y1, y2);

  return {
    localMinX,
    localMaxX,
    localMinY,
    localMaxY,
    tileW: localMaxX - localMinX,
    tileH: localMaxY - localMinY,
    rad: ((mapItem.rotation || 0) * Math.PI) / 180,
  };
}

export function computeOffset(config, mapItem, sceneDpi, now = Date.now(), fallbackAnchor = 0) {
  const geom = getMapGeometry(mapItem, sceneDpi);
  const anchor = Number(config.anchorTime) || fallbackAnchor || now;
  const elapsed =
    !config.enabled || config.paused
      ? 0
      : Math.max(0, (now - anchor) / 1000);

  const speedPx = (Number(config.speed) || 0) * (sceneDpi || 150);
  const worldAngleRad = ((Number(config.angle) || 0) * Math.PI) / 180;
  const localAngleRad = worldAngleRad - geom.rad;

  const vx = speedPx * Math.cos(localAngleRad);
  const vy = speedPx * Math.sin(localAngleRad);

  const rawX = (Number(config.baseOffsetX) || 0) + vx * elapsed;
  const rawY = (Number(config.baseOffsetY) || 0) + vy * elapsed;

  return {
    geom,
    modX: wrap(rawX, geom.tileW),
    modY: wrap(rawY, geom.tileH),
  };
}

export function bakeConfigUpdate(prevConfig, patch, mapItem, sceneDpi, now = Date.now()) {
  const current = normalizeConfig(prevConfig);
  const { modX, modY } = computeOffset(current, mapItem, sceneDpi, now);
  return {
    ...current,
    ...patch,
    baseOffsetX: modX,
    baseOffsetY: modY,
    anchorTime: now,
  };
}
