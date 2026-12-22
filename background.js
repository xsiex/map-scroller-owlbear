import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3";
import {
  ID,
  META_KEY,
  OLD_LOCAL_TAG,
  POPOVER_ID,
  normalizeConfig,
  syncMapEffect,
} from "./shared.js?v=3";

const BASE_PATH = window.location.pathname.replace(/\/[^/]*$/, "");

async function cleanupOldLocals() {
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const locals = await OBR.scene.local.getItems((item) =>
      Boolean(item.metadata?.[OLD_LOCAL_TAG])
    );
    if (locals.length > 0) {
      await OBR.scene.local.deleteItems(locals.map((i) => i.id));
    }
  } catch {
    // Сцена еще не загружена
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
        url: `${BASE_PATH}/popover.html?v=3&itemId=${encodeURIComponent(target.id)}`,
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

      const dpi = await OBR.scene.grid.getDpi();
      let nextConfig = null;

      await OBR.scene.items.updateItems([target.id], (items) => {
        const item = items[0];
        if (!item) return;
        const prev = normalizeConfig(item.metadata?.[META_KEY]);
        nextConfig = { ...prev, paused: !prev.paused };
        item.metadata[META_KEY] = nextConfig;
      });

      const [updatedMap] = await OBR.scene.items.getItems([target.id]);
      if (updatedMap && nextConfig) {
        await syncMapEffect(updatedMap, nextConfig, dpi);
      }
    },
  });
}

OBR.onReady(async () => {
  setupContextMenu();
  await cleanupOldLocals();
  OBR.scene.onReadyChange((ready) => {
    if (ready) void cleanupOldLocals();
  });
});
