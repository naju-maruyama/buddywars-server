/* Shared visual selection. A #sec suffix is a profile art key, not a game card ID. */
(function () {
  "use strict";

  const SECRET_SUFFIX = "#sec";
  const MAX_KEY_LENGTH = 40;
  const hasImage = (path) => typeof path === "string" && path.trim() !== "";

  function resolve(cards, key) {
    if (typeof key !== "string" || !key || key.length > MAX_KEY_LENGTH) return null;
    const secret = key.endsWith(SECRET_SUFFIX);
    const id = secret ? key.slice(0, -SECRET_SUFFIX.length) : key;
    const card = cards.get(id);
    if (!card) return null;
    const image = secret ? card.secretImage : card.image;
    if (!hasImage(image)) return null;
    return {
      card, key, image, secret,
      label: card.name + (secret ? "（SEC）" : "")
    };
  }

  function choices(cards, eligible = () => true) {
    const items = [];
    for (const card of cards.values()) {
      if (!eligible(card)) continue;
      for (const key of [card.id, card.id + SECRET_SUFFIX]) {
        const art = resolve(cards, key);
        if (art) items.push(art);
      }
    }
    return items;
  }

  window.BuddyCardArt = Object.freeze({resolve, choices});
})();
