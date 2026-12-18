"use strict";

// デッキのワールド適合判定を共通化する。
// ジェネリックは全ワールド、複数ワールドは「/」区切りの完全一致で判定。
function cardWorlds(card) {
  if (typeof card?.world !== "string") return [];
  return card.world.normalize("NFKC").split("/").map((world) => world.trim()).filter(Boolean);
}

function isCardAllowedForWorld(card, deckWorld) {
  if (typeof deckWorld !== "string" || !deckWorld.trim()) return false;
  const world = deckWorld.normalize("NFKC").trim();
  // デッキは単一ワールド。部分一致や空のワールドを許可しない。
  if (world.includes("/")) return false;
  const allowed = cardWorlds(card);
  return allowed.includes("ジェネリック") || allowed.includes(world);
}

