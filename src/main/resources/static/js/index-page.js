// 同じデッキ編成ロジックを対戦準備とマイデッキ管理で共有する。
const deckOnly = new URLSearchParams(location.search).get("mode") === "deck";
if (deckOnly) {
  document.body.classList.add("deck-only");
  document.title = "デッキ編成 | パストカード バディウォーズ";
  document.querySelector(".prep-heading h1").textContent = "デッキ編成";
  document.querySelector(".prep-heading small").textContent = "MY DECK / DECK BUILD";
  document.getElementById("playerSlots").hidden = true;
  document.querySelector(".prep-footer").hidden = true;
  document.getElementById("confirmBuddyButton").hidden = true;
  document.getElementById("decidePresetButton").hidden = true;
  const newDeck = document.getElementById("editDeckButton");
  newDeck.textContent = "新規デッキ作成";
  newDeck.addEventListener("click", () => {
    const deck = getCurrentDeck();
    if (!deck) return;
    selectedDecks[currentPlayer] = buildDeckSelection(deck);
    editDeck();
  });
  document.getElementById("myDecksBtn").textContent = "マイデッキ一覧";
  const back = document.createElement("button");
  back.type = "button"; back.className = "back-btn";
  back.textContent = "ワールド選択に戻る";
  back.addEventListener("click", backToWorldSelection);
  document.getElementById("buddySelection").append(back);
}
let currentPlayer = 1;
let decks = [];
let cards = [];
let currentScreen = "world";
const cardsById = new Map();
const selectedDecks = { 1: null, 2: null };
// 各プレイヤーが「決定」まで済ませたか
const decided = { 1: false, 2: false };
// マイデッキ：null＝使えない（未ログイン／サーバー無し）、配列＝保存済みデッキ一覧
let myDecks = null;
// 「マイデッキから選ぶ」一覧を開いている場所（"プレイヤー:ワールドID"）
let myDeckPanelKey = null;
// 背景ライティング用：ワールドID → テーマ名
const WORLD_THEMES = {
  dragon_deck: "dragon",
  danger_deck: "danger",
  magic_deck: "magic",
};
let hoverDeckId = null;
const DECK_SIZE = 50;
const MAX_COPIES = 4;
const ABILITY_NAMES = {
  soulguard: "ソウルガード",
  penetrate: "貫通",
  doubleattack: "2回攻撃",
  counterattack: "反撃",
  counter: "対抗",
  set: "設置",
  move: "移動",
};

function isNativeCardForWorld(card, deckWorld) {
  const worlds = cardWorlds(card);
  return worlds.length === 1 && worlds[0] !== "ジェネリック" &&
    worlds[0] === deckWorld.normalize("NFKC").trim();
}

// 構築済みデッキ（50枚）の内容を作る。バディは構築済みデッキのバディを初期選択
function buildDeckSelection(deck) {
  const counts = {};
  const secretCounts = {};
  let total = 0;
  deck.cards.forEach(({ id, count, secretCount = 0 }) => {
    const card = cardsById.get(id);
    if (
      !card ||
      !isCardAllowedForWorld(card, deck.world) ||
      !Number.isInteger(count) ||
      count < 1
    )
      return;
    const addCount = Math.min(count, MAX_COPIES, DECK_SIZE - total);
    if (addCount > 0) {
      counts[id] = Math.min((counts[id] || 0) + addCount, MAX_COPIES);
      const addSecretCount = Number.isInteger(secretCount)
        ? Math.min(Math.max(secretCount, 0), addCount)
        : 0;
      if (addSecretCount > 0 && card.secretImage) {
        secretCounts[id] = addSecretCount;
      }
      total = Object.values(counts).reduce(
        (sum, value) => sum + value,
        0,
      );
    }
  });
  // 不足分は従来の単一ワールドのカードを優先し、足りない場合だけ
  // ジェネリック・複数ワールドのカードで補う。既存の構築済みデッキの挙動を維持。
  const availableCards = cards.filter((card) => isCardAllowedForWorld(card, deck.world));
  const fillCards = [
    ...availableCards.filter((card) => isNativeCardForWorld(card, deck.world)),
    ...availableCards.filter((card) => !isNativeCardForWorld(card, deck.world)),
  ];
  for (const card of fillCards) {
    if (total >= DECK_SIZE) break;
    const currentCount = counts[card.id] || 0;
    const addCount = Math.min(
      MAX_COPIES - currentCount,
      DECK_SIZE - total,
    );
    if (addCount > 0) {
      counts[card.id] = currentCount + addCount;
      total += addCount;
    }
  }
  const selection = {
    deckId: deck.id,
    cards: counts,
    secretCards: secretCounts,
    buddyCardId: null,
  };
  if (isEligibleBuddy(selection, deck.buddyCardId)) {
    selection.buddyCardId = deck.buddyCardId;
  }
  return selection;
}

// ワールドを選ぶ（まだ決定ではない。2択パネルが出る）
function selectDeck(deckId) {
  const deck = getDeck(deckId);
  if (!deck) {
    document.getElementById("status").textContent =
      "デッキデータを読み込めませんでした";
    return;
  }
  // 同じワールドを選び直した場合は、編集内容を残す
  if (selectedDecks[currentPlayer]?.deckId !== deckId) {
    selectedDecks[currentPlayer] = buildDeckSelection(deck);
    decided[currentPlayer] = false;
  }
  currentScreen = "world";
  if (deckOnly) myDeckPanelKey = `${currentPlayer}:${deckId}`;
  renderCurrentScreen();
}

function getDeck(deckId) {
  return decks.find((deck) => deck.id === deckId);
}

function getDeckName(deckId) {
  return getDeck(deckId)?.name || deckId;
}

function getCurrentSelection() {
  return selectedDecks[currentPlayer];
}

function getCurrentDeck() {
  return getDeck(getCurrentSelection()?.deckId);
}

function getDeckTotal(selection) {
  return Object.values(selection?.cards || {}).reduce(
    (sum, count) => sum + count,
    0,
  );
}

// UIと保存・対戦開始の判定を揃える（バディ選択は別途チェック）。
function hasLegalDeckCards(selection) {
  const deck = getDeck(selection?.deckId);
  if (!selection || !deck || getDeckTotal(selection) !== DECK_SIZE) return false;
  return Object.entries(selection.cards || {}).every(([id, count]) =>
    Number.isInteger(count) && count > 0 && count <= MAX_COPIES &&
    isCardAllowedForWorld(cardsById.get(id), deck.world)
  );
}

function createVersionQuantityRow(
  card,
  label,
  versionCount,
  totalCount,
  isSecret,
) {
  const row = document.createElement("div");
  row.className = "deck-card-version-row";
  const versionLabel = document.createElement("span");
  versionLabel.textContent = `${label} ${versionCount}`;

  const decrease = document.createElement("button");
  decrease.type = "button";
  decrease.className = "quantity-button";
  decrease.textContent = "−";
  decrease.disabled = versionCount === 0;
  decrease.setAttribute(
    "aria-label",
    `${card.name}の${label}を1枚減らす`,
  );
  decrease.addEventListener("click", () =>
    changeDeckCount(card.id, -1, isSecret),
  );

  const increase = document.createElement("button");
  increase.type = "button";
  increase.className = "quantity-button";
  increase.textContent = "+";
  increase.disabled =
    totalCount >= MAX_COPIES ||
    getDeckTotal(getCurrentSelection()) >= DECK_SIZE;
  increase.setAttribute(
    "aria-label",
    `${card.name}の${label}を1枚増やす`,
  );
  increase.addEventListener("click", () =>
    changeDeckCount(card.id, 1, isSecret),
  );

  row.append(versionLabel, decrease, increase);
  return row;
}

const raceFilter = document.getElementById("raceFilter");
const monsterRaces = card => card.type === "モンスター" && Array.isArray(card.race) ? card.race : [];
function raceLabel(card) {
  const label = document.createElement("small");
  label.className = "monster-race";
  label.textContent = "種族　" + (monsterRaces(card).join(" ／ ") || "なし");
  return label;
}
function filterRaces() {
  let count = 0;
  for (const tile of document.getElementById("deckCardList").children) {
    const card = cardsById.get(tile.dataset.cardId);
    tile.hidden = !!raceFilter.value && !monsterRaces(card).includes(raceFilter.value);
    if (!tile.hidden) count++;
  }
  document.getElementById("raceCount").textContent = count + "種類";
}
raceFilter.addEventListener("change", () => {
  filterRaces();
  document.getElementById("deckCardList").scrollTop = 0;
});

function renderDeckCards() {
  const selection = getCurrentSelection();
  const deck = getCurrentDeck();
  const list = document.getElementById("deckCardList");
  list.replaceChildren();
  if (!selection || !deck) return;

  const available = cards.filter(card => isCardAllowedForWorld(card, deck.world));
  const context = currentPlayer + "/" + deck.id;
  if (raceFilter.dataset.context !== context) {
    raceFilter.dataset.context = context;
    const races = [...new Set(available.flatMap(monsterRaces))].sort((a,b) => a.localeCompare(b,"ja"));
    raceFilter.replaceChildren(new Option("すべてのカード",""), ...races.map(r => new Option(r,r)));
  }
  available.forEach((card) => {
      const count = selection.cards[card.id] || 0;
      const secretCount = selection.secretCards?.[card.id] || 0;
      const tile = document.createElement("article");
      tile.className = "deck-builder-card";

      const imageFrame = document.createElement("div");
      imageFrame.className = "deck-builder-image-frame";
      if (card.image) {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        image.src = card.image;
        image.addEventListener(
          "error",
          () => {
            image.remove();
            imageFrame.textContent = card.name;
            imageFrame.classList.add("image-unavailable");
          },
          { once: true },
        );
        imageFrame.appendChild(image);
      } else {
        imageFrame.textContent = card.name;
        imageFrame.classList.add("image-unavailable");
      }

      // 画像をクリック（またはキーボード操作）でカード詳細を開く
      const detailTrigger = document.createElement("button");
      detailTrigger.type = "button";
      detailTrigger.className = "card-detail-trigger";
      detailTrigger.setAttribute(
        "aria-label",
        `${card.name}の詳細を表示`,
      );
      detailTrigger.setAttribute("aria-haspopup", "dialog");
      detailTrigger.addEventListener("click", () =>
        openCardDetail(card.id),
      );
      detailTrigger.appendChild(imageFrame);

      const name = document.createElement("strong");
      name.className = "deck-builder-card-name";
      name.textContent = card.name;
      const type = document.createElement("small");
      type.textContent = `${card.type} / ${card.world}`;

      const quantity = document.createElement("div");
      quantity.className = "deck-card-quantity";
      if (card.secretImage) {
        quantity.classList.add("deck-card-variant-quantity");
        const totalLabel = document.createElement("strong");
        totalLabel.className = "deck-card-total-count";
        totalLabel.textContent = `合計 ${count} / ${MAX_COPIES}`;
        quantity.append(
          totalLabel,
          createVersionQuantityRow(
            card,
            "通常",
            count - secretCount,
            count,
            false,
          ),
          createVersionQuantityRow(
            card,
            "シークレット",
            secretCount,
            count,
            true,
          ),
        );
      } else {
        const decrease = document.createElement("button");
        decrease.type = "button";
        decrease.className = "quantity-button";
        decrease.textContent = "−";
        decrease.setAttribute("aria-label", `${card.name}を1枚減らす`);
        decrease.disabled = count === 0;
        decrease.addEventListener("click", () =>
          changeDeckCount(card.id, -1),
        );
        const countLabel = document.createElement("span");
        countLabel.textContent = `${count} / ${MAX_COPIES}`;
        const increase = document.createElement("button");
        increase.type = "button";
        increase.className = "quantity-button";
        increase.textContent = "+";
        increase.setAttribute("aria-label", `${card.name}を1枚増やす`);
        increase.disabled =
          count >= MAX_COPIES || getDeckTotal(selection) >= DECK_SIZE;
        increase.addEventListener("click", () =>
          changeDeckCount(card.id, 1),
        );
        quantity.append(decrease, countLabel, increase);
      }
      tile.dataset.cardId = card.id;
      tile.append(detailTrigger, name, type);
      if (card.type === "モンスター") tile.append(raceLabel(card));
      tile.append(quantity);
      list.appendChild(tile);
    });
  filterRaces();
  updateDeckEditor();
}

// ---------- カード詳細モーダル ----------
function createDetailImage(card, isSecret) {
  const src = isSecret ? card.secretImage : card.image;
  const frame = document.createElement("div");
  frame.className = "card-detail-image-frame";
  const showFallback = () => {
    frame.replaceChildren();
    frame.classList.add("image-unavailable");
    frame.textContent = src
      ? `${card.name}（画像を読み込めません）`
      : `${card.name}（画像未登録）`;
  };
  if (src) {
    const image = document.createElement("img");
    image.src = src;
    image.alt = `${card.name}の${isSecret ? "シークレット" : "通常"}カード画像`;
    image.addEventListener("error", showFallback, { once: true });
    frame.appendChild(image);
  } else {
    showFallback();
  }
  return frame;
}

// 詳細モーダルの画像エリアを描画（シークレット版があれば切り替えタブ付き）
function renderCardDetailArt(card, isSecret) {
  const art = document.getElementById("cardDetailArt");
  art.replaceChildren();
  if (card.secretImage) {
    const tabs = document.createElement("div");
    tabs.className = "card-detail-versions";
    [
      ["通常", false],
      ["シークレット", true],
    ].forEach(([label, secret]) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "card-detail-version";
      tab.textContent = label;
      tab.setAttribute("aria-pressed", String(secret === isSecret));
      tab.addEventListener("click", () =>
        renderCardDetailArt(card, secret),
      );
      tabs.appendChild(tab);
    });
    art.appendChild(tabs);
  }
  art.appendChild(createDetailImage(card, isSecret));
}

function openCardDetail(cardId) {
  const card = cardsById.get(cardId);
  const dialog = document.getElementById("cardDetail");
  if (!card || !dialog) return;
  const show = (value) => value ?? "—";

  document.getElementById("cardDetailId").textContent = card.id;
  document.getElementById("cardDetailName").textContent = card.name;
  document.getElementById("cardDetailOriginal").textContent =
    card.originalName && card.originalName !== card.name
      ? `元カード名：${card.originalName}`
      : "";
  renderCardDetailArt(card, false);

  const badges = document.getElementById("cardDetailBadges");
  badges.replaceChildren(
    ...[card.type, card.world, ...monsterRaces(card).map(r => "種族　" + r)].map((text) => {
      const badge = document.createElement("span");
      badge.className = "card-detail-badge";
      badge.textContent = text;
      return badge;
    }),
  );

  const stats = document.getElementById("cardDetailStats");
  const rows = [
    ["サイズ", show(card.size)],
    ["攻撃力", show(card.power)],
    ["防御力", show(card.defense)],
    ["打撃力", show(card.critical)],
    ["ゲージコスト", card.cost?.gauge ?? 0],
    ["ライフコスト", card.cost?.life ?? 0],
  ];
  stats.replaceChildren();
  rows.forEach(([label, value]) => {
    const cell = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    cell.append(term, description);
    stats.appendChild(cell);
  });

  document.getElementById("cardDetailAbilities").textContent =
    (card.attribute || [])
      .map((key) => ABILITY_NAMES[key] || key)
      .join("・") || "能力なし";
  document.getElementById("cardDetailEffect").textContent =
    card.effect || "効果テキストなし";

  const selection = getCurrentSelection();
  const count = selection?.cards[card.id] || 0;
  const secretCount = selection?.secretCards?.[card.id] || 0;
  document.getElementById("cardDetailCount").textContent =
    `現在のデッキ枚数：${count} / ${MAX_COPIES}` +
    (card.secretImage
      ? `（通常 ${count - secretCount} / シークレット ${secretCount}）`
      : "");

  if (!dialog.open) dialog.showModal();
}

function setupCardDetailDialog() {
  const dialog = document.getElementById("cardDetail");
  document
    .getElementById("cardDetailClose")
    .addEventListener("click", () => dialog.close());
  // 背景（枠の外）クリックで閉じる
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function changeDeckCount(cardId, change, isSecret = false) {
  const selection = getCurrentSelection();
  const card = cardsById.get(cardId);
  if (!selection || !isCardAllowedForWorld(card, getCurrentDeck()?.world))
    return;
  const currentCount = selection.cards[cardId] || 0;
  const currentSecretCount = selection.secretCards?.[cardId] || 0;
  const currentVersionCount = isSecret
    ? currentSecretCount
    : currentCount - currentSecretCount;
  const nextVersionCount = currentVersionCount + change;
  const nextCount = currentCount + change;
  if (isSecret && !card.secretImage) return;
  if (nextVersionCount < 0) return;
  if (nextCount < 0 || nextCount > MAX_COPIES) return;
  if (change > 0 && getDeckTotal(selection) >= DECK_SIZE) return;
  selection.secretCards = selection.secretCards || {};
  if (nextCount === 0) {
    delete selection.cards[cardId];
    delete selection.secretCards[cardId];
    if (selection.buddyCardId === cardId) selection.buddyCardId = null;
  } else {
    selection.cards[cardId] = nextCount;
    if (isSecret) {
      if (nextVersionCount === 0) {
        delete selection.secretCards[cardId];
      } else {
        selection.secretCards[cardId] = nextVersionCount;
      }
    }
  }
  renderDeckCards();
}

function updateDeckEditor() {
  const selection = getCurrentSelection();
  const deck = getCurrentDeck();
  const total = getDeckTotal(selection);
  const remaining = DECK_SIZE - total;
  document.getElementById("deckCount").textContent = total;
  document.getElementById("deckBuilderStatus").textContent =
    remaining === 0 ? "デッキ完成" : `あと ${remaining} 枚選んでください`;
  document.getElementById("confirmDeckButton").disabled =
    !hasLegalDeckCards(selection);
  document.getElementById("deckBuilderHeading").textContent =
    `${deckOnly ? "" : `プレイヤー${currentPlayer}：`}${deck?.name || ""} デッキ編集`;
  document.getElementById("deckBuilderInstruction").textContent =
    `${deck?.world || ""}に対応するカード（ジェネリック・複数ワールド含む）から50枚選択してください。同じカードはイラスト違いを含めて${MAX_COPIES}枚までです。`;
}

function confirmDeck() {
  const selection = getCurrentSelection();
  if (!hasLegalDeckCards(selection)) return;
  if (
    selection.buddyCardId &&
    !isEligibleBuddy(selection, selection.buddyCardId)
  ) {
    selection.buddyCardId = null;
  }
  currentScreen = "buddy";
  renderCurrentScreen();
}

function isEligibleBuddy(selection, cardId) {
  const card = cardsById.get(cardId);
  const deck = getDeck(selection.deckId);
  return Boolean(
    card &&
    deck &&
    card.type === "モンスター" &&
    isCardAllowedForWorld(card, deck.world) &&
    (selection.cards[cardId] || 0) > 0,
  );
}

function renderBuddyOptions() {
  const selection = getCurrentSelection();
  const deck = getCurrentDeck();
  const list = document.getElementById("buddyCardList");
  list.replaceChildren();
  if (!selection || !deck) return;
  document.getElementById("buddyHeading").textContent =
    `${deckOnly ? "" : `プレイヤー${currentPlayer}：`}デッキ内モンスターからバディを選択`;

  Object.entries(selection.cards)
    .filter(([cardId]) => isEligibleBuddy(selection, cardId))
    .forEach(([cardId]) => {
      const card = cardsById.get(cardId);
      const option = document.createElement("button");
      option.type = "button";
      option.className = "buddy-card-option";
      option.dataset.cardId = card.id;
      option.setAttribute("aria-pressed", "false");
      option.addEventListener("click", () => selectBuddy(card.id));

      const imageFrame = document.createElement("span");
      imageFrame.className = "buddy-card-image-frame";
      if (card.image) {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        image.src = card.image;
        image.addEventListener(
          "error",
          () => {
            image.remove();
            imageFrame.textContent = card.name;
            imageFrame.classList.add("image-unavailable");
          },
          { once: true },
        );
        imageFrame.appendChild(image);
      } else {
        imageFrame.textContent = card.name;
        imageFrame.classList.add("image-unavailable");
      }

      const name = document.createElement("span");
      name.className = "buddy-card-name";
      name.textContent = `${card.name} ×${selection.cards[cardId]}`;
      const stats = document.createElement("small");
      stats.textContent = `サイズ ${card.size || 0} / 攻 ${card.power || 0} / 防 ${card.defense || 0} / 打 ${card.critical || 0}`;
      option.append(imageFrame, name, raceLabel(card), stats);
      list.appendChild(option);
    });

  if (
    selection.buddyCardId &&
    isEligibleBuddy(selection, selection.buddyCardId)
  ) {
    selectBuddy(selection.buddyCardId);
  }
}

function selectBuddy(cardId) {
  const selection = selectedDecks[currentPlayer];
  if (!selection || !isEligibleBuddy(selection, cardId)) return;
  selection.buddyCardId = cardId;
  document.querySelectorAll(".buddy-card-option").forEach((option) => {
    const selected = option.dataset.cardId === cardId;
    option.classList.toggle("selected", selected);
    option.setAttribute("aria-pressed", String(selected));
  });
  updateButtons();
}

function hasCompleteSelection(player) {
  const selection = selectedDecks[player];
  return Boolean(
    hasLegalDeckCards(selection) &&
    isEligibleBuddy(selection, selection.buddyCardId),
  );
}

function updateButtons() {
  const bothReady = hasCompleteSelection(1) && hasCompleteSelection(2);
  document.getElementById("startBtn").disabled =
    !(bothReady && decided[1] && decided[2] && currentScreen === "ready");
  document.getElementById("readyHint").textContent = currentScreen === "ready" && bothReady && decided[1] && decided[2]
    ? "世界樹の転移門から対戦へ" : "両プレイヤーの準備が完了すると対戦を開始できます";
  document.getElementById("confirmBuddyButton").disabled =
    !hasCompleteSelection(currentPlayer);
  updateMyDecksUi();
}

// ---------- 決定まわり ----------
// 現在のプレイヤーを「決定」し、次のプレイヤー or 対戦準備へ進む
function finishCurrentPlayer() {
  if (deckOnly) return;
  hoverDeckId = null;
  decided[currentPlayer] = true;
  if (decided[1] && decided[2]) {
    currentScreen = "ready";
  } else {
    currentPlayer = decided[1] ? 2 : 1;
    currentScreen = "world";
  }
  window.scrollTo({ top: 0 });
  renderCurrentScreen();
}

// 構築済みデッキ＋構築済みのバディでそのまま決定
function decidePreset() {
  const deck = getCurrentDeck();
  if (!deck) return;
  const selection = buildDeckSelection(deck);
  if (!selection.buddyCardId) {
    // 構築済みのバディが使えない場合は、デッキ内の最初のモンスターにする
    selection.buddyCardId =
      Object.keys(selection.cards).find((cardId) =>
        isEligibleBuddy(selection, cardId),
      ) || null;
  }
  selectedDecks[currentPlayer] = selection;
  if (!hasCompleteSelection(currentPlayer)) {
    document.getElementById("status").textContent =
      "構築済みデッキを作れませんでした。デッキを編集してください";
    return;
  }
  finishCurrentPlayer();
}

// デッキ構築画面へ
function editDeck() {
  if (!getCurrentSelection()) return;
  decided[currentPlayer] = false;
  currentScreen = "deck";
  window.scrollTo({ top: 0 });
  renderCurrentScreen();
}

// 決定済みのデッキを変えずに戻る
function keepCurrentDeck() {
  if (!hasCompleteSelection(currentPlayer)) return;
  finishCurrentPlayer();
}

// 編集したデッキ＋選んだバディで決定
function confirmBuddy() {
  if (!hasCompleteSelection(currentPlayer)) return;
  finishCurrentPlayer();
}

// プレイヤー枠のクリックで、そのプレイヤーを選び直す
function selectPlayerSlot(player) {
  hoverDeckId = null;
  currentPlayer = player;
  currentScreen = "world";
  renderCurrentScreen();
}

// ---------- 表示の更新 ----------
function updateTheme() {
  const deckId = hoverDeckId || getCurrentSelection()?.deckId;
  const theme = WORLD_THEMES[deckId];
  if (theme) {
    document.body.dataset.world = theme;
  } else {
    delete document.body.dataset.world;
  }
}

function updatePlayerSlots() {
  [1, 2].forEach((player) => {
    const slot = document.getElementById(`playerSlot${player}`);
    const selection = selectedDecks[player];
    const buddy = selection && cardsById.get(selection.buddyCardId);
    let deckText = "未選択";
    let buddyText = "—";
    if (selection) {
      deckText = getDeckName(selection.deckId);
      if (selection.savedDeckName) deckText += `「${selection.savedDeckName}」`;
      buddyText = buddy ? `バディ：${buddy.name}` : "バディ未選択";
      if (!decided[player]) deckText += "（未決定）";
    }
    slot.querySelector(".slot-deck").textContent = deckText;
    slot.querySelector(".slot-buddy").textContent = buddyText;
    slot.classList.toggle("active", player === currentPlayer && currentScreen !== "ready");
    slot.querySelector(".slot-state").textContent = decided[player] ? "READY / 決定済み" : player === currentPlayer ? "選択中" : "待機中";
    const art = slot.querySelector(".slot-art");
    const imagePath = buddy && selection.secretCards?.[buddy.id] > 0 && buddy.secretImage
      ? buddy.secretImage
      : buddy?.image;
    if (art.dataset.src !== (imagePath || "")) {
      art.dataset.src = imagePath || "";
      art.replaceChildren();
      const placeholder = document.createElement("span");
      placeholder.textContent = "?";
      if (imagePath) {
        const image = document.createElement("img");
        image.src = imagePath;
        image.alt = "";
        image.addEventListener("error", () => art.replaceChildren(placeholder), {once: true});
        art.append(image);
      } else art.append(placeholder);
    }
    slot.classList.toggle("decided", decided[player]);
    slot.setAttribute(
      "aria-label",
      `プレイヤー${player}：${deckText}。クリックで選び直す`,
    );
  });
}

function updateWorldAction() {
  const panel = document.getElementById("worldAction");
  const selection = getCurrentSelection();
  const deck = getCurrentDeck();
  panel.hidden = !(currentScreen === "world" && selection && deck);
  if (panel.hidden) return;
  const presetBuddy = cardsById.get(deck.buddyCardId);
  document.getElementById("worldActionTitle").textContent =
    `${deckOnly ? "" : `プレイヤー${currentPlayer}：`}${deck.name}`;
  document.getElementById("worldActionDesc").textContent =
    deck.description || "";
  document.getElementById("worldActionBuddy").textContent = presetBuddy
    ? `構築済みのバディ：${presetBuddy.name}`
    : "";
  document.getElementById("keepBtn").hidden = !decided[currentPlayer];
}

function renderCurrentScreen() {
  document.body.dataset.screen = currentScreen;
  if (currentScreen !== "world") hoverDeckId = null;
  const worldSelection = currentScreen === "world";
  const deckBuilder = currentScreen === "deck";
  const ready = currentScreen === "ready";
  document.getElementById("deckContainer").hidden = !worldSelection;
  document.getElementById("deckBuilder").hidden = !deckBuilder;
  document.getElementById("buddySelection").hidden =
    currentScreen !== "buddy";
  document.getElementById("readyPanel").hidden = !ready;
  document.getElementById("instruction").hidden = !worldSelection;
  document.getElementById("playerTitle").hidden = ready;
  document.getElementById("playerTitle").textContent =
    deckOnly ? "ワールドを選んでデッキを編成" : `プレイヤー${currentPlayer}のデッキ選択`;
  document.querySelectorAll(".deck-card").forEach((element) => {
    const selected = selectedDecks[currentPlayer]?.deckId === element.dataset.deckId;
    element.classList.toggle("selected", selected);
    element.setAttribute("aria-pressed", String(selected));
  });
  if (deckBuilder) renderDeckCards();
  if (currentScreen === "buddy") renderBuddyOptions();
  updateWorldAction();
  updatePlayerSlots();
  updateButtons();
  updateTheme();
}

function backToWorldSelection() {
  if (deckOnly && getCurrentSelection()) myDeckPanelKey = `${currentPlayer}:${getCurrentSelection().deckId}`;
  currentScreen = "world";
  renderCurrentScreen();
}

function backToDeckBuilder() {
  currentScreen = "deck";
  renderCurrentScreen();
}

function startBattle() {
  if (deckOnly) return;
  if (!hasCompleteSelection(1) || !hasCompleteSelection(2) || !decided[1] || !decided[2] || currentScreen !== "ready") {
    alert("2人ともデッキとバディを選択してください");
    return;
  }
  const mode = document.getElementById("counterMode").value;
  localStorage.setItem("bwCounterMode", mode === "always" ? "always" : "auto");
  localStorage.setItem("bwLocalDebug", document.getElementById("localDebug").checked ? "1" : "0");
  [1, 2].forEach((player) => {
    const selection = selectedDecks[player];
    const deck = getDeck(selection.deckId);
    localStorage.setItem(`player${player}Deck`, selection.deckId);
    localStorage.setItem(
      `player${player}BuddyCardId`,
      selection.buddyCardId,
    );
    localStorage.setItem(
      `player${player}DeckCards`,
      JSON.stringify({
        world: deck.world,
        cards: Object.entries(selection.cards).map(([id, count]) => ({
          id,
          count,
          secretCount: selection.secretCards?.[id] || 0,
        })),
      }),
    );
  });
  if (document.body.classList.contains("entering-battle")) return;
  document.body.classList.add("entering-battle");
  document.getElementById("startBtn").disabled = true;
  const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 520;
  window.setTimeout(() => { window.location.href = "battle.html"; }, delay);
}

// ---------- マイデッキ（アカウントに保存したデッキ） ----------
async function myDeckApi(method, path, body) {
  const options = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await BuddyApi.fetch(path, options);
  if (!response.ok) {
    let message = "サーバーとの通信に失敗しました";
    try {
      const json = await response.json();
      if (json && json.message) message = json.message;
    } catch (error) {
      /* JSONではない応答 */
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

// ログイン中ならマイデッキを読み込む。Live Server など、サーバーが無い環境では何もしない
async function loadMyDecks() {
  try {
    const me = await BuddyAuth.requireLogin();
    if (!me) {
      myDecks = null;
      if (deckOnly) document.getElementById("status").textContent = "デッキを保存するにはSpring Bootからログインしてください。";
      return;
    }
    myDecks = await myDeckApi("GET", "/api/decks");
  } catch (error) {
    console.warn("マイデッキを読み込めませんでした", error);
    if (deckOnly) document.getElementById("status").textContent = error.message;
    myDecks = null;
  }
  updateMyDecksUi();
}

function findMyDeck(savedId) {
  return Array.isArray(myDecks)
    ? myDecks.find((deck) => deck.id === savedId)
    : undefined;
}

// 保存データから、画面で使う selection を作る（今のカードデータに無いカードは取り除く）
function selectionFromSavedDeck(saved) {
  const deck = getDeck(saved.deckId);
  if (!deck) return null;
  const counts = {};
  const secretCounts = {};
  (saved.cards || []).forEach(({ id, count, secretCount }) => {
    const card = cardsById.get(id);
    if (!isCardAllowedForWorld(card, deck.world)) return;
    const n = Math.min(Math.max(Number(count) || 0, 0), MAX_COPIES);
    if (n < 1) return;
    counts[id] = n;
    const s = Math.min(Math.max(Number(secretCount) || 0, 0), n);
    if (s > 0 && card.secretImage) secretCounts[id] = s;
  });
  const selection = {
    deckId: deck.id,
    cards: counts,
    secretCards: secretCounts,
    buddyCardId: null,
    savedDeckId: saved.id,
    savedDeckName: saved.name,
  };
  if (isEligibleBuddy(selection, saved.buddyCardId)) {
    selection.buddyCardId = saved.buddyCardId;
  }
  return selection;
}

// 「マイデッキから選ぶ」を開閉する
function toggleMyDecks() {
  const selection = getCurrentSelection();
  if (!selection) return;
  const key = `${currentPlayer}:${selection.deckId}`;
  myDeckPanelKey = myDeckPanelKey === key ? null : key;
  updateMyDecksUi();
}

// 保存したデッキをそのまま使って決定
function useMyDeck(savedId) {
  if (deckOnly) { editMyDeck(savedId); return; }
  const saved = findMyDeck(savedId);
  if (!saved) return;
  const selection = selectionFromSavedDeck(saved);
  const status = document.getElementById("status");
  if (!selection) {
    status.textContent = "このデッキのワールドが見つかりませんでした";
    return;
  }
  selectedDecks[currentPlayer] = selection;
  myDeckPanelKey = null;
  if (!hasCompleteSelection(currentPlayer)) {
    // カードデータが変わって50枚に足りないときなどは、編集画面で直してもらう
    status.textContent =
      "このデッキは今のカードデータと合わないため、編集して直してください";
    editDeck();
    return;
  }
  status.textContent = "";
  finishCurrentPlayer();
}

// 保存したデッキを読み込んで、編集画面へ
function editMyDeck(savedId) {
  const saved = findMyDeck(savedId);
  if (!saved) return;
  const selection = selectionFromSavedDeck(saved);
  if (!selection) {
    document.getElementById("status").textContent =
      "このデッキのワールドが見つかりませんでした";
    return;
  }
  selectedDecks[currentPlayer] = selection;
  myDeckPanelKey = null;
  document.getElementById("status").textContent = "";
  editDeck();
}

async function deleteMyDeck(savedId) {
  const saved = findMyDeck(savedId);
  if (!saved) return;
  if (!confirm(`マイデッキ「${saved.name}」を削除しますか？`)) return;
  try {
    await myDeckApi("DELETE", `/api/decks/${savedId}`);
    myDecks = myDecks.filter((deck) => deck.id !== savedId);
    // 使用中のデッキの中身は残し、保存データとの紐づきだけ外す
    [1, 2].forEach((player) => {
      const selection = selectedDecks[player];
      if (selection?.savedDeckId === savedId) {
        delete selection.savedDeckId;
        delete selection.savedDeckName;
      }
    });
    document.getElementById("status").textContent = "";
  } catch (error) {
    document.getElementById("status").textContent = error.message;
  }
  updateMyDecksUi();
  updatePlayerSlots();
}

// バディ選択画面から保存。overwrite=true なら、読み込んだデッキを上書き
async function saveMyDeck(overwrite) {
  const selection = getCurrentSelection();
  const message = document.getElementById("myDeckSaveMessage");
  if (!selection || !hasCompleteSelection(currentPlayer)) return;
  const name = document.getElementById("myDeckName").value.trim();
  if (!name) {
    message.textContent = "デッキ名を入力してください";
    return;
  }
  const body = {
    name,
    deckId: selection.deckId,
    buddyCardId: selection.buddyCardId,
    cards: Object.entries(selection.cards).map(([id, count]) => ({
      id,
      count,
      secretCount: selection.secretCards?.[id] || 0,
    })),
  };
  const buttons = [
    document.getElementById("myDeckSaveNew"),
    document.getElementById("myDeckOverwrite"),
  ];
  buttons.forEach((button) => (button.disabled = true));
  message.textContent = "保存しています…";
  try {
    const useOverwrite = overwrite && findMyDeck(selection.savedDeckId);
    const saved = useOverwrite
      ? await myDeckApi("PUT", `/api/decks/${selection.savedDeckId}`, body)
      : await myDeckApi("POST", "/api/decks", body);
    selection.savedDeckId = saved.id;
    selection.savedDeckName = saved.name;
    myDecks = [saved, ...myDecks.filter((deck) => deck.id !== saved.id)];
    // 保存で「新規→保存済み」に変わっても、入力欄とメッセージをリセットしない
    document.getElementById("myDeckName").dataset.key =
      `${currentPlayer}:${saved.id}`;
    message.textContent = `「${saved.name}」を保存しました`;
  } catch (error) {
    message.textContent = error.message;
  } finally {
    buttons.forEach((button) => (button.disabled = false));
  }
  updateMyDecksUi();
  updatePlayerSlots();
}

function renderMyDeckList(worldDeckId) {
  const list = document.getElementById("myDeckList");
  document.getElementById("myDeckPanelTitle").textContent =
    `マイデッキ（${getDeckName(worldDeckId)}）`;
  list.replaceChildren();
  const items = myDecks.filter((deck) => deck.deckId === worldDeckId);
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "my-deck-empty";
    empty.textContent =
      "このワールドで保存したデッキはまだありません。「デッキを編集する」で組んだデッキを保存できます。";
    list.append(empty);
    return;
  }
  const makeButton = (label, className, handler) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `my-deck-btn ${className}`.trim();
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  };
  items.forEach((saved) => {
    const row = document.createElement("div");
    row.className = "my-deck-row";
    const info = document.createElement("div");
    info.className = "my-deck-info";
    const name = document.createElement("span");
    name.className = "my-deck-name";
    name.textContent = saved.name;
    const meta = document.createElement("span");
    meta.className = "my-deck-meta";
    const buddy = cardsById.get(saved.buddyCardId);
    meta.textContent = `バディ：${buddy ? buddy.name : "—"}`;
    info.append(name, meta);
    const actions = document.createElement("div");
    actions.className = "my-deck-actions";
    if (!deckOnly) actions.append(makeButton("使う", "primary", () => useMyDeck(saved.id)));
    actions.append(
      makeButton("編集", deckOnly ? "primary" : "", () => editMyDeck(saved.id)),
      makeButton("削除", "danger", () => deleteMyDeck(saved.id)),
    );
    row.append(info, actions);
    list.append(row);
  });
}

// マイデッキまわりの表示を、今の画面に合わせて更新
function updateMyDecksUi() {
  const available = Array.isArray(myDecks);
  const selection = getCurrentSelection();

  // ワールド選択後：「マイデッキから選ぶ」ボタンと一覧
  const worldActive =
    currentScreen === "world" && Boolean(selection) && Boolean(getCurrentDeck());
  const button = document.getElementById("myDecksBtn");
  const panel = document.getElementById("myDeckPanel");
  button.hidden = !(available && worldActive);
  const key = worldActive ? `${currentPlayer}:${selection.deckId}` : null;
  const open = available && worldActive && myDeckPanelKey === key;
  panel.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (open) renderMyDeckList(selection.deckId);

  // バディ選択画面：保存欄
  const save = document.getElementById("myDeckSave");
  const showSave = available && currentScreen === "buddy" && Boolean(selection);
  save.hidden = !showSave;
  if (!showSave) return;
  const input = document.getElementById("myDeckName");
  const nameKey = `${currentPlayer}:${selection.savedDeckId || "new"}`;
  if (input.dataset.key !== nameKey) {
    input.dataset.key = nameKey;
    input.value = selection.savedDeckName || "";
    document.getElementById("myDeckSaveMessage").textContent = "";
  }
  const complete = hasCompleteSelection(currentPlayer);
  document.getElementById("myDeckSaveNew").disabled = !complete;
  const overwrite = document.getElementById("myDeckOverwrite");
  overwrite.hidden = !findMyDeck(selection.savedDeckId);
  overwrite.disabled = !complete;
}

async function initializeDeckSelection() {
  try {
    const [cardsResponse, decksResponse] = await Promise.all([
      fetch("./data/cards.json"),
      fetch("./data/decks.json"),
    ]);
    if (!cardsResponse.ok || !decksResponse.ok) {
      const response = !cardsResponse.ok ? cardsResponse : decksResponse;
      throw new Error(
        `デッキデータの読み込みに失敗しました (${response.status})`,
      );
    }
    [cards, decks] = await Promise.all([
      cardsResponse.json(),
      decksResponse.json(),
    ]);
    if (!Array.isArray(cards) || !Array.isArray(decks)) {
      throw new Error("デッキデータの形式が正しくありません。");
    }
    cards.forEach((card) => cardsById.set(card.id, card));
    renderCurrentScreen();
    loadMyDecks();
  } catch (error) {
    console.error(error);
    document.getElementById("status").textContent = error.message;
    document.querySelectorAll(".deck-card").forEach((element) => {
      element.setAttribute("aria-disabled", "true");
    });
  }
}

// ワールドにカーソルを合わせた（フォーカスした）とき、背景の色を変える
function setupWorldTiles() {
  document.querySelectorAll(".deck-card").forEach((tile) => {
    const deckId = tile.dataset.deckId;
    const enter = () => {
      hoverDeckId = deckId;
      updateTheme();
    };
    const leave = () => {
      hoverDeckId = null;
      updateTheme();
    };
    // タッチ操作ではホバー扱いにしない（マウスのみ）
    tile.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") enter();
    });
    tile.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") leave();
    });
    tile.addEventListener("click", () => selectDeck(deckId));
    tile.addEventListener("focus", enter);
    tile.addEventListener("blur", leave);
    tile.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectDeck(deckId);
      }
    });
  });
}

// ---------- BGM・設定 ----------
// 音量やテーマは「設定」ボタンから変更できる（js/settings.js）
BuddyWars.bgm.start("./audio/Neon.mp3");
document
  .getElementById("openSettings")
  .addEventListener("click", () => BuddyWars.openSettings());

// Fixed listeners replace inline HTML event handlers.
document.getElementById("playerSlot1").addEventListener("click", () => selectPlayerSlot(1));
document.getElementById("playerSlot2").addEventListener("click", () => selectPlayerSlot(2));
// Deck-only mode already registered its own new-deck handler above.
if (!deckOnly) document.getElementById("editDeckButton").addEventListener("click", editDeck);
document.getElementById("decidePresetButton").addEventListener("click", decidePreset);
document.getElementById("myDecksBtn").addEventListener("click", toggleMyDecks);
document.getElementById("keepBtn").addEventListener("click", keepCurrentDeck);
document.getElementById("confirmDeckButton").addEventListener("click", confirmDeck);
document.getElementById("backToWorldButton").addEventListener("click", backToWorldSelection);
document.getElementById("myDeckSaveNew").addEventListener("click", () => saveMyDeck(false));
document.getElementById("myDeckOverwrite").addEventListener("click", () => saveMyDeck(true));
document.getElementById("confirmBuddyButton").addEventListener("click", confirmBuddy);
document.getElementById("backToDeckBuilderButton").addEventListener("click", backToDeckBuilder);
document.getElementById("startBtn").addEventListener("click", startBattle);

setupCardDetailDialog();
setupWorldTiles();
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    document.body.classList.remove("entering-battle");
    renderCurrentScreen();
  }
});
renderCurrentScreen();
initializeDeckSelection();
