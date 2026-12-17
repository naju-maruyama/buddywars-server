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
    // シークレット版は secretImage を優先し、読めなければ通常版へフォールバックする
    if (card.isSecret && card.secretImage) {
        return card.image ? [card.secretImage, card.image] : [card.secretImage];
    }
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

function createCard(cardId, isSecret = false) {
    const card = CARD_MASTER[cardId];
    if (!card) {
        throw new Error(`カードデータが見つかりません: ${cardId}`);
    }
    return {
        ...card,
        cost: { ...card.cost },
        abilities: [...card.abilities],
        uid: `${cardId}-${Math.random().toString(36).slice(2, 9)}`,
        isSecret: Boolean(isSecret && card.secretImage),
        rest: false,
        attacksThisTurn: 0,
        soul: [],
        tempMods: []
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
        buddyCardId: null,
        item: null,
        setCards: [], // 設置魔法ゾーン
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
    pendingCounter: false,
    viewOwner: null, // 画面を見ているプレイヤー（null はターンプレイヤー）。対抗確認で切り替わる
    counterHandoff: null, // 暗転受け渡し中は受け取り手の owner（手札を伏せる）
    pendingFinisherAttack: null, // { owner, cardId, kind: "chess" | "weapon" } 必殺技による攻撃待ち
    scheduledDestroys: [], // { owner, uid, whenOwnerEnds } 相手ターン終了時破壊など
    oncePerTurn: {},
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
            const secretCount = customCards.find((entry) => entry.id === id)?.secretCount ?? 0;
            if (
                !card ||
                card.world !== deck.world ||
                !Number.isInteger(count) ||
                count < 1 ||
                count > 4 ||
                !Number.isInteger(secretCount) ||
                secretCount < 0 ||
                secretCount > count ||
                (secretCount > 0 && !card.secretImage) ||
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
        deck.cards.forEach(({ id, count, secretCount = 0 }) => {
            for (let index = 0; index < count; index += 1) {
                cardIds.push({ id, isSecret: index < secretCount });
            }
        });

        player.life = 10;
        player.gauge = 2;
        player.drop = [];
        player.hand = [];
        player.field = { left: null, center: null, right: null };
        player.item = null;
        player.setCards = [];
        player.flag = { id: "FLAG", name: deck.world, type: "flag" };
        player.deck = shuffle(cardIds.map(({ id, isSecret }) => createCard(id, isSecret)));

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
        // バディはシークレット版があればそちらを優先する
        let buddyIndex = player.deck.findIndex((card) => card.id === buddyCardId && card.isSecret);
        if (buddyIndex < 0) buddyIndex = player.deck.findIndex((card) => card.id === buddyCardId);
        if (buddyIndex < 0) {
            throw new Error(`デッキ「${deck.name}」にバディカードがありません: ${buddyCardId}`);
        }
        player.buddy = player.deck.splice(buddyIndex, 1)[0];
        player.buddy.rest = false;
        player.buddy.isBuddy = true;
        player.buddyCardId = buddyCardId;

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
    gameState.pendingCounter = false;
    gameState.viewOwner = null;
    gameState.counterHandoff = null;
    gameState.pendingFinisherAttack = null;
    gameState.scheduledDestroys = [];
    gameState.oncePerTurn = {};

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

/* =========================================================
   対抗（カウンター）割り込み機構
   - コール・アタック宣言・魔法使用の解決前に、必ず対抗確認を出す
     （手札に対抗カードがなくても出すことで、手札内容を悟られないようにする）
   - 確認の前に画面を暗転させ、確認するプレイヤーへ画面を渡してもらう。
     OK後に視点（手札・フィールドの上下）がそのプレイヤーへ切り替わる
   - 魔法使用時も同じ割り込みのため、コール・アタックと揃えて同じ仕様にする。
     対抗への対抗、攻撃側のバトル中強化、解決後の画面返却も同じ受け渡しを通す
   - 対抗魔法に対しても、相手がさらに対抗できる（深さ3まで）
   ========================================================= */
function otherOwner(owner) {
    return owner === "self" ? "opponent" : "self";
}

/* 今画面を見ているプレイヤー（通常はターンプレイヤー、対抗確認中は確認側） */
function currentViewOwner() {
    return gameState.viewOwner || gameState.currentPlayer;
}

function counterSituationText(owner, ctx) {
    if (!ctx) return "";
    if (ctx.type === "attack") {
        return `${ownerLabel(ctx.attackerOwner)}の攻撃中です。`;
    }
    if (ctx.type === "call") {
        return `${ownerLabel(ctx.callOwner || otherOwner(owner))}が「${ctx.callCard.name}」をコールしようとしています。`;
    }
    if (ctx.type === "spell") {
        return `${ownerLabel(ctx.spellOwner || otherOwner(owner))}が魔法「${ctx.spellCard.name}」を使用しました。`;
    }
    return "";
}

/* 暗転受け渡し画面。手札を伏せた状態で表示し、OKで視点を受け取り手へ切り替える。
   force でない場合は、すでにそのプレイヤーの視点なら表示しない。 */
function showCounterHandoff(owner, ctx, options = {}) {
    if (gameState.gameOver) return Promise.resolve();
    if (!options.force && currentViewOwner() === owner && !gameState.counterHandoff) {
        return Promise.resolve();
    }
    const screen = document.getElementById("counter-handoff-screen");
    const titleEl = document.getElementById("counter-handoff-title");
    const messageEl = document.getElementById("counter-handoff-message");
    const okBtn = document.getElementById("counter-handoff-ok-btn");
    if (!screen || !titleEl || !messageEl || !okBtn) {
        gameState.viewOwner = owner;
        render();
        return Promise.resolve();
    }

    const isTurnPlayer = owner === gameState.currentPlayer;
    const situation = counterSituationText(owner, ctx);
    titleEl.textContent = "画面をお渡しください";
    messageEl.textContent =
        (situation ? `${situation}\n` : "") +
        (isTurnPlayer
            ? `${options.reason || "対抗の確認"}のため、ターンプレイヤー（${ownerLabel(owner)}プレイヤー）に画面を戻してください。\n戻しましたか？`
            : `${options.reason || "対抗の確認"}のため、非ターンプレイヤー（${ownerLabel(owner)}プレイヤー）に画面を渡してください。\n渡しましたか？`) +
        "\n手札は表示されていません。受け取ったプレイヤーがボタンを押してください。";
    okBtn.textContent = isTurnPlayer ? "戻しました" : "渡しました";

    // プレビューに残ったカード情報も伏せる
    hideCardActionPopover();
    const detailName = document.getElementById("detail-name");
    if (detailName) detailName.textContent = "カードを選択してください";
    const detailStats = document.getElementById("detail-stats");
    if (detailStats) detailStats.textContent = "ワールド：- / サイズ：-";
    const detailPower = document.getElementById("detail-power");
    if (detailPower) detailPower.textContent = "攻撃力：- / 防御力：- / 打撃力：-";
    const detailText = document.getElementById("detail-text");
    if (detailText) {
        detailText.textContent = "手札や盤面のカードにカーソルを合わせるかクリックすると、ここに効果テキストが表示されます。";
    }
    const preview = document.getElementById("preview-img-box");
    if (preview) preview.textContent = "カード未選択";

    gameState.counterHandoff = owner;
    screen.hidden = false;
    render();
    return new Promise((resolve) => {
        okBtn.onclick = () => {
            okBtn.onclick = null;
            screen.hidden = true;
            gameState.counterHandoff = null;
            gameState.viewOwner = owner;
            render();
            resolve();
        };
    });
}

/* 視点がそのプレイヤーでなければ、暗転受け渡しを挟んで切り替える */
async function ensureCounterView(owner, ctx, options = {}) {
    await showCounterHandoff(owner, ctx, options);
}

function findCardOwner(card) {
    for (const owner of ["self", "opponent"]) {
        const player = gameState.players[owner];
        if (player.item === card) return owner;
        if (["left", "center", "right"].some((slot) => player.field[slot] === card)) return owner;
    }
    return null;
}

function effStat(card, kind) {
    if (!card) return 0;
    const raw = card[kind];
    const base = raw === "∞" ? 999999 : Number(raw || 0);
    const mods = (card.tempMods || []).reduce((sum, mod) => sum + Number(mod[kind] || 0), 0);
    let continuous = 0;
    // 設置魔法の常在効果：BT01/0060《72柱》+1000 / BT01/0073 全モンスター+1000
    if (kind === "power" && card.type === "monster") {
        const owner = findCardOwner(card);
        if (owner) {
            const setCards = gameState.players[owner].setCards || [];
            if (setCards.some((c) => c.id === "BT01/0073")) continuous += 1000;
            if (hasRace(card, "72柱") && setCards.some((c) => c.id === "BT01/0060")) continuous += 1000;
        }
    }
    return base + mods + continuous;
}
function effPower(card) { return effStat(card, "power"); }
function effDefense(card) { return effStat(card, "defense"); }
function effCritical(card) { return effStat(card, "critical"); }

function hasEffAbility(card, ability) {
    if (!card) return false;
    if ((card.abilities || []).includes(ability)) return true;
    return (card.tempMods || []).some((mod) => (mod.abilities || []).includes(ability));
}

function addTempMod(card, mod) {
    if (!card.tempMods) card.tempMods = [];
    card.tempMods.push(mod);
}

function clearTempMods(duration) {
    ["self", "opponent"].forEach((owner) => {
        const player = gameState.players[owner];
        ["left", "center", "right"].forEach((slot) => {
            const card = player.field[slot];
            if (card && card.tempMods) card.tempMods = card.tempMods.filter((mod) => mod.duration !== duration);
        });
        if (player.item && player.item.tempMods) {
            player.item.tempMods = player.item.tempMods.filter((mod) => mod.duration !== duration);
        }
    });
}

function deckTopToGauge(owner, count) {
    const player = gameState.players[owner];
    let moved = 0;
    for (let i = 0; i < count && player.deck.length > 0; i += 1) {
        player.deck.shift();
        player.gauge += 1;
        moved += 1;
    }
    return moved;
}

function fieldEntries(owner) {
    const player = gameState.players[owner];
    return ["left", "center", "right"]
        .filter((slot) => player.field[slot])
        .map((slot) => ({ owner, slot, card: player.field[slot] }));
}
function allFieldEntries() {
    return [...fieldEntries("self"), ...fieldEntries("opponent")];
}
function bounceEntry(entry) {
    const player = gameState.players[entry.owner];
    if (entry.card.id === "BT01/0027") return false; // 場から手札に戻せない
    if (entry.slot === "set") {
        const index = (player.setCards || []).findIndex((c) => c.uid === entry.card.uid);
        if (index < 0) return false;
        player.setCards.splice(index, 1);
        entry.card.soul.forEach((soulCard) => player.drop.push(soulCard));
        entry.card.soul = [];
    } else if (entry.slot === "item") {
        if (player.item !== entry.card) return false;
        player.item = null;
    } else {
        if (player.field[entry.slot] !== entry.card) return false;
        player.field[entry.slot] = null;
    }
    entry.card.rest = false;
    entry.card.tempMods = [];
    player.hand.push(entry.card);
    return true;
}

/* 汎用選択ダイアログ。options: [{label, detail, value}] / 戻り値 value or null */
function showChoiceDialog(title, message, options, cancelLabel) {
    return new Promise((resolve) => {
        const dialog = document.getElementById("counter-dialog");
        const titleEl = document.getElementById("counter-dialog-title");
        const messageEl = document.getElementById("counter-dialog-message");
        const listEl = document.getElementById("counter-dialog-options");
        if (!dialog || !titleEl || !messageEl || !listEl) {
            resolve(null);
            return;
        }
        titleEl.textContent = title;
        messageEl.textContent = message;
        listEl.replaceChildren();
        const finish = (value) => {
            dialog.hidden = true;
            listEl.replaceChildren();
            resolve(value);
        };
        options.forEach((option) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "counter-option-btn";
            const label = document.createElement("span");
            label.className = "counter-option-label";
            label.textContent = option.label;
            btn.appendChild(label);
            if (option.detail) {
                const detail = document.createElement("span");
                detail.className = "counter-option-detail";
                detail.textContent = option.detail;
                btn.appendChild(detail);
            }
            btn.addEventListener("click", () => finish(option.value));
            listEl.appendChild(btn);
        });
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "counter-option-btn counter-cancel-btn";
        cancelBtn.textContent = cancelLabel || "やめる";
        cancelBtn.addEventListener("click", () => finish(null));
        listEl.appendChild(cancelBtn);
        dialog.hidden = false;
    });
}


/* =========================================================
   効果実装用ヘルパー（魔法・設置・登場時・起動）
   ========================================================= */
// BT01/0005 オーキド博士：自分の<マジックワールド>魔法の使用コスト（ゲージ）-1
function effectiveSpellCost(owner, card) {
    const cost = { gauge: card.cost.gauge, life: card.cost.life };
    if (card.type === "spell" && card.world === "マジックW"
        && fieldEntries(owner).some((entry) => entry.card.id === "BT01/0005")) {
        cost.gauge = Math.max(0, cost.gauge - 1);
    }
    return cost;
}

// 手札を捨てるコストを持つカード（枚数）
const DISCARD_COST = { "BT01/0100": 1, "BT01/0101": 1, "TD01/0013": 1 };

async function chooseHandCards(owner, title, count, excludeUid, filter) {
    const player = gameState.players[owner];
    const picked = [];
    for (let i = 0; i < count; i += 1) {
        const candidates = player.hand.filter((c) => c.uid !== excludeUid
            && !picked.some((p) => p.uid === c.uid) && (!filter || filter(c)));
        if (candidates.length === 0) return null;
        const index = await showChoiceDialog(title, `手札を選んでください（${i + 1}/${count}枚）。`,
            candidates.map((c, j) => ({ label: `「${c.name}」`, detail: `${getCardTypeName(c.type)} / ${effectOneLine(c)}`, value: j })), "やめる");
        if (index === null) return null;
        picked.push(candidates[index]);
    }
    return picked;
}

function discardCards(owner, cards) {
    const player = gameState.players[owner];
    cards.forEach((card) => {
        const index = player.hand.findIndex((c) => c.uid === card.uid);
        if (index >= 0) player.hand.splice(index, 1);
        player.drop.push(card);
        addLog(`${ownerLabel(owner)}が手札の「${card.name}」を捨てました。`);
    });
}

function drawCards(owner, count) {
    let drawn = 0;
    for (let i = 0; i < count; i += 1) {
        if (drawCard(owner, false)) drawn += 1;
    }
    if (drawn > 0) addLog(`${ownerLabel(owner)}が${drawn}枚引きました。`);
    return drawn;
}

function millCards(owner, count) {
    const player = gameState.players[owner];
    let milled = 0;
    for (let i = 0; i < count && player.deck.length > 0; i += 1) {
        player.drop.push(player.deck.shift());
        milled += 1;
    }
    if (milled > 0) addLog(`${ownerLabel(owner)}のデッキ上${milled}枚をドロップゾーンへ置きました。`);
    return milled;
}

function gainLife(owner, amount) {
    const player = gameState.players[owner];
    const before = player.life;
    player.life += amount;
    addLog(`　${ownerLabel(owner)}のライフ：${before} → ${player.life}`);
}

function setEntries(owner) {
    return (gameState.players[owner].setCards || []).map((card) => ({ owner, slot: "set", card }));
}
function allSetEntries() {
    return [...setEntries("self"), ...setEntries("opponent")];
}

function destroySetCard(owner, card) {
    const player = gameState.players[owner];
    const index = (player.setCards || []).findIndex((c) => c.uid === card.uid);
    if (index < 0) return false;
    player.setCards.splice(index, 1);
    card.soul.forEach((soulCard) => player.drop.push(soulCard));
    card.soul = [];
    player.drop.push(card);
    addLog(`設置魔法「${card.name}」を破壊しました。`);
    return true;
}

function isSetSpell(card) {
    return card.type === "spell" && (card.abilities || []).includes("set");
}

/* 対抗カードの使用可否。ctx: {type:'attack'|'call'|'spell'|'main', attackerOwner, attackerSlot,
   defenderOwner, defenderSlot, callCard, spellCard, depth} */
function counterCardUsable(owner, card, ctx) {
    const player = gameState.players[owner];
    const opponent = gameState.players[otherOwner(owner)];
    if (!canPay(owner, effectiveSpellCost(owner, card))) return false;
    if (DISCARD_COST[card.id] && player.hand.length <= DISCARD_COST[card.id]) return false;
    switch (card.id) {
        case "BT01/0015": // 水流ビリオス
            return allFieldEntries().some((e) => e.card.size <= 2);
        case "BT01/0020": // アインソウル
            return player.deck.length > 0;
        case "BT01/0023": // エンハンスライザ（バトル中の《竜騎士》）
            return ctx.type === "attack" && battleEntries(ctx).some((e) => (e.card.race || []).includes("竜騎士"));
        case "BT01/0024": // メテオボルケーノ・シールド
            return ctx.type === "attack" && ctx.defenderOwner === owner && !player.field.center;
        case "BT01/0030": // 締め出し撃退術
            return ctx.type === "call" && ctx.callCard && ctx.callCard.size <= 2;
        case "BT01/0033": // インドアクラブダンス
            return player.drop.filter((c) => (c.race || []).includes("72柱")).length >= 6;
        case "BT01/0040": // ウェポンブレイカー
            return ctx.type === "attack" && ctx.defenderOwner === owner && ctx.attackerSlot === "item"
                && opponent.item && (opponent.item.race || []).includes("武器");
        case "BT01/0050": // 翼をください
            return fieldEntries(owner).length > 0 && !gameState.oncePerTurn[`${owner}:${card.id}`];
        case "BT01/0058": // 反逆の合図
            return ctx.type === "attack" && ctx.defenderOwner === owner
                && player.hand.some((c) => c.type === "monster" && c.uid !== card.uid
                    && canPay(owner, { gauge: card.cost.gauge + c.cost.gauge, life: card.cost.life + c.cost.life })
                    && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)));
        case "BT01/0059": // エクスプロージョン！
            return ctx.type === "spell";
        case "BT01/0072": // 桃フットフィンガー
            return fieldEntries(owner).length > 0;
        case "BT01/0087": // 中指立ててる女
            return allFieldEntries().some((e) => e.card.id !== "BT01/0027")
                || Boolean(player.item) || Boolean(opponent.item) || allSetEntries().length > 0;
        case "BT01/0101": // パラドックス・ギア（場の魔法＝設置魔法を破壊）
            return allSetEntries().length > 0;
        case "BT01/0088": // 音村シールド
            return ctx.type === "attack" && ctx.defenderOwner === owner;
        case "BT01/0102": // 正義の鉄拳
            return ctx.type === "attack" && battleEntries(ctx).length > 0;
        case "ZD01/0009": // ユースケースの体臭
            return allFieldEntries().some((e) => effPower(e.card) <= 3000);
        case "ZD01/0025": // 職業魔物使い
            return fieldEntries(owner).length > 0 && player.item && (player.item.race || []).includes("武器");
        default:
            return false;
    }
}

const COUNTER_SPELL_IDS = new Set([
    "BT01/0015", "BT01/0020", "BT01/0023", "BT01/0024", "BT01/0030", "BT01/0033",
    "BT01/0040", "BT01/0050", "BT01/0058", "BT01/0059", "BT01/0072", "BT01/0087",
    "BT01/0088", "BT01/0101", "BT01/0102", "ZD01/0009", "ZD01/0025"
]);

function battleEntries(ctx) {
    const entries = [];
    if (!ctx || ctx.type !== "attack") return entries;
    const attackerPlayer = gameState.players[ctx.attackerOwner];
    const attacker = ctx.attackerSlot === "item" ? attackerPlayer.item : attackerPlayer.field[ctx.attackerSlot];
    if (attacker && ctx.attackerSlot !== "item") entries.push({ owner: ctx.attackerOwner, slot: ctx.attackerSlot, card: attacker });
    if (ctx.defenderSlot && ctx.defenderSlot !== "player") {
        const defender = gameState.players[ctx.defenderOwner].field[ctx.defenderSlot];
        if (defender) entries.push({ owner: ctx.defenderOwner, slot: ctx.defenderSlot, card: defender });
    }
    return entries;
}

/* そのプレイヤーが今使える対抗（手札の魔法＋場の起動効果）一覧 */
function usableCounters(owner, ctx) {
    const player = gameState.players[owner];
    const entries = [];
    player.hand.forEach((card) => {
        if (card.type === "spell" && COUNTER_SPELL_IDS.has(card.id) && counterCardUsable(owner, card, ctx)) {
            entries.push({ kind: "hand", card });
        }
    });
    // 守護神河野：場からドロップへ置いて攻撃無効化
    if (ctx.type === "attack" && ctx.defenderOwner === owner) {
        fieldEntries(owner).forEach((entry) => {
            if (entry.card.id === "BT01/0028") entries.push({ kind: "field", card: entry.card, slot: entry.slot });
        });
    }
    // 移動：相手の攻撃中、レフト/ライトの《移動》モンスターをセンターへ移して攻撃を受ける
    if (ctx.type === "attack" && ctx.defenderOwner === owner && !player.field.center) {
        fieldEntries(owner).forEach((entry) => {
            if (entry.slot !== "center" && hasEffAbility(entry.card, "move")) {
                entries.push({ kind: "move", card: entry.card, slot: entry.slot });
            }
        });
    }
    // ハチ公：設置中、ライフ3以下でソウルから《武装騎竜》をコール
    if (player.life <= 3) {
        setEntries(owner).forEach((entry) => {
            if (entry.card.id === "BT01/0025"
                && entry.card.soul.some((c) => c.type === "monster" && hasRace(c, "武装騎竜")
                    && canPay(owner, c.cost)
                    && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)))) {
                entries.push({ kind: "set", card: entry.card });
            }
        });
    }
    // 太陽のグローブ：装備中、ゲージ1でそのターン攻撃力+2000
    if (ctx.type === "attack" && player.item && player.item.id === "BT01/0011" && player.gauge >= 1
        && !gameState.oncePerTurn[`${owner}:BT01/0011-activate`]) {
        entries.push({ kind: "item", card: player.item });
    }
    return entries;
}

async function chooseFieldTarget(owner, title, entries) {
    if (entries.length === 0) return null;
    const options = entries.map((entry, index) => ({
        label: `${ownerLabel(entry.owner)}の${entry.slot === "item" ? "装備" : slotLabel(entry.slot)}「${entry.card.name}」`,
        detail: entry.card.type === "monster"
            ? `攻${effPower(entry.card)} / 防${effDefense(entry.card)} / 打${effCritical(entry.card)} / サイズ${entry.card.size}`
            : `攻${effPower(entry.card)} / 打${effCritical(entry.card)}`,
        value: index
    }));
    const picked = await showChoiceDialog(title, "対象を選んでください。", options, "やめる");
    return picked === null ? null : entries[picked];
}

/* 対抗魔法1枚の解決。対象選択→コスト支払い→相手の対抗確認→効果。使えたら true */
async function resolveCounterSpell(owner, card, ctx) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    let target = null;
    let extra = null;

    // 対象が必要なものは支払い前に選ぶ
    if (card.id === "BT01/0015") {
        target = await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => e.card.size <= 2));
        if (!target) return false;
    } else if (card.id === "BT01/0023") {
        target = await chooseFieldTarget(owner, card.name, battleEntries(ctx).filter((e) => (e.card.race || []).includes("竜騎士")));
        if (!target) return false;
    } else if (card.id === "BT01/0072" || card.id === "ZD01/0025") {
        target = await chooseFieldTarget(owner, card.name, fieldEntries(owner));
        if (!target) return false;
        if (card.id === "ZD01/0025") {
            extra = await showChoiceDialog(card.name, "どちらを増やしますか？", [
                { label: `攻撃力+${effPower(player.item)}`, value: "power" },
                { label: `防御力+${effPower(player.item)}`, value: "defense" }
            ], "やめる");
            if (!extra) return false;
        }
    } else if (card.id === "BT01/0101") {
        target = await chooseFieldTarget(owner, card.name, allSetEntries());
        if (!target) return false;
    } else if (card.id === "BT01/0087") {
        const entries = [...allFieldEntries().filter((e) => e.card.id !== "BT01/0027"), ...allSetEntries()];
        ["self", "opponent"].forEach((o) => {
            if (gameState.players[o].item) entries.push({ owner: o, slot: "item", card: gameState.players[o].item });
        });
        target = await chooseFieldTarget(owner, card.name, entries);
        if (!target) return false;
    } else if (card.id === "BT01/0102") {
        target = await chooseFieldTarget(owner, card.name, battleEntries(ctx));
        if (!target) return false;
    } else if (card.id === "ZD01/0009") {
        target = await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => effPower(e.card) <= 3000));
        if (!target) return false;
    } else if (card.id === "BT01/0058") {
        const monsters = player.hand.filter((c) => c.type === "monster" && c.uid !== card.uid
            && canPay(owner, { gauge: card.cost.gauge + c.cost.gauge, life: card.cost.life + c.cost.life })
            && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)));
        const picked = await showChoiceDialog(card.name, "コールするモンスターを選んでください。",
            monsters.map((c, i) => ({ label: `「${c.name}」`, detail: `${describeCost(c.cost)} / サイズ${c.size} / 攻${c.power} 防${c.defense}`, value: i })), "やめる");
        if (picked === null) return false;
        const monster = monsters[picked];
        const slots = ["left", "center", "right"].filter((slot) => canSlotAcceptMonster(owner, slot, monster));
        const slotPicked = await showChoiceDialog(card.name, "コール先を選んでください。",
            slots.map((slot) => ({ label: slotLabel(slot), detail: player.field[slot] ? `「${player.field[slot].name}」と入れ替え` : "空き", value: slot })), "やめる");
        if (!slotPicked) return false;
        extra = { monster, slot: slotPicked };
    }

    const spellCost = effectiveSpellCost(owner, card);
    if (!canPay(owner, spellCost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }
    let discard = [];
    if (DISCARD_COST[card.id]) {
        discard = await chooseHandCards(owner, `${card.name}のコスト`, DISCARD_COST[card.id], card.uid);
        if (!discard) return false;
    }
    payCost(owner, spellCost);
    discardCards(owner, discard);
    const handIndex = player.hand.findIndex((c) => c.uid === card.uid);
    if (handIndex >= 0) player.hand.splice(handIndex, 1);
    player.drop.push(card);
    addLog(`${ownerLabel(owner)}が対抗「${card.name}」を使用（${describeCost(spellCost)}）。`, { toast: true });
    logCardEffect(card);

    // 相手がこの対抗魔法に対抗できるか確認
    if ((ctx.depth || 0) < 3 && !gameState.gameOver) {
        const subCtx = { type: "spell", spellCard: card, spellOwner: owner, depth: (ctx.depth || 0) + 1, negated: false };
        await openCounterWindow(opponentOwner, subCtx);
        if (subCtx.negated) {
            addLog(`「${card.name}」は無効化されました。`);
            render();
            return true;
        }
    }

    // 対抗への対抗で視点が相手へ移っていたら、効果の選択前に画面を戻してもらう
    await ensureCounterView(owner, ctx);
    await applyCounterEffect(owner, card, ctx, target, extra);
    render();
    return true;
}

async function applyCounterEffect(owner, card, ctx, target, extra) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0015":
            if (bounceEntry(target)) addLog(`「${target.card.name}」を持ち主の手札へ戻しました。`);
            break;
        case "BT01/0020": {
            const moved = deckTopToGauge(owner, 2);
            addLog(`デッキ上${moved}枚をゲージへ置きました（ゲージ：${player.gauge}）。`);
            break;
        }
        case "BT01/0023":
            addTempMod(target.card, { power: 3000, defense: 3000, abilities: ["counterattack"], duration: "battle" });
            addLog(`「${target.card.name}」はこのバトル中、攻撃力+3000・防御力+3000・反撃を得ました。`);
            break;
        case "BT01/0024": {
            ctx.negated = true;
            const moved = deckTopToGauge(owner, 1);
            addLog(`攻撃を無効化し、デッキ上${moved}枚をゲージへ置きました。`);
            break;
        }
        case "BT01/0030":
            ctx.negated = true;
            addLog(`「${ctx.callCard.name}」のコールを無効化しました。`);
            break;
        case "BT01/0033": {
            let called = 0;
            while (called < 3) {
                const candidates = player.drop.filter((c) => c.type === "monster" && c.size === 1
                    && (c.race || []).includes("72柱")
                    && ["left", "center", "right"].some((slot) => !player.field[slot] && canSlotAcceptMonster(owner, slot, c)));
                if (candidates.length === 0) break;
                const picked = await showChoiceDialog(card.name, `ドロップからコールする《72柱》を選んでください（${called}/3枚）。`,
                    candidates.map((c, i) => ({ label: `「${c.name}」`, detail: `攻${c.power} 防${c.defense} 打${c.critical}`, value: i })),
                    called > 0 ? "ここまでにする" : "コールしない");
                if (picked === null) break;
                const monster = candidates[picked];
                const slot = ["left", "center", "right"].find((s) => !player.field[s] && canSlotAcceptMonster(owner, s, monster));
                if (!slot) break;
                player.drop.splice(player.drop.findIndex((c) => c.uid === monster.uid), 1);
                monster.rest = false;
                monster.attacksThisTurn = 0;
                player.field[slot] = monster;
                called += 1;
                addLog(`ドロップから「${monster.name}」を${slotLabel(slot)}にコールしました。`);
            }
            const rest = player.drop.splice(0, player.drop.length);
            player.deck.push(...rest);
            shuffle(player.deck);
            addLog(`ドロップゾーンのカード${rest.length}枚をデッキに戻してシャッフルしました。`);
            break;
        }
        case "BT01/0040": {
            const opponent = gameState.players[opponentOwner];
            if (opponent.item) {
                addLog(`「${opponent.item.name}」を破壊しました。攻撃は不発になります。`);
                opponent.drop.push(opponent.item);
                opponent.item = null;
                ctx.negated = true;
            }
            if (player.item && (player.item.race || []).includes("武器")) {
                const hands = ["グー", "チョキ", "パー"];
                const mine = await showChoiceDialog("ジャンケン", "出す手を選んでください。",
                    hands.map((h, i) => ({ label: h, value: i })), "ジャンケンしない");
                if (mine !== null) {
                    const theirs = Math.floor(Math.random() * 3);
                    addLog(`ジャンケン：${ownerLabel(owner)}「${hands[mine]}」 vs ${ownerLabel(opponentOwner)}「${hands[theirs]}」`);
                    if ((mine - theirs + 3) % 3 === 2) {
                        addLog(`ジャンケンに勝ちました！「${player.item.name}」の打撃力分ダメージを与えます。`);
                        dealDamage(opponentOwner, effCritical(player.item));
                    } else {
                        addLog("ジャンケンに勝てませんでした。");
                    }
                }
            }
            break;
        }
        case "BT01/0050": {
            gameState.oncePerTurn[`${owner}:${card.id}`] = true;
            const entries = fieldEntries(owner);
            entries.forEach((entry) => bounceEntry(entry));
            addLog(`自分のモンスター${entries.length}枚を手札へ戻しました。`);
            break;
        }
        case "BT01/0058": {
            const { monster, slot } = extra;
            if (!canPay(owner, monster.cost)) {
                addLog("コールコストを払えませんでした。");
                break;
            }
            payCost(owner, monster.cost);
            player.hand.splice(player.hand.findIndex((c) => c.uid === monster.uid), 1);
            const existing = player.field[slot];
            if (existing) player.drop.push(existing);
            monster.rest = false;
            monster.attacksThisTurn = 0;
            player.field[slot] = monster;
            addTempMod(monster, { abilities: ["counterattack"], duration: "battle" });
            ctx.defenderSlot = slot;
            addLog(`「${monster.name}」を${slotLabel(slot)}にコールし、反撃を与え、攻撃対象をそのモンスターに変更しました。`);
            break;
        }
        case "BT01/0059":
            ctx.negated = true;
            addLog(`「${ctx.spellCard.name}」を無効化しました。`);
            break;
        case "BT01/0072": {
            const chess = (target.card.race || []).includes("チェス");
            const amount = chess ? 4000 : 1000;
            addTempMod(target.card, { power: amount, defense: amount, abilities: ["counterattack"], duration: "turn" });
            addLog(`「${target.card.name}」はそのターン中、攻撃力+${amount}・防御力+${amount}・反撃を得ました。`);
            break;
        }
        case "BT01/0087":
            if (bounceEntry(target)) addLog(`「${target.card.name}」を持ち主の手札へ戻しました。`);
            else addLog(`「${target.card.name}」は手札へ戻せませんでした。`);
            break;
        case "BT01/0101":
            destroySetCard(target.owner, target.card);
            break;
        case "BT01/0088":
            ctx.negated = true;
            addLog("攻撃を無効化しました。");
            break;
        case "BT01/0102": {
            const chess = (target.card.race || []).includes("チェス");
            const amount = chess ? 5000 : 3000;
            addTempMod(target.card, { power: amount, duration: "battle" });
            addLog(`「${target.card.name}」はこのバトル中、攻撃力+${amount}されました。`);
            break;
        }
        case "ZD01/0009":
            if (gameState.players[target.owner].field[target.slot] === target.card) {
                destroyMonster(target.owner, target.slot);
                addLog(`「${target.card.name}」を破壊しました。`);
            }
            break;
        case "ZD01/0025": {
            const amount = effPower(player.item);
            addTempMod(target.card, { [extra]: amount, abilities: ["counterattack"], duration: "turn" });
            addLog(`「${target.card.name}」はそのターン中、${extra === "power" ? "攻撃力" : "防御力"}+${amount}・反撃を得ました。`);
            break;
        }
        default:
            addLog("　※この効果は自動処理が未実装です。必要なら手動調整で反映してください。");
    }
    checkVictory();
}

let counterWindowDepth = 0;

/* 対抗確認ウィンドウ。使えるカードがなくても必ず暗転受け渡し＋確認を出す。
   視点は確認するプレイヤーへ切り替わり、戻りは呼び出し側の ensureCounterView
   （攻撃側確認・解決前の画面返却）で受け渡しを挟んで行う。 */
async function openCounterWindow(owner, ctx) {
    if (gameState.gameOver) return;
    counterWindowDepth += 1;
    gameState.pendingCounter = true;
    try {
        let firstCheck = true;
        while (!gameState.gameOver && !ctx.negated) {
            // 初回は必ず暗転受け渡し。2枚目以降は、対抗への対抗で視点が
            // 相手へ移っていた場合だけ受け渡し直す
            await showCounterHandoff(owner, ctx, { force: firstCheck });
            firstCheck = false;
            if (gameState.gameOver || ctx.negated) break;
            const options = usableCounters(owner, ctx);
            const situation = counterSituationText(owner, ctx);
            const picked = await showChoiceDialog(
                `${ownerLabel(owner)}の対抗確認`,
                options.length > 0
                    ? `${situation}対抗カードを使いますか？`
                    : `${situation}使える対抗カードはありません。「対抗しない」を選んでください。`,
                options.map((entry, i) => ({
                    label: entry.kind === "hand" ? `「${entry.card.name}」を使う` : `「${entry.card.name}」の効果を使う`,
                    detail: `${entry.kind === "hand" ? describeCost(effectiveSpellCost(owner, entry.card)) : entry.kind === "item" ? "コスト：ゲージ1" : entry.kind === "move" ? "センターへ移動" : entry.kind === "set" ? "設置魔法の起動効果" : "場からドロップへ"} ／ ${effectOneLine(entry.card)}`,
                    value: i
                })),
                "対抗しない"
            );
            if (picked === null) break;
            const entry = options[picked];
            let used = false;
            if (entry.kind === "hand") {
                used = await resolveCounterSpell(owner, entry.card, ctx);
            } else if (entry.kind === "field") {
                const player = gameState.players[owner];
                if (player.field[entry.slot] === entry.card) {
                    player.field[entry.slot] = null;
                    player.drop.push(entry.card);
                    ctx.negated = true;
                    addLog(`${ownerLabel(owner)}が「${entry.card.name}」をドロップゾーンに置き、攻撃を無効化しました。`, { toast: true });
                    used = true;
                }
            } else if (entry.kind === "move") {
                const player = gameState.players[owner];
                if (player.field[entry.slot] === entry.card && !player.field.center) {
                    player.field[entry.slot] = null;
                    player.field.center = entry.card;
                    if (ctx.defenderSlot === "player" || ctx.defenderSlot === entry.slot) ctx.defenderSlot = "center";
                    addLog(`${ownerLabel(owner)}の「${entry.card.name}」が移動でセンターへ移りました。`, { toast: true });
                    used = true;
                }
            } else if (entry.kind === "set") {
                used = await activateSetCard(owner, entry.card);
            } else if (entry.kind === "item") {
                const player = gameState.players[owner];
                if (player.item === entry.card && player.gauge >= 1) {
                    player.gauge -= 1;
                    gameState.oncePerTurn[`${owner}:BT01/0011-activate`] = true;
                    addTempMod(entry.card, { power: 2000, duration: "turn" });
                    addLog(`${ownerLabel(owner)}が「${entry.card.name}」の効果でゲージ1を払い、そのターン中攻撃力+2000しました。`, { toast: true });
                    used = true;
                }
            }
            render();
            if (!used) break;
        }
    } finally {
        counterWindowDepth = Math.max(0, counterWindowDepth - 1);
        gameState.pendingCounter = counterWindowDepth > 0;
        render();
    }
}


/* =========================================================
   設置魔法の起動効果
   ========================================================= */
async function activateSetCard(owner, card) {
    const player = gameState.players[owner];
    if (!(player.setCards || []).includes(card)) return false;
    switch (card.id) {
        case "BT01/0025": { // ハチ公
            if (player.life > 3) {
                addLog("「ハチ公」はライフ3以下のときに起動できます。", { toast: true, variant: "error" });
                return false;
            }
            const candidates = card.soul.filter((c) => c.type === "monster" && hasRace(c, "武装騎竜")
                && canPay(owner, c.cost)
                && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)));
            let monster = null;
            let slot = null;
            if (candidates.length > 0) {
                const picked = await showChoiceDialog(card.name, "ソウルからコールする《武装騎竜》を選んでください。",
                    candidates.map((c, i) => ({ label: `「${c.name}」`, detail: `${describeCost(c.cost)} / サイズ${c.size} / 攻${c.power} 防${c.defense}`, value: i })),
                    "コールしない");
                if (picked !== null) {
                    monster = candidates[picked];
                    const slots = ["left", "center", "right"].filter((sl) => canSlotAcceptMonster(owner, sl, monster));
                    slot = await showChoiceDialog(card.name, "コール先を選んでください。",
                        slots.map((sl) => ({ label: slotLabel(sl), detail: player.field[sl] ? `「${player.field[sl].name}」と入れ替え` : "空き", value: sl })), "やめる");
                    if (!slot) return false;
                }
            }
            const soulCards = card.soul.splice(0, card.soul.length);
            addLog(`「${card.name}」のソウル${soulCards.length}枚を公開しました：${soulCards.map((c) => `「${c.name}」`).join("、") || "なし"}`, { toast: true });
            if (monster) {
                payCost(owner, monster.cost);
                const existing = player.field[slot];
                if (existing) player.drop.push(existing);
                monster.rest = false;
                monster.attacksThisTurn = 0;
                player.field[slot] = monster;
                addLog(`ソウルから「${monster.name}」を${slotLabel(slot)}にコールしました。`);
            }
            soulCards.filter((c) => c !== monster).forEach((c) => player.drop.push(c));
            player.setCards.splice(player.setCards.findIndex((c) => c.uid === card.uid), 1);
            player.drop.push(card);
            addLog(`「${card.name}」はドロップゾーンへ置かれました。`);
            render();
            return true;
        }
        case "BT01/0060": { // 偶には実家に帰れ！
            if (gameState.oncePerTurn[`${owner}:BT01/0060-activate`]) {
                addLog("この起動効果は1ターンに1回だけ使えます。", { toast: true, variant: "error" });
                return false;
            }
            if (player.gauge < 1) {
                addLog("ゲージが不足しています。", { toast: true, variant: "error" });
                return false;
            }
            const targets = fieldEntries(owner).filter((e) => hasRace(e.card, "72柱") && e.card.id !== "BT01/0027");
            if (targets.length === 0) {
                addLog("手札に戻せる自分の《72柱》がいません。", { toast: true, variant: "error" });
                return false;
            }
            const target = await chooseFieldTarget(owner, card.name, targets);
            if (!target) return false;
            player.gauge -= 1;
            gameState.oncePerTurn[`${owner}:BT01/0060-activate`] = true;
            if (bounceEntry(target)) addLog(`ゲージ1を払い、「${target.card.name}」を手札に戻しました。`, { toast: true });
            render();
            return true;
        }
        case "BT01/0067": { // スリープ
            if (gameState.oncePerTurn[`${owner}:BT01/0067-activate`]) {
                addLog("この起動効果は1ターンに1回だけ使えます。", { toast: true, variant: "error" });
                return false;
            }
            if (player.gauge < 1) {
                addLog("ゲージが不足しています。", { toast: true, variant: "error" });
                return false;
            }
            player.gauge -= 1;
            gameState.oncePerTurn[`${owner}:BT01/0067-activate`] = true;
            addLog(`「${card.name}」の起動効果でゲージ1を払いました。`, { toast: true });
            gainLife(owner, 1);
            render();
            return true;
        }
        default:
            addLog(`「${card.name}」に起動できる効果はありません。`, { toast: true, variant: "error" });
            return false;
    }
}

/* =========================================================
   通常魔法の効果（対抗・設置以外）
   ========================================================= */
// 使用前に確認する条件・対象の有無。問題なければ null
function spellConditionError(owner, card) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0007":
            return player.drop.some((c) => hasRace(c, "72柱")) ? null : "ドロップゾーンに《72柱》がありません。";
        case "BT01/0019":
            return fieldEntries(opponentOwner).some((e) => effDefense(e.card) <= 5000)
                ? null : "相手の場に防御力5000以下のモンスターがいません。";
        case "BT01/0022":
            return fieldEntries(opponentOwner).length > 0 ? null : "相手の場にモンスターがいません。";
        case "BT01/0031":
            return gameState.oncePerTurn[`${owner}:BT01/0031`]
                ? "「エナジードリンク補給」は1ターンに1回だけ使えます。" : null;
        case "BT01/0070":
            return allFieldEntries().some((e) => e.card.size === 1) ? null : "場にサイズ1のモンスターがいません。";
        case "BT01/0099":
            return allFieldEntries().some((e) => e.card.size === 2) ? null : "場にサイズ2のモンスターがいません。";
        case "BT01/0100":
            return (gameState.players.self.item || gameState.players.opponent.item)
                ? null : "場にアイテムがありません。";
        case "ZD01/0023":
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            return allFieldEntries().length > 0 ? null : "場にモンスターがいません。";
        case "ZD01/0024":
            return player.drop.some((c) => c.type === "monster" && hasRace(c, "アーマナイト"))
                ? null : "ドロップゾーンに《アーマナイト》モンスターがありません。";
        default:
            return null;
    }
}

// 対象選択（コスト支払い・対抗確認の前）。キャンセル時は {cancelled:true}
async function chooseSpellTarget(owner, card) {
    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0022":
            return { target: await chooseFieldTarget(owner, card.name, fieldEntries(opponentOwner)) };
        case "BT01/0070":
            return { target: await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => e.card.size === 1)) };
        case "BT01/0099":
            return { target: await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => e.card.size === 2)) };
        case "ZD01/0023":
            return { target: await chooseFieldTarget(owner, card.name, allFieldEntries()) };
        case "BT01/0100": {
            const entries = ["self", "opponent"]
                .filter((o) => gameState.players[o].item)
                .map((o) => ({ owner: o, slot: "item", card: gameState.players[o].item }));
            return { target: await chooseFieldTarget(owner, card.name, entries) };
        }
        default:
            return {};
    }
}

async function applySpellEffect(owner, card, chosen) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    const target = chosen?.target;
    switch (card.id) {
        case "BT01/0007": { // 音村家全員集合！（条件は《72柱》2枚まで）
            let pickedCount = 0;
            while (pickedCount < 2) {
                const candidates = player.drop.filter((c) => hasRace(c, "72柱"));
                if (candidates.length === 0) break;
                const picked = await showChoiceDialog(card.name,
                    `ドロップから手札に加える《72柱》を選んでください（${pickedCount}/2枚）。`,
                    candidates.map((c, i) => ({ label: `「${c.name}」`, detail: getCardTypeName(c.type), value: i })),
                    pickedCount > 0 ? "ここまでにする" : "加えない");
                if (picked === null) break;
                const pickedCard = candidates[picked];
                player.drop.splice(player.drop.findIndex((c) => c.uid === pickedCard.uid), 1);
                player.hand.push(pickedCard);
                pickedCount += 1;
                addLog(`ドロップから「${pickedCard.name}」を手札に加えました。`);
            }
            break;
        }
        case "BT01/0019": { // マダンテ
            const targets = fieldEntries(opponentOwner).filter((e) => effDefense(e.card) <= 5000);
            targets.forEach((entry) => {
                destroyMonster(entry.owner, entry.slot);
                addLog(`「${entry.card.name}」を破壊しました。`);
            });
            break;
        }
        case "BT01/0022":
        case "BT01/0070":
        case "BT01/0099":
        case "ZD01/0023":
            if (target && gameState.players[target.owner].field[target.slot] === target.card) {
                destroyMonster(target.owner, target.slot);
                addLog(`「${target.card.name}」を破壊しました。`);
            } else {
                addLog("対象が場を離れたため、効果は不発になりました。");
            }
            break;
        case "BT01/0031":
            gameState.oncePerTurn[`${owner}:BT01/0031`] = true;
            drawCards(owner, 2);
            break;
        case "BT01/0057":
            addLog("相手に1ダメージ。", { toast: true });
            dealDamage(opponentOwner, 1);
            break;
        case "BT01/0100":
            if (target && gameState.players[target.owner].item === target.card) {
                gameState.players[target.owner].item = null;
                gameState.players[target.owner].drop.push(target.card);
                addLog(`アイテム「${target.card.name}」を破壊しました。`);
            } else {
                addLog("対象が場を離れたため、効果は不発になりました。");
            }
            break;
        case "PR/0013":
            drawCards(owner, 2);
            break;
        case "PR/0014": { // バディブースト
            let moved = deckTopToGauge(owner, 1);
            const buddyOnField = fieldEntries(owner).some((e) => e.card.isBuddy || e.card.id === player.buddyCardId);
            if (buddyOnField) moved += deckTopToGauge(owner, 1);
            addLog(`デッキ上${moved}枚をゲージへ置きました（ゲージ：${player.gauge}）。`);
            break;
        }
        case "ZD01/0008":
            gainLife(owner, 2);
            break;
        case "ZD01/0024": {
            const candidates = player.drop.filter((c) => c.type === "monster" && hasRace(c, "アーマナイト"));
            const picked = await showChoiceDialog(card.name, "手札に加える《アーマナイト》を選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: `サイズ${c.size} / 攻${c.power} 防${c.defense}`, value: i })), "加えない");
            if (picked !== null) {
                const pickedCard = candidates[picked];
                player.drop.splice(player.drop.findIndex((c) => c.uid === pickedCard.uid), 1);
                player.hand.push(pickedCard);
                addLog(`ドロップから「${pickedCard.name}」を手札に加えました。`);
            }
            break;
        }
        default:
            return false;
    }
    checkVictory();
    return true;
}

const IMPLEMENTED_SPELL_IDS = new Set([
    "BT01/0007", "BT01/0019", "BT01/0022", "BT01/0031", "BT01/0057", "BT01/0070",
    "BT01/0099", "BT01/0100", "PR/0013", "PR/0014", "ZD01/0008", "ZD01/0023", "ZD01/0024"
]);


/* =========================================================
   コール追加コスト・登場時効果
   ========================================================= */
// ゲージ/ライフ以外の追加コールコスト定義
const CALL_EXTRA_COST = {
    "BT01/0001": { soulFromDeck: 1 },
    "BT01/0008": { sacrifice: 1 },
    "BT01/0018": { sacrifice: 1, soulFromDeck: 2 },
    "BT01/0039": { soulFromDropRace: "アーマナイト" },
    "BT01/0043": { soulFromDropRace: "チェス" },
    "PR/0001": { soulFromDeck: 1 },
    "OR01/0001": { destroyOwnSize: 3, soulFromDeck: 3 }
};

function callConditionError(owner, card) {
    const player = gameState.players[owner];
    if (card.id === "BT01/0089") {
        const kinds = new Set(player.drop.filter((c) => hasRace(c, "デュエルドラゴン")).map((c) => c.id));
        if (kinds.size < 4) {
            return `ドロップゾーンの《デュエルドラゴン》が4種類未満（現在${kinds.size}種類）のためコールできません。`;
        }
    }
    const extra = CALL_EXTRA_COST[card.id];
    if (extra?.sacrifice && fieldEntries(owner).length < extra.sacrifice) {
        return "コールコストでドロップへ置く自分のモンスターがいません。";
    }
    if (extra?.soulFromDropRace
        && !player.drop.some((c) => hasRace(c, extra.soulFromDropRace))) {
        return `ドロップゾーンに《${extra.soulFromDropRace}》がありません。`;
    }
    if (extra?.destroyOwnSize) {
        const total = fieldEntries(owner).reduce((sum, e) => sum + e.card.size, 0);
        if (total < extra.destroyOwnSize) {
            return `破壊する自分のモンスターの合計サイズが${extra.destroyOwnSize}未満（現在${total}）のためコールできません。`;
        }
    }
    return null;
}

// 追加コストの対象選択。キャンセル時 null、不要な場合は {}
async function chooseCallExtras(owner, card) {
    const player = gameState.players[owner];
    const extra = CALL_EXTRA_COST[card.id];
    if (!extra) return {};
    const chosen = {};
    if (extra.sacrifice) {
        const target = await chooseFieldTarget(owner, `${card.name}のコールコスト`, fieldEntries(owner));
        if (!target) return null;
        chosen.sacrifice = target;
    }
    if (extra.soulFromDropRace) {
        const candidates = player.drop.filter((c) => hasRace(c, extra.soulFromDropRace));
        const picked = await showChoiceDialog(card.name,
            `ソウルに入れるドロップの《${extra.soulFromDropRace}》を選んでください。`,
            candidates.map((c, i) => ({ label: `「${c.name}」`, detail: getCardTypeName(c.type), value: i })), "やめる");
        if (picked === null) return null;
        chosen.soulFromDrop = candidates[picked];
    }
    if (extra.destroyOwnSize) {
        chosen.destroyOwn = [];
        let total = 0;
        while (total < extra.destroyOwnSize) {
            const candidates = fieldEntries(owner)
                .filter((e) => !chosen.destroyOwn.some((c) => c.card.uid === e.card.uid));
            if (candidates.length === 0) return null;
            const target = await chooseFieldTarget(owner,
                `${card.name}のコールコスト（合計サイズ${total}/${extra.destroyOwnSize}）`, candidates);
            if (!target) return null;
            chosen.destroyOwn.push(target);
            total += target.card.size;
        }
    }
    return chosen;
}

// コール成立後に追加コストを反映する
function applyCallExtras(owner, card, chosen) {
    const player = gameState.players[owner];
    const extra = CALL_EXTRA_COST[card.id];
    if (!extra || !chosen) return;
    if (chosen.sacrifice && player.field[chosen.sacrifice.slot] === chosen.sacrifice.card) {
        player.field[chosen.sacrifice.slot] = null;
        player.drop.push(chosen.sacrifice.card);
        addLog(`コールコストで「${chosen.sacrifice.card.name}」をドロップゾーンへ置きました。`);
    }
    (chosen.destroyOwn || []).forEach((entry) => {
        if (player.field[entry.slot] === entry.card) {
            destroyMonster(owner, entry.slot);
            addLog(`コールコストで「${entry.card.name}」を破壊しました。`);
        }
    });
    if (chosen.soulFromDrop) {
        const index = player.drop.findIndex((c) => c.uid === chosen.soulFromDrop.uid);
        if (index >= 0) {
            player.drop.splice(index, 1);
            card.soul.push(chosen.soulFromDrop);
            addLog(`ドロップの「${chosen.soulFromDrop.name}」をソウルへ入れました。`);
        }
    }
    if (extra.soulFromDeck) {
        let moved = 0;
        for (let i = 0; i < extra.soulFromDeck && player.deck.length > 0; i += 1) {
            card.soul.push(player.deck.shift());
            moved += 1;
        }
        if (moved > 0) addLog(`デッキ上${moved}枚をソウルへ入れました（ソウル${card.soul.length}枚）。`);
    }
}

async function askOptional(owner, card, message) {
    const picked = await showChoiceDialog(card.name, message,
        [{ label: "使う", value: true }], "使わない");
    return picked === true;
}

async function onCallEffects(owner, card, slot) {
    // BW-ON-CALL-TRIGGERS v1
    if (window.BuddyCallTriggers) await window.BuddyCallTriggers.runOnCall(owner, card, slot);
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0004": { // 堕天使ライル
            millCards(owner, 3);
            millCards(opponentOwner, 3);
            if (fieldEntries(owner).some((e) => hasRace(e.card, "72柱"))
                && fieldEntries(opponentOwner).length > 0) {
                const target = await chooseFieldTarget(owner, card.name, fieldEntries(opponentOwner));
                if (target) {
                    destroyMonster(target.owner, target.slot);
                    addLog(`「${target.card.name}」を破壊しました。`);
                }
            }
            break;
        }
        case "BT01/0006": { // 意外とインドアなアグリゲート
            if (player.hand.length === 0 || allFieldEntries().length === 0) break;
            if (!await askOptional(owner, card, "手札1枚を捨てて、場のモンスター1枚を破壊しますか？")) break;
            const discard = await chooseHandCards(owner, card.name, 1, null);
            if (!discard) break;
            const target = await chooseFieldTarget(owner, card.name, allFieldEntries());
            if (!target) break;
            discardCards(owner, discard);
            destroyMonster(target.owner, target.slot);
            addLog(`「${target.card.name}」を破壊しました。`);
            break;
        }
        case "BT01/0009": { // 竜を乗りこなす者・ラッセン
            const candidates = player.hand.filter((c) => hasRace(c, "竜騎士"));
            if (candidates.length === 0) break;
            if (!await askOptional(owner, card, "手札の《竜騎士》1枚を公開してゲージに置き、1枚引きますか？")) break;
            const picked = await showChoiceDialog(card.name, "公開する《竜騎士》を選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: getCardTypeName(c.type), value: i })), "やめる");
            if (picked === null) break;
            const revealed = candidates[picked];
            player.hand.splice(player.hand.findIndex((c) => c.uid === revealed.uid), 1);
            player.gauge += 1;
            addLog(`「${revealed.name}」を公開してゲージに置きました（ゲージ：${player.gauge}）。`);
            drawCards(owner, 1);
            break;
        }
        case "BT01/0013": // 交渉の神・モラクス
            if (player.gauge >= 1 && await askOptional(owner, card, "ゲージ1を払って1枚引きますか？")) {
                player.gauge -= 1;
                drawCards(owner, 1);
            }
            break;
        case "BT01/0027": { // 冬が嫌いなトナカイ
            const candidates = player.hand.filter((c) => isSetSpell(c)
                && !( ["BT01/0051", "BT01/0066"].includes(c.id)
                    && (player.setCards || []).some((set) => set.id === c.id)));
            if (candidates.length === 0) break;
            if (!await askOptional(owner, card, "手札から『設置』を持つ魔法1枚を使用コストを払わず使いますか？")) break;
            const picked = await showChoiceDialog(card.name, "設置する魔法を選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: effectOneLine(c), value: i })), "やめる");
            if (picked === null) break;
            const setCard = candidates[picked];
            player.hand.splice(player.hand.findIndex((c) => c.uid === setCard.uid), 1);
            setCard.soul = [];
            const soulCount = setCard.id === "BT01/0025" ? 3 : setCard.id === "BT01/0032" ? 2 : 0;
            for (let i = 0; i < soulCount && player.deck.length > 0; i += 1) {
                setCard.soul.push(player.deck.shift());
            }
            player.setCards.push(setCard);
            addLog(`「${setCard.name}」を使用コストなしで設置しました${soulCount > 0 ? `（ソウル${setCard.soul.length}枚）` : ""}。`);
            break;
        }
        case "BT01/0029": // 音村YOSHIKI
            if (player.deck.length > 0
                && await askOptional(owner, card, "デッキ上1枚をゲージに置きますか？（置いたら相手ターン終了時にこのカードを破壊）")) {
                const moved = deckTopToGauge(owner, 1);
                addLog(`デッキ上${moved}枚をゲージに置きました（ゲージ：${player.gauge}）。`);
                gameState.scheduledDestroys.push({ owner, uid: card.uid, whenOwnerEnds: opponentOwner });
            }
            break;
        case "BT01/0038":
        case "BT01/0062": // ビーストオーラ
            if ((slot === "left" || slot === "right") && player.gauge >= 1
                && await askOptional(owner, card, "ゲージ1を払ってライフ+1しますか？")) {
                player.gauge -= 1;
                gainLife(owner, 1);
            }
            break;
        default:
            break;
    }
    checkVictory();
    render();
}


/* =========================================================
   場のカードの起動効果（モンスター・アイテム）
   ========================================================= */
function activatableFieldCard(owner, card) {
    const player = gameState.players[owner];
    switch (card.id) {
        case "BT01/0011": // 太陽のグローブ
            return player.gauge >= 1 && !gameState.oncePerTurn[`${owner}:BT01/0011-activate`];
        case "BT01/0034": // エヴォスペルキャスター
        case "BT01/0061": // 祭りの射的銃
            return !card.rest;
        case "BT01/0105": // 世界樹を守る聖竜
            return player.gauge >= 2;
        case "TD02/0003": // ホワイトケルベロス
            return fieldEntries(owner).some((e) => e.card !== card && e.card.size <= 1 && hasRace(e.card, "アーマナイト"))
                || (card.soul.length > 0 && fieldEntries(otherOwner(owner)).length > 0);
        default:
            return false;
    }
}

async function activateFieldCard(owner, card) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0011":
            if (player.gauge < 1 || gameState.oncePerTurn[`${owner}:BT01/0011-activate`]) return false;
            player.gauge -= 1;
            gameState.oncePerTurn[`${owner}:BT01/0011-activate`] = true;
            addTempMod(card, { power: 2000, duration: "turn" });
            addLog(`「${card.name}」の起動効果でゲージ1を払い、そのターン中攻撃力+2000しました。`, { toast: true });
            break;
        case "BT01/0034":
            if (card.rest) return false;
            card.rest = true;
            addLog(`「${card.name}」をレストして相手に1ダメージ。`, { toast: true });
            dealDamage(opponentOwner, 1);
            break;
        case "BT01/0061": {
            if (card.rest) return false;
            let target = null;
            if (fieldEntries(owner).length > 0) {
                target = await chooseFieldTarget(owner, card.name, fieldEntries(owner));
                if (!target) return false;
            }
            card.rest = true;
            addLog(`「${card.name}」をレストして相手に1ダメージ。`, { toast: true });
            dealDamage(opponentOwner, 1);
            if (target && player.field[target.slot] === target.card) {
                addTempMod(target.card, { power: 3000, duration: "turn" });
                addLog(`「${target.card.name}」はそのターン中、攻撃力+3000されました。`);
            }
            break;
        }
        case "BT01/0105": { // ジャックナイフ種族は現カードプールに存在しないため通常は不発
            if (player.gauge < 2) return false;
            const candidates = player.deck.filter((c) => c.type === "monster"
                && (c.race || []).some((race) => race.includes("ジャックナイフ")));
            if (candidates.length === 0) {
                addLog("デッキに種族/属性に「ジャックナイフ」を含むモンスターがいないため、効果は不発です（ゲージは払いません）。",
                    { toast: true, variant: "error" });
                return false;
            }
            const picked = await showChoiceDialog(card.name, "重ねてコールするモンスターを選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: `サイズ${c.size} / 攻${c.power} 防${c.defense}`, value: i })), "やめる");
            if (picked === null) return false;
            const monster = candidates[picked];
            const slot = ["left", "center", "right"].find((sl) => player.field[sl] === card);
            if (!slot) return false;
            player.gauge -= 2;
            player.deck.splice(player.deck.findIndex((c) => c.uid === monster.uid), 1);
            monster.soul = [card, ...(card.soul || [])];
            card.soul = [];
            monster.rest = false;
            monster.attacksThisTurn = 0;
            player.field[slot] = monster;
            shuffle(player.deck);
            addLog(`ゲージ2を払い、「${monster.name}」を「${card.name}」の上に重ねてコールし、デッキをシャッフルしました。`, { toast: true });
            break;
        }
        case "TD02/0003": {
            const options = [];
            if (fieldEntries(owner).some((e) => e.card !== card && e.card.size <= 1 && hasRace(e.card, "アーマナイト"))) {
                options.push({ label: "自分のサイズ1以下の《アーマナイト》1枚をソウルへ入れる", value: "soul" });
            }
            if (card.soul.length > 0 && fieldEntries(opponentOwner).length > 0) {
                options.push({ label: "ソウル1枚を捨てて相手のモンスター1枚を破壊（フルファイヤー）", value: "fire" });
            }
            if (options.length === 0) return false;
            const mode = await showChoiceDialog(card.name, "起動効果を選んでください。", options, "やめる");
            if (!mode) return false;
            if (mode === "soul") {
                const target = await chooseFieldTarget(owner, card.name,
                    fieldEntries(owner).filter((e) => e.card !== card && e.card.size <= 1 && hasRace(e.card, "アーマナイト")));
                if (!target) return false;
                player.field[target.slot] = null;
                target.card.tempMods = [];
                card.soul.push(target.card);
                addLog(`「${target.card.name}」を「${card.name}」のソウルへ入れました（ソウル${card.soul.length}枚）。`, { toast: true });
            } else {
                const target = await chooseFieldTarget(owner, card.name, fieldEntries(opponentOwner));
                if (!target) return false;
                const soulCard = card.soul.pop();
                player.drop.push(soulCard);
                addLog(`ソウルの「${soulCard.name}」を捨てました。`);
                destroyMonster(target.owner, target.slot);
                addLog(`「${target.card.name}」を破壊しました。`, { toast: true });
            }
            break;
        }
        default:
            return false;
    }
    checkVictory();
    render();
    return true;
}

async function callMonster(owner, handIndex, slot) {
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
    const conditionError = callConditionError(owner, card);
    if (conditionError) {
        addLog(`「${card.name}」は${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
    const chosenExtras = await chooseCallExtras(owner, card);
    if (chosenExtras === null) return false;

    payCost(owner, card.cost);
    const currentIndex = player.hand.findIndex((c) => c.uid === card.uid);
    if (currentIndex >= 0) player.hand.splice(currentIndex, 1);
    clearSelection();
    addLog(`${ownerLabel(owner)}が「${card.name}」を${slotLabel(slot)}にコール宣言（${describeCost(card.cost)}）。`, { toast: true });
    const ctx = { type: "call", callCard: card, callOwner: owner, depth: 0, negated: false };
    await openCounterWindow(otherOwner(owner), ctx);
    // 解決前に画面をターンプレイヤーへ戻してもらう（暗転受け渡し）
    await ensureCounterView(owner, ctx);
    if (ctx.negated) {
        player.drop.push(card);
        addLog(`「${card.name}」は登場せず、ドロップゾーンへ置かれました。`);
        render();
        return true;
    }
    if (existing) player.drop.push(existing);
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    addLog(`${ownerLabel(owner)}が「${card.name}」を${slotLabel(slot)}にコール（${describeCost(card.cost)}）。`, { toast: true });
    if (existing) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    applyCallExtras(owner, card, chosenExtras);
    render();
    await onCallEffects(owner, card, slot);
    return true;
}

async function callBuddyMonster(owner, slot) {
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
    const conditionError = callConditionError(owner, card);
    if (conditionError) {
        addLog(`「${card.name}」は${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
    const chosenExtras = await chooseCallExtras(owner, card);
    if (chosenExtras === null) return false;

    payCost(owner, card.cost);
    player.buddy = null;
    clearSelection();
    addLog(`${ownerLabel(owner)}がバディ「${card.name}」を${slotLabel(slot)}にコール宣言（${describeCost(card.cost)}）。`, { toast: true });
    const ctx = { type: "call", callCard: card, callOwner: owner, depth: 0, negated: false };
    await openCounterWindow(otherOwner(owner), ctx);
    // 解決前に画面をターンプレイヤーへ戻してもらう（暗転受け渡し）
    await ensureCounterView(owner, ctx);
    if (ctx.negated) {
        player.drop.push(card);
        addLog(`バディ「${card.name}」は登場せず、ドロップゾーンへ置かれました。`);
        render();
        return true;
    }
    if (existing) player.drop.push(existing);
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    addLog(`${ownerLabel(owner)}がバディ「${card.name}」を${slotLabel(slot)}にコール（${describeCost(card.cost)}）。`, { toast: true });
    if (existing) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    applyCallExtras(owner, card, chosenExtras);
    render();
    await onCallEffects(owner, card, slot);
    return true;
}

async function equipItem(owner, handIndex) {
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
    let discard = [];
    if (DISCARD_COST[card.id]) {
        if (player.hand.length <= DISCARD_COST[card.id]) {
            addLog("捨てる手札がありません。", { toast: true, variant: "error" });
            return false;
        }
        discard = await chooseHandCards(owner, `${card.name}の装備コスト`, DISCARD_COST[card.id], card.uid);
        if (!discard) return false;
    }

    payCost(owner, card.cost);
    discardCards(owner, discard);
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

async function useSpell(owner, handIndex) {
    if (gameState.pendingCounter) return false;
    if (gameState.gameOver || gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer) {
        addLog("魔法は自分のメインフェイズに使用できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "spell") return false;

    // 対抗魔法はメインフェイズでも使えるものだけ、対抗解決ルートで処理する
    if (COUNTER_SPELL_IDS.has(card.id)) {
        const ctx = { type: "main", depth: 0, negated: false };
        if (!counterCardUsable(owner, card, ctx)) {
            addLog(`「${card.name}」は今のタイミングでは使えません（条件・対象・コストを確認してください）。`, { toast: true, variant: "error" });
            return false;
        }
        clearSelection();
        return resolveCounterSpell(owner, card, ctx);
    }

    const spellCost = effectiveSpellCost(owner, card);
    if (!canPay(owner, spellCost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }
    const conditionError = spellConditionError(owner, card);
    if (conditionError) {
        addLog(`「${card.name}」は使用できません。${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
    if (isSetSpell(card) && ["BT01/0051", "BT01/0066"].includes(card.id)
        && (player.setCards || []).some((c) => c.id === card.id)) {
        addLog(`「${card.name}」は自分の場に1枚だけ設置できます。`, { toast: true, variant: "error" });
        return false;
    }
    if (DISCARD_COST[card.id] && player.hand.length <= DISCARD_COST[card.id]) {
        addLog("捨てる手札がありません。", { toast: true, variant: "error" });
        return false;
    }

    const chosen = await chooseSpellTarget(owner, card);
    if (chosen.target === null && ["BT01/0022", "BT01/0070", "BT01/0099", "BT01/0100", "ZD01/0023"].includes(card.id)) {
        return false;
    }
    let discard = [];
    if (DISCARD_COST[card.id]) {
        discard = await chooseHandCards(owner, `${card.name}のコスト`, DISCARD_COST[card.id], card.uid);
        if (!discard) return false;
    }

    payCost(owner, spellCost);
    discardCards(owner, discard);
    const currentIndex = player.hand.findIndex((c) => c.uid === card.uid);
    if (currentIndex >= 0) player.hand.splice(currentIndex, 1);
    clearSelection();
    const setSpell = isSetSpell(card);
    if (!setSpell) player.drop.push(card);
    addLog(`${ownerLabel(owner)}が魔法「${card.name}」を${setSpell ? "設置" : "使用"}（${describeCost(spellCost)}）。`, { toast: true });
    logCardEffect(card);

    const ctx = { type: "spell", spellCard: card, spellOwner: owner, depth: 0, negated: false };
    await openCounterWindow(otherOwner(owner), ctx);
    // 解決前に画面をターンプレイヤーへ戻してもらう（暗転受け渡し）
    await ensureCounterView(owner, ctx);
    if (ctx.negated) {
        if (setSpell) player.drop.push(card);
        addLog(`「${card.name}」の効果は無効化されました。`);
        render();
        return true;
    }

    if (setSpell) {
        card.soul = [];
        const soulCount = card.id === "BT01/0025" ? 3 : card.id === "BT01/0032" ? 2 : 0;
        for (let i = 0; i < soulCount && player.deck.length > 0; i += 1) {
            card.soul.push(player.deck.shift());
        }
        player.setCards.push(card);
        addLog(`「${card.name}」を設置しました${soulCount > 0 ? `（ソウル${card.soul.length}枚）` : ""}。`);
        if (["BT01/0051", "BT01/0066"].includes(card.id)) {
            addLog("　※連携攻撃が未実装のため、このカードの誘発効果は現在発動しません。");
        }
    } else if (IMPLEMENTED_SPELL_IDS.has(card.id)) {
        await applySpellEffect(owner, card, chosen);
    } else if (Array.isArray(card.actions) && card.actions.length > 0 && globalThis.ActionEngine) {
        globalThis.ActionEngine.enqueueEffect({
            cost: [],
            actions: card.actions
        }, {
            actor: owner,
            sourceCard: card,
            sourceUid: card.uid
        });
    } else {
        addLog("　※この効果は自動処理が未実装です。必要なら手動調整で反映してください。");
    }
    render();
    return true;
}

/* =========================================================
   必殺技
   - 条件を満たさないときはコストを払わず、理由をトーストとログで表示する
   - 攻撃する必殺技（王手！！／ドリルライナー）は pendingFinisherAttack を立て、
     通常のアタック操作（クリック／ドラッグ）で攻撃するまでフェイズを進められない
   ========================================================= */
function hasRace(card, race) {
    return Boolean(card) && Array.isArray(card.race) && card.race.includes(race);
}

function standChessEntries(owner) {
    return fieldEntries(owner).filter((entry) => hasRace(entry.card, "チェス") && !entry.card.rest);
}

// 使用条件を満たさない理由を返す。満たす場合は null。未知の必殺技は条件なし扱い。
function finisherConditionError(owner, card) {
    const player = gameState.players[owner];
    const opponent = gameState.players[otherOwner(owner)];
    switch (card.id) {
        case "BT01/0016":
            if (!hasRace(player.field.center, "72柱")) {
                return "自分のセンターに《72柱》がいないため使用できません。";
            }
            return null;
        case "TD01/0015":
            if (opponent.life > 4) return "相手ライフが4以下でないため使用できません。";
            if (player.field.center || opponent.field.center) {
                return "自分のセンターと相手のセンターの両方が空でないため使用できません。";
            }
            return null;
        case "BT01/0074": {
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            const chessKinds = new Set(
                player.drop.filter((dropCard) => hasRace(dropCard, "チェス")).map((dropCard) => dropCard.id)
            );
            if (chessKinds.size < 5) {
                return `ドロップゾーンの《チェス》が5種類未満（現在${chessKinds.size}種類）のため使用できません。`;
            }
            if (opponent.life > 4) return "相手ライフが4以下でないため使用できません。";
            if (standChessEntries(owner).length === 0) {
                return "スタンドしている自分の《チェス》モンスターがいないため使用できません。";
            }
            return null;
        }
        case "TD02/0015":
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            if (!hasRace(player.item, "武器")) {
                return "《武器》のアイテムを装備していないため使用できません。";
            }
            if (player.item.rest) return "装備している《武器》がレストしているため使用できません。";
            return null;
        default:
            return null;
    }
}

function useFinisher(owner, handIndex) {
    if (gameState.pendingCounter || gameState.pendingFinisherAttack) {
        addLog("必殺技による攻撃が終わるまで、別の必殺技は使用できません。", { toast: true, variant: "error" });
        return false;
    }
    if (gameState.gameOver || gameState.phaseIndex !== 3 || owner !== gameState.currentPlayer) {
        addLog("必殺技は自分のファイナルフェイズにのみ使用できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "finisher") return false;

    const conditionError = finisherConditionError(owner, card);
    if (conditionError) {
        addLog(`「${card.name}」は${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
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

    const opponentOwner = otherOwner(owner);
    switch (card.id) {
        case "BT01/0016":
            addLog(`「${card.name}」の効果で相手に3ダメージ。`, { toast: true });
            dealDamage(opponentOwner, 3);
            break;
        case "TD01/0015":
            addLog(`「${card.name}」の効果で相手に4ダメージ（無効化されず、ダメージは減らない）。`, { toast: true });
            dealDamage(opponentOwner, 4, { unreducible: true });
            break;
        case "BT01/0074":
            gameState.pendingFinisherAttack = { owner, cardId: card.id, kind: "chess" };
            addLog("攻撃するカードを選んでください（スタンド中の《チェス》1枚）。ダメージを与えたら勝利します。", { toast: true });
            break;
        case "TD02/0015":
            addTempMod(player.item, {
                power: 4000, critical: 2, abilities: ["penetrate"], duration: "finisher"
            });
            gameState.pendingFinisherAttack = { owner, cardId: card.id, kind: "weapon" };
            addLog(`「${player.item.name}」は攻撃力+4000・打撃力+2・貫通を得ました。攻撃するカードを選んでください。`, { toast: true });
            break;
        default:
            if (!(Array.isArray(card.actions) && card.actions.length > 0)) {
                addLog("　※この効果は自動処理が未実装です。必要なら手動調整で反映してください。");
            }
            break;
    }
    render();
    return true;
}

// 必殺技による攻撃の攻撃元として選べるか
function isFinisherAttackerSlot(owner, slot) {
    const pending = gameState.pendingFinisherAttack;
    if (!pending || pending.owner !== owner) return false;
    const player = gameState.players[owner];
    if (pending.kind === "weapon") {
        return slot === "item" && hasRace(player.item, "武器") && !player.item.rest;
    }
    const monster = player.field[slot];
    return hasRace(monster, "チェス") && !monster.rest;
}

function canAttackerAttack(owner, slot) {
    if (gameState.gameOver || owner !== gameState.currentPlayer) {
        return false;
    }
    // 必殺技による攻撃待ち：ファイナルフェイズでも、対象カードだけ攻撃できる
    if (gameState.pendingFinisherAttack) {
        if (!isFinisherAttackerSlot(owner, slot)) return false;
        const pendingCard = slot === "item"
            ? gameState.players[owner].item
            : gameState.players[owner].field[slot];
        return !(globalThis.ActionEngine?.hasRestriction(pendingCard, "CANNOT_ATTACK", "CURRENT_TURN") ||
            globalThis.ActionEngine?.hasRestriction(pendingCard, "CANNOT_ATTACK", "PERMANENT"));
    }
    if (gameState.phaseIndex !== 2) {
        return false;
    }
    if (gameState.turnNumber === 1 && owner === "self" && gameState.attacksThisTurn >= 1) {
        return false;
    }
    const player = gameState.players[owner];
    if (slot === "item") {
        if (!player.item || player.field.center) return false;
        const maxAttacks = hasEffAbility(player.item, "doubleattack") ? 2 : 1;
        return player.item.attacksThisTurn < maxAttacks;
    }
    const monster = player.field[slot];
    if (!monster) return false;
    if (globalThis.ActionEngine?.hasRestriction(monster, "CANNOT_ATTACK", "CURRENT_TURN") ||
        globalThis.ActionEngine?.hasRestriction(monster, "CANNOT_ATTACK", "PERMANENT")) {
        return false;
    }
    const maxAttacks = hasEffAbility(monster, "doubleattack") ? 2 : 1;
    return monster.attacksThisTurn < maxAttacks;
}

async function attackMonster(attackerOwner, attackerSlot, defenderSlot = "player") {
    if (gameState.pendingCounter) return false;
    if (gameState.gameOver) return false;
    const finisherAttack = gameState.pendingFinisherAttack;
    if (finisherAttack) {
        if (attackerOwner !== finisherAttack.owner || !isFinisherAttackerSlot(attackerOwner, attackerSlot)) {
            addLog(
                finisherAttack.kind === "chess"
                    ? "「王手！！」ではスタンド中の《チェス》モンスターでしか攻撃できません。"
                    : "「怒りの貫きドリルライナー」では《武器》でしか攻撃できません。",
                { toast: true, variant: "error" }
            );
            return false;
        }
    } else if (gameState.phaseIndex !== 2 || attackerOwner !== gameState.currentPlayer) {
        addLog("攻撃は自分のアタックフェイズに行えます。", { toast: true, variant: "error" });
        return false;
    }

    const defenderOwner = otherOwner(attackerOwner);
    const attackerPlayer = gameState.players[attackerOwner];
    const isPlayerAttack = attackerSlot === "item";
    const attacker = isPlayerAttack ? attackerPlayer.item : attackerPlayer.field[attackerSlot];

    if (!attacker) {
        addLog(isPlayerAttack ? "装備アイテムがありません。" : "攻撃するモンスターがありません。", { toast: true, variant: "error" });
        return false;
    }
    if (!finisherAttack && gameState.turnNumber === 1 && attackerOwner === "self" && gameState.attacksThisTurn >= 1) {
        addLog("先攻1ターン目は、攻撃を1回だけ行えます。", { toast: true, variant: "error" });
        return false;
    }
    if (!isPlayerAttack && globalThis.ActionEngine?.hasRestriction(attacker, "CANNOT_ATTACK", "CURRENT_TURN")) {
        addLog(`${attacker.name}はこのターン攻撃できません。`, { toast: true, variant: "error" });
        return false;
    }
    const maxAttacks = hasEffAbility(attacker, "doubleattack") ? 2 : 1;
    if (!finisherAttack && attacker.attacksThisTurn >= maxAttacks) {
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
    gameState.selectedAttackSlot = null;
    // 攻撃宣言が成立した時点で必殺技の攻撃待ちは解消する（解決までは対抗確認が割り込む）
    if (finisherAttack) gameState.pendingFinisherAttack = null;

    const ctx = {
        type: "attack", attackerOwner, attackerSlot, defenderOwner, defenderSlot,
        depth: 0, negated: false,
        finisherAttack: finisherAttack || null,
        dealtPlayerDamage: false
    };
    if (defenderSlot === "player") {
        addLog(`${ownerLabel(attackerOwner)}の「${attacker.name}」が${ownerLabel(defenderOwner)}プレイヤーへ攻撃宣言（打撃力${effCritical(attacker)}）。`);
    } else {
        const defender = gameState.players[defenderOwner].field[defenderSlot];
        addLog(`${ownerLabel(attackerOwner)}の「${attacker.name}」（攻撃力${effPower(attacker)}）が${ownerLabel(defenderOwner)}の${slotLabel(defenderSlot)}「${defender.name}」（防御力${effDefense(defender)}）へ攻撃宣言。`);
    }
    render();

    // 防御側の対抗 → 攻撃側のバトル中強化の順に確認する
    await openCounterWindow(defenderOwner, ctx);
    if (!ctx.negated && !gameState.gameOver) {
        // 攻撃側の確認が、そのまま画面をターンプレイヤーへ戻す受け渡しになる
        await openCounterWindow(attackerOwner, ctx);
    } else {
        await ensureCounterView(attackerOwner, ctx);
    }

    try {
        if (ctx.negated) {
            addLog("攻撃は無効化されました。");
            return true;
        }
        const currentAttacker = isPlayerAttack ? attackerPlayer.item : attackerPlayer.field[attackerSlot];
        if (currentAttacker !== attacker) {
            addLog(`「${attacker.name}」が場を離れたため、攻撃は不発になりました。`);
            return true;
        }
        const finalDefenderSlot = ctx.defenderSlot;
        if (finalDefenderSlot === "player") {
            if (gameState.players[defenderOwner].field.center) {
                addLog("相手のセンターにモンスターがいるため、直接攻撃は不発になりました。");
                return true;
            }
            dealDamage(defenderOwner, effCritical(attacker));
            ctx.dealtPlayerDamage = true;
            addLog(`${attacker.name}が直接攻撃！相手に${effCritical(attacker)}ダメージ。`, { toast: true });
            await onAttackerDealtDamage(attackerOwner, attacker);
        } else {
            const defender = gameState.players[defenderOwner].field[finalDefenderSlot];
            if (!defender) {
                addLog("攻撃対象が場を離れたため、攻撃は不発になりました。");
                return true;
            }
            const defenderHasCounterattack = hasEffAbility(defender, "counterattack");
            addLog(`${ownerLabel(attackerOwner)}の「${attacker.name}」（攻撃力${effPower(attacker)}）が${ownerLabel(defenderOwner)}の${slotLabel(finalDefenderSlot)}「${defender.name}」（防御力${effDefense(defender)}）を攻撃。`);
            if (effPower(attacker) >= effDefense(defender)) {
                destroyMonster(defenderOwner, finalDefenderSlot);
                addLog(`${attacker.name}が「${defender.name}」を破壊！`, { toast: true });
                if (hasEffAbility(attacker, "penetrate") && finalDefenderSlot === "center"
                    && gameState.players[defenderOwner].field.center !== defender) {
                    dealDamage(defenderOwner, effCritical(attacker));
                    ctx.dealtPlayerDamage = true;
                    addLog(`貫通発動！相手に${effCritical(attacker)}ダメージ。`, { toast: true });
                    await onAttackerDealtDamage(attackerOwner, attacker);
                }
            } else {
                addLog(`${attacker.name}は「${defender.name}」を破壊できませんでした。`, { toast: true });
            }
            // 反撃：攻撃されたモンスターが、攻撃したモンスターを破壊する
            if (defenderHasCounterattack && !isPlayerAttack
                && attackerPlayer.field[attackerSlot] === attacker) {
                addLog(`「${defender.name}」の反撃！「${attacker.name}」を破壊します。`, { toast: true });
                destroyMonster(attackerOwner, attackerSlot);
            }
        }
        return true;
    } finally {
        clearTempMods("battle");
        if (ctx.finisherAttack) {
            // ドリルライナーの強化は攻撃後に戻す（場を離れていても残さない）
            clearTempMods("finisher");
            if (attacker.tempMods) {
                attacker.tempMods = attacker.tempMods.filter((mod) => mod.duration !== "finisher");
            }
            if (ctx.finisherAttack.kind === "chess" && ctx.dealtPlayerDamage && !gameState.gameOver) {
                gameState.gameOver = true;
                gameState.winner = attackerOwner;
                addLog(`「王手！！」の攻撃でダメージを与えたため、${ownerLabel(attackerOwner)}プレイヤーの勝利です。`, { toast: true });
                clearSelection();
            } else if (ctx.finisherAttack.kind === "chess" && !ctx.dealtPlayerDamage && !gameState.gameOver) {
                addLog("「王手！！」の攻撃でダメージを与えられなかったため、勝利にはなりませんでした。");
            }
        }
        checkVictory();
        render();
    }
}

async function onAttackerDealtDamage(owner, attacker) {
    if (attacker.id === "BT01/0011") {
        const moved = deckTopToGauge(owner, 1);
        if (moved > 0) addLog(`「${attacker.name}」の効果でデッキ上1枚をゲージへ置きました。`);
    }
    if (attacker.id === "BT01/0014" && gameState.players[owner].gauge >= 1 && !gameState.gameOver) {
        if (await askOptional(owner, attacker, "ゲージ1を払って1枚引きますか？")) {
            gameState.players[owner].gauge -= 1;
            drawCards(owner, 1);
        }
    }
}

function destroyMonster(owner, slot) {
    const field = gameState.players[owner].field;
    const monster = field[slot];
    if (!monster) return false;
    if (monster.id === "OR01/0001") {
        addLog(`「${monster.name}」は破壊されません。`, { toast: true });
        return false;
    }
    if (monster.abilities.includes("soulguard") && monster.soul.length > 0) {
        const soulCard = monster.soul.pop();
        gameState.players[owner].drop.push(soulCard);
        monster.rest = false;
        addLog(`${monster.name}はソウルガードで場に残りました（ソウル残り${monster.soul.length}枚）。`, { toast: true });
        return false;
    }
    field[slot] = null;
    monster.soul.forEach((soulCard) => gameState.players[owner].drop.push(soulCard));
    monster.soul = [];
    gameState.players[owner].drop.push(monster);
    // 【家族愛】丸山エミリーが破壊された時、手札の魔王をコストなしでコールできる
    if (monster.name.includes("丸山エミリー") && !gameState.gameOver) {
        queueMicrotask(() => { maybeFamilyCall(owner); });
    }
    return true;
}

let familyCallPending = false;
async function maybeFamilyCall(owner) {
    if (familyCallPending || gameState.gameOver || gameState.pendingCounter) return;
    const player = gameState.players[owner];
    const maou = player.hand.find((c) => c.id === "OR01/0001");
    if (!maou) return;
    const slots = ["left", "center", "right"].filter((slot) => canSlotAcceptMonster(owner, slot, maou));
    if (slots.length === 0) {
        addLog("【家族愛】「丸山エミリーの親 魔王」をコールできる枠がありません。");
        return;
    }
    familyCallPending = true;
    try {
        // 手札の内容が相手に見えないよう、持ち主の視点で確認する
        await ensureCounterView(owner, null, { reason: "家族愛の確認" });
        const slot = await showChoiceDialog("家族愛",
            "手札の「丸山エミリーの親 魔王」をコールコストを払わずにコールしますか？",
            slots.map((sl) => ({ label: `${slotLabel(sl)}にコール`, detail: player.field[sl] ? `「${player.field[sl].name}」と入れ替え` : "空き", value: sl })),
            "コールしない");
        if (!slot) return;
        player.hand.splice(player.hand.findIndex((c) => c.uid === maou.uid), 1);
        const existing = player.field[slot];
        if (existing) player.drop.push(existing);
        maou.rest = false;
        maou.attacksThisTurn = 0;
        player.field[slot] = maou;
        addLog(`【家族愛】「${maou.name}」を${slotLabel(slot)}にコールしました。`, { toast: true });
        render();
    } finally {
        familyCallPending = false;
        await ensureCounterView(gameState.currentPlayer, null, { reason: "家族愛の確認" });
    }
}

function dealDamage(owner, amount, options = {}) {
    const player = gameState.players[owner];
    let dealt = amount;
    // 魔王：受けるすべてのダメージは5減る（貫通含む）
    if (!options.unreducible && fieldEntries(owner).some((e) => e.card.id === "OR01/0001")) {
        dealt = Math.max(0, amount - 5);
        if (dealt !== amount) addLog(`　「丸山エミリーの親 魔王」の効果でダメージが${amount}→${dealt}に減りました。`);
    }
    const before = player.life;
    if (before - dealt <= 0) {
        // その棺桶は必要ない笑：ライフが0になるならソウル公開で回避
        const coffin = (player.setCards || []).find((c) => c.id === "BT01/0032");
        if (coffin) {
            const soulCards = coffin.soul.splice(0, coffin.soul.length);
            soulCards.forEach((c) => player.drop.push(c));
            player.setCards.splice(player.setCards.findIndex((c) => c.uid === coffin.uid), 1);
            player.drop.push(coffin);
            addLog(`「${coffin.name}」の効果でソウル${soulCards.length}枚をドロップへ置きました：${soulCards.map((c) => `「${c.name}」`).join("、") || "なし"}`, { toast: true });
            if (soulCards.some((c) => c.type === "spell")) {
                player.life = 2;
                addLog(`ソウルに魔法があったため、${ownerLabel(owner)}のライフは2になりました。`, { toast: true });
                drawCards(owner, 1);
                checkVictory();
                render();
                return;
            }
            addLog("ソウルに魔法がなかったため、ライフは0になります。");
        }
    }
    player.life = Math.max(0, before - dealt);
    addLog(`　${ownerLabel(owner)}のライフ：${before} → ${player.life}`);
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
    if (gameState.gameOver || gameState.pendingCounter) return;
    if (gameState.pendingFinisherAttack) {
        addLog("必殺技による攻撃を終えるまでフェイズを進められません。攻撃するカードを選んでください。", { toast: true, variant: "error" });
        return;
    }
    if (gameState.phaseIndex >= PHASES.length - 1) {
        addLog("フェイズの最後です。ターン終了ボタンを押してください。", { toast: true, variant: "error" });
        return;
    }
    // BW-FINAL-PHASE-END-NEXT v2
    if (gameState.phaseIndex === PHASES.length - 2) window.BuddyCallTriggers?.finishFinalPhase?.();
    gameState.phaseIndex += 1;
    clearSelection();
    addLog(`フェイズを「${PHASES[gameState.phaseIndex]}」へ移行しました。`);
    render();
    showPhaseCutin(gameState.phaseIndex);
}

function endTurn() {
    if (gameState.gameOver || gameState.pendingCounter) return;
    if (gameState.pendingFinisherAttack) {
        addLog("必殺技による攻撃を終えるまでターンを終えられません。攻撃するカードを選んでください。", { toast: true, variant: "error" });
        return;
    }
    if (gameState.phaseIndex !== PHASES.length - 1) {
        // BW-FINAL-PHASE-END-SKIP v2
        window.BuddyCallTriggers?.finishFinalPhase?.();
        gameState.phaseIndex = PHASES.length - 1;
        clearSelection();
        closeAuxiliaryPopovers();
        addLog("エンドフェイズです。相手に操作を交代してください。");
        render();
        return;
    }

    // 相手ターン終了時破壊（音村YOSHIKI等）
    const endingOwner = gameState.currentPlayer;
    gameState.scheduledDestroys = gameState.scheduledDestroys.filter((entry) => {
        if (entry.whenOwnerEnds !== endingOwner) return true;
        const slot = ["left", "center", "right"].find(
            (sl) => gameState.players[entry.owner].field[sl]?.uid === entry.uid);
        if (slot) {
            const card = gameState.players[entry.owner].field[slot];
            destroyMonster(entry.owner, slot);
            addLog(`ターン終了時に「${card.name}」を破壊しました。`);
        }
        return false;
    });

    gameState.currentPlayer = gameState.currentPlayer === "self" ? "opponent" : "self";
    gameState.viewOwner = null;
    gameState.counterHandoff = null;
    if (gameState.currentPlayer === "self") gameState.turnNumber += 1;
    gameState.phaseIndex = 0;
    gameState.chargeDrawUsed = false;
    globalThis.ActionEngine?.clearTimedRestrictions();
    gameState.attacksThisTurn = 0;
    gameState.oncePerTurn = {};
    clearTempMods("turn");
    clearTempMods("battle");
    clearTempMods("finisher");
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
    document.getElementById("detail-name").textContent = card.name + (card.isSecret ? "（シークレット）" : "");
    document.getElementById("detail-stats").textContent =
        `${card.world} / ${getCardTypeName(card.type)} / サイズ：${card.size || 0}`;
    document.getElementById("detail-power").textContent =
        `攻撃力：${effPower(card)} / 防御力：${effDefense(card)} / 打撃力：${effCritical(card)}`;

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

    // メインフェイズ：場のカードの起動効果
    if ((source === "field" || source === "item") && gameState.phaseIndex === 1
        && activatableFieldCard(owner, card)) {
        actions.push({
            label: "起動効果",
            className: "",
            disabled: false,
            onClick: () => {
                hideCardActionPopover();
                activateFieldCard(owner, card);
            }
        });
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
    if (!card || owner !== currentViewOwner()) return;

    previewCard(card);
    // 対抗確認中（非ターンプレイヤー視点）はプレビューだけ許可する
    if (owner !== gameState.currentPlayer || gameState.pendingCounter) return;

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

    if (owner !== gameState.currentPlayer || owner !== currentViewOwner()
        || gameState.pendingCounter || gameState.phaseIndex !== 1) return;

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
    const activeSlot = (!gameState.pendingCounter && currentViewOwner() === gameState.currentPlayer)
        ? gameState.selectedAttackSlot
        : null;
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
        name.textContent = card.name + (card.isSecret ? " ★" : "");
        el.append(type, name);

        el.classList.toggle(
            "is-selected",
            gameState.selectedCardSource === "hand" && card.uid === gameState.selectedCardUid
        );

        // メインフェイズのドラッグ＆ドロップ（コール・装備）も併用可能
        el.draggable = gameState.phaseIndex === 1 && !gameState.pendingCounter
            && currentViewOwner() === gameState.currentPlayer
            && (card.type === "monster" || card.type === "item");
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
        const hiddenInHandoff = prefix === "self"
            && (gameState.phaseIndex === PHASES.length - 1 || Boolean(gameState.counterHandoff));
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
    if (card.isSecret) {
        const secretBadge = document.createElement("span");
        secretBadge.className = "board-card-secret";
        secretBadge.textContent = "SEC";
        topBadges.appendChild(secretBadge);
    }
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
            ? `攻${effPower(card)} / 防${effDefense(card)} / 打${effCritical(card)}`
            : `攻${effPower(card)} / 打${effCritical(card)}`;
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
    // 対抗確認で視点が切り替わっている間は、盤面操作を受け付けない
    const canOperate = isCurrentPlayer && currentViewOwner() === owner && !gameState.pendingCounter;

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

    const pendingCallMonster = canOperate ? getSelectedMonsterForCall() : null;

    // モンスター枠（レフト・センター・ライト）
    ["left", "center", "right"].forEach((slot) => {
        const el = document.getElementById(`${prefix}-${slot}`);
        if (!el) return;
        const card = player.field[slot];
        const label = slot === "left" ? "レフト" : slot === "center" ? "センター" : "ライト";
        renderBoardCard(el, card, label);

        const isCallTarget = Boolean(pendingCallMonster && canSlotAcceptMonster(owner, slot, pendingCallMonster));
        const canAttack = canOperate && canAttackerAttack(owner, slot);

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
            if (canOperate && gameState.phaseIndex === 1 && gameState.callMode) {
                executePendingCall(owner, slot);
                return;
            }
            if (!isCurrentPlayer && currentViewOwner() === gameState.currentPlayer && !gameState.pendingCounter
                && (gameState.phaseIndex === 2 || gameState.pendingFinisherAttack) && gameState.selectedAttackSlot) {
                if (card) {
                    attackMonster(gameState.currentPlayer, gameState.selectedAttackSlot, slot);
                }
                return;
            }
            if (card) {
                previewCard(card);
                if (canOperate && gameState.phaseIndex === 1 && activatableFieldCard(owner, card)) {
                    showCardActionPopover(el, card, "field");
                }
            }
        };

        // メインフェイズのドラッグ＆ドロップコール
        el.ondragover = (event) => {
            if (!canOperate || gameState.phaseIndex !== 1) return;
            event.preventDefault();
            el.classList.add("drag-target");
        };
        el.ondragleave = () => el.classList.remove("drag-target");
        el.ondrop = (event) => {
            event.preventDefault();
            el.classList.remove("drag-target");
            if (!canOperate || gameState.phaseIndex !== 1) return;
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
        const canAttackItem = canOperate && canAttackerAttack(owner, "item");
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
            if (player.item) {
                previewCard(player.item);
                if (canOperate && gameState.phaseIndex === 1 && activatableFieldCard(owner, player.item)) {
                    showCardActionPopover(itemElement, player.item, "item");
                }
            }
        };
        itemElement.ondragover = (event) => {
            if (!canOperate || gameState.phaseIndex !== 1) return;
            event.preventDefault();
            itemElement.classList.add("drag-target");
        };
        itemElement.ondragleave = () => itemElement.classList.remove("drag-target");
        itemElement.ondrop = (event) => {
            event.preventDefault();
            itemElement.classList.remove("drag-target");
            if (!canOperate || gameState.phaseIndex !== 1) return;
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
            canOperate &&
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
            if (!isCurrentPlayer && currentViewOwner() === gameState.currentPlayer && !gameState.pendingCounter
                && (gameState.phaseIndex === 2 || gameState.pendingFinisherAttack) && gameState.selectedAttackSlot) {
                attackMonster(gameState.currentPlayer, gameState.selectedAttackSlot, "player");
            }
        };
    }

    // 設置魔法ゾーン
    const setElement = document.getElementById(`${prefix}-set`);
    if (setElement) {
        const setCards = player.setCards || [];
        if (setCards.length === 0) {
            setZoneLines(setElement, ["設置魔法", "なし"]);
        } else {
            setZoneLines(setElement, ["設置魔法", ...setCards.map((c) =>
                `「${c.name}」${c.soul.length > 0 ? `（ソウル${c.soul.length}）` : ""}`)]);
        }
        setElement.classList.toggle("has-set-cards", setCards.length > 0);
        setElement.onclick = (event) => {
            event.stopPropagation();
            if (setCards.length === 0) return;
            previewCard(setCards[setCards.length - 1]);
            if (!canOperate || gameState.phaseIndex !== 1) return;
            const activatable = setCards.filter((c) => ["BT01/0025", "BT01/0060", "BT01/0067"].includes(c.id));
            if (activatable.length === 0) return;
            showChoiceDialog("設置魔法の起動", "起動する設置魔法を選んでください。",
                activatable.map((c, i) => ({ label: `「${c.name}」を起動`, detail: effectOneLine(c), value: i })),
                "やめる").then((picked) => {
                    if (picked !== null) activateSetCard(owner, activatable[picked]);
                });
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
    // 対抗確認中は確認するプレイヤーの視点（手札・フィールド上下）が下側に来る
    const selfViewOwner = currentViewOwner();
    const opponentViewOwner = otherOwner(selfViewOwner);
    const selfHandLabel = document.getElementById("self-hand-label");
    if (selfHandLabel) selfHandLabel.textContent = `${ownerLabel(selfViewOwner)}の手札`;
    const opponentHandLabel = document.getElementById("opponent-hand-label");
    if (opponentHandLabel) opponentHandLabel.textContent = `${ownerLabel(opponentViewOwner)}手札`;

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
        if (gameState.counterHandoff) {
            hint.textContent = "画面の受け渡し中です";
        } else if (gameState.pendingCounter) {
            hint.textContent = `${ownerLabel(selfViewOwner)}の対抗確認中です`;
        } else if (gameState.callMode) {
            hint.textContent = "コール先の枠（レフト・センター・ライト）を選んでください";
        } else if (gameState.pendingFinisherAttack && !gameState.selectedAttackSlot) {
            hint.textContent = "必殺技：攻撃するカードを選んでください";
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
        card.name + (card.isSecret ? "（シークレット）" : ""),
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
window.openCounterWindow = openCounterWindow;
window.currentViewOwner = currentViewOwner;
window.ensureCounterView = ensureCounterView;
window.usableCounters = usableCounters;
window.effPower = effPower;
window.effDefense = effDefense;
window.activateSetCard = activateSetCard;
window.activateFieldCard = activateFieldCard;
window.destroyMonster = destroyMonster;
window.dealDamage = dealDamage;
window.createCard = createCard;
window.getCardImageCandidates = getCardImageCandidates;
window.effectiveSpellCost = effectiveSpellCost;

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
                ? currentViewOwner()
                : otherOwner(currentViewOwner());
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

    // 操作ボタン登録（インラインonclickは使わない）
    document.getElementById("next-phase-btn")?.addEventListener("click", () => nextPhase());
    document.getElementById("end-turn-btn")?.addEventListener("click", () => endTurn());
    document.getElementById("toggle-hand-view")?.addEventListener("click", () => toggleHandView());
    document.getElementById("battle-home-btn")?.addEventListener("click", () => { window.location.href = "./home.html"; });
    document.getElementById("result-home-btn")?.addEventListener("click", () => { window.location.href = "./home.html"; });
    document.getElementById("confirm-handoff-btn")?.addEventListener("click", () => endTurn());
    document.querySelectorAll("[data-adjust]").forEach((btn) => {
        btn.addEventListener("click", (event) => {
            event.stopPropagation();
            const [owner, kind, diff] = btn.dataset.adjust.split(":");
            adjustResource(owner, kind, Number(diff));
        });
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
        if (event.key === "Escape" && !gameState.pendingCounter) {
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

    try {
        await setupInitialState();
    } catch (error) {
        console.error(error);
        addLog(`バトルを開始できませんでした: ${error.message}`, { toast: true, variant: "error" });
    }
});