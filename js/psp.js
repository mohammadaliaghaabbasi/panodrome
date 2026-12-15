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
  const rooms = legacyDb.rooms.map((room) => {
    const psp = packages.get(room.id) || null;
    if (psp) attached += 1;
    return psp ? { ...room, psp } : room;
  });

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
      unmatchedPackages,
    },
  };
}
