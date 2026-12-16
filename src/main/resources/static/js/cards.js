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

const cardList = document.getElementById("card-list");
const searchInput = document.getElementById("card-search");
const typeFilter = document.getElementById("type-filter");
const worldFilter = document.getElementById("world-filter");
const deckFilter = document.getElementById("deck-filter");
const resultCount = document.getElementById("result-count");
const emptyResult = document.getElementById("empty-result");
const catalogError = document.getElementById("catalog-error");

let cards = [];
let decks = [];

function addOptions(select, values) {
    values.forEach(({ value, label }) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        select.appendChild(option);
    });
}

function createBadge(text) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = text;
    return badge;
}

function createArtVariantSelector(card, imageElement, onChange) {
    if (!card.secretImage) return null;

    const selector = document.createElement("div");
    selector.className = "card-art-variants";
    selector.setAttribute("aria-label", "イラスト違い");
    selector.hidden = true;

    const normalButton = document.createElement("button");
    normalButton.type = "button";
    normalButton.textContent = "通常";
    normalButton.setAttribute("aria-pressed", "true");
    normalButton.setAttribute("aria-label", "通常イラスト");

    const secretButton = document.createElement("button");
    secretButton.type = "button";
    secretButton.textContent = "シークレット";
    secretButton.setAttribute("aria-pressed", "false");
    secretButton.setAttribute("aria-label", "シークレットイラスト");

    normalButton.addEventListener("click", () => {
        imageElement.src = card.image;
        imageElement.alt = `${card.name}の通常イラスト`;
        normalButton.setAttribute("aria-pressed", "true");
        secretButton.setAttribute("aria-pressed", "false");
        onChange("通常");
    });
    secretButton.addEventListener("click", () => {
        imageElement.src = card.secretImage;
        imageElement.alt = `${card.name}のシークレットイラスト`;
        normalButton.setAttribute("aria-pressed", "false");
        secretButton.setAttribute("aria-pressed", "true");
        onChange("シークレット");
    });

    selector.append(normalButton, secretButton);
    // 通常イラストが遅延読み込みされた後にだけ、シークレット版を確認する。
    // 一覧生成時の全シークレット画像の一括ダウンロードを避ける。
    let probeStarted = false;
    const probeSecretImage = () => {
        if (probeStarted || !imageElement.isConnected) return;
        probeStarted = true;
        const secretImageProbe = new Image();
        secretImageProbe.onload = () => {
            if (selector.isConnected) selector.hidden = false;
        };
        secretImageProbe.onerror = () => selector.remove();
        secretImageProbe.src = card.secretImage;
    };
    imageElement.addEventListener("load", probeSecretImage, { once: true });
    imageElement.addEventListener("error", probeSecretImage, { once: true });
    return selector;
}

function createCardEntry(card) {
    const article = document.createElement("article");
    article.className = "card-entry";

    const art = document.createElement("div");
    art.className = "card-art";
    let selectedVersion = "通常";

    const fallback = document.createElement("div");
    fallback.className = "image-fallback";
    fallback.hidden = Boolean(card.image);
    const fallbackName = document.createElement("strong");
    fallbackName.textContent = card.name;
    const fallbackStatus = document.createElement("span");
    fallbackStatus.textContent = card.image ? "画像を読み込めません" : "画像未登録";
    fallback.append(fallbackName, fallbackStatus);

    if (card.image) {
        const image = document.createElement("button");
        image.type = "button";
        image.className = "card-art-button";
        image.setAttribute("aria-label", `${card.name}のイラストを拡大表示`);
        image.addEventListener("click", () =>
            openArtViewer(card, imageElement.src, selectedVersion)
        );
        const imageElement = document.createElement("img");
        imageElement.alt = `${card.name}のカード画像`;
        imageElement.loading = "lazy";
        imageElement.decoding = "async";
        imageElement.onerror = () => {
            image.hidden = true;
            fallback.hidden = false;
        };
        image.appendChild(imageElement);
        art.appendChild(image);
        const variantSelector = createArtVariantSelector(card, imageElement, (version) => {
            selectedVersion = version;
        });
        if (variantSelector) art.appendChild(variantSelector);
        // リスナーと遅延読み込み属性を設定してから取得を開始する。
        imageElement.src = card.image;
    }
    art.appendChild(fallback);

    const info = document.createElement("div");
    info.className = "card-info";

    const id = document.createElement("span");
    id.className = "card-id";
    id.textContent = card.id;

    const name = document.createElement("h2");
    name.className = "card-name";
    name.textContent = card.name;

    const originalName = document.createElement("span");
    originalName.className = "card-original-name";
    originalName.textContent = card.originalName || " ";

    const meta = document.createElement("div");
    meta.className = "card-meta";
    meta.append(
        createBadge(TYPE_NAMES[card.type] || card.type),
        createBadge(card.world)
    );

    const stats = document.createElement("div");
    stats.className = "card-stats";
    const showStat = (value) => value ?? "—";
    stats.textContent =
        `サイズ ${showStat(card.size)} / 攻 ${showStat(card.power)} / 防 ${showStat(card.defense)} / 打 ${showStat(card.critical)}`;

    const cost = document.createElement("div");
    cost.className = "card-cost";
    cost.textContent =
        `コスト：ゲージ ${card.cost?.gauge ?? 0} / ライフ ${card.cost?.life ?? 0}`;

    const race = document.createElement("div");
    race.className = "card-race";
    race.textContent = `種族/属性：${(card.race || []).join(" / ") || "なし"}`;

    const abilities = document.createElement("div");
    abilities.className = "card-abilities";
    abilities.textContent = (card.attribute || [])
        .map((ability) => ABILITY_NAMES[ability] || ability)
        .join("・") || "能力なし";

    const effect = document.createElement("p");
    effect.className = "card-effect";
    effect.textContent = card.effect || "効果テキストなし";

    const deckBadges = document.createElement("div");
    deckBadges.className = "deck-badges";
    const includedDecks = decks.filter((deck) =>
        deck.cards.some((deckCard) => deckCard.id === card.id)
    );
    if (includedDecks.length) {
        includedDecks.forEach((deck) => {
            const deckCard = deck.cards.find((entry) => entry.id === card.id);
            deckBadges.appendChild(createBadge(`${deck.name} ×${deckCard.count}`));
        });
    } else {
        deckBadges.appendChild(createBadge("デッキ未収録"));
    }

    info.append(id, name, originalName, meta, stats, cost, race, abilities, effect, deckBadges);
    article.append(art, info);
    return article;
}

function openArtViewer(card, imagePath = card.image, version = "通常") {
    const viewer = document.getElementById("art-viewer");
    const image = document.getElementById("art-viewer-image");
    const title = document.getElementById("art-viewer-title");
    image.src = imagePath;
    image.alt = `${card.name}の${version}イラスト`;
    title.textContent = `${card.name}（${version}イラスト）`;
    viewer.showModal();
}

function renderCards() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const filteredCards = cards.filter((card) => {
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

    cardList.replaceChildren(...filteredCards.map(createCardEntry));
    resultCount.textContent = `${filteredCards.length} / ${cards.length} 枚のカードを表示中`;
    emptyResult.hidden = filteredCards.length > 0;
}

document.getElementById("art-viewer-close").addEventListener("click", () => {
    document.getElementById("art-viewer").close();
});

document.getElementById("art-viewer").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
});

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
