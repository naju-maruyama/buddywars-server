"use strict";
// BW-EFFECTS-5.2
// BW-EFFECTS-5.7.2

const CARD_MASTER = {};

const DEBUG_MANUAL_ADJUST = localStorage.getItem("bwLocalDebug") === "1";
const COUNTER_MODE = localStorage.getItem("bwCounterMode") === "always" ? "always" : "auto";
let previewedCard = null;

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
    linkMode: false,
    linkSlots: [],
    activeAttack: null,
    attackResolving: false,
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
    // 失敗した手札操作は本人のみに表示し、共有履歴へ書き込まない。
    if (options.variant === "error" && options.toast) {
        showToast(message, "error");
        return;
    }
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
        fetch("./data/cards.json",{cache:"no-cache"}),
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

    if(typeof BW55==="undefined"||BW55.version!=="6.1") throw Error("bw-effects.js を V6.1 に更新して再読み込みしてください。");
    const preparedCards = BW55.prepare(cardData);
    Object.keys(CARD_MASTER).forEach((cardId) => delete CARD_MASTER[cardId]);
    preparedCards.forEach((card) => {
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
                !isCardAllowedForWorld(card, deck.world) ||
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
            !isCardAllowedForWorld(selectedBuddy, deck.world) ||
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
    gameState.winReason = "";
    gameState.firstTurn = true;
    gameState.chargeDrawUsed = false;
    gameState.turnNumber = 1;
    gameState.attacksThisTurn = 0;
    gameState.pendingCounter = false;
    gameState.viewOwner = null;
    gameState.counterHandoff = null;
    gameState.pendingFinisherAttack = null;
    pendingFamilyOwners.clear();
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
    gameState.linkSlots = [];
    gameState.linkMode = false;
    gameState.selectedCardUid = null;
    gameState.selectedHandOwner = null;
    gameState.selectedCardSource = null;
    gameState.callMode = false;
    gameState.selectedAttackSlot = null;
    hideCardActionPopover();
}

function drawCard(owner, shouldRender = true) {
    if (gameState.gameOver) return null;
    const player = gameState.players[owner];
    if (player.deck.length === 0) {
        checkDeckOut(owner);
        return null;
    }
    const card = player.deck.shift();
    player.hand.push(card);
    checkDeckOut(owner);
    if (shouldRender) {
        addLog(`${ownerLabel(owner)}が1枚引きました。`);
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
   - 自動モードでは支払いや対象も含めて選択肢がないときだけ省略。
   - 毎回確認モードでは相手に手札情報を伝えず、暗転中のパスも可能。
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
        const active = remainingAttackers(ctx);
        const target = gameState.players[ctx.defenderOwner].field[ctx.defenderSlot];
        const dest = ctx.defenderSlot === "player" ? ownerLabel(ctx.defenderOwner) + "プレイヤー"
            : slotLabel(ctx.defenderSlot) + "「" + (target?.name || "場を離れました") + "」";
        return (ctx.link ? "連携攻撃" : "攻撃") + " ｜ " + active.map(e => e.card.name).join(" ＋ ") +
            "\n→ " + dest + "\n攻 " + attackTotal(active, effPower) + "　打 " + attackTotal(active, effCritical) +
            (target ? "　対象の防 " + effDefense(target) : "");
    }
    if (ctx.type === "call") return ownerLabel(ctx.callOwner) + "が「" + ctx.callCard.name + "」を" +
        (ctx.callSlot ? slotLabel(ctx.callSlot) + "に" : "") + "コールします。\nサイズ " + ctx.callCard.size +
        "　攻 " + ctx.callCard.power + "　防 " + ctx.callCard.defense + "　打 " + ctx.callCard.critical;
    if (ctx.type === "spell") return ownerLabel(ctx.spellOwner) + "が「" + ctx.spellCard.name + "」を使用しました。";
    return "";
}

function clearPrivateView() {
    clearSelection();
    closeAuxiliaryPopovers();
    toggleLogPanel(false);
    closeDropViewer();
    gameState.handExpanded = false;
    const inspector = document.getElementById("inspect-card");
    if (inspector.open) inspector.close();
    for (const id of ["inspect-art", "inspect-meta", "inspect-numbers", "inspect-name", "inspect-effect",
        "toast-container", "detail-stats", "detail-power", "battle-context", "counter-dialog-options",
        "counter-dialog-message", "counter-dialog-title"]) {
        document.getElementById(id).replaceChildren();
    }
    previewedCard = null;
    document.getElementById("inspect-btn").disabled = true;
    document.getElementById("detail-name").textContent = "カードを選択してください";
    document.getElementById("detail-text").textContent = "手札や場のカードを選ぶと効果が表示されます。「詳細」で拡大できます。";
    document.getElementById("preview-img-box").textContent = "カード未選択";
    document.getElementById("phase-cutin").hidden = true;
    document.querySelector(".card-detail-box")?.scrollTo?.(0, 0);
}

function syncInteractionLock() {
    // マウスだけでなく Tab / Enter でも暗転中に背後を操作できないようにする。
    document.getElementById("battle-wrapper").inert = Boolean(gameState.gameOver ||
        gameState.counterHandoff || gameState.phaseIndex === PHASES.length - 1 ||
        !document.getElementById("counter-dialog").hidden || !document.getElementById("drop-viewer").hidden);
}

function showCounterHandoff(owner, ctx, options = {}) {
    if (gameState.gameOver) return Promise.resolve(false);
    if (currentViewOwner() === owner && !gameState.counterHandoff) return Promise.resolve(true);

    const screen = document.getElementById("counter-handoff-screen");
    const ok = document.getElementById("counter-handoff-ok-btn");
    const pass = document.getElementById("counter-pass-btn");
    const canPass = Boolean(options.canPass);
    clearPrivateView();
    gameState.counterHandoff = owner;
    document.getElementById("counter-handoff-title").textContent = ownerLabel(owner) + "プレイヤーへ";
    document.getElementById("counter-handoff-message").textContent =
        [counterSituationText(owner, ctx), canPass
            ? "端末を受け取ってください。手札を開かずに対抗を見送ることもできます。"
            : (options.reason || "操作を再開") + "します。端末を受け取ってから押してください。"].filter(Boolean).join("\n\n");
    ok.textContent = canPass ? "手札と対抗を確認" : "受け取って再開";
    pass.hidden = !canPass;
    screen.hidden = false;
    render();
    return new Promise(resolve => {
        const finish = accepted => {
            ok.onclick = pass.onclick = null;
            pass.hidden = true;
            if (accepted) {
                screen.hidden = true;
                gameState.counterHandoff = null;
                gameState.viewOwner = owner;
                render();
            }
            // パス後も暗転を維持。返却側の受け取りまで手札を再表示しない。
            resolve(accepted);
        };
        ok.onclick = () => finish(true);
        if (canPass) pass.onclick = () => finish(false);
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
    if (kind === "power" && card.type === "monster") {
        const owner = findCardOwner(card);
        if (owner) {
            const setCards = gameState.players[owner].setCards || [];
            for (const source of distinctSets({setCards})) {
                const buff = source.battleRules?.aura;
                if (buff && (!buff.race || hasRace(card,buff.race))) continuous += buff.power;
            }
        }
    }
    return base + mods + continuous + (BW51.aura(card)[kind] || 0);
}
function effPower(card) { return effStat(card, "power"); }
function effDefense(card) { return effStat(card, "defense"); }
function effCritical(card) { return effStat(card, "critical"); }

function hasEffAbility(card, ability) {
    if (!card) return false;
    if ((card.abilities || []).includes(ability) || BW51.aura(card).abilities.includes(ability)) return true;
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
    if (gameState.gameOver) return 0;
    const player = gameState.players[owner];
    let moved = 0;
    for (let i = 0; i < count && player.deck.length > 0; i += 1) {
        player.deck.shift();
        player.gauge += 1;
        moved += 1;
    }
    checkDeckOut(owner);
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
    if (BW55.locked(entry.card)) return false; // 場から手札に戻せない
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
        player.drop.push(...(entry.card.soul||[]));
        entry.card.soul=[];
    }
    entry.card.rest = false;
    entry.card.tempMods = [];
    player.hand.push(entry.card);
    return true;
}

/* 汎用選択ダイアログ。options: [{label, detail, value}] / 戻り値 value or null */
function showChoiceDialog(title, message, options, cancelLabel, side = false) {
    if (gameState.gameOver) return Promise.resolve(null);
    hideCardActionPopover();
    return new Promise((resolve) => {
        const dialog = document.getElementById("counter-dialog");
        const titleEl = document.getElementById("counter-dialog-title");
        const messageEl = document.getElementById("counter-dialog-message");
        const listEl = document.getElementById("counter-dialog-options");
        if (!dialog || !titleEl || !messageEl || !listEl) {
            resolve(null);
            return;
        }
        dialog.classList.toggle("side-choice", side);
        titleEl.textContent = title;
        messageEl.textContent = message;
        listEl.replaceChildren();
        const finish = (value) => {
            dialog.hidden = true;
            listEl.replaceChildren();
            syncInteractionLock();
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
            btn.addEventListener("click", event => { event?.stopPropagation(); finish(option.value); });
            listEl.appendChild(btn);
        });
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "counter-option-btn counter-cancel-btn";
        cancelBtn.textContent = cancelLabel || "やめる";
        cancelBtn.addEventListener("click", event => { event?.stopPropagation(); finish(null); });
        if (cancelLabel !== false) listEl.appendChild(cancelBtn);
        dialog.hidden = false;
        syncInteractionLock();
        listEl.parentElement?.scrollTo?.(0, 0);
    });
}


/* =========================================================
   効果実装用ヘルパー（魔法・設置・登場時・起動）
   ========================================================= */
function effectiveSpellCost(owner, card) {
    const cost = { gauge: card.cost.gauge, life: card.cost.life };
    if (card.type === "spell") {
        const discounts = fieldEntries(owner).map(e=>e.card.battleRules?.passive).filter(r=>r?.type==="SPELL_DISCOUNT" && r.world===card.world);
        cost.gauge = Math.max(0, cost.gauge - Math.max(0,...discounts.map(r=>r.gauge)));
    }
    return cost;
}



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
    if (gameState.gameOver) return 0;
    const player = gameState.players[owner];
    let milled = 0;
    for (let i = 0; i < count && player.deck.length > 0; i += 1) {
        player.drop.push(player.deck.shift());
        milled += 1;
    }
    if (milled > 0) addLog(`${ownerLabel(owner)}のデッキ上${milled}枚をドロップゾーンへ置きました。`);
    checkDeckOut(owner);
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

function distinctSets(player) {
    return [...new Map(player.setCards.map(c=>[c.id,c])).values()];
}

function isSetSpell(card) {
    return card.type === "spell" && (card.abilities || []).includes("set");
}

/* 対抗カードの使用可否。ctx: {type:'attack'|'call'|'spell'|'main', attackerOwner, attackerSlot,
   defenderOwner, defenderSlot, callCard, spellCard, depth} */
function counterCardUsable(owner, card, ctx, free=false) {
    const player = gameState.players[owner];
    const opponent = gameState.players[otherOwner(owner)];
    if (!free && !canPay(owner, effectiveSpellCost(owner, card))) return false;
    if (!free && BW55.discard(card) && player.hand.length <= BW55.discard(card)) return false;
    const rule = card.battleRules?.counter || {};
    switch (rule.type) {
        case "BOUNCE_SIZE":
            return allFieldEntries().some((e) => e.card.size <= rule.maxSize && !BW55.locked(e.card));
        case "CHARGE_DECK":
            return player.deck.length > 0;
        case "BATTLE_BOOST":
            return ctx.type === "attack" && battleEntries(ctx).some((e) => (e.card.race || []).includes(rule.race));
        case "EMPTY_SHIELD":
            return ctx.type === "attack" && ctx.defenderOwner === owner && !player.field.center;
        case "NEGATE_CALL":
            return ctx.type === "call" && ctx.callCard && ctx.callCard.size <= rule.maxSize;
        case "REVIVE_RECYCLE":
            return player.drop.filter((c) => (c.race || []).includes(rule.race)).length >= rule.minimum;
        case "BREAK_WEAPON":
            return ctx.type === "attack" && ctx.defenderOwner === owner && ctx.defenderSlot === "player"
                && remainingAttackers(ctx).some(e => e.slot === "item")
                && opponent.item && (opponent.item.race || []).includes(rule.race);
        case "RETURN_TEAM":
            return fieldEntries(owner).some(e => !BW55.locked(e.card)) && !gameState.oncePerTurn[`${owner}:${card.id}`];
        case "HAND_CALL":
            return ctx.type === "attack" && ctx.defenderOwner === owner
                && player.hand.some((c) => c.type === "monster" && c.uid !== card.uid
                    && canPay(owner, { gauge: effectiveSpellCost(owner, card).gauge + c.cost.gauge, life: card.cost.life + c.cost.life })
                    && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)));
        case "NEGATE_SPELL":
            return ctx.type === "spell";
        case "TURN_BOOST":
            return fieldEntries(owner).length > 0;
        case "BOUNCE_ANY":
            return allFieldEntries().some((e) => !BW55.locked(e.card))
                || Boolean(player.item) || Boolean(opponent.item) || allSetEntries().length > 0;
        case "BREAK_SET":
            return allSetEntries().length > 0;
        case "SINGLE_SHIELD":
            return ctx.type === "attack" && ctx.defenderOwner === owner && !ctx.link;
        case "POWER_BATTLE":
            return ctx.type === "attack" && battleEntries(ctx).length > 0;
        case "BREAK_POWER":
            return allFieldEntries().some((e) => effPower(e.card) <= rule.powerMax);
        case "EQUIP_TRANSFER":
            return fieldEntries(owner).length > 0 && player.item && (player.item.race || []).includes(rule.race);
        default:
            return false;
    }
}


function battleEntries(ctx) {
    const entries = [];
    if (!ctx || ctx.type !== "attack") return entries;
    entries.push(...remainingAttackers(ctx).filter(e => e.slot !== "item"));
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
        if (card.type === "spell" && card.battleRules?.counter && counterCardUsable(owner, card, ctx)) {
            entries.push({ kind: "hand", card });
        }
    });
    // 場からドロップへ置いて攻撃無効化
    if (ctx.type === "attack" && ctx.defenderOwner === owner) {
        fieldEntries(owner).forEach((entry) => {
            if (entry.card.battleRules?.defend) entries.push({ kind: "field", card: entry.card, slot: entry.slot });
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
    {
        setEntries(owner).forEach((entry) => {
            const rule=entry.card.battleRules?.setActive;
            if (rule?.type==="SOUL_CALL" && player.life<=rule.lifeMax
                && entry.card.soul.some((c) => c.type === "monster" && hasRace(c, rule.race)
                    && canPay(owner, c.cost)
                    && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)))) {
                entries.push({ kind: "set", card: entry.card });
            }
        });
    }
    // 装備の対抗強化
    if (ctx.type === "attack" && player.item?.battleRules?.active?.type==="BOOST_ITEM" && player.gauge >= player.item.battleRules.active.gauge
        && !gameState.oncePerTurn[`${owner}:${player.item.id}-activate`]) {
        entries.push({ kind: "item", card: player.item });
    }
    return entries.concat(BW51.counters(owner,ctx));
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
async function resolveCounterSpell(owner, card, ctx, play=null) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    let target = null;
    let extra = null;

    // 対象が必要なものは支払い前に選ぶ
    const rule = card.battleRules?.counter || {};
    if (rule.type === "BOUNCE_SIZE") {
        target = await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => e.card.size <= rule.maxSize && !BW55.locked(e.card)));
        if (!target) return false;
    } else if (rule.type === "BATTLE_BOOST") {
        target = await chooseFieldTarget(owner, card.name, battleEntries(ctx).filter((e) => (e.card.race || []).includes(rule.race)));
        if (!target) return false;
    } else if (rule.type === "TURN_BOOST" || rule.type === "EQUIP_TRANSFER") {
        target = await chooseFieldTarget(owner, card.name, fieldEntries(owner));
        if (!target) return false;
        if (rule.type === "EQUIP_TRANSFER") {
            extra = await showChoiceDialog(card.name, "どちらを増やしますか？", [
                { label: `攻撃力+${effPower(player.item)}`, value: "power" },
                { label: `防御力+${effPower(player.item)}`, value: "defense" }
            ], "やめる");
            if (!extra) return false;
        }
    } else if (rule.type === "BREAK_SET") {
        target = await chooseFieldTarget(owner, card.name, allSetEntries());
        if (!target) return false;
    } else if (rule.type === "BOUNCE_ANY") {
        const entries = [...allFieldEntries().filter((e) => !BW55.locked(e.card)), ...allSetEntries()];
        ["self", "opponent"].forEach((o) => {
            if (gameState.players[o].item) entries.push({ owner: o, slot: "item", card: gameState.players[o].item });
        });
        target = await chooseFieldTarget(owner, card.name, entries);
        if (!target) return false;
    } else if (rule.type === "POWER_BATTLE") {
        target = await chooseFieldTarget(owner, card.name, battleEntries(ctx));
        if (!target) return false;
    } else if (rule.type === "BREAK_POWER") {
        target = await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => effPower(e.card) <= rule.powerMax));
        if (!target) return false;
    } else if (rule.type === "HAND_CALL") {
        const monsters = player.hand.filter((c) => c.type === "monster" && c.uid !== card.uid
            && canPay(owner, { gauge: effectiveSpellCost(owner, card).gauge + c.cost.gauge, life: card.cost.life + c.cost.life })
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

    const spellCost = handPlayCost(owner,card,play);
    if (!canPay(owner, spellCost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }
    let discard = [];
    if (!play?.free && BW55.discard(card)) {
        discard = await chooseHandCards(owner, `${card.name}のコスト`, BW55.discard(card), card.uid, c=>!play?.reserved?.includes(c));
        if (!discard) return false;
    }
    if(play?.commit && !play.commit())return false;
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
            await ensureCounterView(owner, ctx);
            addLog(`「${card.name}」は無効化されました。`);
            render();
            return !play;
        }
    }

    // 対抗への対抗で視点が相手へ移っていたら、効果の選択前に画面を戻してもらう
    await ensureCounterView(owner, ctx);
    if (gameState.gameOver) return true;
    await applyCounterEffect(owner, card, ctx, target, extra);
    await BW51.flush();
    render();
    return true;
}

async function applyCounterEffect(owner, card, ctx, target, extra) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    const rule = card.battleRules?.counter || {};
    switch (rule.type) {
        case "BOUNCE_SIZE":
            if (bounceEntry(target)) addLog(`「${target.card.name}」を持ち主の手札へ戻しました。`);
            break;
        case "CHARGE_DECK": {
            const moved = deckTopToGauge(owner, rule.count);
            addLog(`デッキ上${moved}枚をゲージへ置きました（ゲージ：${player.gauge}）。`);
            break;
        }
        case "BATTLE_BOOST":
            addTempMod(target.card, { power: rule.power, defense: rule.defense, abilities: ["counterattack"], duration: "battle" });
            addLog(`「${target.card.name}」はこのバトル中、攻撃力+${rule.power}・防御力+${rule.defense}・反撃を得ました。`);
            break;
        case "EMPTY_SHIELD": {
            ctx.negated = true;
            const moved = deckTopToGauge(owner, rule.count);
            addLog(`攻撃を無効化し、デッキ上${moved}枚をゲージへ置きました。`);
            break;
        }
        case "NEGATE_CALL":
            ctx.negated = true;
            addLog(`「${ctx.callCard.name}」のコールを無効化しました。`);
            break;
        case "REVIVE_RECYCLE": {
            let called = 0;
            while (called < rule.count) {
                const candidates = player.drop.filter((c) => c.type === "monster" && c.size === rule.size
                    && (c.race || []).includes(rule.race)
                    && ["left", "center", "right"].some((slot) => !player.field[slot] && canSlotAcceptMonster(owner, slot, c)));
                if (candidates.length === 0) break;
                const picked = await showChoiceDialog(card.name, `ドロップからコールする《${rule.race}》を選んでください（${called}/${rule.count}枚）。`,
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
                await BW51.trigger(owner,monster,"CALL");
                if(gameState.gameOver)return;
                called += 1;
                addLog(`ドロップから「${monster.name}」を${slotLabel(slot)}にコールしました。`);
            }
            const rest = player.drop.splice(0, player.drop.length);
            player.deck.push(...rest);
            shuffle(player.deck);
            addLog(`ドロップゾーンのカード${rest.length}枚をデッキに戻してシャッフルしました。`);
            break;
        }
        case "BREAK_WEAPON": {
            const opponent = gameState.players[opponentOwner];
            if (opponent.item) {
                addLog(`「${opponent.item.name}」を破壊しました。`);
                opponent.drop.push(opponent.item);
                opponent.item = null;
                ctx.negated = remainingAttackers(ctx).length === 0;
            }
            if (player.item && (player.item.race || []).includes(rule.race)) {
                const amount=effCritical(player.item);
                await playRps61(owner,card,{mode:"ONCE",seconds:30,tie:"RETRY",rounds:1,
                    win:[{type:"DAMAGE",count:amount}],loss:[],draw:[]},x=>dealDamage(opponentOwner,x.count));
            }
            break;
        }
        case "RETURN_TEAM": {
            gameState.oncePerTurn[`${owner}:${card.id}`] = true;
            const entries = fieldEntries(owner);
            entries.forEach((entry) => bounceEntry(entry));
            addLog(`自分のモンスター${entries.length}枚を手札へ戻しました。`);
            break;
        }
        case "HAND_CALL": {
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
            BW51.enqueue(owner,monster,"CALL");
            addLog(`「${monster.name}」を${slotLabel(slot)}にコールし、反撃を与え、攻撃対象をそのモンスターに変更しました。`);
            break;
        }
        case "NEGATE_SPELL":
            ctx.negated = true;
            addLog(`「${ctx.spellCard.name}」を無効化しました。`);
            break;
        case "TURN_BOOST": {
            const chess = (target.card.race || []).includes(rule.race);
            const amount = chess ? rule.racePower : rule.power;
            addTempMod(target.card, { power: amount, defense: amount, abilities: ["counterattack"], duration: "turn" });
            addLog(`「${target.card.name}」はそのターン中、攻撃力+${amount}・防御力+${amount}・反撃を得ました。`);
            break;
        }
        case "BOUNCE_ANY":
            if (bounceEntry(target)) addLog(`「${target.card.name}」を持ち主の手札へ戻しました。`);
            else addLog(`「${target.card.name}」は手札へ戻せませんでした。`);
            break;
        case "BREAK_SET":
            destroySetCard(target.owner, target.card);
            break;
        case "SINGLE_SHIELD":
            if (ctx.link) break;
            ctx.negated = true;
            addLog("攻撃を無効化しました。");
            break;
        case "POWER_BATTLE": {
            const chess = (target.card.race || []).includes(rule.race);
            const amount = chess ? rule.racePower : rule.power;
            addTempMod(target.card, { power: amount, duration: "battle" });
            addLog(`「${target.card.name}」はこのバトル中、攻撃力+${amount}されました。`);
            break;
        }
        case "BREAK_POWER":
            if (gameState.players[target.owner].field[target.slot] === target.card) {
                destroyMonster(target.owner, target.slot);
                addLog(`「${target.card.name}」を破壊しました。`);
            }
            break;
        case "EQUIP_TRANSFER": {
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

/* 対抗確認ウィンドウ。初回の受け渡しは対戦準備の設定を使う。
   視点は確認するプレイヤーへ切り替わり、戻りは呼び出し側の ensureCounterView
   （攻撃側確認・解決前の画面返却）で受け渡しを挟んで行う。 */
async function openCounterWindow(owner, ctx) {
    if (gameState.gameOver) return;
    counterWindowDepth += 1;
    gameState.pendingCounter = true;
    try {
        let firstCheck = true;
        while (!gameState.gameOver && !ctx.negated) {
            if (ctx.type === "attack" && remainingAttackers(ctx).length === 0) break;
            const options = usableCounters(owner, ctx);
            if (!options.length && (COUNTER_MODE === "auto" || !firstCheck)) break;
            if (!await showCounterHandoff(owner, ctx, { canPass: true })) break;
            firstCheck = false;
            if (gameState.gameOver || ctx.negated) break;
            const situation = counterSituationText(owner, ctx);
            const picked = await showChoiceDialog(
                `${ownerLabel(owner)}の対抗確認`,
                options.length > 0
                    ? `${situation}\n使う対抗を選んでください。`
                    : `${situation}\n今使える対抗はありません。`,
                options.map((entry, i) => ({
                    label: entry.kind === "rule52" ? "「"+entry.card.name+"」"+BW51Spec.events[entry.r.event] : entry.kind === "hand" ? `「${entry.card.name}」を使う` : `「${entry.card.name}」の効果を使う`,
                    detail: entry.kind === "rule52" ? entry.detail : `${entry.kind === "hand" ? describeCost(effectiveSpellCost(owner, entry.card)) : entry.kind === "item" ? "コスト：ゲージ"+entry.card.battleRules.active.gauge : entry.kind === "move" ? "センターへ移動" : entry.kind === "set" ? "設置魔法の起動効果" : "場からドロップへ"} ／ ${effectOneLine(entry.card)}`,
                    value: i
                })),
                "対抗しない", true
            );
            if (picked === null) break;
            const entry = options[picked];
            if (entry.kind === "rule52") {
                await BW51.play(entry,ctx);
            } else if (entry.kind === "hand") {
                await resolveCounterSpell(owner, entry.card, ctx);
            } else if (entry.kind === "field") {
                const player = gameState.players[owner];
                if (player.field[entry.slot] === entry.card) {
                    player.field[entry.slot] = null;
                    player.drop.push(entry.card);
                    ctx.negated = true;
                    addLog(`${ownerLabel(owner)}が「${entry.card.name}」をドロップゾーンに置き、攻撃を無効化しました。`, { toast: true });
                }
            } else if (entry.kind === "move") {
                const player = gameState.players[owner];
                if (player.field[entry.slot] === entry.card && !player.field.center) {
                    player.field[entry.slot] = null;
                    player.field.center = entry.card;
                    if (ctx.defenderSlot === "player" || ctx.defenderSlot === entry.slot) ctx.defenderSlot = "center";
                    addLog(`${ownerLabel(owner)}の「${entry.card.name}」が移動でセンターへ移りました。`, { toast: true });
                }
            } else if (entry.kind === "set") {
                await activateSetCard(owner, entry.card);
            } else if (entry.kind === "item") {
                const player = gameState.players[owner];
                const rule=entry.card.battleRules.active;
                if (player.item === entry.card && player.gauge >= rule.gauge) {
                    player.gauge -= rule.gauge;
                    gameState.oncePerTurn[`${owner}:${player.item.id}-activate`] = true;
                    addTempMod(entry.card, { power: rule.power, duration: "turn" });
                    addLog(`${ownerLabel(owner)}が「${entry.card.name}」の効果でゲージ${rule.gauge}を払い、そのターン中攻撃力+${rule.power}しました。`, { toast: true });
                }
            }
            render();
        }
    } finally {
        counterWindowDepth = Math.max(0, counterWindowDepth - 1);
        gameState.pendingCounter = counterWindowDepth > 0;
        if (!gameState.pendingCounter && !gameState.attackResolving && !gameState.gameOver) {
            await flushHandCalls();
        }
        render();
    }
}


/* =========================================================
   設置魔法の起動効果
   ========================================================= */
async function activateSetCard(owner, card) {
    const player = gameState.players[owner];
    if (!(player.setCards || []).includes(card)) return false;
    const rule = card.battleRules?.setActive || {};
    switch (rule.type) {
        case "SOUL_CALL": {
            if (player.life > rule.lifeMax) {
                addLog(`「${card.name}」はライフ${rule.lifeMax}以下のときに起動できます。`, { toast: true, variant: "error" });
                return false;
            }
            const candidates = card.soul.filter((c) => c.type === "monster" && hasRace(c, rule.race)
                && canPay(owner, c.cost)
                && ["left", "center", "right"].some((slot) => canSlotAcceptMonster(owner, slot, c)));
            let monster = null;
            let slot = null;
            if (candidates.length > 0) {
                const picked = await showChoiceDialog(card.name, `ソウルからコールする《${rule.race}》を選んでください。`,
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
            if(monster)BW51.enqueue(owner,monster,"CALL");
            soulCards.filter((c) => c !== monster).forEach((c) => player.drop.push(c));
            player.setCards.splice(player.setCards.findIndex((c) => c.uid === card.uid), 1);
            player.drop.push(card);
            await BW51.flush();
            addLog(`「${card.name}」はドロップゾーンへ置かれました。`);
            render();
            return true;
        }
        case "RETURN_RACE": {
            if (gameState.oncePerTurn[`${owner}:${card.id}-activate`]) {
                addLog("この起動効果は1ターンに1回だけ使えます。", { toast: true, variant: "error" });
                return false;
            }
            if (player.gauge < rule.gauge) {
                addLog("ゲージが不足しています。", { toast: true, variant: "error" });
                return false;
            }
            const targets = fieldEntries(owner).filter((e) => hasRace(e.card, rule.race) && !BW55.locked(e.card));
            if (targets.length === 0) {
                addLog(`手札に戻せる自分の《${rule.race}》がいません。`, { toast: true, variant: "error" });
                return false;
            }
            const target = await chooseFieldTarget(owner, card.name, targets);
            if (!target) return false;
            player.gauge -= rule.gauge;
            gameState.oncePerTurn[`${owner}:${card.id}-activate`] = true;
            if (bounceEntry(target)) addLog(`ゲージ${rule.gauge}を払い、「${target.card.name}」を手札に戻しました。`, { toast: true });
            render();
            return true;
        }
        case "PAY_HEAL": {
            if (gameState.oncePerTurn[`${owner}:${card.id}-activate`]) {
                addLog("この起動効果は1ターンに1回だけ使えます。", { toast: true, variant: "error" });
                return false;
            }
            if (player.gauge < rule.gauge) {
                addLog("ゲージが不足しています。", { toast: true, variant: "error" });
                return false;
            }
            player.gauge -= rule.gauge;
            gameState.oncePerTurn[`${owner}:${card.id}-activate`] = true;
            addLog(`「${card.name}」の起動効果でゲージ${rule.gauge}を払いました。`, { toast: true });
            gainLife(owner, rule.heal);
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
    const rule = card.battleRules?.cast || {};
    switch (rule.type) {
        case "RECOVER_RACE":
            return player.drop.some((c) => hasRace(c, rule.race)) ? null : `ドロップゾーンに《${rule.race}》がありません。`;
        case "CLEAR_DEFENSE":
            return fieldEntries(opponentOwner).some((e) => effDefense(e.card) <= rule.defenseMax)
                ? null : `相手の場に防御力${rule.defenseMax}以下のモンスターがいません。`;
        case "DESTROY_FOE":
            return fieldEntries(opponentOwner).length > 0 ? null : "相手の場にモンスターがいません。";
        case "DRAW_ONCE":
            return gameState.oncePerTurn[`${owner}:${card.id}`]
                ? `「${card.name}」は1ターンに1回だけ使えます。` : null;
        case "DESTROY_SIZE":
            return allFieldEntries().some((e) => e.card.size === rule.size) ? null : `場にサイズ${rule.size}のモンスターがいません。`;
        case "DESTROY_ITEM":
            return (gameState.players.self.item || gameState.players.opponent.item)
                ? null : "場にアイテムがありません。";
        case "EMPTY_DESTROY":
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            return allFieldEntries().length > 0 ? null : "場にモンスターがいません。";
        case "RECOVER_MONSTER":
            return player.drop.some((c) => c.type === "monster" && hasRace(c, rule.race))
                ? null : `ドロップゾーンに《${rule.race}》モンスターがありません。`;
        default:
            return null;
    }
}

// 対象選択（コスト支払い・対抗確認の前）。キャンセル時は {cancelled:true}
async function chooseSpellTarget(owner, card) {
    const opponentOwner = otherOwner(owner);
    const rule = card.battleRules?.cast || {};
    switch (rule.type) {
        case "DESTROY_FOE":
            return { target: await chooseFieldTarget(owner, card.name, fieldEntries(opponentOwner)) };
        case "DESTROY_SIZE":
            return { target: await chooseFieldTarget(owner, card.name, allFieldEntries().filter((e) => e.card.size === rule.size)) };
        case "EMPTY_DESTROY":
            return { target: await chooseFieldTarget(owner, card.name, allFieldEntries()) };
        case "DESTROY_ITEM": {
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
    const rule = card.battleRules?.cast || {};
    switch (rule.type) {
        case "RECOVER_RACE": {
            let pickedCount = 0;
            while (pickedCount < rule.count) {
                const candidates = player.drop.filter((c) => hasRace(c, rule.race));
                if (candidates.length === 0) break;
                const picked = await showChoiceDialog(card.name,
                    `ドロップから手札に加える《${rule.race}》を選んでください（${pickedCount}/${rule.count}枚）。`,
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
        case "CLEAR_DEFENSE": {
            const targets = fieldEntries(opponentOwner).filter((e) => effDefense(e.card) <= rule.defenseMax);
            targets.forEach((entry) => {
                destroyMonster(entry.owner, entry.slot);
                addLog(`「${entry.card.name}」を破壊しました。`);
            });
            break;
        }
        case "DESTROY_FOE":
        case "DESTROY_SIZE":
        case "EMPTY_DESTROY":
            if (target && gameState.players[target.owner].field[target.slot] === target.card) {
                destroyMonster(target.owner, target.slot);
                addLog(`「${target.card.name}」を破壊しました。`);
            } else {
                addLog("対象が場を離れたため、効果は不発になりました。");
            }
            break;
        case "DRAW_ONCE":
            gameState.oncePerTurn[`${owner}:${card.id}`] = true;
            drawCards(owner, rule.count);
            break;
        case "DESTROY_ITEM":
            if (target && gameState.players[target.owner].item === target.card) {
                gameState.players[target.owner].item = null;
                gameState.players[target.owner].drop.push(target.card);
                addLog(`アイテム「${target.card.name}」を破壊しました。`);
            } else {
                addLog("対象が場を離れたため、効果は不発になりました。");
            }
            break;
        case "BUDDY_CHARGE": {
            let moved = deckTopToGauge(owner, rule.count);
            const buddyOnField = fieldEntries(owner).some((e) => e.card.isBuddy || e.card.id === player.buddyCardId);
            if (buddyOnField) moved += deckTopToGauge(owner, rule.bonus);
            addLog(`デッキ上${moved}枚をゲージへ置きました（ゲージ：${player.gauge}）。`);
            break;
        }
        case "RECOVER_MONSTER": {
            const candidates = player.drop.filter((c) => c.type === "monster" && hasRace(c, rule.race));
            const picked = await showChoiceDialog(card.name, `手札に加える《${rule.race}》を選んでください。`,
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



/* =========================================================
   コール追加コスト・登場時効果
   ========================================================= */
function callConditionError(owner, card, free=false) {
    const player = gameState.players[owner];
    const requirement=BW55.requirement(card);
    if (requirement) {
        const {dropRace,minDistinct}=requirement;
        const kinds = new Set(player.drop.filter(c => hasRace(c,dropRace)).map(c => c.id));
        if (kinds.size < minDistinct)
            return "ドロップゾーンの《"+dropRace+"》が"+minDistinct+"種類未満（現在"+kinds.size+"種類）のためコールできません。";
    }
    if(free)return null;
    const extra = BW55.extras(card);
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
    const extra = BW55.extras(card);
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
    const extra = BW55.extras(card);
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
        checkDeckOut(owner);
    }
}

async function askOptional(owner, card, message) {
    const picked = await showChoiceDialog(card.name, message,
        [{ label: "使う", value: true }], "使わない");
    return picked === true;
}

async function onCallEffects(owner, card, slot) {
    if (BW51.pending)await BW51.flush();
    if(gameState.gameOver||gameState.players[owner].field[slot]!==card)return;
    // BW-ON-CALL-TRIGGERS v1
    if (window.BuddyCallTriggers) await window.BuddyCallTriggers.runOnCall(owner, card, slot);
    await BW51.trigger(owner,card,"CALL");
    if (gameState.gameOver) return;
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    const rule = card.battleRules?.call || {};
    switch (rule.type) {
        case "MILL_BOTH_DESTROY": {
            millCards(owner, rule.count);
            millCards(opponentOwner, rule.count);
            if (gameState.gameOver) return;
            if (fieldEntries(owner).some((e) => hasRace(e.card, rule.race))
                && fieldEntries(opponentOwner).length > 0) {
                const target = await chooseFieldTarget(owner, card.name, fieldEntries(opponentOwner));
                if (target) {
                    destroyMonster(target.owner, target.slot);
                    addLog(`「${target.card.name}」を破壊しました。`);
                }
            }
            break;
        }
        case "DISCARD_DESTROY": {
            if (player.hand.length < rule.discard || allFieldEntries().length === 0) break;
            if (!await askOptional(owner, card, `手札${rule.discard}枚を捨てて、場のモンスター1枚を破壊しますか？`)) break;
            const discard = await chooseHandCards(owner, card.name, rule.discard, null);
            if (!discard) break;
            const target = await chooseFieldTarget(owner, card.name, allFieldEntries());
            if (!target) break;
            discardCards(owner, discard);
            destroyMonster(target.owner, target.slot);
            addLog(`「${target.card.name}」を破壊しました。`);
            break;
        }
        case "REVEAL_CHARGE_DRAW": {
            const candidates = player.hand.filter((c) => hasRace(c, rule.race));
            if (candidates.length === 0) break;
            if (!await askOptional(owner, card, `手札の《${rule.race}》1枚を公開してゲージに置き、${rule.count}枚引きますか？`)) break;
            const picked = await showChoiceDialog(card.name, `公開する《${rule.race}》を選んでください。`,
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: getCardTypeName(c.type), value: i })), "やめる");
            if (picked === null) break;
            const revealed = candidates[picked];
            player.hand.splice(player.hand.findIndex((c) => c.uid === revealed.uid), 1);
            player.gauge += 1;
            addLog(`「${revealed.name}」を公開してゲージに置きました（ゲージ：${player.gauge}）。`);
            drawCards(owner, rule.count);
            break;
        }
        case "FREE_SET": {
            const candidates = player.hand.filter((c) => isSetSpell(c)
                && !( BW55.setup(c).unique
                    && (player.setCards || []).some((set) => set.id === c.id)));
            if (candidates.length === 0) break;
            if (!await askOptional(owner, card, "手札から『設置』を持つ魔法1枚を使用コストを払わず使いますか？")) break;
            const picked = await showChoiceDialog(card.name, "設置する魔法を選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: effectOneLine(c), value: i })), "やめる");
            if (picked === null) break;
            const setCard = candidates[picked];
            player.hand.splice(player.hand.findIndex((c) => c.uid === setCard.uid), 1);
            setCard.soul = [];
            const soulCount = BW55.setup(setCard).soulFromDeck ?? 0;
            for (let i = 0; i < soulCount && player.deck.length > 0; i += 1) {
                setCard.soul.push(player.deck.shift());
            }
            player.setCards.push(setCard);
            if (checkDeckOut(owner)) return;
            addLog(`「${setCard.name}」を使用コストなしで設置しました${soulCount > 0 ? `（ソウル${setCard.soul.length}枚）` : ""}。`);
            break;
        }
        case "CHARGE_EXPIRE":
            if (player.deck.length > 0
                && await askOptional(owner, card, `デッキ上${rule.count}枚をゲージに置きますか？（置いたら相手ターン終了時にこのカードを破壊）`)) {
                const moved = deckTopToGauge(owner, rule.count);
                addLog(`デッキ上${moved}枚をゲージに置きました（ゲージ：${player.gauge}）。`);
                if (gameState.gameOver) return;
                gameState.scheduledDestroys.push({ owner, uid: card.uid, whenOwnerEnds: opponentOwner });
            }
            break;
        case "SIDE_HEAL":
            if ((slot === "left" || slot === "right") && player.gauge >= rule.gauge
                && await askOptional(owner, card, `ゲージ${rule.gauge}を払ってライフ+${rule.heal}しますか？`)) {
                player.gauge -= rule.gauge;
                gainLife(owner, rule.heal);
            }
            break;
        default:
            break;
    }
    await BW51.flush();
    checkVictory();
    render();
}


/* =========================================================
   場のカードの起動効果（モンスター・アイテム）
   ========================================================= */
function activatableFieldCard(owner, card) {
    return !!BW51.active(owner,card).length || legacyActive(owner,card);
}
function legacyActive(owner, card) {
    const player = gameState.players[owner];
    const rule = card.battleRules?.active || {};
    switch (rule.type) {
        case "BOOST_ITEM":
            return player.gauge >= rule.gauge && !gameState.oncePerTurn[`${owner}:${card.id}-activate`];
        case "REST_DAMAGE":
        case "REST_DAMAGE_BUFF":
            return !card.rest;
        case "OVERLAY":
            return player.gauge >= rule.gauge;
        case "SOUL_LOAD_FIRE":
            return fieldEntries(owner).some((e) => e.card !== card && e.card.size <= rule.maxSize && hasRace(e.card, rule.race))
                || (card.soul.length > 0 && fieldEntries(otherOwner(owner)).length > 0);
        default:
            return false;
    }
}

async function activateFieldCard(owner, card) {
    return BW51.activate(owner,card,legacyActive(owner,card)?()=>activateLegacy(owner,card):null);
}
async function activateLegacy(owner, card) {
    const player = gameState.players[owner];
    const opponentOwner = otherOwner(owner);
    const rule = card.battleRules?.active || {};
    switch (rule.type) {
        case "BOOST_ITEM":
            if (player.gauge < rule.gauge || gameState.oncePerTurn[`${owner}:${card.id}-activate`]) return false;
            player.gauge -= rule.gauge;
            gameState.oncePerTurn[`${owner}:${card.id}-activate`] = true;
            addTempMod(card, { power: rule.power, duration: "turn" });
            addLog(`「${card.name}」の起動効果でゲージ${rule.gauge}を払い、そのターン中攻撃力+${rule.power}しました。`, { toast: true });
            break;
        case "REST_DAMAGE":
            if (card.rest) return false;
            card.rest = true;
            addLog(`「${card.name}」をレストして相手に${rule.damage}ダメージ。`, { toast: true });
            dealDamage(opponentOwner, rule.damage);
            break;
        case "REST_DAMAGE_BUFF": {
            if (card.rest) return false;
            let target = null;
            if (fieldEntries(owner).length > 0) {
                target = await chooseFieldTarget(owner, card.name, fieldEntries(owner));
                if (!target) return false;
            }
            card.rest = true;
            addLog(`「${card.name}」をレストして相手に${rule.damage}ダメージ。`, { toast: true });
            dealDamage(opponentOwner, rule.damage);
            if (target && player.field[target.slot] === target.card) {
                addTempMod(target.card, { power: rule.power, duration: "turn" });
                addLog(`「${target.card.name}」はそのターン中、攻撃力+${rule.power}されました。`);
            }
            break;
        }
        case "OVERLAY": {
            if (player.gauge < rule.gauge) return false;
            const candidates = player.deck.filter((c) => c.type === "monster"
                && (c.race || []).some((race) => race.includes(rule.race)));
            if (candidates.length === 0) {
                addLog(`デッキに種族/属性に「${rule.race}」を含むモンスターがいないため、効果は不発です（ゲージは払いません）。`,
                    { toast: true, variant: "error" });
                return false;
            }
            const picked = await showChoiceDialog(card.name, "重ねてコールするモンスターを選んでください。",
                candidates.map((c, i) => ({ label: `「${c.name}」`, detail: `サイズ${c.size} / 攻${c.power} 防${c.defense}`, value: i })), "やめる");
            if (picked === null) return false;
            const monster = candidates[picked];
            const slot = ["left", "center", "right"].find((sl) => player.field[sl] === card);
            if (!slot) return false;
            player.gauge -= rule.gauge;
            player.deck.splice(player.deck.findIndex((c) => c.uid === monster.uid), 1);
            monster.soul = [card, ...(card.soul || [])];
            card.soul = [];
            monster.rest = false;
            monster.attacksThisTurn = 0;
            player.field[slot] = monster;
            shuffle(player.deck);
            if (checkDeckOut(owner)) return true;
            await BW51.trigger(owner,monster,"CALL");
            addLog(`ゲージ${rule.gauge}を払い、「${monster.name}」を「${card.name}」の上に重ねてコールし、デッキをシャッフルしました。`, { toast: true });
            break;
        }
        case "SOUL_LOAD_FIRE": {
            const options = [];
            if (fieldEntries(owner).some((e) => e.card !== card && e.card.size <= rule.maxSize && hasRace(e.card, rule.race))) {
                options.push({ label: `自分のサイズ${rule.maxSize}以下の《${rule.race}》1枚をソウルへ入れる`, value: "soul" });
            }
            if (card.soul.length > 0 && fieldEntries(opponentOwner).length > 0) {
                options.push({ label: "ソウル1枚を捨てて相手のモンスター1枚を破壊（フルファイヤー）", value: "fire" });
            }
            if (options.length === 0) return false;
            const mode = await showChoiceDialog(card.name, "起動効果を選んでください。", options, "やめる");
            if (!mode) return false;
            if (mode === "soul") {
                const target = await chooseFieldTarget(owner, card.name,
                    fieldEntries(owner).filter((e) => e.card !== card && e.card.size <= rule.maxSize && hasRace(e.card, rule.race)));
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
    await BW51.flush();
    checkVictory();
    render();
    return true;
}

// 誘発で手札から使う1枚を選ぶ。カードのコストと起点の支払いは別々に扱う。
function handPlayCost(owner,card,play) {
    if (play?.free) return {gauge:0,life:0};
    return card.type==="spell" ? effectiveSpellCost(owner,card) : card.cost;
}
function handSlots(owner,card) {
    return ["left","center","right"].filter(slot=>canSlotAcceptMonster(owner,slot,card));
}
function handPlayPool(owner,step,cost={},reserved=[]) {
    const p=gameState.players[owner], monster=step.type==="CALL_FROM_HAND";
    const free=step.free;
    return p.hand.filter(card=>{
        if (reserved.includes(card)||card.type!==(monster?"monster":"spell")||step.cardId&&step.cardId!==card.id) return false;
        const price=handPlayCost(owner,card,step);
        if (!canPay(owner,{gauge:price.gauge+(cost.gauge||0),life:price.life+(cost.life||0)})) return false;
        const extra=monster||free?0:BW55.discard(card);
        if (p.hand.length<1+(cost.discard||0)+extra) return false;
        if (monster) return handSlots(owner,card).length>0&&!callConditionError(owner,card,free);
        if (BW51.isResponse(card)) return false;
        if (card.battleRules?.counter) return !!counterCardUsable(owner,card,{type:"main"},free);
        return !spellConditionError(owner,card)&&!(isSetSpell(card)&&BW55.setup(card).unique&&p.setCards.some(c=>c.id===card.id));
    });
}
async function playFromHand(owner,step,payment) {
    const p=gameState.players[owner],monster=step.type==="CALL_FROM_HAND";
    const list=handPlayPool(owner,step,payment?.cost,payment?.reserved);
    if (!list.length||gameState.gameOver) return false;
    const pick=await showChoiceDialog(BW51Spec.handActions[step.type],
        step.free?"カードのコストを払わずに使う1枚を選んでください。":"カードのコストを払って使う1枚を選んでください。",
        list.map((card,i)=>{
            const discard=!step.free&&!monster&&BW55.discard(card);
            const price=step.free?"無料":describeCost(handPlayCost(owner,card,step))+(discard?"・手札"+discard+"枚":"");
            return {label:"「"+card.name+"」",detail:(monster?"サイズ"+card.size+" ／ ":"")+price+" ／ "+effectOneLine(card),value:i};
        }),"やめる");
    if (pick==null||!list[pick]) return false;
    const card=list[pick];
    let slot;
    if(monster){
        slot=await showChoiceDialog(card.name,"コールするエリアを選んでください。",
            handSlots(owner,card).map(s=>({label:slotLabel(s),detail:p.field[s]?"「"+p.field[s].name+"」と入れ替え":"空き",value:s})),"やめる");
        if (!slot) return false;
    }
    const index=p.hand.indexOf(card);
    if(index<0||gameState.gameOver||!handPlayPool(owner,step,payment?.cost,payment?.reserved).includes(card))return false;
    const play={free:step.free,reserved:payment?.reserved||[],commit:payment?.commit.bind(payment)};
    return monster?callMonster(owner,index,slot,play):useSpell(owner,index,play);
}


async function callMonster(owner, handIndex, slot, play=null) {
    if (gameState.gameOver) return false;
    if (!play && (gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer)) {
        addLog("モンスターは自分のメインフェイズにコールできます。", { toast: true, variant: "error" });
        return false;
    }

    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "monster" || (!play && gameState.pendingCounter) || gameState.counterHandoff) return false;

    const callCost=handPlayCost(owner,card,play);
    if (!canPay(owner, callCost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }

    const existing = player.field[slot];
    const nextSize = getFieldSize(owner) - (existing ? existing.size : 0) + card.size;
    if (nextSize > 3) {
        addLog(`場の合計サイズが3を超えます（予定: ${nextSize}）。コールできません。`, { toast: true, variant: "error" });
        return false;
    }
    const conditionError = callConditionError(owner, card, play?.free);
    if (conditionError) {
        addLog(`「${card.name}」は${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
    if (existing && !await confirmReplacement(owner, slot, card, existing, play)) return false;
    const chosenExtras = play?.free ? {} : await chooseCallExtras(owner, card);
    if (chosenExtras === null) return false;

    if (play?.commit && !play.commit())return false;
    payCost(owner, callCost);
    const currentIndex = player.hand.findIndex((c) => c.uid === card.uid);
    if (currentIndex >= 0) player.hand.splice(currentIndex, 1);
    clearSelection();
    addLog(`${ownerLabel(owner)}が「${card.name}」を${slotLabel(slot)}にコール宣言（${describeCost(callCost)}）。`, { toast: true });
    const ctx = { type: "call", callCard: card, callOwner: owner, callSlot: slot, depth: 0, negated: false };
    await openCounterWindow(otherOwner(owner), ctx);
    // 解決前に画面をターンプレイヤーへ戻してもらう（暗転受け渡し）
    await ensureCounterView(owner, ctx);
    if (gameState.gameOver) return true;
    if (ctx.negated) {
        player.drop.push(card);
        addLog(`「${card.name}」は登場せず、ドロップゾーンへ置かれました。`);
        render();
        return !play;
    }
    if (existing && player.field[slot] === existing) {
        player.drop.push(existing, ...(existing.soul || []));
        existing.soul = [];
    }
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    addLog(`${ownerLabel(owner)}が「${card.name}」を${slotLabel(slot)}にコール（${describeCost(callCost)}）。`, { toast: true });
    if (existing && player.drop.includes(existing)) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    if(!play?.free)applyCallExtras(owner, card, chosenExtras);
    if (gameState.gameOver) return true;
    render();
    await onCallEffects(owner, card, slot);
    await BW51.flush();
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
    if (existing && !await confirmReplacement(owner, slot, card, existing)) return false;
    const chosenExtras = await chooseCallExtras(owner, card);
    if (chosenExtras === null) return false;

    payCost(owner, card.cost);
    player.buddy = null;
    clearSelection();
    addLog(`${ownerLabel(owner)}がバディ「${card.name}」を${slotLabel(slot)}にコール宣言（${describeCost(card.cost)}）。`, { toast: true });
    const ctx = { type: "call", callCard: card, callOwner: owner, callSlot: slot, depth: 0, negated: false };
    await openCounterWindow(otherOwner(owner), ctx);
    // 解決前に画面をターンプレイヤーへ戻してもらう（暗転受け渡し）
    await ensureCounterView(owner, ctx);
    if (gameState.gameOver) return true;
    if (ctx.negated) {
        player.drop.push(card);
        addLog(`バディ「${card.name}」は登場せず、ドロップゾーンへ置かれました。`);
        render();
        return true;
    }
    if (existing && player.field[slot] === existing) {
        player.drop.push(existing, ...(existing.soul || []));
        existing.soul = [];
    }
    card.rest = false;
    card.attacksThisTurn = 0;
    player.field[slot] = card;
    addLog(`${ownerLabel(owner)}がバディ「${card.name}」を${slotLabel(slot)}にコール（${describeCost(card.cost)}）。`, { toast: true });
    if (existing && player.drop.includes(existing)) addLog(`　${slotLabel(slot)}の「${existing.name}」はドロップゾーンへ置かれました。`);
    logCardEffect(card);
    applyCallExtras(owner, card, chosenExtras);
    if (gameState.gameOver) return true;
    render();
    await onCallEffects(owner, card, slot);
    await BW51.flush();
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
    if (BW55.discard(card)) {
        if (player.hand.length <= BW55.discard(card)) {
            addLog("捨てる手札がありません。", { toast: true, variant: "error" });
            return false;
        }
        discard = await chooseHandCards(owner, `${card.name}の装備コスト`, BW55.discard(card), card.uid);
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

async function useSpell(owner, handIndex, play=null) {
    if (!play && gameState.pendingCounter) return false;
    if (gameState.gameOver || (!play && (gameState.phaseIndex !== 1 || owner !== gameState.currentPlayer))) {
        addLog("魔法は自分のメインフェイズに使用できます。", { toast: true, variant: "error" });
        return false;
    }
    const player = gameState.players[owner];
    const card = player.hand[handIndex];
    if (!card || card.type !== "spell") return false;

    if(BW51.isResponse(card)){
        addLog("この対抗魔法は相手の行動に合わせて使用します。",{toast:true});
        return false;
    }
    // 対抗魔法はメインフェイズでも使えるものだけ、対抗解決ルートで処理する
    if (card.battleRules?.counter) {
        const ctx = { type: "main", depth: 0, negated: false };
        if (!counterCardUsable(owner, card, ctx, play?.free)) {
            addLog(`「${card.name}」は今のタイミングでは使えません（条件・対象・コストを確認してください）。`, { toast: true, variant: "error" });
            return false;
        }
        clearSelection();
        return resolveCounterSpell(owner, card, ctx, play);
    }

    const spellCost = handPlayCost(owner,card,play);
    if (!canPay(owner, spellCost)) {
        addLog("ゲージまたはライフが不足しています。", { toast: true, variant: "error" });
        return false;
    }
    const conditionError = spellConditionError(owner, card);
    if (conditionError) {
        addLog(`「${card.name}」は使用できません。${conditionError}`, { toast: true, variant: "error" });
        return false;
    }
    if (isSetSpell(card) && BW55.setup(card).unique
        && (player.setCards || []).some((c) => c.id === card.id)) {
        addLog(`「${card.name}」は自分の場に1枚だけ設置できます。`, { toast: true, variant: "error" });
        return false;
    }
    if (!play?.free && BW55.discard(card) && player.hand.length <= BW55.discard(card)) {
        addLog("捨てる手札がありません。", { toast: true, variant: "error" });
        return false;
    }

    const chosen = await chooseSpellTarget(owner, card);
    if (chosen.target === null) {
        return false;
    }
    let discard = [];
    if (!play?.free && BW55.discard(card)) {
        discard = await chooseHandCards(owner, `${card.name}のコスト`, BW55.discard(card), card.uid, c=>!play?.reserved?.includes(c));
        if (!discard) return false;
    }

    if(play?.commit && !play.commit())return false;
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
    if (gameState.gameOver) return true;
    if (ctx.negated) {
        if (setSpell) player.drop.push(card);
        addLog(`「${card.name}」の効果は無効化されました。`);
        render();
        return !play;
    }

    if (setSpell) {
        card.soul = [];
        const soulCount = BW55.setup(card).soulFromDeck ?? 0;
        for (let i = 0; i < soulCount && player.deck.length > 0; i += 1) {
            card.soul.push(player.deck.shift());
        }
        player.setCards.push(card);
        if (checkDeckOut(owner)) return true;
        addLog(`「${card.name}」を設置しました${soulCount > 0 ? `（ソウル${card.soul.length}枚）` : ""}。`);
    } else if (card.battleRules?.cast) {
        await applySpellEffect(owner, card, chosen);
    } else if (card.effectRules?.length && !card.actions?.length) {
        await BW51.trigger(owner,card,"CAST");
    } else if (Array.isArray(card.actions) && card.actions.length > 0 && globalThis.ActionEngine) {
        await globalThis.ActionEngine.executeEffect({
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
    await BW51.flush();
    render();
    return true;
}

/* =========================================================
   必殺技
   - 条件を満たさないときはコストを払わず、理由をトーストとログで表示する
   - 攻撃する必殺技は pendingFinisherAttack を立て、
     通常のアタック操作（クリック／ドラッグ）で攻撃するまでフェイズを進められない
   ========================================================= */
function hasRace(card, race) {
    return Boolean(card) && Array.isArray(card.race) && card.race.includes(race);
}

function standChessEntries(owner,race) {
    return fieldEntries(owner).filter((entry) => hasRace(entry.card, race) && !entry.card.rest &&
        !globalThis.ActionEngine?.hasRestriction(entry.card, "CANNOT_ATTACK"));
}

// 使用条件を満たさない理由を返す。満たす場合は null。未知の必殺技は条件なし扱い。
function finisherConditionError(owner, card) {
    const player = gameState.players[owner];
    const opponent = gameState.players[otherOwner(owner)];
    const rule = card.battleRules?.finish || {};
    switch (rule.type) {
        case "CENTER_DAMAGE":
            if (!hasRace(player.field.center, rule.race)) {
                return `自分のセンターに《${rule.race}》がいないため使用できません。`;
            }
            return null;
        case "DIRECT_DAMAGE":
            if (opponent.life > rule.lifeMax) return `相手ライフが${rule.lifeMax}以下でないため使用できません。`;
            if (player.field.center || opponent.field.center) {
                return "自分のセンターと相手のセンターの両方が空でないため使用できません。";
            }
            return null;
        case "WIN_ATTACK": {
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            const chessKinds = new Set(
                player.drop.filter((dropCard) => hasRace(dropCard, rule.race)).map((dropCard) => dropCard.id)
            );
            if (chessKinds.size < rule.minimum) {
                return `ドロップゾーンの《${rule.race}》が${rule.minimum}種類未満（現在${chessKinds.size}種類）のため使用できません。`;
            }
            if (opponent.life > rule.lifeMax) return `相手ライフが${rule.lifeMax}以下でないため使用できません。`;
            if (standChessEntries(owner,rule.race).length === 0) {
                return `スタンドしている自分の《${rule.race}》モンスターがいないため使用できません。`;
            }
            return null;
        }
        case "ITEM_ATTACK":
            if (player.field.center) return "自分のセンターにモンスターがいるため使用できません。";
            if (!hasRace(player.item, rule.race)) {
                return `《${rule.race}》のアイテムを装備していないため使用できません。`;
            }
            if (player.item.rest) return `装備している《${rule.race}》がレストしているため使用できません。`;
            if (globalThis.ActionEngine?.hasRestriction(player.item, "CANNOT_ATTACK")) return `装備している《${rule.race}》は攻撃できません。`;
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
    const rule = card.battleRules?.finish || {};
    switch (rule.type) {
        case "CENTER_DAMAGE":
            addLog(`「${card.name}」の効果で相手に${rule.damage}ダメージ。`, { toast: true });
            dealDamage(opponentOwner, rule.damage);
            break;
        case "DIRECT_DAMAGE":
            addLog(`「${card.name}」の効果で相手に${rule.damage}ダメージ（無効化されず、ダメージは減らない）。`, { toast: true });
            dealDamage(opponentOwner, rule.damage, { unreducible: true });
            break;
        case "WIN_ATTACK":
            gameState.pendingFinisherAttack = { owner, cardId: card.id, name:card.name, race:rule.race, kind: "chess" };
            addLog(`攻撃するカードを選んでください（スタンド中の《${rule.race}》1枚）。ダメージを与えたら勝利します。`, { toast: true });
            break;
        case "ITEM_ATTACK":
            addTempMod(player.item, {
                power: rule.power, critical: rule.critical, abilities: ["penetrate"], duration: "finisher"
            });
            gameState.pendingFinisherAttack = { owner, cardId: card.id, name:card.name, race:rule.race, kind: "weapon" };
            addLog(`「${player.item.name}」は攻撃力+${rule.power}・打撃力+${rule.critical}・貫通を得ました。攻撃するカードを選んでください。`, { toast: true });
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
        return slot === "item" && hasRace(player.item, pending.race) && !player.item.rest;
    }
    const monster = player.field[slot];
    return hasRace(monster, pending.race) && !monster.rest;
}

const ATTACK_SLOTS = ["left", "center", "right", "item"];
function attackCard(owner, slot) {
    const p = gameState.players[owner];
    return slot === "item" ? p.item : p.field[slot];
}

function canAttackerAttack(owner, slot) {
    if (gameState.gameOver || gameState.attackResolving || gameState.pendingCounter ||
        owner !== gameState.currentPlayer || !ATTACK_SLOTS.includes(slot)) return false;
    const card = attackCard(owner, slot);
    if (!card || card.rest || (slot === "item" && gameState.players[owner].field.center)) return false;
    if (globalThis.ActionEngine?.hasRestriction(card, "CANNOT_ATTACK")) return false;
    if (gameState.pendingFinisherAttack) return isFinisherAttackerSlot(owner, slot);
    if (gameState.phaseIndex !== 2) return false;
    if (owner === "self" && gameState.turnNumber === 1 && gameState.attacksThisTurn >= 1) return false;
    return card.attacksThisTurn < (hasEffAbility(card, "doubleattack") ? 2 : 1);
}

function attackEntries(owner, slots) {
    return slots.map(slot => ({ owner, slot, card: attackCard(owner, slot) }));
}

// 宣言した個体だけが参加する。対抗で同じ枠に別のカードが出ても引き継がない。
function remainingAttackers(ctx) {
    const declared = ctx.attackers || attackEntries(ctx.attackerOwner, [ctx.attackerSlot]);
    return declared.filter(e => e.card && attackCard(e.owner, e.slot) === e.card);
}

function attackTotal(entries, stat) {
    return entries.reduce((total, entry) => total + stat(entry.card), 0);
}

function toggleLinkSlot(slot) {
    const slots = gameState.linkSlots;
    if (!gameState.linkMode || !canAttackerAttack(gameState.currentPlayer, slot)) return;
    const index = slots.indexOf(slot);
    if (index < 0) slots.push(slot);
    else slots.splice(index, 1);
    gameState.selectedAttackSlot = slots.length >= 2 ? slots[0] : null;
    previewCard(attackCard(gameState.currentPlayer, slot));
    render();
}

async function chooseAttackTarget(slot) {
    const owner = gameState.currentPlayer;
    if (!gameState.linkMode) return attackMonster(owner, gameState.selectedAttackSlot, slot);
    const slots = [...gameState.linkSlots];
    if (slots.length < 2) return false;
    const ctx = { type: "attack", link: true, attackerOwner: owner, attackers: attackEntries(owner, slots),
        defenderOwner: otherOwner(owner), defenderSlot: slot };
    if (slot === "player" && gameState.players[ctx.defenderOwner].field.center) {
        showToast("相手のセンターにモンスターがいるため、直接攻撃できません。", "error");
        return false;
    }
    const confirmed = await showChoiceDialog("連携攻撃の確認", counterSituationText(owner, ctx),
        [{ label: slots.length + "枚で攻撃する", value: true }], "選び直す", true);
    if (!confirmed) return false;
    return attackMonster(owner, slots, slot);
}

async function resolveAttackDamage(ctx, participants, label) {
    if (gameState.gameOver || !participants.length) return;
    const dealt = dealDamage(ctx.defenderOwner, attackTotal(participants, effCritical));
    addLog(label + "で" + dealt + "ダメージ。", { toast: true });
    if (dealt <= 0) return;
    ctx.dealtPlayerDamage = true;
    for (const entry of participants) {
        if (gameState.gameOver) break;
        if (effCritical(entry.card) > 0) await onAttackerDealtDamage(ctx.attackerOwner, entry.card);
    }
}

async function attackMonster(attackerOwner, attackerSlot, defenderSlot = "player") {
    if (gameState.gameOver || gameState.pendingCounter || gameState.attackResolving) return false;
    const slots = Array.isArray(attackerSlot) ? [...attackerSlot] : [attackerSlot];
    const link = slots.length > 1;
    const finisherAttack = gameState.pendingFinisherAttack;
    if (!slots.length || new Set(slots).size !== slots.length || (link && finisherAttack)
        || !slots.every(slot => canAttackerAttack(attackerOwner, slot))) {
        showToast("レスト・攻撃回数・センターの状態を確認してください。", "error");
        return false;
    }
    const defenderOwner = otherOwner(attackerOwner);
    const defense = gameState.players[defenderOwner];
    if (defenderSlot === "player" ? defense.field.center :
        !["left", "center", "right"].includes(defenderSlot) || !defense.field[defenderSlot]) {
        showToast("相手のセンターが空の時だけ直接攻撃できます。攻撃対象を確認してください。", "error");
        return false;
    }
    const attackers = attackEntries(attackerOwner, slots);
    const ctx = { type: "attack", attackerOwner, attackerSlot: slots[0], attackers, link,
        defenderOwner, defenderSlot, depth: 0, negated: false, finisherAttack, dealtPlayerDamage: false };
    gameState.attackResolving = true;
    gameState.activeAttack = ctx;
    clearSelection();
    gameState.pendingFinisherAttack = null;
    for (const {card} of attackers) {
        card.attacksThisTurn++;
        card.rest = true;
    }
    // 参加者全員の回数を消費するが、先攻初ターンの制限では宣言1回と数える。
    gameState.attacksThisTurn++;
    addLog(counterSituationText(attackerOwner, ctx));
    render();
    try {
        // 同じ設置カードを複数置いた場合は同じIDの連携効果を1回だけ解決。
        if (link && defense.field[defenderSlot]) {
            for (const set of distinctSets(defense)) {
                const tax = BW55.setup(set).linkTax;
                if (!tax || !hasRace(defense.field[defenderSlot],tax.race)) continue;
                const player = gameState.players[attackerOwner], gauge=tax.gauge;
                const paid = player.gauge >= gauge && await showChoiceDialog(set.name,
                    "ゲージ"+gauge+"を払わなければ、この連携攻撃は無効になります。攻撃回数は戻りません。",
                    [{ label:"ゲージ"+gauge+"を払う",detail:"残り "+(player.gauge-gauge),value:true }],"払わない");
                if (!paid) {
                    ctx.negated = true;
                    addLog(set.name+"で連携攻撃が無効になりました。",{toast:true});
                    return true;
                }
                payCost(attackerOwner,{gauge,life:0});
                addLog(set.name+"のためゲージ"+gauge+"を支払いました。");
            }
        }
        for(const {card} of attackers){
            BW51.enqueue(attackerOwner,card,"ATTACK");
            if(link)BW51.enqueue(attackerOwner,card,"LINK");
        }
        const originalTarget=defense.field[defenderSlot];
        if(originalTarget) BW51.enqueue(defenderOwner,originalTarget,"DEFEND");
        await BW51.flush();
        if(gameState.gameOver)return true;
        if(!remainingAttackers(ctx).length || (originalTarget && defense.field[defenderSlot]!==originalTarget)){
            addLog("攻撃元または対象が場を離れたため、攻撃は不発になりました。");
            return true;
        }
        await openCounterWindow(defenderOwner, ctx);
        if (!ctx.negated && !gameState.gameOver && remainingAttackers(ctx).length) {
            await openCounterWindow(attackerOwner, ctx);
        }
        // 自動スキップされた側への返却も必ず確認してから手札を表示する。
        await ensureCounterView(attackerOwner, ctx);
        if (gameState.gameOver) return true;
        if (ctx.negated) {
            addLog("攻撃は無効化されました。");
            return true;
        }
        const active = remainingAttackers(ctx);
        if (!active.length) {
            addLog("攻撃したカードが場を離れたため、攻撃は不発になりました。");
            return true;
        }
        const slot = ctx.defenderSlot;
        if (slot === "player") {
            if (defense.field.center) addLog("センターにモンスターがいるため、直接攻撃は不発になりました。");
            else await resolveAttackDamage(ctx, active, link ? "連携攻撃" : "直接攻撃");
            return true;
        }
        const defender = defense.field[slot];
        if (!defender) {
            addLog("攻撃対象が場を離れたため、攻撃は不発になりました。");
            return true;
        }
        const power = attackTotal(active, effPower);
        const counter = hasEffAbility(defender, "counterattack");
        addLog("攻撃力 " + power + " ／ 「" + defender.name + "」の防御力 " + effDefense(defender));
        if (power >= effDefense(defender)) {
            const destroyed = destroyMonster(defenderOwner, slot);
            if (destroyed) {
                addLog("「" + defender.name + "」を破壊しました。", {toast:true});
                for(const {card} of active)BW51.enqueue(attackerOwner,card,"KILL");
                await BW51.flush();
                if(gameState.gameOver)return true;
                if (link) for (const set of distinctSets(gameState.players[attackerOwner])) {
                    const damage=BW55.setup(set).linkKillDamage;
                    if (!damage) continue;
                    const dealt = dealDamage(defenderOwner,damage);
                    addLog(set.name+"で"+dealt+"ダメージ。",{toast:true});
                    if(gameState.gameOver) return true;
                }
                if (slot === "center") {
                    await resolveAttackDamage(ctx, remainingAttackers(ctx).filter(e => hasEffAbility(e.card, "penetrate")), "貫通");
                }
            }
        } else addLog("「" + defender.name + "」を破壊できませんでした。", {toast:true});
        // 反撃で破壊できるのは参加モンスター1枚。複数なら防御側が選ぶ。
        if (counter && !gameState.gameOver) {
            const targets = remainingAttackers(ctx).filter(e => e.slot !== "item");
            let target = targets[0];
            if (targets.length > 1) {
                await ensureCounterView(defenderOwner, ctx, {reason:"反撃対象を選択"});
                const index = await showChoiceDialog("反撃", "破壊するモンスターを1枚選んでください。",
                    targets.map((e, i) => ({label: slotLabel(e.slot) + "「" + e.card.name + "」", value:i})),
                    false, true);
                target = targets[index];
                await ensureCounterView(attackerOwner, ctx);
            }
            if (target) {
                addLog("「" + defender.name + "」が「" + target.card.name + "」へ反撃。");
                destroyMonster(attackerOwner, target.slot);
            }
        }
        return true;
    } finally {
        await BW51.flush();
        clearTempMods("battle");
        for (const {card, slot} of attackers) {
            card.tempMods = card.tempMods.filter(m => m.duration !== "battle" && m.duration !== "finisher");
            if (attackCard(attackerOwner, slot) === card &&
                hasEffAbility(card, "doubleattack") && card.attacksThisTurn < 2) card.rest = false;
        }
        if (finisherAttack) clearTempMods("finisher");
        if (finisherAttack?.kind === "chess" && !gameState.gameOver) {
            if (ctx.dealtPlayerDamage) finishGame(attackerOwner, `「${finisherAttack.name}」でダメージを与えました。`);
            else addLog(`「${finisherAttack.name}」はダメージを与えられず、特殊勝利は成立しません。`);
        }
        gameState.activeAttack = null;
        // 他の選択ダイアログと重ならないよう、攻撃解決後に家族愛を確認する。
        await flushHandCalls();
        gameState.attackResolving = false;
        checkVictory();
        render();
    }
}

async function onAttackerDealtDamage(owner, attacker) {
    await BW51.trigger(owner,attacker,"HIT");
    if(gameState.gameOver)return;
    if (attacker.battleRules?.hit) {
        const moved = deckTopToGauge(owner, attacker.battleRules.hit.count);
        if (moved > 0) addLog(`「${attacker.name}」の効果でデッキ上${moved}枚をゲージへ置きました。`);
    }
}

function destroyMonster(owner, slot) {
    const field = gameState.players[owner].field;
    const monster = field[slot];
    if (!monster) return false;
    if (monster.battleRules?.passive?.type==="PROTECT") {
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
    monster.tempMods = [];
    gameState.players[owner].drop.push(monster);
    BW51.enqueue(owner,monster,"DESTROYED");
    if (monster.battleRules?.destroyed && !gameState.gameOver) {
        const id=monster.battleRules.destroyed.cardId;
        pendingFamilyOwners.set(owner+"|"+id,{owner,id});
        if (!gameState.attackResolving && !BW51.busy && !BW51.pending) queueMicrotask(flushHandCalls);
    }
    return true;
}

const pendingFamilyOwners = new Map();
async function flushHandCalls(){
    if(familyCallPending || gameState.pendingCounter)return;
    for(const [key,{owner,id}] of pendingFamilyOwners){
        pendingFamilyOwners.delete(key);
        if(!gameState.gameOver)await maybeFamilyCall(owner,id);
    }
}
let familyCallPending = false;
async function maybeFamilyCall(owner,id) {
    if (familyCallPending || gameState.gameOver || gameState.pendingCounter) return;
    const player = gameState.players[owner];
    const maou = player.hand.find((c) => c.id === id && c.type==="monster");
    if (!maou) return;
    const slots = ["left", "center", "right"].filter((slot) => canSlotAcceptMonster(owner, slot, maou));
    if (slots.length === 0) {
        return;
    }
    familyCallPending = true;
    try {
        // 手札の内容が相手に見えないよう、持ち主の視点で確認する
        await ensureCounterView(owner, null, { reason: "家族愛の確認" });
        const slot = await showChoiceDialog("家族愛",
            `手札の「${maou.name}」をコールコストを払わずにコールしますか？`,
            slots.map((sl) => ({ label: `${slotLabel(sl)}にコール`, detail: player.field[sl] ? `「${player.field[sl].name}」と入れ替え` : "空き", value: sl })),
            "コールしない");
        if (!slot) return;
        player.hand.splice(player.hand.findIndex((c) => c.uid === maou.uid), 1);
        const existing = player.field[slot];
        if (existing) player.drop.push(existing);
        maou.rest = false;
        maou.attacksThisTurn = 0;
        player.field[slot] = maou;
        await BW51.trigger(owner,maou,"CALL");
        addLog(`【家族愛】「${maou.name}」を${slotLabel(slot)}にコールしました。`, { toast: true });
        render();
    } finally {
        familyCallPending = false;
        await ensureCounterView(gameState.currentPlayer, null, { reason: "家族愛の確認" });
    }
}

function dealDamage(owner, amount, options = {}) {
    if (gameState.gameOver) return 0;
    const player = gameState.players[owner];
    let dealt = Math.max(0, Number(amount) || 0);
    const guard = !options.unreducible && fieldEntries(owner).map(e=>e.card)
        .filter(c=>c.battleRules?.passive?.type==="PROTECT")
        .sort((a,b)=>b.battleRules.passive.reduction-a.battleRules.passive.reduction)[0];
    if (guard) {
        dealt = Math.max(0, amount - guard.battleRules.passive.reduction);
        if (dealt !== amount) addLog(`　「${guard.name}」の効果でダメージが${amount}→${dealt}に減りました。`);
    }
    const before = player.life;
    if (before - dealt <= 0) {
        const coffin = (player.setCards || []).find((c) => c.battleRules?.lethal);
        if (coffin) {
            const soulCards = coffin.soul.splice(0, coffin.soul.length);
            soulCards.forEach((c) => player.drop.push(c));
            player.setCards.splice(player.setCards.findIndex((c) => c.uid === coffin.uid), 1);
            player.drop.push(coffin);
            addLog(`「${coffin.name}」の効果でソウル${soulCards.length}枚をドロップへ置きました：${soulCards.map((c) => `「${c.name}」`).join("、") || "なし"}`, { toast: true });
            if (soulCards.some((c) => c.type === "spell")) {
                player.life = coffin.battleRules.lethal.life;
                addLog(`ソウルに魔法があったため、${ownerLabel(owner)}のライフは${player.life}になりました。`, { toast: true });
                drawCards(owner, coffin.battleRules.lethal.count);
                checkVictory();
                render();
                return dealt;
            }
            addLog("ソウルに魔法がなかったため、ライフは0になります。");
        }
    }
    player.life = Math.max(0, before - dealt);
    addLog(`　${ownerLabel(owner)}のライフ：${before} → ${player.life}`);
    checkVictory();
    return dealt;
}

function finishGame(winner, reason) {
    if (gameState.gameOver) return;
    gameState.gameOver = true;
    gameState.winner = winner;
    gameState.winReason = reason;
    gameState.pendingFinisherAttack = null;
    gameState.counterHandoff = null;
    document.getElementById("counter-handoff-screen").hidden = true;
    clearPrivateView();
    addLog(reason + "　" + ownerLabel(winner) + "プレイヤーの勝利です。");
    render();
}

// カードが移動した時点で判定。初期配布中にもう片方の空の山札を判定しない。
function checkDeckOut(owner) {
    if (!gameState.gameOver && gameState.players[owner].deck.length === 0) {
        finishGame(otherOwner(owner), ownerLabel(owner) + "の山札が0枚になりました。");
    }
    return gameState.gameOver;
}

function checkVictory() {
    if (gameState.gameOver) return;
    for (const owner of ["self", "opponent"]) {
        if (gameState.players[owner].life <= 0) {
            finishGame(otherOwner(owner), ownerLabel(owner) + "のライフが0になりました。");
            return;
        }
    }
}

function queuePhaseExit(){
    const ending=["START_END","MAIN_END","BATTLE_END","FINAL_END"][gameState.phaseIndex];
    if(ending)BW51.field(gameState.currentPlayer,ending);
}

function queueTurnEnd(){
    BW51.field(gameState.currentPlayer,"END");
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

}

async function nextPhase() {
    if(BW51.busy)return;
    if (gameState.gameOver || gameState.pendingCounter || gameState.attackResolving || gameState.counterHandoff) return;
    if (gameState.pendingFinisherAttack) {
        addLog("必殺技による攻撃を終えるまでフェイズを進められません。攻撃するカードを選んでください。", { toast: true, variant: "error" });
        return;
    }
    if (gameState.phaseIndex >= PHASES.length - 1) {
        addLog("フェイズの最後です。ターン終了ボタンを押してください。", { toast: true, variant: "error" });
        return;
    }
    queuePhaseExit();
    if(BW51.pending)await BW51.flush();
    if(gameState.gameOver)return;
    if(gameState.phaseIndex===PHASES.length-2){
        queueTurnEnd();
        if(BW51.pending)await BW51.flush();
        if(gameState.gameOver)return;
    }
    // BW-FINAL-PHASE-END-NEXT v2
    if (gameState.phaseIndex === PHASES.length - 2) {
        window.BuddyCallTriggers?.finishFinalPhase?.();
        clearPrivateView();
    }
    gameState.phaseIndex += 1;
    clearSelection();
    addLog(`フェイズを「${PHASES[gameState.phaseIndex]}」へ移行しました。`);
    render();
    if (gameState.phaseIndex !== 4) {
        BW51.field(gameState.currentPlayer,[null,"MAIN","BATTLE","FINAL"][gameState.phaseIndex]);
        if(BW51.pending)await BW51.flush();
        if(!gameState.gameOver)showPhaseCutin(gameState.phaseIndex);
    }
}

async function endTurn() {
    if(BW51.busy)return;
    if (gameState.gameOver || gameState.pendingCounter || gameState.attackResolving || gameState.counterHandoff) return;
    if (gameState.pendingFinisherAttack) {
        addLog("必殺技による攻撃を終えるまでターンを終えられません。攻撃するカードを選んでください。", { toast: true, variant: "error" });
        return;
    }
    if (gameState.phaseIndex !== PHASES.length - 1) {
        queuePhaseExit();
        if(BW51.pending)await BW51.flush();
        if(gameState.gameOver)return;
        queueTurnEnd();
        if(BW51.pending)await BW51.flush();
        if(gameState.gameOver)return;
        // BW-FINAL-PHASE-END-SKIP v2
        window.BuddyCallTriggers?.finishFinalPhase?.();
        clearPrivateView();
        gameState.phaseIndex = PHASES.length - 1;
        clearSelection();
        closeAuxiliaryPopovers();
        addLog("エンドフェイズです。相手に操作を交代してください。");
        render();
        return;
    }

    clearPrivateView();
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
    if (gameState.gameOver) return;
    if (card) addLog(`${playerName}が1枚引きました。`);
    render();
    BW51.field(gameState.currentPlayer,"START");
    if(BW51.pending)await BW51.flush();
    if(!gameState.gameOver)showPhaseCutin(0);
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
    if (gameState.gameOver) return true;
    addLog(
        `${ownerLabel(owner)}がチャージ＆ドロー。ゲージ＋1${drawnCard ? "、1枚ドロー" : ""}。`,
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
function inspectCard() {
    const card = previewedCard;
    if (!card || gameState.counterHandoff || gameState.gameOver || gameState.phaseIndex === 4) return;
    const dialog = document.getElementById("inspect-card");
    if (dialog.open) return;
    previewCard(card);
    hideCardActionPopover();
    const art = document.getElementById("inspect-art");
    const image = document.createElement("img");
    image.alt = card.name;
    art.replaceChildren(image);
    loadCardImage(image, card, () => { if (!art.childElementCount) art.textContent = "画像なし"; });
    document.getElementById("inspect-name").textContent = card.name + (card.isSecret ? "　SEC" : "");
    document.getElementById("inspect-meta").textContent =
        [card.id, card.world, getCardTypeName(card.type), card.size == null ? "" : "サイズ " + card.size].filter(Boolean).join("　");
    const values = [["power","攻"],["defense","防"],["critical","打"]].filter(([key]) => card[key] != null);
    const current = values.map(([key, label]) => label + " " + (card[key] === "∞" ? "∞" : effStat(card,key)));
    const base = values.map(([key, label]) => label + " " + card[key]);
    const numbers = document.getElementById("inspect-numbers");
    numbers.hidden = !values.length;
    numbers.textContent = "現在　" + current.join("　") + (current.join() === base.join() ? "" : "\n元の値　" + base.join("　"));
    document.getElementById("inspect-effect").textContent = document.getElementById("detail-text").textContent;
    dialog.showModal();
    dialog.scrollTop = 0;
}

function cardUseHint(card, source) {
    if (source !== "hand" && source !== "buddy") return "";
    const owner = gameState.currentPlayer;
    const player = gameState.players[owner];
    if (gameState.phaseIndex === 3 && card.type === "finisher") {
        const reason = finisherConditionError(owner, card);
        if (reason) return reason;
    } else if (gameState.phaseIndex !== 1 || card.type === "finisher") return "";
    const cost = card.type === "spell" ? effectiveSpellCost(owner, card) : card.cost;
    if (!canPay(owner, cost)) return player.gauge < cost.gauge ? "ゲージが足りません" : "ライフが足りません";
    if (card.type === "monster") {
        return callConditionError(owner, card) ||
            (["left","center","right"].some(slot => canSlotAcceptMonster(owner, slot, card)) ? "" : "合計サイズが3を超えます");
    }
    if (BW55.discard(card) && player.hand.length <= BW55.discard(card)) return "捨てる手札が足りません";
    if (isSetSpell(card) && BW55.setup(card).unique && player.setCards.some(c=>c.id===card.id)) return "すでに設置しています";
    if (card.type === "item" && player.item) return "すでに装備しています";
    if (card.type === "spell") {
        if(BW51.isResponse(card))return "対抗専用";
        if (card.battleRules?.counter && !counterCardUsable(owner, card, {type:"main"})) return "対抗のタイミングか対象を確認してください";
        return spellConditionError(owner, card) || "";
    }
    return "";
}

async function confirmReplacement(owner, slot, card, existing, play=null) {
    if (!existing) return true;
    return await showChoiceDialog("入れ替えの確認",
        slotLabel(slot) + "の「" + existing.name + "」をドロップに置いて「" + card.name + "」をコールしますか？",
        [{label:"入れ替えてコール", detail:play?.free?"無料":describeCost(card.cost), value:true}], "やめる") &&
        !gameState.gameOver && (play || owner === gameState.currentPlayer) && gameState.players[owner].field[slot] === existing;
}

async function requestTurnEnd() {
    if (gameState.gameOver || gameState.attackResolving || gameState.pendingCounter || gameState.pendingFinisherAttack) return;
    if (gameState.phaseIndex < 3) {
        const skipped = PHASES.slice(gameState.phaseIndex + 1, 4).join("・");
        const confirmed = await showChoiceDialog("ターンを終了しますか？",
            skipped + "を飛ばします。ファイナル終了時の効果は処理されます。",
            [{label:"終了して交代する", value:true}], "対戦に戻る");
        if (!confirmed) return;
    }
    endTurn();
}

function updateControls(targetSlot = null) {
    const owner = gameState.currentPlayer;
    const next = document.getElementById("next-phase-btn");
    const end = document.getElementById("end-turn-btn");
    const link = document.getElementById("link-btn");
    const locked = Boolean(gameState.gameOver || gameState.pendingCounter || gameState.attackResolving ||
        gameState.counterHandoff || gameState.pendingFinisherAttack || gameState.phaseIndex === 4);
    next.textContent = gameState.phaseIndex >= 3 ? "エンドへ進む" : PHASES[gameState.phaseIndex + 1] + "へ";
    next.disabled = end.disabled = locked;
    end.hidden = gameState.phaseIndex >= 3;
    end.textContent = "ターン終了";
    link.hidden = gameState.phaseIndex !== 2 || locked;
    const canLink = !link.hidden && ATTACK_SLOTS.filter(slot => canAttackerAttack(owner, slot)).length >= 2;
    link.disabled = !canLink && !gameState.linkMode;
    link.setAttribute("aria-pressed", String(gameState.linkMode));
    link.textContent = gameState.linkMode ? "連携を解除" : canLink ? "連携攻撃" : "連携攻撃（2枚必要）";
    const context = document.getElementById("battle-context");
    const slots = gameState.linkMode ? gameState.linkSlots : (gameState.selectedAttackSlot ? [gameState.selectedAttackSlot] : []);
    const selected = attackEntries(owner, slots).filter(e => e.card);
    const center = gameState.players[otherOwner(owner)].field.center;
    let text = "";
    if (gameState.activeAttack) text = counterSituationText(owner, gameState.activeAttack);
    else if (gameState.selectedAttackSlot && targetSlot && selected.length &&
        (targetSlot === "player" ? !center : gameState.players[otherOwner(owner)].field[targetSlot])) {
        text = counterSituationText(owner, {
            type: "attack", link: gameState.linkMode, attackerOwner: owner, attackers: selected,
            defenderOwner: otherOwner(owner), defenderSlot: targetSlot
        });
    } else if (selected.length || gameState.linkMode) {
        text = (gameState.linkMode ? "連携 " + selected.length + "枚" : "攻撃") +
            "　攻 " + attackTotal(selected, effPower) + "　打 " + attackTotal(selected, effCritical) +
            (center ? "\n直接攻撃不可　中央に「" + center.name + "」" : "\n直接攻撃できます");
    }
    context.hidden = !text || Boolean(gameState.counterHandoff) || gameState.gameOver;
    context.textContent = text;
    document.getElementById("turn-handoff-title").textContent = ownerLabel(otherOwner(owner)) + "プレイヤーへ交代";
    syncInteractionLock();
}

function previewCard(card) {
    if (!card) return;
    previewedCard = card;
    document.getElementById("inspect-btn").disabled = false;
    document.querySelector(".card-detail-box")?.scrollTo?.(0, 0);
    document.getElementById("detail-name").textContent = card.name + (card.isSecret ? "（シークレット）" : "");
    document.getElementById("detail-stats").textContent =
        [card.world, getCardTypeName(card.type), card.size == null ? "" : "サイズ " + card.size].filter(Boolean).join(" ／ ");
    document.getElementById("detail-power").textContent =
        [["power","攻"], ["defense","防"], ["critical","打"]].filter(([key]) => card[key] != null)
            .map(([key,label]) => label + " " + (card[key] === "∞" ? "∞" : effStat(card,key))).join("　");
    const optionalCosts = (card.triggers || []).filter(t => t.event === "ON_CALL" && t.optional)
        .map(t => "登場時の任意効果　" + describeCost(t.cost) + "\n").join("");
    const abilities = [...new Set([...(card.abilities || []), ...BW51.aura(card).abilities, ...(card.tempMods || []).flatMap(m => m.abilities || [])])]
        .map(ability => ABILITY_NAMES[ability] || ability);
    document.getElementById("detail-text").textContent =
        (card.type === "monster" ? "コール" : card.type === "item" ? "装備" : "使用") +
        `コスト　ゲージ${card.cost.gauge} / ライフ${card.cost.life}\n` + optionalCosts + BW55.extraText(card) +
        `種族/属性：${(card.race || []).length > 0 ? card.race.join("、") : "なし"}\n` +
        `能力：${abilities.length > 0 ? abilities.join("、") : "なし"}\n` +
        (card.text || "効果テキストはありません。");

    if(Array.isArray(card.effectRules)){
        for(const r of card.effectRules.filter(BW51Spec.valid)){
            document.getElementById("detail-text").textContent+="\n\n"+BW51Spec.summary(r);
        }
    }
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
    const unavailable = cardUseHint(card, source);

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
        if ((source === "hand" || source === "buddy") && card.type === "monster") {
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
        btn.disabled = Boolean(act.disabled || unavailable);
        if (unavailable) {
            btn.title = unavailable;
            btn.textContent = act.label + " ・ " + unavailable;
        }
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

    gameState.linkMode = false;
    gameState.linkSlots = [];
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

    gameState.linkMode = false;
    gameState.linkSlots = [];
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
        updateControls();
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
    if (targetEl !== dragAttackState.hoveredTargetEl) {
        updateControls(targetEl?.dataset.attackTarget || targetEl?.dataset.slot);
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
    const attack = gameState.activeAttack;
    for (const prefix of ["self", "opp"]) {
        const owner = prefix === "self" ? currentViewOwner() : otherOwner(currentViewOwner());
        for (const slot of [...ATTACK_SLOTS, "player"]) {
            const el = document.getElementById(prefix + "-" + (slot === "player" ? "player-info" : slot));
            el.classList.toggle("battle-source", !!attack && owner === attack.attackerOwner &&
                remainingAttackers(attack).some(e => e.slot === slot));
            el.classList.toggle("battle-target", !!attack && owner === attack.defenderOwner && attack.defenderSlot === slot);
        }
    }
    const activeSlot = (!gameState.pendingCounter && currentViewOwner() === gameState.currentPlayer)
        ? gameState.selectedAttackSlot
        : null;
    const opponentOwner = otherOwner(gameState.currentPlayer);
    const opponentPlayer = gameState.players[opponentOwner];

    ["left", "center", "right"].forEach((slot) => {
        const selfEl = document.getElementById(`self-${slot}`);
        if (selfEl) {
            selfEl.classList.toggle("attack-source-active", gameState.linkMode ? gameState.linkSlots.includes(slot) : activeSlot === slot);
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
        selfItemEl.classList.toggle("attack-source-active", gameState.linkMode ? gameState.linkSlots.includes("item") : activeSlot === "item");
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
    if (faceUp) el.dataset.uid = card.uid;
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
        const faceUp = prefix === "self" && !hiddenInHandoff && !gameState.gameOver;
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
    const actor=gameState.currentPlayer;
    if(actor===currentViewOwner()&&BW51.active(actor,card).length){
        const tag=document.createElement("span");
        tag.className="board-card-secret";tag.textContent="起動";topBadges.appendChild(tag);
    }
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
        if (canAttack && !gameState.linkMode) {
            el.onpointerdown = (event) => {
                event.stopPropagation();
                startAttackPointer(event, slot);
            };
        }

        el.onclick = (event) => {
            event.stopPropagation();
            if (canOperate && gameState.linkMode && canAttack) return toggleLinkSlot(slot);
            if (canOperate && gameState.phaseIndex === 1 && gameState.callMode) {
                executePendingCall(owner, slot);
                return;
            }
            if (!isCurrentPlayer && currentViewOwner() === gameState.currentPlayer && !gameState.pendingCounter
                && (gameState.phaseIndex === 2 || gameState.pendingFinisherAttack) && gameState.selectedAttackSlot) {
                if (card) {
                    chooseAttackTarget(slot);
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
        if (canAttackItem && !gameState.linkMode) {
            itemElement.onpointerdown = (event) => {
                event.stopPropagation();
                startAttackPointer(event, "item");
            };
        }
        itemElement.onclick = (event) => {
            event.stopPropagation();
            if (canOperate && gameState.linkMode && canAttackItem) return toggleLinkSlot("item");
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
                chooseAttackTarget("player");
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
            const legacy = c=>!!c.battleRules?.setActive;
            const activatable = setCards.filter(c=>legacy(c)||BW51.active(owner,c).length);
            if (activatable.length === 0) return;
            showChoiceDialog("設置魔法の起動", "起動する設置魔法を選んでください。",
                activatable.map((c, i) => ({ label: `「${c.name}」を起動`, detail: effectOneLine(c), value: i })),
                "やめる").then((picked) => {
                    if (picked === null) return;
                    const selected=activatable[picked];
                    BW51.activate(owner,selected,legacy(selected)?()=>activateSetCard(owner,selected):null);
                });
        };
    }

    // フラッグ・デッキ・ドロップ・数値
    const flagZone = document.getElementById(`${prefix}-flag`);
    flagZone.dataset.world = player.flag?.name || "";
    setZoneLines(flagZone, ["フラッグ", player.flag?.name || "-"]);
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
        } else if (gameState.linkMode) {
            hint.textContent = gameState.linkSlots.length < 2 ? "攻撃するカードを2枚以上選択" : "相手の攻撃対象を選択 ／ 再クリックで解除";
        } else if (gameState.selectedAttackSlot) {
            hint.textContent = "攻撃対象（赤く光っている相手）をクリックしてください";
        } else if (gameState.phaseIndex === 0 && !gameState.firstTurn && !gameState.chargeDrawUsed) {
            hint.textContent = "手札を選んで「ゲージへ」でチャージ＆ドローできます";
        } else if (gameState.phaseIndex === 2) {
            hint.textContent = gameState.currentPlayer === "self" && gameState.turnNumber === 1 && gameState.attacksThisTurn
                ? "先攻1ターン目の攻撃は1回までです" : "クリックかドラッグで攻撃 ／ 連携は右のボタンから";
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
        gameState.gameOver ? ownerLabel(gameState.winner) + "プレイヤーの勝利です。\n" + gameState.winReason : "";
    document.getElementById("turn-handoff-screen").hidden =
        gameState.gameOver || gameState.phaseIndex !== PHASES.length - 1;
    updateControls();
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
    hideCardActionPopover();
    syncInteractionLock();
    document.getElementById("drop-viewer-detail").textContent = "カードを選ぶと詳細が表示されます。";
    refreshDropViewer();
}

function closeDropViewer() {
    dropViewerOwner = null;
    const viewer = document.getElementById("drop-viewer");
    if (viewer) viewer.hidden = true;
    syncInteractionLock();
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
    // 攻撃宣言の前に対象・攻撃力・防御力を右側で比較できる。
    for (const slot of ["left", "center", "right", "player"]) {
        const target = document.getElementById(slot === "player" ? "opp-player-info" : "opp-" + slot);
        target.addEventListener("pointerenter", () => {
            if (gameState.selectedAttackSlot && !dragAttackState) updateControls(slot);
        });
        target.addEventListener("pointerleave", () => {
            if (gameState.selectedAttackSlot && !dragAttackState) updateControls();
        });
    }
    document.getElementById("link-btn").addEventListener("click", event => {
        event.stopPropagation();
        if (gameState.phaseIndex !== 2 || gameState.pendingCounter || gameState.attackResolving) return;
        const enable = !gameState.linkMode;
        const first = gameState.selectedAttackSlot;
        clearSelection();
        gameState.linkMode = enable;
        if (enable && first && canAttackerAttack(gameState.currentPlayer, first)) gameState.linkSlots.push(first);
        render();
    });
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
        if (event.key === "Escape" && dropViewerOwner) closeDropViewer();
    });

    // 操作ボタン登録（インラインonclickは使わない）
    document.getElementById("next-phase-btn")?.addEventListener("click", () => nextPhase());
    document.getElementById("end-turn-btn").addEventListener("click", requestTurnEnd);
    document.getElementById("inspect-btn").addEventListener("click", inspectCard);
    document.getElementById("inspect-close").addEventListener("click", () => document.getElementById("inspect-card").close());
    document.getElementById("inspect-card").addEventListener("click", e => {
        if (e.target === e.currentTarget) e.currentTarget.close();
    });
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
        if (event.target.closest("#inspect-btn, #inspect-card, #counter-dialog, #counter-handoff-screen, #turn-handoff-screen, #end-turn-btn, #toggle-hand-view")) return;
        if (!event.target.closest("#phase-popover, #phase-badge-btn, #life-adjust-popover, #life-adjust-toggle")) {
            closeAuxiliaryPopovers();
        }
        if (!event.target.closest("#card-action-popover, .card-slot-mini, .monster-slot, #self-buddy, #self-item, #opp-player-info")) {
            if (gameState.selectedCardUid || gameState.selectedAttackSlot || gameState.callMode || gameState.linkMode) {
                clearSelection();
                render();
            }
        }
    });

    // Escキーでキャンセル
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !gameState.pendingCounter &&
            !document.getElementById("inspect-card").open && document.getElementById("counter-dialog").hidden) {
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
        const reason = `バトルを開始できませんでした。 ${error.message}`;
        addLog(reason);
        showToast(reason, "error");
        document.getElementById("detail-name").textContent = "デッキを再確認してください";
        document.getElementById("detail-text").textContent = reason;
        document.getElementById("next-phase-btn").disabled = true;
        document.getElementById("end-turn-btn").disabled = true;
    }
});

// 同じ端末で2人が選ぶ。両者の手が確定するまでログ、画面に手を残さない。
async function playRps61(owner,card,a,effect){
    const dialog=document.createElement("dialog");
    dialog.className="bw-rps";
    dialog.setAttribute("aria-label","じゃんけん");
    dialog.oncancel=ev=>ev.preventDefault();
    document.body.append(dialog);
    const node=(tag,cls,text)=>{
        const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;
    };
    const hands=["グー","チョキ","パー"],other=otherOwner(owner);
    let streak=0,damage=0,round=0,completed=0,wins=0;
    const title=node("h2","",card.name),head=node("div","rps-head","");
    const art=node("img","rps-img","");art.alt="";
    const stats=node("strong","rps-stats",""),details=node("div","rps-effects","");
    head.append(art,details);loadCardImage(art,card);
    const summary=(k,description)=>{const p=node("div","",description);p.prepend(node("b","",k));details.append(p);};
    summary("勝ち",BW51Spec.rpsLabel(a.win));summary("負け",BW51Spec.rpsLabel(a.loss));
    summary("あいこ",a.tie==="RETRY"?"再勝負":a.tie==="END"?"終了":BW51Spec.rpsLabel(a.draw));
    const message=node("p","rps-message",""),options=node("div","rps-options","");
    dialog.append(node("small","","じゃんけん　／　"+ownerLabel(owner)+"が使用"),title,stats,head,message,options);
    function accept(label){
        return new Promise(resolve=>{
            const b=node("button","rps-next",label);b.type="button";
            b.onclick=()=>{options.replaceChildren();resolve();};options.replaceChildren(b);b.focus();
        });
    }
    function choose(o){
        return new Promise(resolve=>{
            const deadline=performance.now()+a.seconds*1000;
            let locked=false;
            const finish=i=>{
                if(locked)return;
                locked=true;clearInterval(timer);options.replaceChildren();message.textContent="";
                resolve(performance.now()>=deadline?-1:i);
            };
            const update=()=>{
                const left=Math.ceil((deadline-performance.now())/1000);
                if(left<=0)return finish(-1);
                message.textContent=ownerLabel(o)+"プレイヤーの手を選択　残り "+left+" 秒";
            };
            const timer=setInterval(update,150);update();
            hands.forEach((name,i)=>{
                const btn=node("button","",name);btn.type="button";
                btn.prepend(node("span","",["✊","✌","✋"][i]));
                btn.onclick=()=>finish(i);options.append(btn);
            });
        });
    }
    const refresh=()=>{
        stats.textContent="第"+round+"戦　／　"+(a.mode==="COUNT"?completed+" / "+a.rounds+" 回終了":BW51Spec.rpsModes[a.mode])+
            "　／　"+streak+"連勝　／　累計"+damage+"ダメージ";
    };
    try{
        while(!gameState.gameOver){
            round++;refresh();
            dialog.showModal();
            const mine=await choose(owner);
            message.textContent=ownerLabel(other)+"プレイヤーに端末を渡してください。";
            await accept(ownerLabel(other)+"が受け取って選択");
            const theirs=await choose(other);
            const both=mine<0&&theirs<0, tie=mine>=0&&mine===theirs;
            const win=!both&&mine>=0&&(theirs<0||(mine+1)%3===theirs);
            const result=both?"双方時間切れ":tie?"あいこ":ownerLabel(win?owner:other)+"の勝ち";
            message.textContent=ownerLabel(owner)+" "+(hands[mine]||"時間切れ")+"　対　"+ownerLabel(other)+" "+(hands[theirs]||"時間切れ")+"　／　"+result;
            addLog("じゃんけん　"+message.textContent);
            const stop=both||tie&&a.tie==="END", retry=tie&&a.tie==="RETRY";
            await accept(ownerLabel(owner)+"に戻す　／　"+(retry?"再勝負":stop?"終了":"結果を反映"));
            dialog.close();
            if(stop)break;
            if(retry)continue;
            completed++;streak=win?streak+1:0;if(win)wins++;
            for(const x of (tie?a.draw:win?a.win:a.loss)){
                if(gameState.gameOver)break;
                const before=gameState.players[other].life;
                await effect(x);
                if(x.type==="DAMAGE")damage+=Math.max(0,before-gameState.players[other].life);
                render();
            }
            if(a.mode==="ONCE"||a.mode==="STREAK"&&!win&&!tie||a.mode==="COUNT"&&completed>=a.rounds)break;
        }
        addLog(card.name+"　じゃんけん終了　"+wins+"勝・累計"+damage+"ダメージ");
        return wins>0;
    }finally{dialog.close();dialog.remove();}
}
