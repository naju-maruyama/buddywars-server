"use strict";

const TYPE_NAMES = {
    モンスター: "モンスター",
    アイテム: "アイテム",
    魔法: "魔法",
    必殺技: "必殺技"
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

const $ = (id) => document.getElementById(id);

const cardList = $("card-list");
const searchInput = $("card-search");
const typeFilter = $("type-filter");
const worldFilter = $("world-filter");
const deckFilter = $("deck-filter");
const resultCount = $("result-count");
const emptyResult = $("empty-result");
const catalogError = $("catalog-error");
const viewer = $("card-viewer");
const viewerContent = $("viewer-content");
const viewerInfo = $("viewer-info");
const viewerArt = $("viewer-art");
const viewerVariants = $("viewer-variants");
const normalButton = $("viewer-normal");
const secretButton = $("viewer-secret");
const previousButton = $("viewer-previous");
const nextButton = $("viewer-next");

let cards = [];
let decks = [];
let visibleCards = [];
let currentIndex = -1;

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
}

function addOptions(select, values) {
    for (const { value, label } of values) {
        const option = el("option", null, label);
        option.value = value;
        select.appendChild(option);
    }
}

function typeName(card) {
    return TYPE_NAMES[card.type] || card.type || "種類未設定";
}

function makeImageFallback(name, status) {
    const fallback = el("span", "image-fallback");
    const message = el("span", "fallback-status", status);
    fallback.append(el("strong", null, name), message);
    return { fallback, message };
}

function createCardEntry(card, index) {
    const article = el("article", "card-entry");
    const tile = el("button", "card-tile");
    tile.type = "button";
    tile.title = card.name;
    tile.setAttribute("aria-label", `${card.name}（${card.id}）の詳細を表示`);
    tile.addEventListener("click", () => openViewer(index));

    const art = el("span", "tile-art");
    const { fallback, message } = makeImageFallback(
        card.name,
        card.image ? "画像を読み込めません" : "画像未登録"
    );
    fallback.hidden = Boolean(card.image);
    if (card.image) {
        const image = el("img");
        image.alt = ""; // button has the accessible name
        image.loading = "lazy";
        image.decoding = "async";
        image.addEventListener("error", () => {
            image.hidden = true;
            message.textContent = "画像を読み込めません";
            fallback.hidden = false;
        });
        art.appendChild(image);
        image.src = card.image;
    }
    art.appendChild(fallback);
    if (card.secretImage) {
        const mark = el("span", "tile-sec", "SEC");
        mark.title = "シークレット版の画像が登録されています";
        art.appendChild(mark);
    }

    const info = el("span", "tile-info");
    const id = el("span", "tile-id", card.id);
    const name = el("span", "tile-name", card.name);
    const meta = el("span", "tile-meta");
    const kind = el("span", "tile-type", typeName(card));
    const world = el("span", "tile-world", card.world || "ワールド未設定");
    world.title = card.world || "";
    meta.append(kind, world);
    info.append(id, name, meta);
    tile.append(art, info);
    article.appendChild(tile);
    return article;
}

function createBadge(text, ability = false) {
    return el("span", ability ? "badge ability-badge" : "badge", text);
}

function createSection(title, className = "") {
    const section = el("section", `viewer-section ${className}`.trim());
    section.appendChild(el("h3", null, title));
    return section;
}

function renderStats(card) {
    const values = [
        ["サイズ", card.size],
        ["攻撃力", card.power],
        ["防御力", card.defense],
        ["打撃力", card.critical]
    ];
    if (values.every(([, value]) => value == null)) return null;
    const stats = el("dl", "viewer-stats");
    stats.setAttribute("aria-label", "カードのステータス");
    for (const [label, value] of values) {
        const item = el("div", "viewer-stat");
        item.append(el("dt", null, label), el("dd", null, value ?? "—"));
        stats.appendChild(item);
    }
    return stats;
}

function renderFacts(card) {
    const facts = el("dl", "viewer-facts");
    const values = [
        ["コスト", `ゲージ ${card.cost?.gauge ?? 0} / ライフ ${card.cost?.life ?? 0}`],
        ["種族・属性", (card.race || []).join(" / ") || "なし"]
    ];
    for (const [label, value] of values) {
        const row = el("div");
        row.append(el("dt", null, label), el("dd", null, value));
        facts.appendChild(row);
    }
    return facts;
}

function renderAbilities(card) {
    const section = createSection("能力");
    const badges = el("div", "viewer-abilities");
    const labels = (card.attribute || []).map((ability) => ABILITY_NAMES[ability] || ability);
    if (labels.length) {
        for (const label of labels) badges.appendChild(createBadge(label, true));
    } else {
        badges.appendChild(el("span", "viewer-muted", "能力なし"));
    }
    section.appendChild(badges);
    return section;
}

function renderEffect(card) {
    const section = createSection("カード効果", "viewer-effect-section");
    section.appendChild(el("p", "viewer-effect", card.effect || "効果テキストなし"));
    return section;
}

function renderDecks(card) {
    const section = createSection("収録デッキ");
    const badges = el("div", "viewer-decks");
    const included = decks.filter((deck) =>
        deck.cards.some((deckCard) => deckCard.id === card.id)
    );
    if (included.length) {
        for (const deck of included) {
            const match = deck.cards.find((entry) => entry.id === card.id);
            badges.appendChild(createBadge(`${deck.name} ×${match.count}`));
        }
    } else {
        badges.appendChild(el("span", "viewer-muted", "デッキ未収録"));
    }
    section.appendChild(badges);
    return section;
}

function showArtwork(card, secret = false) {
    const useSecret = Boolean(secret && card.secretImage);
    const source = useSecret ? card.secretImage : card.image;
    const version = useSecret ? "シークレット" : "通常";
    normalButton.setAttribute("aria-pressed", String(!useSecret));
    secretButton.setAttribute("aria-pressed", String(useSecret));
    viewerVariants.hidden = !card.secretImage;

    const { fallback, message } = makeImageFallback(card.name, source ? "読み込み中…" : "画像未登録");
    if (!source) {
        viewerArt.replaceChildren(fallback);
        return;
    }
    // Each view uses a fresh image node: delayed events from another card cannot
    // alter the active artwork. Secret images are requested only when selected.
    const image = el("img");
    image.alt = `${card.name}（${version}イラスト）`;
    image.decoding = "async";
    image.hidden = true;
    image.addEventListener("load", () => {
        image.hidden = false;
        fallback.hidden = true;
    }, { once: true });
    image.addEventListener("error", () => {
        image.hidden = true;
        fallback.hidden = false;
        message.textContent = "画像を読み込めません";
    }, { once: true });
    viewerArt.replaceChildren(image, fallback);
    image.src = source;
}

function renderViewer(index) {
    if (index < 0 || index >= visibleCards.length) return;
    currentIndex = index;
    const card = visibleCards[currentIndex];
    $("card-viewer-id").textContent = card.id;
    $("card-viewer-title").textContent = card.name;
    showArtwork(card, false);

    const content = [];
    if (card.originalName && card.originalName !== card.name) {
        content.push(el("p", "viewer-original", `元の名前：${card.originalName}`));
    }
    const meta = el("div", "viewer-meta");
    meta.append(createBadge(typeName(card)), createBadge(card.world || "ワールド未設定"));
    content.push(meta);
    const stats = renderStats(card);
    if (stats) content.push(stats);
    content.push(renderFacts(card), renderAbilities(card), renderEffect(card), renderDecks(card));
    viewerInfo.replaceChildren(...content);

    previousButton.disabled = currentIndex === 0;
    nextButton.disabled = currentIndex === visibleCards.length - 1;
    $("viewer-position").textContent = `${currentIndex + 1} / ${visibleCards.length}`;
    viewerContent.scrollTop = 0;
}

function openViewer(index) {
    renderViewer(index);
    if (currentIndex < 0) return;
    viewerContent.scrollTop = 0;
    if (!viewer.open) {
        viewer.showModal();
        // Prevent scrolling the list while the detail scrolls.
        document.body.style.overflow = "hidden";
        $("card-viewer-close").focus();
    }
}

function stepViewer(delta) {
    const nextIndex = currentIndex + delta;
    if (!viewer.open || nextIndex < 0 || nextIndex >= visibleCards.length) return;
    renderViewer(nextIndex);
}

$("card-viewer-close").addEventListener("click", () => viewer.close());
normalButton.addEventListener("click", () => {
    if (currentIndex >= 0) showArtwork(visibleCards[currentIndex], false);
});
secretButton.addEventListener("click", () => {
    if (currentIndex >= 0) showArtwork(visibleCards[currentIndex], true);
});
previousButton.addEventListener("click", () => stepViewer(-1));
nextButton.addEventListener("click", () => stepViewer(1));
viewer.addEventListener("click", (event) => {
    if (event.target === viewer) viewer.close();
});
viewer.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        stepViewer(event.key === "ArrowLeft" ? -1 : 1);
    }
});
viewer.addEventListener("close", () => {
    document.body.style.overflow = "";
    currentIndex = -1;
    viewerArt.replaceChildren();
    viewerInfo.replaceChildren();
});

function renderCards() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    visibleCards = cards.filter((card) => {
        const matchesSearch = [
            card.id,
            card.name,
            card.originalName,
            card.world,
            card.effect,
            ...(card.race || []),
            ...(card.attribute || []).map((ability) => ABILITY_NAMES[ability] || ability)
        ].some((value) => String(value || "").toLocaleLowerCase().includes(query));
        const matchesType = !typeFilter.value || card.type === typeFilter.value;
        const matchesWorld = !worldFilter.value || card.world === worldFilter.value;
        const matchesDeck = !deckFilter.value || decks
            .find((deck) => deck.id === deckFilter.value)
            ?.cards.some((entry) => entry.id === card.id);
        return matchesSearch && matchesType && matchesWorld && matchesDeck;
    });

    // A programmatic filter update cannot leave the detail referring to a different card.
    if (viewer.open) viewer.close();
    cardList.replaceChildren(...visibleCards.map(createCardEntry));
    resultCount.textContent = `${visibleCards.length} / ${cards.length} 枚のカードを表示中`;
    emptyResult.hidden = visibleCards.length > 0;
}

async function loadCards() {
    try {
        const [cardsResponse, decksResponse] = await Promise.all([
            fetch("./data/cards.json"),
            fetch("./data/decks.json")
        ]);
        if (!cardsResponse.ok || !decksResponse.ok) {
            const failedResponse = !cardsResponse.ok ? cardsResponse : decksResponse;
            throw new Error(`カード一覧データの読み込みに失敗しました (${failedResponse.status})`);
        }

        const [cardData, deckData] = await Promise.all([
            cardsResponse.json(),
            decksResponse.json()
        ]);
        if (!Array.isArray(cardData) || !Array.isArray(deckData)) {
            throw new Error("カードデータの形式が正しくありません。");
        }

        cards = cardData;
        decks = deckData;
        addOptions(
            typeFilter,
            [...new Set(cards.map((card) => card.type))]
                .map((type) => ({ value: type, label: TYPE_NAMES[type] || type }))
        );
        addOptions(
            worldFilter,
            [...new Set(cards.map((card) => card.world))]
                .sort((left, right) => left.localeCompare(right, "ja"))
                .map((world) => ({ value: world, label: world }))
        );
        addOptions(
            deckFilter,
            decks.map((deck) => ({ value: deck.id, label: deck.name }))
        );

        searchInput.addEventListener("input", renderCards);
        [typeFilter, worldFilter, deckFilter].forEach((control) => {
            control.addEventListener("change", renderCards);
        });
        renderCards();
    } catch (error) {
        console.error(error);
        catalogError.hidden = false;
        catalogError.textContent = error.message;
        resultCount.textContent = "カード一覧を表示できませんでした。";
    }
}

loadCards();
