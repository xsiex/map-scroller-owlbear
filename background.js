import OBR, { buildEffect, isImage } from "https://esm.sh/@owlbear-rodeo/sdk@3";
import {
  ID,
  META_KEY,
  EFFECT_TAG,
  OLD_LOCAL_TAG,
  POPOVER_ID,
  normalizeConfig,
  buildScrollSksl,
} from "./shared.js?v=4";

const BASE_PATH = window.location.pathname.replace(/\/[^/]*$/, "");

/** @type {Map<string, { effectId: string, signature: string }>} */
const activeEffects = new Map();

let sceneDpi = 150;
let syncInProgress = false;
let syncPending = false;

function getEffectSignature(mapItem, config) {
  return [
    mapItem.image?.width,
    mapItem.image?.height,
    mapItem.grid?.dpi,
    mapItem.scale?.x,
    mapItem.scale?.y,
    mapItem.rotation,
    mapItem.layer,
    mapItem.visible,
    config.enabled,
    config.paused,
    config.speed,
    config.angle,
    sceneDpi,
  ].join("|");
}

async function clearAllLocalEffects() {
  activeEffects.clear();
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const locals = await OBR.scene.local.getItems(
      (item) =>
        Boolean(item.metadata?.[EFFECT_TAG]) ||
        Boolean(item.metadata?.[OLD_LOCAL_TAG])
    );
    if (locals.length > 0) {
      await OBR.scene.local.deleteItems(locals.map((i) => i.id));
    }
  } catch (err) {
    console.error("[Map Scroller] clear error:", err);
  }
}

async function syncLocalEffects(itemsOverride = null) {
  if (syncInProgress) {
    syncPending = true;
    return;
  }
  syncInProgress = true;

  try {
    const ready = await OBR.scene.isReady();
    if (!ready) {
      activeEffects.clear();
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
    const updates = new Map();

    // Удаляем шейдеры у отключенных или удаленных карт
    for (const [mapId, entry] of activeEffects.entries()) {
      if (!activeMaps.has(mapId)) {
        idsToDelete.push(entry.effectId);
        activeEffects.delete(mapId);
      }
    }

    // Создаем или обновляем локальные шейдеры
    for (const [mapId, { item, config }] of activeMaps.entries()) {
      const signature = getEffectSignature(item, config);
      const existing = activeEffects.get(mapId);

      if (existing && existing.signature === signature) {
        continue;
      }

      const sksl = buildScrollSksl(config, item, sceneDpi);

      if (existing) {
        updates.set(existing.effectId, {
          sksl,
          layer: item.layer || "MAP",
          visible: Boolean(item.visible),
        });
        existing.signature = signature;
      } else {
        const effect = buildEffect()
          .name("Map Scroll Effect")
          .effectType("ATTACHMENT")
          .sksl(sksl)
          .attachedTo(item.id)
          .layer(item.layer || "MAP")
          .locked(true)
          .disableHit(true)
          .visible(Boolean(item.visible))
          .metadata({ [EFFECT_TAG]: item.id })
          .build();

        itemsToAdd.push(effect);
        activeEffects.set(mapId, { effectId: effect.id, signature });
      }
    }

    if (idsToDelete.length > 0) {
      await OBR.scene.local.deleteItems(idsToDelete);
    }
    if (itemsToAdd.length > 0) {
      await OBR.scene.local.addItems(itemsToAdd);
    }
    if (updates.size > 0) {
      await OBR.scene.local.updateItems([...updates.keys()], (localItems) => {
        for (const eff of localItems) {
          const patch = updates.get(eff.id);
          if (!patch) continue;
          eff.sksl = patch.sksl;
          eff.layer = patch.layer;
          eff.visible = patch.visible;
        }
      });
    }
  } catch (err) {
    console.error("[Map Scroller] sync error:", err);
  } finally {
    syncInProgress = false;
    if (syncPending) {
      syncPending = false;
      void syncLocalEffects();
    }
  }
}

function setupContextMenu() {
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
        url: `${BASE_PATH}/popover.html?v=4&itemId=${encodeURIComponent(target.id)}`,
        width: 290,
        height: 340,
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
      await OBR.scene.items.updateItems([target.id], (items) => {
        const item = items[0];
        if (!item) return;
        const prev = normalizeConfig(item.metadata?.[META_KEY]);
        item.metadata[META_KEY] = { ...prev, paused: !prev.paused };
      });
    },
  });
}

OBR.onReady(async () => {
  setupContextMenu();

  const initScene = async () => {
    await clearAllLocalEffects();
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    sceneDpi = await OBR.scene.grid.getDpi();
    await syncLocalEffects();
  };

  await initScene();

  OBR.scene.onReadyChange(async (ready) => {
    if (ready) {
      await initScene();
    } else {
      await clearAllLocalEffects();
    }
  });

  OBR.scene.grid.onChange((grid) => {
    if (grid.dpi && grid.dpi !== sceneDpi) {
      sceneDpi = grid.dpi;
      void syncLocalEffects();
    }
  });

  OBR.scene.items.onChange((items) => {
    void syncLocalEffects(items);
  });
});
