import OBR, { buildEffect } from "https://esm.sh/@owlbear-rodeo/sdk@3";

export const ID = "com.custom.map-scroller";
export const META_KEY = `${ID}/config`;
export const EFFECT_TAG = `${ID}/effect`;
export const OLD_LOCAL_TAG = `${ID}/local`;
export const POPOVER_ID = `${ID}/popover`;

export const DEFAULT_CONFIG = {
  enabled: false,
  paused: false,
  speed: 1.0, // клеток сетки в секунду
  angle: 180, // градусы: 0 = вправо, 90 = вниз, 180 = влево, 270 = вверх
};

export function normalizeConfig(raw) {
  return { ...DEFAULT_CONFIG, ...(raw || {}) };
}

export function buildScrollSksl(config, mapItem, sceneDpi) {
  const dpi = sceneDpi || 150;
  const imgDpi = mapItem.grid?.dpi || dpi;
  const imgW = mapItem.image?.width || dpi;
  const imgH = mapItem.image?.height || dpi;

  const sx = Math.abs(mapItem.scale?.x ?? 1) || 1;
  const sy = Math.abs(mapItem.scale?.y ?? 1) || 1;

  // Размер карты в клетках сетки
  const cellsW = Math.max(0.1, (imgW / imgDpi) * sx);
  const cellsH = Math.max(0.1, (imgH / imgDpi) * sy);

  const speedCells = config.paused ? 0 : Number(config.speed) || 0;
  const worldAngleRad = ((Number(config.angle) || 0) * Math.PI) / 180;
  const mapRotRad = ((mapItem.rotation || 0) * Math.PI) / 180;
  const localAngleRad = worldAngleRad - mapRotRad;

  const flipX = (mapItem.scale?.x ?? 1) < 0 ? -1 : 1;
  const flipY = (mapItem.scale?.y ?? 1) < 0 ? -1 : 1;

  const speedU = ((speedCells * Math.cos(localAngleRad)) / cellsW) * flipX;
  const speedV = ((speedCells * Math.sin(localAngleRad)) / cellsH) * flipY;

  const uStr = speedU.toFixed(6);
  const vStr = speedV.toFixed(6);

  return `
uniform shader scene;
uniform mat3 modelView;
uniform vec2 size;
uniform float time;

half4 main(float2 coord) {
  vec2 safeSize = max(size, vec2(2.0));
  vec2 uv = coord / safeSize;
  vec2 shifted = fract(uv - vec2(${uStr}, ${vStr}) * time);
  vec2 sampleCoord = clamp(shifted * safeSize, vec2(0.5), safeSize - vec2(0.5));
  vec2 scenePos = (vec3(sampleCoord, 1.0) * modelView).xy;
  return scene.eval(scenePos);
}
`.trim();
}

export async function syncMapEffect(mapItem, config, sceneDpi) {
  const existing = await OBR.scene.items.getItems(
    (item) => item.metadata?.[EFFECT_TAG] === mapItem.id
  );

  if (!config.enabled) {
    if (existing.length > 0) {
      await OBR.scene.items.deleteItems(existing.map((i) => i.id));
    }
    return;
  }

  const sksl = buildScrollSksl(config, mapItem, sceneDpi);

  if (existing.length > 0) {
    const [primary, ...duplicates] = existing;
    if (duplicates.length > 0) {
      await OBR.scene.items.deleteItems(duplicates.map((i) => i.id));
    }
    await OBR.scene.items.updateItems([primary.id], (items) => {
      const eff = items[0];
      if (!eff) return;
      eff.sksl = sksl;
      eff.layer = mapItem.layer || "MAP";
      eff.zIndex = (mapItem.zIndex ?? 0) + 0.5;
      eff.visible = Boolean(mapItem.visible);
    });
  } else {
    const effect = buildEffect()
      .name("Map Scroll Effect")
      .effectType("ATTACHMENT")
      .sksl(sksl)
      .attachedTo(mapItem.id)
      .layer(mapItem.layer || "MAP")
      .zIndex((mapItem.zIndex ?? 0) + 0.5)
      .locked(true)
      .disableHit(true)
      .disableAutoZIndex(true)
      .visible(Boolean(mapItem.visible))
      .metadata({ [EFFECT_TAG]: mapItem.id })
      .build();

    await OBR.scene.items.addItems([effect]);
  }
}
