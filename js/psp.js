/**
 * Panodrome Spatial Package sidecar loader.
 * Attaches PSP metadata to the existing runtime room objects without replacing
 * legacy render, geometry, collision, or navigation fields.
 */
export async function loadPspCollection(legacyDb, fetchJson) {
  if (!legacyDb || !Array.isArray(legacyDb.rooms)) {
    throw new TypeError("PSP loader requires a legacy rooms database");
  }
  const collection = await fetchJson("data/psp/rooms.json?v=20261214_1", 6500);
  if (collection?.schema !== "psp-collection/1.0.0" ||
      collection?.contract !== "psp/1.0.0" ||
      !Array.isArray(collection.rooms)) {
    throw new Error("Unsupported or malformed PSP collection");
  }
  if (Number(collection.room_count) !== collection.rooms.length) {
    throw new Error("PSP collection room_count does not match its contents");
  }

  const packages = new Map();
  for (const pkg of collection.rooms) {
    if (!pkg || pkg.schema !== "psp/1.0.0" ||
        typeof pkg.room_id !== "string" ||
        !pkg.visual || !Array.isArray(pkg.visual.assets) ||
        !pkg.provenance || !pkg.geometry || !pkg.navigation) {
      throw new Error("Invalid PSP room package");
    }
    if (packages.has(pkg.room_id)) {
      throw new Error("Duplicate PSP room_id: " + pkg.room_id);
    }
    if (pkg.navigation.mode === "free-walk" &&
        (pkg.geometry.status !== "validated" || pkg.navigation.collision_enabled !== true)) {
      throw new Error("Unsafe Free Walk package rejected: " + pkg.room_id);
    }
    packages.set(pkg.room_id, pkg);
  }

  let attached = 0;
  let navigationGridsLoaded = 0;
  const rooms = await Promise.all(legacyDb.rooms.map(async (room) => {
    const psp = packages.get(room.id) || null;
    if (!psp) return room;
    attached += 1;
    const nextRoom = { ...room, psp };
    const navigationAsset = psp.navigation.assets.find((asset) =>
      asset.kind === "navigation" && asset.media_type === "application/json"
    );
    if (psp.navigation.mode === "free-walk" && navigationAsset) {
      if (psp.geometry.status !== "validated" || psp.navigation.collision_enabled !== true) {
        throw new Error("Unsafe navigation grid package rejected: " + room.id);
      }
      const navigation = await fetchJson(navigationAsset.path, 6500);
      const grid = navigation?.grid;
      const validGrid = navigation?.schema === "panodrome.metric_navigation_grid/0.1" &&
        navigation?.certification?.walkability_certified === true &&
        Array.isArray(grid?.origin_xz_m) && grid.origin_xz_m.length === 2 &&
        grid.origin_xz_m.every(Number.isFinite) &&
        Number.isFinite(grid.cell_size_m) && grid.cell_size_m > 0 &&
        Number.isInteger(grid.width_cells) && grid.width_cells > 0 &&
        Number.isInteger(grid.height_cells) && grid.height_cells > 0 &&
        Array.isArray(grid.walkable_cell_indices) && grid.walkable_cell_indices.length > 0 &&
        grid.walkable_cell_indices.every((index) =>
          Number.isInteger(index) && index >= 0 && index < grid.width_cells * grid.height_cells
        );
      if (!validGrid) {
        throw new Error("Uncertified or malformed navigation grid rejected: " + room.id);
      }
      nextRoom.walk = { ...(room.walk || {}), grid };
      navigationGridsLoaded += 1;
    }
    return nextRoom;
  }));

  const unmatchedPackages = [...packages.keys()].filter(
    (roomId) => !legacyDb.rooms.some((room) => room.id === roomId)
  );
  return {
    db: { ...legacyDb, rooms },
    status: {
      schema: collection.contract,
      loaded: true,
      attached,
      legacyRoomCount: legacyDb.rooms.length,
      packageCount: collection.rooms.length,
      navigationGridsLoaded,
      unmatchedPackages,
    },
  };
}
