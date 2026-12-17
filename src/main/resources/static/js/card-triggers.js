/* BuddyWars 共通コール時・ファイナル終了時誘発効果 v2
 * cards.json: triggers[{event:"ON_CALL", optional:true, cost:{gauge,life}, actions:[action]}]
 * 既存バトルのコール解決後に呼び出す。カードID固有の分岐は置かない。
 */
(function (host) {
    "use strict";

    const SLOTS = Object.freeze(["left", "center", "right"]);
    const BASIC = new Set(["DRAW", "GAIN_LIFE", "PUT_IN_GAUGE", "DEAL_DAMAGE"]);
    const MAX_CHAIN_DEPTH = 24;
    let depth = 0;
    const active = new WeakSet();
    const pendingOrigin = new WeakMap();
    const finalReturns = new WeakMap();

    const positive = n => Number.isSafeInteger(n) && n >= 1 && n <= 20;
    const resource = n => Number.isSafeInteger(n) && n >= 0 && n <= 999999999;
    const other = owner => owner === "self" ? "opponent" : "self";
    const log = (text, opt) => host.addLog?.(text, opt);
    const error = text => log(text, { toast: true, variant: "error" });
    const label = slot => host.slotLabel(slot);

    function costOf(trigger) {
        const gauge = trigger.cost?.gauge ?? 0;
        const life = trigger.cost?.life ?? 0;
        if (!resource(gauge) || !resource(life)) return null;
        return { gauge, life };
    }

    function costLabel(cost) {
        return [cost.gauge ? `ゲージ${cost.gauge}` : "", cost.life ? `ライフ${cost.life}` : ""].filter(Boolean).join("・") || "コストなし";
    }

    function getValidTarget(action) {
        const target = typeof action.cardId === "string" && host.CARD_MASTER?.[action.cardId];
        return target && target.type === "monster" && Number.isInteger(target.size) &&
            target.size >= 0 && target.size <= 3 ? target : null;
    }

    function canCall(owner, slot, target) {
        if (!SLOTS.includes(slot) || host.gameState?.gameOver) return false;
        if (host.ActionEngine?.hasRestriction({ owner }, "CANNOT_CALL")) return false;
        return host.canSlotAcceptMonster(owner, slot, target);
    }

    function validSlots(owner, target) {
        return SLOTS.filter(slot => canCall(owner, slot, target));
    }

    async function outsideCall(owner, source, action, cost) {
        const state = host.gameState;
        const player = state.players[owner];
        const target = getValidTarget(action);
        if (!target) { error(`「${source.name}」の効果：召喚対象のモンスターがカードデータにありません。`); return; }
        let slots = validSlots(owner, target);
        if (!slots.length) { log(`「${source.name}」の効果：サイズ制限などによりコールできるエリアがありません（支払いなし）。`); return; }
        if (!host.canPay(owner, cost)) return;
        // 選択と任意コストの承認を一つのダイアログで行う。キャンセル時は支払わない。
        await host.ensureCounterView(owner, null, { reason: "コール時効果の確認" });
        if (state.gameOver || !host.canPay(owner, cost)) return;
        slots = validSlots(owner, target);
        if (!slots.length) return;
        const selected = await host.showChoiceDialog(
            source.name,
            `${costLabel(cost)}で、デッキの外から「${target.name}」（サイズ${target.size}）をコールしますか？`,
            slots.map(slot => ({
                label: `${label(slot)}にコール`,
                detail: player.field[slot] ? `「${player.field[slot].name}」と入れ替え` : "空きエリア",
                value: slot
            })),
            "使わない"
        );
        if (selected == null || state.gameOver || !host.canPay(owner, cost) ||
            !canCall(owner, selected, target)) return;

        // デッキ・手札・所持済みカードを取り出すのではなく、新しいカード実体を生成。
        // 召喚対象自身のコールコスト・追加コストは支払わない。
        const summoned = host.createCard(action.cardId, false);
        host.payCost(owner, cost);
        host.clearSelection();
        log(`「${source.name}」の効果で${costLabel(cost)}を選択。「${summoned.name}」を${label(selected)}へデッキ外コール宣言。`, { toast: true });

        // 通常のコールと同様の対抗確認。無効・解決時にサイズ超過なら支払いは戻さない。
        const ctx = { type: "call", callCard: summoned, callOwner: owner, depth: 0, negated: false };
        await host.openCounterWindow(other(owner), ctx);
        await host.ensureCounterView(owner, ctx);
        if (state.gameOver) return;
        if (ctx.negated || !canCall(owner, selected, target)) {
            player.drop.push(summoned);
            log(`「${summoned.name}」はコールできずドロップゾーンへ置かれました。`);
            host.render();
            return;
        }
        // 既存の通常コールの入れ替え処理と同じルール。
        const existing = player.field[selected];
        if (existing) {
            player.drop.push(existing);
            log(`${label(selected)}の「${existing.name}」はドロップゾーンへ置かれました。`);
        }
        summoned.rest = false;
        summoned.attacksThisTurn = 0;
        player.field[selected] = summoned;
        log(`「${summoned.name}」を${label(selected)}へコールしました（コールコストなし）。`, { toast: true });
        host.logCardEffect(summoned);
        host.render();
        // デッキ外からのコールでも、召喚されたカード自身の登場時効果が発動する。
        pendingOrigin.set(summoned, source.id);
        try { await host.onCallEffects(owner, summoned, selected); }
        finally { pendingOrigin.delete(summoned); }
    }

    async function basicEffect(owner, source, action, cost) {
        const count = action.count;
        if (!positive(count) || host.gameState.gameOver) return;
        const phrases = {
            DRAW: `カードを${count}枚引く`,
            GAIN_LIFE: `ライフを${count}回復する`,
            PUT_IN_GAUGE: `デッキ上から${count}枚をゲージに置く`,
            DEAL_DAMAGE: `相手に${count}ダメージを与える`
        };
        if (["DRAW", "PUT_IN_GAUGE"].includes(action.type) && !host.gameState.players[owner].deck.length) return;
        await host.ensureCounterView(owner, null, { reason: "コール時効果の確認" });
        if (host.gameState.gameOver || !host.canPay(owner, cost)) return;
        const accepted = await host.askOptional(owner, source, `${costLabel(cost)}で、${phrases[action.type]}効果を使いますか？`);
        if (!accepted || host.gameState.gameOver || !host.canPay(owner, cost)) return;
        if (["DRAW", "PUT_IN_GAUGE"].includes(action.type) && !host.gameState.players[owner].deck.length) return;
        host.payCost(owner, cost);
        log(`「${source.name}」のコール時効果（${costLabel(cost)}）。`);
        switch (action.type) {
            case "DRAW": host.drawCards(owner, count); break;
            case "GAIN_LIFE": host.gainLife(owner, count); break;
            case "PUT_IN_GAUGE": {
                const moved = host.deckTopToGauge(owner, count);
                log(`デッキ上${moved}枚をゲージに置きました（ゲージ：${host.gameState.players[owner].gauge}）。`);
                break;
            }
            case "DEAL_DAMAGE": host.dealDamage(other(owner), count); break;
        }
        host.checkVictory();
        host.render();
    }

    async function runOnCall(owner, card, slot) {
        const state = host.gameState;
        if (!state || state.gameOver || !state.players[owner] || !card) return;
        if (state.players[owner].field[slot] !== card) return;
        // 通常コールし直した個体は以前の予約を引き継がない。
        const origin = pendingOrigin.get(card);
        pendingOrigin.delete(card);
        finalReturns.delete(card);
        if (origin && Array.isArray(card.finalPhaseEffects) && card.finalPhaseEffects.some(rule =>
            rule?.condition?.type === "CALLED_BY_EFFECT_OF" &&
            rule.condition.cardId === origin &&
            rule?.action?.type === "RETURN_SELF_TO_HAND")) {
            finalReturns.set(card, {
                turnNumber: state.turnNumber, turnOwner: state.currentPlayer, sourceId: origin
            });
            log(`「${card.name}」はこのターンのファイナルフェイズ終了時に手札へ戻ります。`);
        }
        if (!Array.isArray(card.triggers) || !card.triggers.length) return;
        if (active.has(card) || depth >= MAX_CHAIN_DEPTH) {
            error("コール時効果の連鎖が深すぎるため停止しました。カード設定を確認してください。");
            return;
        }
        depth++;
        active.add(card);
        try {
            for (const trigger of card.triggers) {
                if (state.gameOver) break;
                // v1 は「任意・コール時・1効果」のみ。未対応データは勝手に実行しない。
                if (!trigger || trigger.event !== "ON_CALL") continue;
                if (trigger.optional !== true || !Array.isArray(trigger.actions) || trigger.actions.length !== 1) {
                    error(`「${card.name}」に未対応のコール時効果設定があります。`); continue;
                }
                const cost = costOf(trigger);
                const action = trigger.actions[0];
                if (!cost || !action || typeof action.type !== "string") {
                    error(`「${card.name}」のコール時効果データが不正です。`); continue;
                }
                if (!host.canPay(owner, cost)) continue;
                if (action.type === "CALL_FROM_OUTSIDE") {
                    await outsideCall(owner, card, action, cost);
                } else if (BASIC.has(action.type)) {
                    await basicEffect(owner, card, action, cost);
                } else {
                    error(`「${card.name}」の未対応コール時効果：${action.type}`);
                }
            }
        } finally {
            active.delete(card);
            depth--;
        }
    }

    // エリアではなくカード実体を追跡し、両プレイヤーの場に残っている予約対象だけを戻す。
    function finishFinalPhase() {
        const state = host.gameState;
        if (!state || state.gameOver) return;
        for (const owner of ["self", "opponent"]) {
            const player = state.players[owner];
            for (const slot of SLOTS) {
                const card = player.field[slot];
                if (!card) continue;
                const due = finalReturns.get(card);
                if (!due) continue;
                finalReturns.delete(card);
                if (due.turnNumber !== state.turnNumber || due.turnOwner !== state.currentPlayer) continue;
                if (host.bounceEntry({ owner, slot, card })) {
                    // 場から離れたのでソウルはドロップへ。通常の手札戻しと同じ個体を使用。
                    for (const soulCard of card.soul || []) player.drop.push(soulCard);
                    card.soul = [];
                    card.attacksThisTurn = 0;
                    log(`ファイナルフェイズ終了時：「${card.name}」を手札へ戻しました。`, { toast: true });
                }
            }
        }
    }

    host.BuddyCallTriggers = Object.freeze({ version: 2, runOnCall, finishFinalPhase });
})(window);
