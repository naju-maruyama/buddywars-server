"use strict";

const CARD_MASTER = {};

// ===== デバッグ設定（完成時に false にするか、関連コードごと削除する） =====
const DEBUG_MANUAL_ADJUST = true;

const PHASES = ["スタート", "メイン", "アタック", "ファイナル", "エンド"];
const PHASE_META = [
    { en: "START PHASE", guide: "スタートフェイズ｜後攻1ターン目以降は手札からチャージ＆ドローできます" },
    { en: "MAIN PHASE", guide: "メインフェイズ｜モンスターのコール、アイテム装備、魔法が使用できます" },
    { en: "ATTACK PHASE", guide: "アタックフェイズ｜クリックまたはドラッグ矢印で相手を攻撃できます" },
    { en: "FINAL PHASE", guide: "ファイナルフェイズ｜必殺技カードのみ使用できます" },
    { en: "END PHASE", guide: "エンドフェイズ｜次のプレイヤーへ操作を交代してください" }
];

const CARD_TYPE_CODES = {
    モンスター: "monster",
    アイテム: "item",
    魔法: "spell",
    必殺技: "finisher"
};

const ABILITY_NAMES = {
    soulguard: "ソウルガード",
    penetrate: "貫通",
    doubleattack: "2回攻撃",
    counterattack: "反撃",
    counter: "対抗",
    set: "設置",
    move: "移動"
};

let phaseCutinTimer = null;
let dragAttackState = null;

function getCardTypeName(type) {
    const typeNames = {
        monster: "モンスター",
        item: "アイテム",
        spell: "魔法",
        finisher: "必殺技"
    };
    return typeNames[type] || type;
}

function getCardImageCandidates(card) {
    return card.image ? [card.image] : [];
}

function loadCardImage(image, card, onUnavailable) {
    const candidates = getCardImageCandidates(card);
    let candidateIndex = 0;
    image.onerror = () => {
        candidateIndex += 1;
        if (candidateIndex < candidates.length) {
            image.src = candidates[candidateIndex];
            return;
        }
        image.remove();
        if (onUnavailable) onUnavailable();
    };
    if (candidates.length > 0) {
        image.src = candidates[candidateIndex];
    } else {
        image.remove();
        if (onUnavailable) onUnavailable();
    }
}

function createCard(cardId) {
    const card = CARD_MASTER[cardId];
    if (!card) {
        throw new Error(`カードデータが見つかりません: ${cardId}`);
    }
    return {
        ...card,
        cost: { ...card.cost },
        abilities: [...card.abilities],
        uid: `${cardId}-${Math.random().toString(36).slice(2, 9)}`,
        rest: false,
        attacksThisTurn: 0,
        soul: []
    };
}

function createPlayer() {
    return {
        life: 10,
        gauge: 2,
        deck: [],
        hand: [],
        drop: [],
        flag: { id: "FLAG", name: "ドラゴンワールド", type: "flag" },
        buddy: null,
        item: null,
        field: { left: null, center: null, right: null }
    };
}

const gameState = {
    currentPlayer: "self",
    phaseIndex: 0,
    selectedCardUid: null,
    selectedHandOwner: null,
    selectedCardSource: null, // "hand" | "buddy"
    callMode: false,          // コール先スロット選択中フラグ
    selectedAttackSlot: null, // "left" | "center" | "right" | "item"
    handExpanded: false,
    logOpen: false,
    gameOver: false,
    winner: null,
    firstTurn: true,
    chargeDrawUsed: false,
    turnNumber: 1,
    attacksThisTurn: 0,
    restrictions: [],
    players: {
        self: createPlayer(),
        opponent: createPlayer()
    }
};

window.gameState = gameState;
window.CARD_MASTER = CARD_MASTER;

function shuffle(array) {
    for (let i = array.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

/* =========================================================
   トースト・ログ・フェイズカットイン
   ========================================================= */
/* =========================================================
   ログ用ヘルパー
   ========================================================= */
function ownerLabel(owner) {
    return owner === "self" ? "先攻" : "後攻";
}

function slotLabel(slot) {
    return { left: "レフト", center: "センター", right: "ライト" }[slot] || slot;
}

function describeCost(cost) {
    const parts = [];
    if (cost && cost.gauge > 0) parts.push(`ゲージ${cost.gauge}`);
    if (cost && cost.life > 0) parts.push(`ライフ${cost.life}`);
    return parts.length > 0 ? `コスト：${parts.join("・")}` : "コストなし";
}

function effectOneLine(card) {
    return String(card.text || "").replace(/\s*\n\s*/g, " ／ ").trim();
}

function logCardEffect(card) {
    const text = effectOneLine(card);
    if (text && text !== "効果なし") addLog(`　効果：${text}`);
}

function adjustResource(owner, kind, diff) {
    if (!DEBUG_MANUAL_ADJUST || gameState.gameOver) return;
    const player = gameState.players[owner];
    if (!player || (kind !== "life" && kind !== "gauge")) return;
    const before = player[kind];
    player[kind] = Math.max(0, before + diff);
    if (kind === "life") checkVictory();
    addLog(`［手動調整］${ownerLabel(owner)}の${kind === "life" ? "ライフ" : "ゲージ"}：${before} → ${player[kind]}`);
    render();
}

function showToast(message, variant = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const item = document.createElement("div");
    item.className = `toast-item${variant === "error" ? " toast-error" : ""}`;
    item.textContent = message;
    container.replaceChildren(item);
    window.setTimeout(() => {
        if (item.isConnected) item.remove();
    }, 2600);
}

function addLog(message, options = {}) {
    const logBox = document.getElementById("battle-log");
    if (logBox) {
        const entry = document.createElement("div");
        entry.textContent = `・${message}`;
        logBox.appendChild(entry);
        logBox.scrollTop = logBox.scrollHeight;
    }

    if (!gameState.logOpen) {
        const dot = document.getElementById("log-unread-dot");
        if (dot) dot.hidden = false;
    }

    if (options.toast) {
        showToast(message, options.variant || "info");
    }
}

function showPhaseCutin(phaseIndex) {
    const cutin = document.getElementById("phase-cutin");
    const title = document.getElementById("phase-cutin-title");
    const sub = document.getElementById("phase-cutin-sub");
    if (!cutin || !title || !sub) return;

    const meta = PHASE_META[phaseIndex] || PHASE_META[0];
    title.textContent = meta.en;
    sub.textContent = meta.guide;
    cutin.hidden = false;

    if (phaseCutinTimer) window.clearTimeout(phaseCutinTimer);
    phaseCutinTimer = window.setTimeout(() => {
        cutin.hidden = true;
    }, 1500);
}

/* =========================================================
   初期セットアップ
   ========================================================= */
async function setupInitialState() {
    const [cardsResponse, decksResponse] = await Promise.all([
        fetch("./data/cards.json"),
        fetch("./data/decks.json")
    ]);
    if (!cardsResponse.ok || !decksResponse.ok) {
        const failedResponse = !cardsResponse.ok ? cardsResponse : decksResponse;
        throw new Error(`ゲームデータの読み込みに失敗しました (${failedResponse.status})`);
    }
    const [cardData, deckData] = await Promise.all([
        cardsResponse.json(),
        decksResponse.json()
    ]);
    if (!Array.isArray(cardData) || !Array.isArray(deckData)) {
        throw new Error("カードデータの形式が正しくありません。");
    }

    Object.keys(CARD_MASTER).forEach((cardId) => delete CARD_MASTER[cardId]);
    cardData.forEach((card) => {
        CARD_MASTER[card.id] = {
            ...card,
            type: CARD_TYPE_CODES[card.type],
            cost: card.cost || { gauge: 0, life: 0 },
            abilities: card.attribute || [],
            race: card.race || [],
            text: card.effect || "",
            officialUrl: card.url || ""
        };
    });

    const decksById = Object.fromEntries(deckData.map((deck) => [deck.id, deck]));
    const selectedDeckIds = {
        self: localStorage.getItem("player1Deck"),
        opponent: localStorage.getItem("player2Deck")
    };
    const selectedBuddyIds = {
        self: localStorage.getItem("player1BuddyCardId"),
        opponent: localStorage.getItem("player2BuddyCardId")
    };
    const selectedDeckCards = {
        self: localStorage.getItem("player1DeckCards"),
        opponent: localStorage.getItem("player2DeckCards")
    };

    const selectedDecks = {};
    for (const [owner, deckId] of Object.entries(selectedDeckIds)) {
        const deck = decksById[deckId];
        if (!deck) {
            throw new Error("ホーム画面で2人分のデッキを選択してからバトルを開始してください。");
        }
        const serializedCards = selectedDeckCards[owner];
        if (!serializedCards) {
            throw new Error("デッキ構築画面で2人分の50枚デッキを確定してください。");
        }
        let customDeck;
        try {
            customDeck = JSON.parse(serializedCards);
        } catch (error) {
            throw new Error(`デッキ「${deck.name}」の保存データを読み込めません: ${error.message}`);
        }
        if (
            !customDeck ||
            customDeck.world !== deck.world ||
            !Array.isArray(customDeck.cards) ||
            !customDeck.cards.every((entry) => entry && typeof entry.id === "string")
        ) {
            throw new Error(`デッキ「${deck.name}」の構築データが正しくありません。`);
        }
        const customCards = customDeck.cards;
        const cardCount = customCards.reduce(
            (sum, entry) => sum + (Number.isInteger(entry.count) ? entry.count : 0),
            0
        );
        if (cardCount !== 50) {
            throw new Error(`デッキ「${deck.name}」は50枚にしてください（現在${cardCount}枚）。`);
        }
        const cardIds = new Set();
        customCards.forEach(({ id, count }) => {
            const card = CARD_MASTER[id];
            if (
                !card ||
                card.world !== deck.world ||
                !Number.isInteger(count) ||
                count < 1 ||
                count > 4 ||
                cardIds.has(id)
            ) {
                throw new Error(`デッキ「${deck.name}」のカード構成が正しくありません: ${id}`);
            }
            cardIds.add(id);
        });
        selectedDecks[owner] = { ...deck, cards: customCards };
    }

    ["self", "opponent"].forEach((owner) => {
        const player = gameState.players[owner];
        const deck = selectedDecks[owner];
        const cardIds = [];
        deck.cards.forEach(({ id, count }) => {
            for (let index = 0; index < count; index += 1) {
                cardIds.push(id);
            }
        });

        player.life = 10;
        player.gauge = 2;
        player.drop = [];
        player.hand = [];
        player.field = { left: null, center: null, right: null };
        player.item = null;
        player.flag = { id: "FLAG", name: deck.world, type: "flag" };
        player.deck = shuffle(cardIds.map(createCard));

        const buddyCardId = selectedBuddyIds[owner] || deck.buddyCardId;
        const selectedBuddy = CARD_MASTER[buddyCardId];
        const buddyDeckEntry = deck.cards.find((entry) => entry.id === buddyCardId);
        if (
            !selectedBuddy ||
            selectedBuddy.type !== "monster" ||
            selectedBuddy.world !== deck.world ||
            !buddyDeckEntry ||
            buddyDeckEntry.count < 1
        ) {
            throw new Error(`デッキ「${deck.name}」でバディに選べないカードです: ${buddyCardId}`);
        }
        const buddyIndex = player.deck.findIndex((card) => card.id === buddyCardId);
        if (buddyIndex < 0) {
            throw new Error(`デッキ「${deck.name}」にバディカードがありません: ${buddyCardId}`);
        }
        player.buddy = player.deck.splice(buddyIndex, 1)[0];
        player.buddy.rest = false;

        for (let i = 0; i < 6; i += 1) drawCard(owner, false);
    });

    gameState.currentPlayer = "self";
    gameState.phaseIndex = 0;
    clearSelection();
    gameState.handExpanded = false;
    gameState.gameOver = false;
    gameState.winner = null;
    gameState.firstTurn = true;
    gameState.chargeDrawUsed = false;
    gameState.turnNumber = 1;
    gameState.attacksThisTurn = 0;

    addLog(
        `初期セットアップ完了：${selectedDecks.self.name} vs ${selectedDecks.opponent.name}。手札を6枚配りました。`
    );
    render();
    showPhaseCutin(0);
}

/* =========================================================
   ゲームロジック
   ========================================================= */
function clearSelection() {
    gameState.selectedCardUid = null;
    gameState.selectedHandOwner = null;
    gameState.selectedCardSource = null;
    gameState.callMode = false;
    gameState.selectedAttackSlot = null;
    hideCardActionPopover();
}

function drawCard(owner, shouldRender = true) {
    const player = gameState.players[owner];
    if (player.deck.length === 0) {
        addLog(owner === "self" ? "自分の山札がありません。" : "相手の山札がありません。", { toast: true, variant: "error" });
        return null;
    }
    const card = player.deck.shift();
    player.hand.push(card);
    if (shouldRender) {
        addLog(`${owner === "self" ? "自分" : "相手"}が「${card.name}」をドローしました。`);
        render();
    }
    return card;
}

function getFieldSize(owner) {
    const field = gameState.players[owner].field;
    return ["left", "center", "right"].reduce((sum, slot) => {
        return sum + (field[slot] ? field[slot].size : 0);
    }, 0);
}

function canPay(owner, cost) {
    const player = gameState.players[owner];
    return player.gauge >= cost.gauge && player.life > cost.life;
}

function payCost(owner, cost) {
    const player = gameState.players[owner];
    player.gauge -= cost.gauge;
    player.life -= cost.life;
    checkVictory();
}

function canSlotAcceptMonster(owner, slot, card) {
    if (!card || card.type !== "monster") return false;
    const existing = gameState.players[owner].field[slot];
    const nextSize = getFieldSize(owner) - (existing ? existing.size : 0) + card.size;
    return nextSize <= 3;
}

function callMonster(owner, handIndex, slot) {
    if (gameState.gameOver) return false;
    if (gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer) {
        addLog("モンスターは自分のメインフェイズにコールできます。", { toast: true, variant: "error" });
        return false;
    }

    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "monster") return false;

    if (!canPay(owner, card.cost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }

    const existing = player.field[slot];
    const nextSize = getFieldSize(owner) - (existing ? existing.size : 0) + card.size;
    if (nextSize > 3) {
        addLog(`場の合計サイズが3を超えます（予定: ${nextSize}）。コールできません。`, { toast: true, variant: "error" });
        return false;
    }

    payCost(owner, card.cost);
    player.hand.splice(handIndex, 1);
    if (existing) player.drop.push(existing);
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    clearSelection();
    addLog(`${ownerLabel(owner)}が「${card.name}」を${slotLabel(slot)}にコール（${describeCost(card.cost)}）。`, { toast: true });
    if (existing) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    render();
    return true;
}

function callBuddyMonster(owner, slot) {
    if (gameState.gameOver || gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer) {
        addLog("バディは自分のメインフェイズにコールできます。", { toast: true, variant: "error" });
        return false;
    }

    const player = gameState.players[owner];
    const card = player.buddy;
    if (!card || card.type !== "monster") return false;

    if (!canPay(owner, card.cost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }

    const existing = player.field[slot];
    const nextSize = getFieldSize(owner) - (existing ? existing.size : 0) + card.size;
    if (nextSize > 3) {
        addLog(`場の合計サイズが3を超えます（予定: ${nextSize}）。コールできません。`, { toast: true, variant: "error" });
        return false;
    }

    payCost(owner, card.cost);
    if (existing) player.drop.push(existing);
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    player.buddy = null;
    clearSelection();
    addLog(`${ownerLabel(owner)}がバディ「${card.name}」を${slotLabel(slot)}にコール（${describeCost(card.cost)}）。`, { toast: true });
    if (existing) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    render();
    return true;
}

function equipItem(owner, handIndex) {
    if (gameState.gameOver || gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer) {
        addLog("アイテムは自分のメインフェイズに装備できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "item") return false;

    if (!canPay(owner, card.cost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }
    if (player.item) {
        addLog("アイテム枠には1枚までしか装備できません。", { toast: true, variant: "error" });
        return false;
    }

    payCost(owner, card.cost);
    player.hand.splice(handIndex, 1);
    card.rest = false;
    card.attacksThisTurn = 0;
    player.item = card;
    clearSelection();
    addLog(`${ownerLabel(owner)}が「${card.name}」を装備（${describeCost(card.cost)}）。`, { toast: true });
    logCardEffect(card);
    render();
    return true;
}

function useSpell(owner, handIndex) {
    if (gameState.gameOver || gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer) {
        addLog("魔法は自分のメインフェイズに使用できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "spell") return false;

    if (!canPay(owner, card.cost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }

    payCost(owner, card.cost);
    player.hand.splice(handIndex, 1);
    player.drop.push(card);

    // カードデータの actions を効果キューへ投入し、汎用アクションとして解決する。
    if (Array.isArray(card.actions) && card.actions.length > 0 && globalThis.ActionEngine) {
        globalThis.ActionEngine.enqueueEffect({
            cost: [],
            actions: card.actions
        }, {
            actor: owner,
            sourceCard: card,
            sourceUid: card.uid
        });
    }

    clearSelection();
    addLog(`${ownerLabel(owner)}が魔法「${card.name}」を使用（${describeCost(card.cost)}）。`, { toast: true });
    logCardEffect(card);
    if (!(Array.isArray(card.actions) && card.actions.length > 0)) {
        addLog("　※この効果は自動処理が未実装です。必要なら手動調整で反映してください。");
    }
    render();
    return true;
}

function useFinisher(owner, handIndex) {
    if (gameState.gameOver || gameState.phaseIndex !== 3 || owner !== gameState.currentPlayer) {
        addLog("必殺技は自分のファイナルフェイズにのみ使用できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "finisher") return false;

    if (!canPay(owner, card.cost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }

    payCost(owner, card.cost);
    player.hand.splice(handIndex, 1);
    player.drop.push(card);
    clearSelection();
    addLog(`${ownerLabel(owner)}が必殺技「${card.name}」を発動（${describeCost(card.cost)}）！`, { toast: true });
    logCardEffect(card);
    if (!(Array.isArray(card.actions) && card.actions.length > 0)) {
        addLog("　※この効果は自動処理が未実装です。必要なら手動調整で反映してください。");
    }
    render();
    return true;
}

function canAttackerAttack(owner, slot) {
    if (gameState.gameOver || gameState.phaseIndex !== 2 || owner !== gameState.currentPlayer) {
        return false;
    }
    if (gameState.turnNumber === 1 && owner === "self" && gameState.attacksThisTurn >= 1) {
        return false;
    }
    const player = gameState.players[owner];
    if (slot === "item") {
        if (!player.item || player.field.center) return false;
        const maxAttacks = player.item.abilities.includes("doubleattack") ? 2 : 1;
        return player.item.attacksThisTurn < maxAttacks;
    }
    const monster = player.field[slot];
    if (!monster) return false;
    if (globalThis.ActionEngine?.hasRestriction(monster, "CANNOT_ATTACK", "CURRENT_TURN") ||
        globalThis.ActionEngine?.hasRestriction(monster, "CANNOT_ATTACK", "PERMANENT")) {
        return false;
    }
    const maxAttacks = monster.abilities.includes("doubleattack") ? 2 : 1;
    return monster.attacksThisTurn < maxAttacks;
}

function attackMonster(attackerOwner, attackerSlot, defenderSlot = "player") {
    if (gameState.gameOver) return false;
    if (gameState.phaseIndex !== 2 || attackerOwner !== gameState.currentPlayer) {
        addLog("攻撃は自分のアタックフェイズに行えます。", { toast: true, variant: "error" });
        return false;
    }

    const defenderOwner = attackerOwner === "self" ? "opponent" : "self";
    const attackerPlayer = gameState.players[attackerOwner];
    const isPlayerAttack = attackerSlot === "item";
    const attacker = isPlayerAttack ? attackerPlayer.item : attackerPlayer.field[attackerSlot];

    if (!attacker) {
        addLog(isPlayerAttack ? "装備アイテムがありません。" : "攻撃するモンスターがありません。", { toast: true, variant: "error" });
        return false;
    }
    if (gameState.turnNumber === 1 && attackerOwner === "self" && gameState.attacksThisTurn >= 1) {
        addLog("先攻1ターン目は、攻撃を1回だけ行えます。", { toast: true, variant: "error" });
        return false;
    }
    if (!isPlayerAttack && globalThis.ActionEngine?.hasRestriction(attacker, "CANNOT_ATTACK", "CURRENT_TURN")) {
        addLog(`${attacker.name}はこのターン攻撃できません。`, { toast: true, variant: "error" });
        return false;
    }
    const maxAttacks = attacker.abilities.includes("doubleattack") ? 2 : 1;
    if (attacker.attacksThisTurn >= maxAttacks) {
        addLog(`${attacker.name}はこのターンすでに攻撃しています。`, { toast: true, variant: "error" });
        return false;
    }
    if (isPlayerAttack && attackerPlayer.field.center) {
        addLog("自分のセンターにモンスターがいるため、装備では攻撃できません。", { toast: true, variant: "error" });
        return false;
    }
    if (defenderSlot === "player") {
        if (gameState.players[defenderOwner].field.center) {
            addLog("相手のセンターにモンスターがいるため、直接攻撃できません。", { toast: true, variant: "error" });
            return false;
        }
    } else if (!gameState.players[defenderOwner].field[defenderSlot]) {
        addLog("攻撃対象のモンスターがありません。", { toast: true, variant: "error" });
        return false;
    }

    attacker.attacksThisTurn += 1;
    gameState.attacksThisTurn += 1;
    attacker.rest = true;

    if (defenderSlot === "player") {
        addLog(`${ownerLabel(attackerOwner)}の「${attacker.name}」が${ownerLabel(defenderOwner)}プレイヤーを攻撃（打撃力${attacker.critical}）。`);
        dealDamage(defenderOwner, attacker.critical);
        addLog(`${attacker.name}が直接攻撃！相手に${attacker.critical}ダメージ。`, { toast: true });
    } else {
        const defender = gameState.players[defenderOwner].field[defenderSlot];
        addLog(`${ownerLabel(attackerOwner)}の「${attacker.name}」（攻撃力${attacker.power}）が${ownerLabel(defenderOwner)}の${slotLabel(defenderSlot)}「${defender.name}」（防御力${defender.defense}）を攻撃。`);
        if (attacker.power >= defender.defense) {
            destroyMonster(defenderOwner, defenderSlot);
            addLog(`${attacker.name}が「${defender.name}」を破壊！`, { toast: true });
            if (attacker.abilities.includes("penetrate") && defenderSlot === "center") {
                dealDamage(defenderOwner, attacker.critical);
                addLog(`貫通発動！相手に${attacker.critical}ダメージ。`, { toast: true });
            }
        } else {
            addLog(`${attacker.name}は「${defender.name}」を破壊できませんでした。`, { toast: true });
        }
    }

    gameState.selectedAttackSlot = null;
    checkVictory();
    render();
    return true;
}

function destroyMonster(owner, slot) {
    const field = gameState.players[owner].field;
    const monster = field[slot];
    if (!monster) return;
    if (monster.abilities.includes("soulguard") && monster.soul.length > 0) {
        monster.soul.pop();
        monster.rest = false;
        addLog(`${monster.name}はソウルガードで場に残りました。`, { toast: true });
        return;
    }
    field[slot] = null;
    gameState.players[owner].drop.push(monster);
}

function dealDamage(owner, amount) {
    const before = gameState.players[owner].life;
    gameState.players[owner].life = Math.max(0, before - amount);
    addLog(`　${ownerLabel(owner)}のライフ：${before} → ${gameState.players[owner].life}`);
    checkVictory();
}

function checkVictory() {
    if (gameState.gameOver) return;
    for (const owner of ["self", "opponent"]) {
        if (gameState.players[owner].life <= 0) {
            gameState.gameOver = true;
            gameState.winner = owner === "self" ? "opponent" : "self";
            addLog(`${gameState.winner === "self" ? "先攻プレイヤー" : "後攻プレイヤー"}の勝利です。`);
            clearSelection();
            render();
            return;
        }
    }
}

function nextPhase() {
    if (gameState.gameOver) return;
    if (gameState.phaseIndex >= PHASES.length - 1) {
        addLog("フェイズの最後です。ターン終了ボタンを押してください。", { toast: true, variant: "error" });
        return;
    }
    gameState.phaseIndex += 1;
    clearSelection();
    addLog(`フェイズを「${PHASES[gameState.phaseIndex]}」へ移行しました。`);
    render();
    showPhaseCutin(gameState.phaseIndex);
}

function endTurn() {
    if (gameState.gameOver) return;
    if (gameState.phaseIndex !== PHASES.length - 1) {
        gameState.phaseIndex = PHASES.length - 1;
        clearSelection();
        closeAuxiliaryPopovers();
        addLog("エンドフェイズです。相手に操作を交代してください。");
        render();
        return;
    }

    gameState.currentPlayer = gameState.currentPlayer === "self" ? "opponent" : "self";
    if (gameState.currentPlayer === "self") gameState.turnNumber += 1;
    gameState.phaseIndex = 0;
    gameState.chargeDrawUsed = false;
    globalThis.ActionEngine?.clearTimedRestrictions();
    gameState.attacksThisTurn = 0;
    clearSelection();
    closeAuxiliaryPopovers();

    const activePlayer = gameState.players[gameState.currentPlayer];
    ["left", "center", "right"].forEach((slot) => {
        const card = activePlayer.field[slot];
        if (card) {
            card.rest = false;
            card.attacksThisTurn = 0;
        }
    });
    if (activePlayer.item) {
        activePlayer.item.rest = false;
        activePlayer.item.attacksThisTurn = 0;
    }

    const playerName = gameState.currentPlayer === "self" ? "先攻" : "後攻";
    addLog(`${playerName}${gameState.turnNumber}ターン目を開始しました。`);
    if (gameState.firstTurn) {
        gameState.firstTurn = false;
    }
    const card = drawCard(gameState.currentPlayer, false);
    if (card) addLog(`ドロー：「${card.name}」を引きました。`);
    render();
    showPhaseCutin(0);
}

function chargeAndDraw() {
    if (gameState.gameOver) return false;
    if (gameState.firstTurn) {
        addLog("チャージ＆ドローは後攻1ターン目から行えます。", { toast: true, variant: "error" });
        return false;
    }
    if (gameState.phaseIndex !== 0 || gameState.chargeDrawUsed) {
        addLog("チャージ＆ドローはスタートフェイズ中に1回だけ行えます。", { toast: true, variant: "error" });
        return false;
    }

    const owner = gameState.currentPlayer;
    if (gameState.selectedHandOwner !== owner || !gameState.selectedCardUid) {
        addLog("ゲージに置く手札を選択してください。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const handIndex = player.hand.findIndex((card) => card.uid === gameState.selectedCardUid);
    if (handIndex < 0) return false;

    const [card] = player.hand.splice(handIndex, 1);
    player.gauge += 1;
    gameState.chargeDrawUsed = true;
    clearSelection();

    const drawnCard = drawCard(owner, false);
    addLog(
        `チャージ＆ドロー：「${card.name}」をゲージへ置き${drawnCard ? `、「${drawnCard.name}」を引きました。` : "ました。"}`,
        { toast: true }
    );
    render();
    return true;
}

function changeLife(diff) {
    adjustResource(gameState.currentPlayer, "life", diff);
}

/* =========================================================
   カードプレビュー＆ダイレクト操作ポップアップ
   ========================================================= */
function previewCard(card) {
    if (!card) return;
    document.getElementById("detail-name").textContent = card.name;
    document.getElementById("detail-stats").textContent =
        `${card.world} / ${getCardTypeName(card.type)} / サイズ：${card.size || 0}`;
    document.getElementById("detail-power").textContent =
        `攻撃力：${card.power || 0} / 防御力：${card.defense || 0} / 打撃力：${card.critical || 0}`;

    const abilities = (card.abilities || []).map((ability) => ABILITY_NAMES[ability] || ability);
    document.getElementById("detail-text").textContent =
        `コスト：ゲージ${card.cost.gauge} / ライフ${card.cost.life}\n` +
        `種族/属性：${(card.race || []).length > 0 ? card.race.join("、") : "なし"}\n` +
        `能力：${abilities.length > 0 ? abilities.join("、") : "なし"}\n` +
        (card.text || "効果テキストはありません。");

    const preview = document.getElementById("preview-img-box");
    const cardFace = document.createElement("div");
    cardFace.className = "card-data-preview";
    const name = document.createElement("strong");
    name.textContent = card.name;
    const type = document.createElement("span");
    type.textContent = `${card.world} / ${getCardTypeName(card.type)}`;
    const stats = document.createElement("span");
    stats.textContent = `攻 ${card.power || 0} / 防 ${card.defense || 0} / 打 ${card.critical || 0}`;
    cardFace.append(name, type, stats);

    const image = document.createElement("img");
    image.className = "card-preview-image";
    image.alt = card.name;
    image.draggable = false;
    image.onload = () => {
        cardFace.hidden = true;
    };
    preview.replaceChildren(image, cardFace);
    loadCardImage(image, card, () => {
        cardFace.hidden = false;
    });
}

function hideCardActionPopover() {
    const popover = document.getElementById("card-action-popover");
    if (popover) {
        popover.hidden = true;
        popover.replaceChildren();
    }
}

function showCardActionPopover(anchorEl, card, source) {
    const popover = document.getElementById("card-action-popover");
    if (!popover || !anchorEl || gameState.gameOver) return;

    const actions = [];
    const owner = gameState.currentPlayer;

    // スタートフェイズ：チャージ＆ドロー（手札のみ）
    if (source === "hand" && gameState.phaseIndex === 0) {
        const canCharge = !gameState.firstTurn && !gameState.chargeDrawUsed;
        actions.push({
            label: "ゲージへ",
            className: "is-gauge",
            disabled: !canCharge,
            title: gameState.firstTurn
                ? "先攻1ターン目はチャージ＆ドローできません"
                : gameState.chargeDrawUsed
                    ? "このターンは使用済みです"
                    : "このカードをゲージに置いて1枚ドロー",
            onClick: () => chargeAndDraw()
        });
    }

    // メインフェイズ：コール / 装備 / 魔法使用
    if (gameState.phaseIndex === 1) {
        if (card.type === "monster") {
            actions.push({
                label: source === "buddy" ? "バディコール" : "コール",
                className: "",
                disabled: false,
                onClick: () => {
                    if (!canPay(owner, card.cost)) {
                        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
                        return;
                    }
                    gameState.callMode = true;
                    hideCardActionPopover();
                    showToast(`「${card.name}」のコール先（光っている枠）を選んでください`);
                    render();
                }
            });
        } else if (source === "hand" && card.type === "item") {
            actions.push({
                label: "装備",
                className: "",
                disabled: false,
                onClick: () => {
                    const idx = gameState.players[owner].hand.findIndex((c) => c.uid === card.uid);
                    if (idx >= 0) equipItem(owner, idx);
                }
            });
        } else if (source === "hand" && card.type === "spell") {
            actions.push({
                label: "使用",
                className: "",
                disabled: false,
                onClick: () => {
                    const idx = gameState.players[owner].hand.findIndex((c) => c.uid === card.uid);
                    if (idx >= 0) useSpell(owner, idx);
                }
            });
        }
    }

    // ファイナルフェイズ：必殺技
    if (source === "hand" && gameState.phaseIndex === 3 && card.type === "finisher") {
        actions.push({
            label: "必殺技を使用",
            className: "is-finisher",
            disabled: false,
            onClick: () => {
                const idx = gameState.players[owner].hand.findIndex((c) => c.uid === card.uid);
                if (idx >= 0) useFinisher(owner, idx);
            }
        });
    }

    if (actions.length === 0) {
        hideCardActionPopover();
        return;
    }

    popover.replaceChildren();
    actions.forEach((act) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `popover-action-btn ${act.className}`.trim();
        btn.textContent = act.label;
        btn.disabled = Boolean(act.disabled);
        if (act.title) btn.title = act.title;
        btn.addEventListener("click", (event) => {
            event.stopPropagation();
            act.onClick();
        });
        popover.appendChild(btn);
    });

    popover.hidden = false;
    positionPopoverAbove(popover, anchorEl);
}

function positionPopoverAbove(popover, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const topY = rect.top - 12;

    const popWidth = popover.offsetWidth || 120;
    const margin = 12;
    const clampedX = Math.max(
        popWidth / 2 + margin,
        Math.min(window.innerWidth - popWidth / 2 - margin, centerX)
    );

    popover.style.left = `${clampedX}px`;
    popover.style.top = `${Math.max(52, topY)}px`;
}

function selectHandCard(owner, index, cardElement) {
    const card = gameState.players[owner].hand[index];
    if (!card || owner !== gameState.currentPlayer) return;

    previewCard(card);

    // 同じカードを再クリックした場合は選択解除
    if (gameState.selectedCardUid === card.uid && gameState.selectedCardSource === "hand" && !gameState.callMode) {
        clearSelection();
        render();
        return;
    }

    gameState.selectedCardUid = card.uid;
    gameState.selectedHandOwner = owner;
    gameState.selectedCardSource = "hand";
    gameState.callMode = false;
    gameState.selectedAttackSlot = null;
    render();

    const updatedCardEl = document.querySelector(`#self-hand .card-slot-mini[data-uid="${card.uid}"]`) || cardElement;
    showCardActionPopover(updatedCardEl, card, "hand");
}

function selectBuddyCard(owner) {
    const card = gameState.players[owner].buddy;
    if (!card) return;
    previewCard(card);

    if (owner !== gameState.currentPlayer || gameState.phaseIndex !== 1) return;

    if (gameState.selectedCardUid === card.uid && gameState.selectedCardSource === "buddy" && !gameState.callMode) {
        clearSelection();
        render();
        return;
    }

    gameState.selectedCardUid = card.uid;
    gameState.selectedHandOwner = owner;
    gameState.selectedCardSource = "buddy";
    gameState.callMode = false;
    gameState.selectedAttackSlot = null;
    render();

    const buddyEl = document.getElementById("self-buddy");
    showCardActionPopover(buddyEl, card, "buddy");
}

function executePendingCall(owner, slot) {
    if (!gameState.callMode || gameState.selectedHandOwner !== owner || !gameState.selectedCardUid) {
        return false;
    }
    if (gameState.selectedCardSource === "buddy") {
        return callBuddyMonster(owner, slot);
    }
    const handIndex = gameState.players[owner].hand.findIndex((c) => c.uid === gameState.selectedCardUid);
    if (handIndex < 0) return false;
    return callMonster(owner, handIndex, slot);
}

/* =========================================================
   ドラッグ矢印攻撃＋クリック攻撃のシームレス処理
   ========================================================= */
function startAttackPointer(event, slot) {
    if (event.button !== 0) return;
    const owner = gameState.currentPlayer;
    if (!canAttackerAttack(owner, slot)) return;

    const sourceEl = slot === "item"
        ? document.getElementById("self-item")
        : document.getElementById(`self-${slot}`);
    if (!sourceEl) return;

    const rect = sourceEl.getBoundingClientRect();
    dragAttackState = {
        slot,
        startX: event.clientX,
        startY: event.clientY,
        originX: rect.left + rect.width / 2,
        originY: rect.top + rect.height / 2,
        isDragging: false,
        hoveredTargetEl: null
    };

    window.addEventListener("pointermove", onAttackPointerMove);
    window.addEventListener("pointerup", onAttackPointerUp);
    window.addEventListener("pointercancel", cancelAttackDrag);
}

function onAttackPointerMove(event) {
    if (!dragAttackState) return;
    const dx = event.clientX - dragAttackState.startX;
    const dy = event.clientY - dragAttackState.startY;

    if (!dragAttackState.isDragging && Math.hypot(dx, dy) >= 8) {
        dragAttackState.isDragging = true;
        gameState.selectedAttackSlot = dragAttackState.slot;
        hideCardActionPopover();
        renderAttackHighlights();
    }

    if (!dragAttackState.isDragging) return;

    updateAttackArrow(dragAttackState.originX, dragAttackState.originY, event.clientX, event.clientY);

    const targetEl = findValidAttackTargetElement(event.clientX, event.clientY);
    if (dragAttackState.hoveredTargetEl && dragAttackState.hoveredTargetEl !== targetEl) {
        dragAttackState.hoveredTargetEl.classList.remove("attack-target-hover");
    }
    if (targetEl) {
        targetEl.classList.add("attack-target-hover");
    }
    dragAttackState.hoveredTargetEl = targetEl;
}

function onAttackPointerUp(event) {
    if (!dragAttackState) return;
    const state = dragAttackState;
    cleanupAttackDragListeners();

    if (state.isDragging) {
        const targetEl = findValidAttackTargetElement(event.clientX, event.clientY);
        hideAttackArrow();
        if (state.hoveredTargetEl) {
            state.hoveredTargetEl.classList.remove("attack-target-hover");
        }
        if (targetEl) {
            const targetSlot = targetEl.dataset.attackTarget || targetEl.dataset.slot;
            attackMonster(gameState.currentPlayer, state.slot, targetSlot);
        } else {
            gameState.selectedAttackSlot = null;
            render();
        }
    } else {
        // 短いクリック：攻撃元選択のトグル
        const owner = gameState.currentPlayer;
        const card = state.slot === "item"
            ? gameState.players[owner].item
            : gameState.players[owner].field[state.slot];
        if (card) previewCard(card);

        if (gameState.selectedAttackSlot === state.slot) {
            gameState.selectedAttackSlot = null;
        } else {
            gameState.selectedAttackSlot = state.slot;
            showToast("攻撃対象（赤く光っている相手）をクリックしてください");
        }
        render();
    }
}

function cancelAttackDrag() {
    if (!dragAttackState) return;
    if (dragAttackState.hoveredTargetEl) {
        dragAttackState.hoveredTargetEl.classList.remove("attack-target-hover");
    }
    cleanupAttackDragListeners();
    hideAttackArrow();
    gameState.selectedAttackSlot = null;
    render();
}

function cleanupAttackDragListeners() {
    window.removeEventListener("pointermove", onAttackPointerMove);
    window.removeEventListener("pointerup", onAttackPointerUp);
    window.removeEventListener("pointercancel", cancelAttackDrag);
    dragAttackState = null;
}

function updateAttackArrow(x1, y1, x2, y2) {
    const svg = document.getElementById("attack-arrow-svg");
    const path = document.getElementById("attack-arrow-path");
    const startDot = document.getElementById("attack-arrow-start");
    if (!svg || !path || !startDot) return;

    const midX = (x1 + x2) / 2;
    const midY = Math.min(y1, y2) - Math.min(80, Math.hypot(x2 - x1, y2 - y1) * 0.22);
    startDot.setAttribute("cx", String(x1));
    startDot.setAttribute("cy", String(y1));
    path.setAttribute("d", `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`);
    svg.hidden = false;
}

function hideAttackArrow() {
    const svg = document.getElementById("attack-arrow-svg");
    if (svg) svg.hidden = true;
}

function findValidAttackTargetElement(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return null;

    const opponentOwner = gameState.currentPlayer === "self" ? "opponent" : "self";
    const opponentPlayer = gameState.players[opponentOwner];

    const slotEl = el.closest("#opp-left, #opp-center, #opp-right");
    if (slotEl) {
        const slot = slotEl.dataset.slot;
        if (opponentPlayer.field[slot]) return slotEl;
    }

    const playerInfoEl = el.closest("#opp-player-info");
    if (playerInfoEl && !opponentPlayer.field.center) {
        return playerInfoEl;
    }

    return null;
}

function renderAttackHighlights() {
    const activeSlot = gameState.selectedAttackSlot;
    const opponentOwner = gameState.currentPlayer === "self" ? "opponent" : "self";
    const opponentPlayer = gameState.players[opponentOwner];

    ["left", "center", "right"].forEach((slot) => {
        const selfEl = document.getElementById(`self-${slot}`);
        if (selfEl) {
            selfEl.classList.toggle("attack-source-active", activeSlot === slot);
        }
        const oppEl = document.getElementById(`opp-${slot}`);
        if (oppEl) {
            oppEl.classList.toggle(
                "attack-target",
                Boolean(activeSlot) && Boolean(opponentPlayer.field[slot])
            );
        }
    });

    const selfItemEl = document.getElementById("self-item");
    if (selfItemEl) {
        selfItemEl.classList.toggle("attack-source-active", activeSlot === "item");
    }

    const oppInfoEl = document.getElementById("opp-player-info");
    if (oppInfoEl) {
        oppInfoEl.classList.toggle(
            "attack-target",
            Boolean(activeSlot) && !opponentPlayer.field.center
        );
    }
}

/* =========================================================
   描画（レンダリング）
   ========================================================= */
function renderCardElement(card, faceUp, hiddenInHandoff = false) {
    const el = document.createElement("div");
    el.className = faceUp
        ? "card-slot-mini face-up"
        : hiddenInHandoff
            ? "card-slot-mini hidden-in-handoff"
            : "card-slot-mini";
    el.dataset.uid = card.uid;
    el.title = faceUp ? card.name : "";
    el.setAttribute("aria-label", faceUp ? card.name : "裏向きのカード");

    if (faceUp) {
        const image = document.createElement("img");
        image.className = "hand-card-image";
        image.alt = "";
        image.draggable = false;
        loadCardImage(image, card, () => el.classList.add("image-unavailable"));
        if (image.isConnected || image.getAttribute("src")) {
            el.appendChild(image);
        }

        const type = document.createElement("span");
        type.className = "hand-card-type";
        type.textContent = getCardTypeName(card.type);
        const name = document.createElement("span");
        name.className = "hand-card-name";
        name.textContent = card.name;
        el.append(type, name);

        el.classList.toggle(
            "is-selected",
            gameState.selectedCardSource === "hand" && card.uid === gameState.selectedCardUid
        );

        // メインフェイズのドラッグ＆ドロップ（コール・装備）も併用可能
        el.draggable = gameState.phaseIndex === 1 && (card.type === "monster" || card.type === "item");
        el.addEventListener("dragstart", (event) => {
            if (!el.draggable) {
                event.preventDefault();
                return;
            }
            hideCardActionPopover();
            event.dataTransfer.setData("application/x-buddy-card-uid", card.uid);
            event.dataTransfer.setData("application/x-buddy-owner", gameState.currentPlayer);
            event.dataTransfer.setData("application/x-buddy-card-type", card.type);
            event.dataTransfer.effectAllowed = "move";
        });
    }
    // 裏向きのカードはCSS（--card-back-image）で裏面デザインを表示する
    return el;
}

function renderHand(owner, prefix) {
    const handElement = document.getElementById(prefix === "self" ? "self-hand" : "opponent-hand");
    if (!handElement) return;
    handElement.replaceChildren();

    const cards = gameState.players[owner].hand;
    const countEl = document.getElementById(prefix === "self" ? "self-hand-count" : "opponent-hand-count");
    if (countEl) countEl.textContent = String(cards.length);

    cards.forEach((card, index) => {
        const hiddenInHandoff = prefix === "self" && gameState.phaseIndex === PHASES.length - 1;
        const faceUp = prefix === "self" && !hiddenInHandoff;
        const el = renderCardElement(card, faceUp, hiddenInHandoff);
        if (faceUp) {
            el.addEventListener("click", (event) => {
                event.stopPropagation();
                selectHandCard(owner, index, el);
            });
        }
        handElement.appendChild(el);
    });
}

function setZoneLines(element, lines) {
    element.textContent = "";
    lines.forEach((line, index) => {
        if (index > 0) element.appendChild(document.createElement("br"));
        element.appendChild(document.createTextNode(line));
    });
}

function renderBoardCard(element, card, emptyText) {
    element.replaceChildren();
    element.classList.toggle("has-board-card", Boolean(card));
    if (!card) {
        element.textContent = emptyText;
        return;
    }

    const cardView = document.createElement("div");
    cardView.className = `board-card-view${card.rest ? " is-rested" : ""}`;

    const image = document.createElement("img");
    image.className = "board-card-image";
    image.alt = "";
    image.draggable = false;
    loadCardImage(image, card, () => {
        cardView.classList.add("image-unavailable");
        const fallback = document.createElement("span");
        fallback.className = "board-card-fallback";
        fallback.textContent = `${card.name}\n${getCardTypeName(card.type)}`;
        cardView.prepend(fallback);
    });
    if (image.isConnected || image.getAttribute("src")) cardView.appendChild(image);

    const topBadges = document.createElement("div");
    topBadges.className = "board-card-top-badges";
    const type = document.createElement("span");
    type.className = "board-card-type";
    type.textContent = getCardTypeName(card.type);
    topBadges.appendChild(type);
    if (card.rest) {
        const restBadge = document.createElement("span");
        restBadge.className = "board-card-rest";
        restBadge.textContent = "レスト";
        topBadges.appendChild(restBadge);
    }

    const footer = document.createElement("div");
    footer.className = "board-card-footer";
    const name = document.createElement("span");
    name.className = "board-card-name";
    name.textContent = card.name;
    footer.appendChild(name);

    if (card.type === "monster" || card.type === "item") {
        const miniStats = document.createElement("span");
        miniStats.className = "board-card-mini-stats";
        miniStats.textContent = card.type === "monster"
            ? `攻${card.power || 0} / 防${card.defense || 0} / 打${card.critical || 0}`
            : `攻${card.power || 0} / 打${card.critical || 0}`;
        footer.appendChild(miniStats);
    }

    cardView.append(topBadges, footer);
    element.appendChild(cardView);
}

function getSelectedMonsterForCall() {
    if (!gameState.callMode || !gameState.selectedCardUid) return null;
    const player = gameState.players[gameState.currentPlayer];
    if (gameState.selectedCardSource === "buddy") return player.buddy;
    return player.hand.find((c) => c.uid === gameState.selectedCardUid) || null;
}

function renderField(owner, prefix) {
    const player = gameState.players[owner];
    const isCurrentPlayer = owner === gameState.currentPlayer;

    // ゲージオーブ（最大6個まで視覚化）
    const gaugeBar = document.getElementById(`${prefix}-gauge-bar`);
    if (gaugeBar) {
        gaugeBar.replaceChildren();
        const orbCount = Math.max(4, Math.min(8, player.gauge));
        for (let i = 0; i < orbCount; i += 1) {
            const cell = document.createElement("div");
            cell.className = i < player.gauge ? "gauge-cell available" : "gauge-cell";
            gaugeBar.appendChild(cell);
        }
    }

    const pendingCallMonster = isCurrentPlayer ? getSelectedMonsterForCall() : null;

    // モンスター枠（レフト・センター・ライト）
    ["left", "center", "right"].forEach((slot) => {
        const el = document.getElementById(`${prefix}-${slot}`);
        if (!el) return;
        const card = player.field[slot];
        const label = slot === "left" ? "レフト" : slot === "center" ? "センター" : "ライト";
        renderBoardCard(el, card, label);

        const isCallTarget = Boolean(pendingCallMonster && canSlotAcceptMonster(owner, slot, pendingCallMonster));
        const canAttack = isCurrentPlayer && canAttackerAttack(owner, slot);

        el.classList.toggle("call-target", isCallTarget);
        el.classList.toggle("can-attack", canAttack);
        el.classList.remove("drag-target");

        el.onpointerdown = null;
        if (canAttack) {
            el.onpointerdown = (event) => {
                event.stopPropagation();
                startAttackPointer(event, slot);
            };
        }

        el.onclick = (event) => {
            event.stopPropagation();
            if (isCurrentPlayer && gameState.phaseIndex === 1 && gameState.callMode) {
                executePendingCall(owner, slot);
                return;
            }
            if (!isCurrentPlayer && gameState.phaseIndex === 2 && gameState.selectedAttackSlot) {
                if (card) {
                    attackMonster(gameState.currentPlayer, gameState.selectedAttackSlot, slot);
                }
                return;
            }
            if (card) {
                previewCard(card);
            }
        };

        // メインフェイズのドラッグ＆ドロップコール
        el.ondragover = (event) => {
            if (!isCurrentPlayer || gameState.phaseIndex !== 1) return;
            event.preventDefault();
            el.classList.add("drag-target");
        };
        el.ondragleave = () => el.classList.remove("drag-target");
        el.ondrop = (event) => {
            event.preventDefault();
            el.classList.remove("drag-target");
            if (!isCurrentPlayer || gameState.phaseIndex !== 1) return;
            const cardUid = event.dataTransfer.getData("application/x-buddy-card-uid");
            const cardType = event.dataTransfer.getData("application/x-buddy-card-type");
            if (!cardUid || cardType !== "monster") return;
            const handIndex = player.hand.findIndex((c) => c.uid === cardUid);
            if (handIndex >= 0) callMonster(owner, handIndex, slot);
        };
    });

    // 装備カード枠
    const itemElement = document.getElementById(`${prefix}-item`);
    if (itemElement) {
        renderBoardCard(itemElement, player.item, "装備カード");
        const canAttackItem = isCurrentPlayer && canAttackerAttack(owner, "item");
        itemElement.classList.toggle("can-attack", canAttackItem);
        itemElement.classList.toggle("card-detail-zone", Boolean(player.item));

        itemElement.onpointerdown = null;
        if (canAttackItem) {
            itemElement.onpointerdown = (event) => {
                event.stopPropagation();
                startAttackPointer(event, "item");
            };
        }
        itemElement.onclick = (event) => {
            event.stopPropagation();
            if (player.item) previewCard(player.item);
        };
        itemElement.ondragover = (event) => {
            if (!isCurrentPlayer || gameState.phaseIndex !== 1) return;
            event.preventDefault();
            itemElement.classList.add("drag-target");
        };
        itemElement.ondragleave = () => itemElement.classList.remove("drag-target");
        itemElement.ondrop = (event) => {
            event.preventDefault();
            itemElement.classList.remove("drag-target");
            if (!isCurrentPlayer || gameState.phaseIndex !== 1) return;
            const cardUid = event.dataTransfer.getData("application/x-buddy-card-uid");
            const cardType = event.dataTransfer.getData("application/x-buddy-card-type");
            if (!cardUid || cardType !== "item") return;
            const handIndex = player.hand.findIndex((c) => c.uid === cardUid);
            if (handIndex >= 0) equipItem(owner, handIndex);
        };
    }

    // バディ枠
    const buddyElement = document.getElementById(`${prefix}-buddy`);
    if (buddyElement) {
        renderBoardCard(buddyElement, player.buddy, "バディ\nモンスター");
        buddyElement.classList.toggle("card-detail-zone", Boolean(player.buddy));
        buddyElement.classList.toggle(
            "is-selected",
            isCurrentPlayer &&
            gameState.selectedCardSource === "buddy" &&
            Boolean(player.buddy) &&
            player.buddy.uid === gameState.selectedCardUid
        );
        buddyElement.onclick = (event) => {
            event.stopPropagation();
            if (player.buddy) selectBuddyCard(owner);
        };
    }

    // 相手プレイヤー枠（直接攻撃ターゲット）
    const playerInfo = document.getElementById(`${prefix}-player-info`);
    if (playerInfo) {
        playerInfo.onclick = (event) => {
            event.stopPropagation();
            if (!isCurrentPlayer && gameState.phaseIndex === 2 && gameState.selectedAttackSlot) {
                attackMonster(gameState.currentPlayer, gameState.selectedAttackSlot, "player");
            }
        };
    }

    // フラッグ・デッキ・ドロップ・数値
    setZoneLines(document.getElementById(`${prefix}-flag`), ["フラッグ", player.flag?.name || "-"]);
    setZoneLines(document.getElementById(`${prefix}-deck`), ["デッキ", `${player.deck.length}枚`]);
    document.getElementById(`${prefix}-deck`).classList.toggle("is-empty", player.deck.length === 0);
    setZoneLines(document.getElementById(`${prefix}-drop`), ["ドロップ", `${player.drop.length}枚`]);

    document.getElementById(`${prefix}-life`).textContent = String(player.life);
    document.getElementById(`${prefix}-gauge`).textContent = String(player.gauge);

    const sizeEl = document.getElementById(prefix === "self" ? "total-size" : "opp-size");
    if (sizeEl) sizeEl.textContent = String(getFieldSize(owner));
}

function render() {
    const selfViewOwner = gameState.currentPlayer;
    const opponentViewOwner = selfViewOwner === "self" ? "opponent" : "self";

    renderHand(selfViewOwner, "self");
    renderHand(opponentViewOwner, "opp");
    renderField(selfViewOwner, "self");
    renderField(opponentViewOwner, "opp");
    renderAttackHighlights();

    // エンドフェイズ中は相手手札を隠す
    const opponentHandWrap = document.getElementById("opponent-hand-wrap");
    if (opponentHandWrap) {
        opponentHandWrap.hidden = gameState.phaseIndex === PHASES.length - 1;
    }

    // 右上ステータスバッジ＆フェイズポップアップ更新
    document.getElementById("turn-counter").textContent =
        `${gameState.currentPlayer === "self" ? "先攻" : "後攻"}${gameState.turnNumber}T`;
    document.getElementById("phase-badge-label").textContent = PHASES[gameState.phaseIndex];
    document.querySelectorAll("#phase-steps .phase-step").forEach((el, index) => {
        el.classList.toggle("current", index === gameState.phaseIndex);
    });
    document.getElementById("phase-guidance").textContent = PHASE_META[gameState.phaseIndex].guide;

    // 手札ヘッダーのインラインガイド
    const hint = document.getElementById("action-hint-inline");
    if (hint) {
        if (gameState.callMode) {
            hint.textContent = "コール先の枠（レフト・センター・ライト）を選んでください";
        } else if (gameState.selectedAttackSlot) {
            hint.textContent = "攻撃対象（赤く光っている相手）をクリックしてください";
        } else if (gameState.phaseIndex === 0 && !gameState.firstTurn && !gameState.chargeDrawUsed) {
            hint.textContent = "手札を選んで「ゲージへ」でチャージ＆ドローできます";
        } else if (gameState.phaseIndex === 2) {
            hint.textContent = "攻撃可能なカードをクリック、または相手へドラッグして攻撃";
        } else {
            hint.textContent = "";
        }
    }

    // 手動調整ポップアップ内の数値（デバッグ用）
    ["self", "opponent"].forEach((owner) => {
        const lifeEl = document.getElementById(`adjust-${owner}-life`);
        const gaugeEl = document.getElementById(`adjust-${owner}-gauge`);
        if (lifeEl) lifeEl.textContent = String(gameState.players[owner].life);
        if (gaugeEl) gaugeEl.textContent = String(gameState.players[owner].gauge);
    });

    refreshDropViewer();

    // 手札拡大状態
    document.getElementById("center-board").classList.toggle("hand-expanded", gameState.handExpanded);
    document.getElementById("toggle-hand-view").textContent = gameState.handExpanded ? "手札を戻す" : "手札拡大";

    // 勝敗・交代モーダル
    document.getElementById("game-over-screen").hidden = !gameState.gameOver;
    document.getElementById("game-over-result").textContent =
        gameState.winner === "self" ? "先攻プレイヤーの勝利です" : "後攻プレイヤーの勝利です";
    document.getElementById("turn-handoff-screen").hidden =
        gameState.gameOver || gameState.phaseIndex !== PHASES.length - 1;
}

/* =========================================================
   UIトグル・イベント初期化
   ========================================================= */
/* =========================================================
   ドロップゾーン閲覧
   ========================================================= */
let dropViewerOwner = null;

function openDropViewer(owner) {
    dropViewerOwner = owner;
    const viewer = document.getElementById("drop-viewer");
    if (!viewer) return;
    viewer.hidden = false;
    document.getElementById("drop-viewer-detail").textContent = "カードを選ぶと詳細が表示されます。";
    refreshDropViewer();
}

function closeDropViewer() {
    dropViewerOwner = null;
    const viewer = document.getElementById("drop-viewer");
    if (viewer) viewer.hidden = true;
}

function showDropCardDetail(card) {
    const detail = document.getElementById("drop-viewer-detail");
    const lines = [
        card.name,
        `${card.world} / ${getCardTypeName(card.type)}` + (card.type === "monster" ? ` / サイズ：${card.size || 0}` : ""),
        `種族/属性：${(card.race || []).length > 0 ? card.race.join("、") : "なし"}`
    ];
    if (card.type === "monster") {
        lines.push(`攻撃力：${card.power || 0} / 防御力：${card.defense || 0} / 打撃力：${card.critical || 0}`);
    } else if (card.type === "item") {
        lines.push(`攻撃力：${card.power || 0} / 打撃力：${card.critical || 0}`);
    }
    lines.push(describeCost(card.cost));
    lines.push(card.text || "効果テキストはありません。");
    detail.textContent = lines.join("\n");
}

function refreshDropViewer() {
    const viewer = document.getElementById("drop-viewer");
    if (!viewer || viewer.hidden || !dropViewerOwner) return;
    const drop = gameState.players[dropViewerOwner].drop;
    document.getElementById("drop-viewer-title").textContent =
        `${ownerLabel(dropViewerOwner)}のドロップゾーン（${drop.length}枚）`;
    const grid = document.getElementById("drop-viewer-grid");
    grid.textContent = "";
    if (drop.length === 0) {
        const empty = document.createElement("p");
        empty.className = "drop-viewer-empty";
        empty.textContent = "ドロップゾーンにカードはありません。";
        grid.appendChild(empty);
        return;
    }
    // 新しく置かれたカードを先頭に表示する
    [...drop].reverse().forEach((card) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "drop-card";
        item.title = card.name;
        const image = document.createElement("img");
        image.className = "drop-card-image";
        image.alt = "";
        image.draggable = false;
        item.appendChild(image);
        const name = document.createElement("span");
        name.className = "drop-card-name";
        name.textContent = card.name;
        item.appendChild(name);
        loadCardImage(image, card, () => item.classList.add("image-unavailable"));
        item.addEventListener("click", () => showDropCardDetail(card));
        grid.appendChild(item);
    });
}

function toggleHandView() {
    gameState.handExpanded = !gameState.handExpanded;
    hideCardActionPopover();
    render();
}

function toggleLogPanel(forceState) {
    const panel = document.getElementById("log-panel");
    const btn = document.getElementById("log-toggle-btn");
    const dot = document.getElementById("log-unread-dot");
    if (!panel || !btn) return;

    const nextOpen = typeof forceState === "boolean" ? forceState : panel.hidden;
    gameState.logOpen = nextOpen;
    panel.hidden = !nextOpen;
    btn.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen && dot) {
        dot.hidden = true;
    }
}

function closeAuxiliaryPopovers() {
    const phasePopover = document.getElementById("phase-popover");
    const phaseBtn = document.getElementById("phase-badge-btn");
    if (phasePopover) phasePopover.hidden = true;
    if (phaseBtn) phaseBtn.setAttribute("aria-expanded", "false");

    const lifePopover = document.getElementById("life-adjust-popover");
    const lifeBtn = document.getElementById("life-adjust-toggle");
    if (lifePopover) lifePopover.hidden = true;
    if (lifeBtn) lifeBtn.setAttribute("aria-expanded", "false");
}

window.addLog = addLog;
window.drawCard = drawCard;
window.callMonster = callMonster;
window.equipItem = equipItem;
window.useSpell = useSpell;
window.useFinisher = useFinisher;
window.attackMonster = attackMonster;
window.nextPhase = nextPhase;
window.endTurn = endTurn;
window.chargeAndDraw = chargeAndDraw;
window.changeLife = changeLife;
window.adjustResource = adjustResource;
window.openDropViewer = openDropViewer;
window.closeDropViewer = closeDropViewer;
window.setupInitialState = setupInitialState;
window.toggleHandView = toggleHandView;

document.addEventListener("DOMContentLoaded", async () => {
    // ログ開閉
    document.getElementById("log-toggle-btn").addEventListener("click", (event) => {
        event.stopPropagation();
        toggleLogPanel();
    });
    document.getElementById("log-close-btn").addEventListener("click", (event) => {
        event.stopPropagation();
        toggleLogPanel(false);
    });

    // フェイズバッジのポップアップ開閉
    document.getElementById("phase-badge-btn").addEventListener("click", (event) => {
        event.stopPropagation();
        const popover = document.getElementById("phase-popover");
        const nextOpen = popover.hidden;
        closeAuxiliaryPopovers();
        popover.hidden = !nextOpen;
        event.currentTarget.setAttribute("aria-expanded", String(nextOpen));
    });

    // ライフ調整ポップアップ開閉
    if (!DEBUG_MANUAL_ADJUST) {
        document.querySelectorAll("[data-debug-only]").forEach((el) => el.remove());
    }
    document.getElementById("life-adjust-toggle")?.addEventListener("click", (event) => {
        event.stopPropagation();
        const popover = document.getElementById("life-adjust-popover");
        const nextOpen = popover.hidden;
        closeAuxiliaryPopovers();
        popover.hidden = !nextOpen;
        event.currentTarget.setAttribute("aria-expanded", String(nextOpen));
    });

    // ドロップゾーン閲覧（表示側の自分/相手エリアから、実際のプレイヤーを解決する）
    ["self", "opp"].forEach((prefix) => {
        const zone = document.getElementById(`${prefix}-drop`);
        if (!zone) return;
        zone.classList.add("is-viewable");
        zone.addEventListener("click", (event) => {
            event.stopPropagation();
            const viewOwner = prefix === "self"
                ? gameState.currentPlayer
                : (gameState.currentPlayer === "self" ? "opponent" : "self");
            openDropViewer(viewOwner);
        });
    });
    document.getElementById("drop-viewer-close")?.addEventListener("click", closeDropViewer);
    document.getElementById("drop-viewer")?.addEventListener("click", (event) => {
        if (event.target.id === "drop-viewer") closeDropViewer();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeDropViewer();
    });

    // カットインはクリックでも即閉じられる
    document.getElementById("phase-cutin").addEventListener("click", () => {
        document.getElementById("phase-cutin").hidden = true;
    });

    // 盤面の空白クリックで選択・ポップアップ解除
    document.addEventListener("click", (event) => {
        if (!event.target.closest("#phase-popover, #phase-badge-btn, #life-adjust-popover, #life-adjust-toggle")) {
            closeAuxiliaryPopovers();
        }
        if (!event.target.closest("#card-action-popover, .card-slot-mini, .monster-slot, #self-buddy, #self-item, #opp-player-info")) {
            if (gameState.selectedCardUid || gameState.selectedAttackSlot || gameState.callMode) {
                clearSelection();
                render();
            }
        }
    });

    // Escキーでキャンセル
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeAuxiliaryPopovers();
            toggleLogPanel(false);
            clearSelection();
            render();
        }
    });

    // リサイズ時はカード真上ポップアップの位置ズレを防ぐため閉じる
    window.addEventListener("resize", () => {
        hideCardActionPopover();
    });

    // ボタン操作（CSPでインラインonclickが使えないため、ここで登録する）
    const bindClick = (id, handler) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("click", handler);
    };
    bindClick("battle-home-btn", () => { location.href = "home.html"; });
    bindClick("result-home-btn", () => { location.href = "home.html"; });
    bindClick("next-phase-btn", () => nextPhase());
    bindClick("end-turn-btn", () => endTurn());
    bindClick("confirm-handoff-btn", () => endTurn());
    bindClick("toggle-hand-view", () => toggleHandView());

    // 手動調整ボタン（デバッグ用）： data-adjust="owner:kind:diff"
    document.querySelectorAll("[data-adjust]").forEach((button) => {
        button.addEventListener("click", (event) => {
            event.stopPropagation();
            const [owner, kind, diff] = button.dataset.adjust.split(":");
            adjustResource(owner, kind, Number(diff));
        });
    });

    try {
        await setupInitialState();
    } catch (error) {
        console.error(error);
        addLog(`バトルを開始できませんでした: ${error.message}`, { toast: true, variant: "error" });
    }
});