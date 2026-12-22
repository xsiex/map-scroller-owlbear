import OBR, { buildImage, buildShape, isImage } from "https://esm.sh/@owlbear-rodeo/sdk@3";
import {
  ID,
  META_KEY,
  LOCAL_TAG,
  EFFECT_TAG,
  POPOVER_ID,
  normalizeConfig,
  computeOffset,
  bakeConfigUpdate,
  localToWorld,
} from "./shared.js?v=5";

const BASE_PATH = window.location.pathname.replace(/\/[^/]*$/, "");
const TICK_INTERVAL_MS = 33; // ~30 FPS

/** @type {Map<string, { mapItem: any, config: any, signature: string, configSig: string, fallbackAnchor: number, tileIds: string[], maskIds: string[] }>} */
const rigs = new Map();

let sceneDpi = 150;
let themeBgColor = "#1e2231";
let syncInProgress = false;
let syncPending = false;
let frameUpdating = false;
let loopRunning = false;
let loggedTickError = false;

let tickWorker = null;
let fallbackInterval = null;
let workerWatchdog = null;
let workerAlive = false;
let workerFailed = false;

function startFallbackTimer() {
  if (fallbackInterval !== null) return;
  console.log("[Map Scroller v6] Using setInterval fallback");
  fallbackInterval = setInterval(() => {
    void tick();
  }, TICK_INTERVAL_MS);
}

function stopFallbackTimer() {
  if (fallbackInterval !== null) {
    clearInterval(fallbackInterval);
    fallbackInterval = null;
  }
}

function clearWatchdog() {
  if (workerWatchdog !== null) {
    clearTimeout(workerWatchdog);
    workerWatchdog = null;
  }
}

function initWorker() {
  if (workerFailed) return false;
  if (tickWorker) return true;
  try {
    tickWorker = new Worker(`${BASE_PATH}/ticker.js?v=6`);
    tickWorker.onmessage = () => {
      workerAlive = true;
      clearWatchdog();
      void tick();
    };
    tickWorker.onerror = (err) => {
      console.warn("[Map Scroller v6] Worker error, fallback to setInterval:", err);
      workerFailed = true;
      workerAlive = false;
      clearWatchdog();
      try {
        tickWorker?.terminate();
      } catch {}
      tickWorker = null;
      if (loopRunning) startFallbackTimer();
    };
    return true;
  } catch (err) {
    console.warn("[Map Scroller v6] Worker init failed:", err);
    workerFailed = true;
    tickWorker = null;
    return false;
  }
}

function startLoop() {
  if (loopRunning) return;
  loopRunning = true;
  if (initWorker()) {
    tickWorker.postMessage({ cmd: "start", interval: TICK_INTERVAL_MS });
    if (!workerAlive) {
      clearWatchdog();
      // Если WebKit заблокировал воркер без события ошибки — через 600 мс включится setInterval
      workerWatchdog = setTimeout(() => {
        if (loopRunning && !workerAlive) {
          console.warn("[Map Scroller v6] Worker timeout, fallback to setInterval");
          workerFailed = true;
          try {
            tickWorker?.terminate();
          } catch {}
          tickWorker = null;
          startFallbackTimer();
        }
      }, 600);
    }
  } else {
    startFallbackTimer();
  }
}

function stopLoop() {
  if (!loopRunning) return;
  loopRunning = false;
  clearWatchdog();
  if (tickWorker) {
    tickWorker.postMessage({ cmd: "stop" });
  }
  stopFallbackTimer();
}

function resolveMaskColor(config) {
  return !config.maskColor || config.maskColor === "auto"
    ? themeBgColor
    : config.maskColor;
}

function getSignature(mapItem, config) {
  return [
    mapItem.image?.url,
    mapItem.image?.width,
    mapItem.image?.height,
    mapItem.grid?.dpi,
    mapItem.grid?.offset?.x,
    mapItem.grid?.offset?.y,
    mapItem.position?.x,
    mapItem.position?.y,
    mapItem.scale?.x,
    mapItem.scale?.y,
    mapItem.rotation,
    mapItem.layer,
    mapItem.zIndex,
    mapItem.visible,
    config.maskEnabled,
    resolveMaskColor(config),
    sceneDpi,
  ].join("|");
}

function getConfigSignature(config) {
  return [
    config.enabled,
    config.paused,
    config.speed,
    config.angle,
    config.baseOffsetX,
    config.baseOffsetY,
    config.anchorTime,
  ].join("|");
}

function buildRigItems(mapItem, config, now, fallbackAnchor) {
  const { geom, modX, modY } = computeOffset(config, mapItem, sceneDpi, now, fallbackAnchor);
  const { localMinX, localMaxX, localMinY, localMaxY, tileW, tileH, rad } = geom;

  if (tileW <= 0 || tileH <= 0) {
    return { items: [], tileIds: [], maskIds: [] };
  }

  const shifts = [
    [modX, modY],
    [modX - tileW, modY],
    [modX, modY - tileH],
    [modX - tileW, modY - tileH],
  ];

  const hasX = modX > 0.001;
  const hasY = modY > 0.001;
  const mapVisible = Boolean(mapItem.visible);
  const visibilities = [
    mapVisible,
    mapVisible && hasX,
    mapVisible && hasY,
    mapVisible && hasX && hasY,
  ];

  const tileItems = shifts.map(([dx, dy], idx) =>
    buildImage(mapItem.image, mapItem.grid)
      .name(`MapScroll Tile ${idx + 1}`)
      .position(localToWorld(mapItem.position, dx, dy, rad))
      .rotation(mapItem.rotation || 0)
      .scale(mapItem.scale || { x: 1, y: 1 })
      .layer(mapItem.layer || "MAP")
      .zIndex((mapItem.zIndex ?? 0) + 0.1)
      .visible(visibilities[idx])
      .locked(true)
      .disableHit(true)
      .disableAutoZIndex(true)
      .metadata({ [LOCAL_TAG]: mapItem.id })
      .build()
  );

  const PAD = 8;
  const maskRects = [
    {
      lx: localMinX - tileW - PAD,
      ly: localMinY - tileH - PAD,
      w: tileW * 3 + PAD * 2,
      h: tileH + PAD,
    },
    {
      lx: localMinX - tileW - PAD,
      ly: localMaxY,
      w: tileW * 3 + PAD * 2,
      h: tileH + PAD,
    },
    {
      lx: localMinX - tileW - PAD,
      ly: localMinY - 1,
      w: tileW + PAD,
      h: tileH + 2,
    },
    {
      lx: localMaxX,
      ly: localMinY - 1,
      w: tileW + PAD,
      h: tileH + 2,
    },
  ];

  const maskColor = resolveMaskColor(config);
  const maskVisible = mapVisible && Boolean(config.maskEnabled);

  const maskItems = maskRects.map((r, idx) =>
    buildShape()
      .name(`MapScroll Mask ${idx + 1}`)
      .shapeType("RECTANGLE")
      .width(r.w)
      .height(r.h)
      .position(localToWorld(mapItem.position, r.lx, r.ly, rad))
      .rotation(mapItem.rotation || 0)
      .fillColor(maskColor)
      .fillOpacity(1)
      .strokeColor(maskColor)
      .strokeOpacity(0)
      .strokeWidth(0)
      .layer(mapItem.layer || "MAP")
      .zIndex((mapItem.zIndex ?? 0) + 0.2)
      .visible(maskVisible)
      .locked(true)
      .disableHit(true)
      .disableAutoZIndex(true)
      .metadata({ [LOCAL_TAG]: mapItem.id })
      .build()
  );

  return {
    items: [...tileItems, ...maskItems],
    tileIds: tileItems.map((i) => i.id),
    maskIds: maskItems.map((i) => i.id),
  };
}

async function clearAllLocalItems() {
  rigs.clear();
  stopLoop();
  frameUpdating = false;
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const locals = await OBR.scene.local.getItems(
      (item) =>
        Boolean(item.metadata?.[LOCAL_TAG]) ||
        Boolean(item.metadata?.[EFFECT_TAG])
    );
    if (locals.length > 0) {
      await OBR.scene.local.deleteItems(locals.map((i) => i.id));
    }
  } catch (err) {
    console.error("[Map Scroller v6] clear error:", err);
  }
}

async function syncWithScene(itemsOverride = null) {
  if (syncInProgress) {
    syncPending = true;
    return;
  }
  syncInProgress = true;

  try {
    const ready = await OBR.scene.isReady();
    if (!ready) {
      await clearAllLocalItems();
      return;
    }

    const items = itemsOverride ?? (await OBR.scene.items.getItems(isImage));
    const activeMaps = new Map();

    for (const item of items) {
      if (!isImage(item)) continue;
      const rawCfg = item.metadata?.[META_KEY];
      if (!rawCfg || !rawCfg.enabled) continue;
      activeMaps.set(item.id, { item, config: normalizeConfig(rawCfg) });
    }

    const idsToDelete = [];
    const itemsToAdd = [];
    const rigsToReposition = [];
    const now = Date.now();

    for (const [mapId, rig] of rigs.entries()) {
      if (!activeMaps.has(mapId)) {
        idsToDelete.push(...rig.tileIds, ...rig.maskIds);
        rigs.delete(mapId);
      }
    }

    for (const [mapId, { item, config }] of activeMaps.entries()) {
      const signature = getSignature(item, config);
      const configSig = getConfigSignature(config);
      const existing = rigs.get(mapId);

      if (!existing || existing.signature !== signature) {
        if (existing) {
          idsToDelete.push(...existing.tileIds, ...existing.maskIds);
        }
        const fallbackAnchor = existing?.fallbackAnchor || now;
        const built = buildRigItems(item, config, now, fallbackAnchor);
        if (built.items.length > 0) {
          itemsToAdd.push(...built.items);
          rigs.set(mapId, {
            mapItem: item,
            config,
            signature,
            configSig,
            fallbackAnchor,
            tileIds: built.tileIds,
            maskIds: built.maskIds,
          });
        }
      } else if (existing.configSig !== configSig) {
        existing.mapItem = item;
        existing.config = config;
        existing.configSig = configSig;
        rigsToReposition.push(existing);
      }
    }

    if (idsToDelete.length > 0) {
      await OBR.scene.local.deleteItems(idsToDelete);
    }
    if (itemsToAdd.length > 0) {
      await OBR.scene.local.addItems(itemsToAdd);
    }
    if (rigsToReposition.length > 0) {
      await updateRigPositions(rigsToReposition, now);
    }

    updateLoopState();
  } catch (err) {
    console.error("[Map Scroller v6] sync error:", err);
  } finally {
    syncInProgress = false;
    if (syncPending) {
      syncPending = false;
      void syncWithScene();
    }
  }
}

async function updateRigPositions(targetRigs, now) {
  const tileUpdates = new Map();
  const ids = [];

  for (const rig of targetRigs) {
    const { geom, modX, modY } = computeOffset(
      rig.config,
      rig.mapItem,
      sceneDpi,
      now,
      rig.fallbackAnchor
    );
    const { tileW, tileH, rad } = geom;
    const shifts = [
      [modX, modY],
      [modX - tileW, modY],
      [modX, modY - tileH],
      [modX - tileW, modY - tileH],
    ];
    const hasX = modX > 0.001;
    const hasY = modY > 0.001;
    const mapVisible = Boolean(rig.mapItem.visible);
    const visibilities = [
      mapVisible,
      mapVisible && hasX,
      mapVisible && hasY,
      mapVisible && hasX && hasY,
    ];

    rig.tileIds.forEach((tileId, idx) => {
      ids.push(tileId);
      tileUpdates.set(tileId, {
        pos: localToWorld(rig.mapItem.position, shifts[idx][0], shifts[idx][1], rad),
        visible: visibilities[idx],
      });
    });
  }

  if (ids.length === 0) return;

  await OBR.scene.local.updateItems(ids, (items) => {
    for (const item of items) {
      const upd = tileUpdates.get(item.id);
      if (!upd) continue;
      item.position = upd.pos;
      item.visible = upd.visible;
    }
  });
}

function hasRunningRigs() {
  for (const rig of rigs.values()) {
    if (rig.config.enabled && !rig.config.paused && Number(rig.config.speed) !== 0) {
      return true;
    }
  }
  return false;
}

function updateLoopState() {
  if (hasRunningRigs()) {
    startLoop();
  } else {
    stopLoop();
  }
}

async function tick() {
  if (!loopRunning || frameUpdating || syncInProgress) return;

  const running = [];
  for (const rig of rigs.values()) {
    if (rig.config.enabled && !rig.config.paused && Number(rig.config.speed) !== 0) {
      running.push(rig);
    }
  }
  if (running.length === 0) {
    stopLoop();
    return;
  }

  frameUpdating = true;
  try {
    await updateRigPositions(running, Date.now());
  } catch (err) {
    if (!loggedTickError) {
      loggedTickError = true;
      console.error("[Map Scroller v6] tick error:", err);
    }
  } finally {
    frameUpdating = false;
  }
}

function setupContextMenu() {
  try {
    OBR.contextMenu.create({
      id: `${ID}/menu-settings`,
      icons: [
        {
          icon: `${BASE_PATH}/icon.svg`,
          label: "Прокрутка карты",
          filter: {
            every: [
              { key: "layer", value: "MAP" },
              { key: "type", value: "IMAGE" },
            ],
            max: 1,
            roles: ["GM"],
          },
        },
      ],
      onClick(context, elementId) {
        const target = context.items[0];
        if (!target) return;
        OBR.popover.open({
          id: POPOVER_ID,
          url: `${BASE_PATH}/popover.html?v=5&itemId=${encodeURIComponent(target.id)}`,
          width: 290,
          height: 430,
          anchorElementId: elementId,
          anchorOrigin: { horizontal: "CENTER", vertical: "BOTTOM" },
          transformOrigin: { horizontal: "CENTER", vertical: "TOP" },
        });
      },
    });

    OBR.contextMenu.create({
      id: `${ID}/menu-toggle-pause`,
      icons: [
        {
          icon: `${BASE_PATH}/play.svg`,
          label: "Продолжить прокрутку",
          filter: {
            every: [
              { key: "layer", value: "MAP" },
              { key: "type", value: "IMAGE" },
              { key: ["metadata", META_KEY, "enabled"], value: true },
              { key: ["metadata", META_KEY, "paused"], value: true },
            ],
            max: 1,
            roles: ["GM"],
          },
        },
        {
          icon: `${BASE_PATH}/pause.svg`,
          label: "Пауза прокрутки",
          filter: {
            every: [
              { key: "layer", value: "MAP" },
              { key: "type", value: "IMAGE" },
              { key: ["metadata", META_KEY, "enabled"], value: true },
              { key: ["metadata", META_KEY, "paused"], value: false },
            ],
            max: 1,
            roles: ["GM"],
          },
        },
      ],
      async onClick(context) {
        const target = context.items[0];
        if (!target) return;
        const dpi = await OBR.scene.grid.getDpi();
        await OBR.scene.items.updateItems([target.id], (items) => {
          const item = items[0];
          if (!item) return;
          const prev = normalizeConfig(item.metadata?.[META_KEY]);
          item.metadata[META_KEY] = bakeConfigUpdate(
            prev,
            { paused: !prev.paused },
            item,
            dpi
          );
        });
      },
    });
  } catch (err) {
    console.warn("[Map Scroller v6] Context menu skipped:", err);
  }
}

OBR.onReady(async () => {
  console.log("[Map Scroller v6] Background ready");
  const theme = await OBR.theme.getTheme();
  themeBgColor = theme.background?.default || "#1e2231";

  OBR.theme.onChange((newTheme) => {
    themeBgColor = newTheme.background?.default || "#1e2231";
    void syncWithScene();
  });

  setupContextMenu();

  const initScene = async () => {
    await clearAllLocalItems();
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    sceneDpi = await OBR.scene.grid.getDpi();
    await syncWithScene();
  };

  await initScene();

  OBR.scene.onReadyChange(async (ready) => {
    if (ready) {
      await initScene();
    } else {
      await clearAllLocalItems();
    }
  });

  OBR.scene.grid.onChange((grid) => {
    if (grid.dpi && grid.dpi !== sceneDpi) {
      sceneDpi = grid.dpi;
      void syncWithScene();
    }
  });

  OBR.scene.items.onChange((items) => {
    void syncWithScene(items);
  });
});
