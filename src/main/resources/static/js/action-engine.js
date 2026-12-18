"use strict";

(function (global) {
    const ZONES = new Set(["FIELD", "HAND", "DECK", "DROP", "GAUGE", "SOUL", "BUDDY", "ITEM"]);
    const CARD_TYPES = new Set(["MONSTER", "MAGIC", "ITEM", "WEAPON", "FINISH", "ANY"]);

    function effectQueueError(message) {
        const error = new Error(message);
        error.name = "EffectQueueError";
        return error;
    }

    function normalizeOwner(owner, context) {
        if (!owner || owner === "ANY") return "ANY";
        if (owner === "SELF") return context.actor;
        if (owner === "OPPONENT") return context.actor === "self" ? "opponent" : "self";
        if (owner === "ACTOR") return context.actor;
        return owner;
    }

    function oppositeOwner(owner) {
        return owner === "self" ? "opponent" : "self";
    }

    function getGameState() {
        return global.gameState || null;
    }

    function getPlayer(owner) {
        const gameState = getGameState();
        if (!gameState || !owner || !gameState.players[owner]) return null;
        return gameState.players[owner];
    }

    function getCardType(card) {
        if (!card) return null;
        if (card.type === "monster") return "MONSTER";
        if (card.type === "magic" || card.type === "spell") return "MAGIC";
        if (card.type === "item") return "ITEM";
        if (card.type === "finisher") return "FINISH";
        return String(card.type || "").toUpperCase();
    }

    function getCardZoneEntries(owner, zone) {
        const player = getPlayer(owner);
        if (!player) return [];

        if (zone === "FIELD") {
            return ["left", "center", "right"]
                .filter((slot) => Boolean(player.field[slot]))
                .map((slot) => ({ card: player.field[slot], slot, owner, zone: "FIELD" }));
        }
        if (zone === "HAND") return player.hand.map((card, index) => ({ card, index, owner, zone: "HAND" }));
        if (zone === "DECK") return player.deck.map((card, index) => ({ card, index, owner, zone: "DECK" }));
        if (zone === "DROP") return player.drop.map((card, index) => ({ card, index, owner, zone: "DROP" }));
        if (zone === "GAUGE") {
            return Array.from({ length: player.gauge }, (_, index) => ({ card: null, index, owner, zone: "GAUGE" }));
        }
        if (zone === "SOUL") {
            return ["left", "center", "right"]
                .flatMap((slot) => {
                    const card = player.field[slot];
                    if (!card) return [];
                    return card.soul.map((soulCard, index) => ({ card: soulCard, index, slot, owner, zone: "SOUL", parent: card }));
                });
        }
        if (zone === "BUDDY") return player.buddy ? [{ card: player.buddy, owner, zone: "BUDDY" }] : [];
        if (zone === "ITEM") return player.item ? [{ card: player.item, owner, zone: "ITEM" }] : [];
        return [];
    }

    function compareValues(left, operator, right) {
        switch (operator) {
            case "==": return left === right;
            case "!=": return left !== right;
            case "<": return left < right;
            case "<=": return left <= right;
            case ">": return left > right;
            case ">=": return left >= right;
            case "contains": return Array.isArray(left) ? left.includes(right) : String(left ?? "").includes(String(right));
            case "in": return Array.isArray(right) ? right.includes(left) : false;
            case "notIn": return Array.isArray(right) ? !right.includes(left) : true;
            case "exists": return Boolean(left);
            default: return false;
        }
    }

    function getConditionValue(entry, field, context) {
        const card = entry.card;
        const player = getPlayer(entry.owner);
        if (field === "owner") return entry.owner;
        if (field === "zone") return entry.zone;
        if (field === "position") return entry.slot || null;
        if (field === "type") return getCardType(card);
        if (field === "nameContains") return card ? card.name : "";
        if (field === "attribute") return card ? card.abilities || card.attribute || [] : [];
        if (field === "phase") return global.PHASES ? global.PHASES[global.gameState.phaseIndex] : null;
        if (field === "life") return player ? player.life : null;
        if (field === "gauge") return player ? player.gauge : null;
        if (field === "actor") return context.actor;
        return card ? card[field] : null;
    }

    function checkCondition(condition, entry, context) {
        if (!condition) return true;
        if (condition.operator === "AND") {
            return (condition.conditions || []).every((item) => checkCondition(item, entry, context));
        }
        if (condition.operator === "OR") {
            return (condition.conditions || []).some((item) => checkCondition(item, entry, context));
        }

        const value = getConditionValue(entry, condition.field, context);
        if (condition.field === "nameContains") {
            return String(value || "").includes(String(condition.value));
        }
        if (condition.field === "attribute") {
            return compareValues(value, condition.operator || "contains", condition.value);
        }
        return compareValues(value, condition.operator || "==", condition.value);
    }

    function resolveTargets(target, context) {
        const targetConfig = target || {};
        const zone = String(targetConfig.zone || "FIELD").toUpperCase();
        if (!ZONES.has(zone)) throw effectQueueError(`未対応ゾーン: ${zone}`);

        const cardType = String(targetConfig.cardType || "ANY").toUpperCase();
        if (!CARD_TYPES.has(cardType)) throw effectQueueError(`未対応カードタイプ: ${cardType}`);

        let owners = [];
        if (targetConfig.owner === "ANY") {
            owners = ["self", "opponent"];
        } else {
            owners = [normalizeOwner(targetConfig.owner || "ACTOR", context)];
        }

        let entries = [];
        for (const owner of owners) {
            entries.push(...getCardZoneEntries(owner, zone));
        }

        if (targetConfig.position) {
            entries = entries.filter((entry) => entry.slot === String(targetConfig.position).toLowerCase());
        }

        if (cardType !== "ANY") {
            entries = entries.filter((entry) => getCardType(entry.card) === cardType);
        }

        if (targetConfig.condition) {
            entries = entries.filter((entry) => checkCondition(targetConfig.condition, entry, context));
        }

        if (targetConfig.selection === "TOP") {
            entries.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        } else if (targetConfig.selection === "RANDOM") {
            shuffle(entries);
        }

        if (targetConfig.count === "ALL" || targetConfig.count == null) {
            return entries;
        }
        if (targetConfig.count === "UP_TO") {
            return entries.slice(0, Number(targetConfig.value || 0));
        }
        if (typeof targetConfig.count === "number") {
            return entries.slice(0, targetConfig.count);
        }

        throw effectQueueError(`未対応カウント指定: ${targetConfig.count}`);
    }

    function shuffle(array) {
        for (let i = array.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
        return array;
    }

    function ensureRestrictions(gameState) {
        if (!Array.isArray(gameState.restrictions)) gameState.restrictions = [];
    }

    function addRestriction(target, type, duration) {
        const gameState = getGameState();
        if (!gameState) return;
        ensureRestrictions(gameState);
        const cardUid = target && target.card ? target.card.uid : null;
        const owner = target && target.owner ? target.owner : null;
        const turnNumber = gameState.turnNumber || 1;
        gameState.restrictions.push({
            uid: `${type}-${cardUid || owner || "player"}-${Math.random().toString(36).slice(2, 8)}`,
            cardUid,
            owner,
            type,
            duration: duration || "PERMANENT",
            turnNumber
        });
    }

    function removeRestriction(target, type) {
        const gameState = getGameState();
        if (!gameState) return;
        ensureRestrictions(gameState);
        const cardUid = target && target.card ? target.card.uid : null;
        const owner = target && target.owner ? target.owner : null;
        gameState.restrictions = gameState.restrictions.filter((restriction) => {
            if (restriction.type !== type) return true;
            if (cardUid && restriction.cardUid !== cardUid) return true;
            if (!cardUid && owner && restriction.owner !== owner) return true;
            return false;
        });
    }

    function hasRestriction(target, type, duration = null) {
        const gameState = getGameState();
        if (!gameState) return false;
        ensureRestrictions(gameState);
        const cardUid = target && target.uid ? target.uid : null;
        const owner = target && target.owner ? target.owner : null;
        return gameState.restrictions.some((restriction) => {
            if (restriction.type !== type) return false;
            if (duration && restriction.duration !== duration) return false;
            if (cardUid && restriction.cardUid === cardUid) return true;
            if (!cardUid && owner && restriction.owner === owner) return true;
            return false;
        });
    }

    function clearTimedRestrictions() {
        const gameState = getGameState();
        if (!gameState) return;
        ensureRestrictions(gameState);
        gameState.restrictions = gameState.restrictions.filter((restriction) => {
            return restriction.duration !== "CURRENT_TURN"
                && restriction.duration !== "CURRENT_BATTLE"
                && restriction.duration !== "UNTIL_TURN_END";
        });
    }

    function moveEntry(entry, destination) {
        const player = getPlayer(entry.owner);
        if (!player || !entry.card || getGameState()?.gameOver) return false;

        if (entry.zone === "FIELD") {
            player.field[entry.slot] = null;
        } else if (entry.zone === "HAND") {
            player.hand.splice(entry.index, 1);
        } else if (entry.zone === "DECK") {
            player.deck.splice(entry.index, 1);
        } else if (entry.zone === "DROP") {
            player.drop.splice(entry.index, 1);
        } else if (entry.zone === "BUDDY") {
            player.buddy = null;
        } else if (entry.zone === "ITEM") {
            player.item = null;
        } else if (entry.zone === "SOUL") {
            entry.parent.soul.splice(entry.index, 1);
        }

        if (entry.zone === "DECK" && destination !== "DECK" && player.deck.length === 0) {
            global.checkDeckOut?.(entry.owner);
        }
        if (destination === "FIELD") return true;
        if (destination === "HAND") player.hand.push(entry.card);
        if (destination === "DECK") player.deck.push(entry.card);
        if (destination === "DROP") player.drop.push(entry.card);
        if (destination === "GAUGE") player.gauge += 1;
        if (destination === "SOUL") {
            if (entry.parent) entry.parent.soul.push(entry.card);
        }
        return true;
    }

    function destroyEntry(entry) {
        const player = getPlayer(entry.owner);
        if (!player || !entry.card || getGameState()?.gameOver) return false;

        if (entry.zone === "FIELD") {
            if (global.destroyMonster) return global.destroyMonster(entry.owner, entry.slot);
            const monster = entry.card;
            if ((monster.abilities || monster.attribute || []).includes("soulguard") && monster.soul.length > 0) {
                monster.soul.pop();
                monster.rest = false;
                if (global.addLog) global.addLog(`${monster.name}はソウルガードで場に残りました。`, { toast: true });
                return false;
            }
            player.field[entry.slot] = null;
            player.drop.push(monster);
            if (global.addLog) global.addLog(`${monster.name}が破壊され、ドロップゾーンへ置かれました。`, { toast: true });
            return true;
        }

        return moveEntry(entry, "DROP");
    }

    function canPayCost(cost, context) {
        const player = getPlayer(context.actor);
        if (!player) return false;
        if (!Array.isArray(cost) || cost.length === 0) return true;

        const gaugeCost = cost.filter((item) => item.type === "PAY_GAUGE").reduce((sum, item) => sum + Number(item.count || 0), 0);
        const lifeCost = cost.filter((item) => item.type === "PAY_LIFE").reduce((sum, item) => sum + Number(item.count || 0), 0);
        if (player.gauge < gaugeCost) return false;
        if (player.life <= lifeCost) return false;

        for (const item of cost) {
            if (item.type === "DISCARD") {
                const targets = resolveTargets(item.target || { owner: "SELF", zone: "HAND", count: item.count || 1, selection: "PLAYER" }, context);
                if (targets.length < Number(item.count || 1)) return false;
            }
        }
        return true;
    }

    function executeCost(cost, context) {
        if (!Array.isArray(cost) || cost.length === 0) return true;
        if (!canPayCost(cost, context)) return false;

        const player = getPlayer(context.actor);
        for (const item of cost) {
            if (item.type === "PAY_GAUGE") player.gauge -= Number(item.count || 0);
            if (item.type === "PAY_LIFE") player.life -= Number(item.count || 0);
            if (item.type === "DISCARD") {
                const targets = resolveTargets(item.target || { owner: "SELF", zone: "HAND", count: item.count || 1, selection: "PLAYER" }, context);
                for (const target of [...targets].reverse()) moveEntry(target, "DROP");
            }
            if (item.type === "SACRIFICE") {
                const targets = resolveTargets(item.target || { owner: "SELF", zone: "FIELD", cardType: "MONSTER", count: item.count || 1, selection: "PLAYER" }, context);
                for (const target of [...targets]) destroyEntry(target);
            }
        }
        if (global.checkVictory) global.checkVictory();
        return true;
    }

    async function executeAction(action, context) {
        if (getGameState()?.gameOver) return;
        if (!action || typeof action.type !== "string") throw effectQueueError("アクションタイプがありません。");
        const type = action.type.toUpperCase();

        if (["PAY_GAUGE", "PAY_LIFE", "DISCARD", "SACRIFICE"].includes(type)) {
            const paid = executeCost([{ type, count: action.count }], { ...context, actor: context.actor });
            if (!paid) throw effectQueueError(`コストを支払えません: ${type}`);
            return;
        }

        if (type === "DRAW") {
            const player = getPlayer(normalizeOwner(action.owner || "ACTOR", context));
            if (!player) throw effectQueueError("ドロー対象のプレイヤーがありません。");
            const count = Number(action.count || 1);
            const owner = normalizeOwner(action.owner || "ACTOR", context);
            let drawn = 0;
            for (; drawn < count && player.deck.length && !getGameState()?.gameOver; drawn++) {
                player.hand.push(player.deck.shift());
                global.checkDeckOut?.(owner);
            }
            global.addLog?.(`${owner === "self" ? "先攻" : "後攻"}が${drawn}枚引きました。`);
            return;
        }

        if (type === "SHUFFLE") {
            const owner = normalizeOwner(action.owner || "ACTOR", context);
            const player = getPlayer(owner);
            if (player) shuffle(player.deck);
            return;
        }

        if (["MOVE_CARD", "DISCARD", "DROP", "RETURN_TO_HAND", "RETURN_TO_DECK", "PUT_IN_SOUL", "PUT_IN_GAUGE", "SEND_TO_DROP", "BOUNCE"].includes(type)) {
            const targetConfig = action.target || {};
            const targets = resolveTargets(targetConfig, context);
            let destination = action.destination;
            if (type === "DISCARD" || type === "DROP" || type === "SEND_TO_DROP") destination = "DROP";
            if (type === "RETURN_TO_HAND" || type === "BOUNCE") destination = "HAND";
            if (type === "RETURN_TO_DECK") destination = "DECK";
            if (type === "PUT_IN_SOUL") destination = "SOUL";
            if (type === "PUT_IN_GAUGE") destination = "GAUGE";

            for (const target of [...targets].reverse()) {
                moveEntry(target, destination);
            }
            return;
        }

        if (type === "DESTROY") {
            const targets = resolveTargets(action.target || {}, context);
            for (const target of [...targets]) {
                destroyEntry(target);
            }
            return;
        }

        if (type === "CALL") {
            const targets = resolveTargets(action.target || { owner: "SELF", zone: "HAND", cardType: "MONSTER", count: 1, selection: "PLAYER" }, context);
            const target = targets[0];
            if (!target) return;
            const slot = action.slot || "center";
            const player = getPlayer(target.owner);
            if (!player || !player.field || player.field[slot]) return;
            moveEntry(target, "FIELD");
            player.field[slot] = target.card;
            return;
        }

        if (["MODIFY_POWER", "MODIFY_DEFENSE", "MODIFY_CRITICAL", "MODIFY_SIZE", "SET_POWER", "SET_DEFENSE", "ADD_ATTRIBUTE", "REMOVE_ATTRIBUTE"].includes(type)) {
            const targets = resolveTargets(action.target || {}, context);
            for (const target of targets) {
                const card = target.card;
                if (!card) continue;
                if (type === "MODIFY_POWER") card.power = Number(card.power || 0) + Number(action.count || 0);
                if (type === "MODIFY_DEFENSE") card.defense = Number(card.defense || 0) + Number(action.count || 0);
                if (type === "MODIFY_CRITICAL") card.critical = Number(card.critical || 0) + Number(action.count || 0);
                if (type === "MODIFY_SIZE") card.size = Number(card.size || 0) + Number(action.count || 0);
                if (type === "SET_POWER") card.power = Number(action.value ?? action.count ?? 0);
                if (type === "SET_DEFENSE") card.defense = Number(action.value ?? action.count ?? 0);
                if (type === "ADD_ATTRIBUTE") {
                    card.abilities = card.abilities || [];
                    if (!card.abilities.includes(action.value)) card.abilities.push(action.value);
                }
                if (type === "REMOVE_ATTRIBUTE") {
                    card.abilities = (card.abilities || []).filter((ability) => ability !== action.value);
                }
            }
            return;
        }

        if (type === "DEAL_DAMAGE") {
            const owner = normalizeOwner(action.owner || "OPPONENT", context);
            const player = getPlayer(owner);
            if (!player) throw effectQueueError("ダメージ対象のプレイヤーがありません。");
            let amount = Number(action.count || 0);
            const reduction = player.damageReduction || 0;
            amount = Math.max(0, amount - reduction);
            if (global.dealDamage) amount = global.dealDamage(owner, amount);
            else player.life = Math.max(0, player.life - amount);
            if (global.checkVictory) global.checkVictory();
            if (global.addLog) global.addLog(`相手に${amount}ダメージ。`, { toast: true });
            return;
        }

        if (type === "GAIN_LIFE" || type === "LOSE_LIFE") {
            const owner = normalizeOwner(action.owner || "ACTOR", context);
            const player = getPlayer(owner);
            if (!player) throw effectQueueError("ライフ対象のプレイヤーがありません。");
            player.life = type === "GAIN_LIFE"
                ? player.life + Number(action.count || 0)
                : Math.max(0, player.life - Number(action.count || 0));
            if (global.checkVictory) global.checkVictory();
            return;
        }

        if (["CANNOT_ATTACK", "CANNOT_ACT", "CANNOT_CALL", "CANNOT_BE_DESTROYED", "CANNOT_BE_COUNTERED", "CANNOT_BE_MOVE_TO_HAND", "NULLIFY_EFFECT"].includes(type)) {
            const targets = resolveTargets(action.target || {}, context);
            if (targets.length > 0) {
                for (const target of targets) addRestriction(target, type, action.duration);
            } else if (action.target && action.target.owner) {
                const owner = normalizeOwner(action.target.owner, context);
                addRestriction({ owner }, type, action.duration);
            }
            return;
        }

        if (["REMOVE_EFFECT", "RESET_RESTRICTION"].includes(type)) {
            const targets = resolveTargets(action.target || {}, context);
            for (const target of targets) removeRestriction(target, action.value);
            return;
        }

        if (type === "NULLIFY_ATTACK") {
            context.attackNullified = true;
            return;
        }

        if (type === "NULLIFY_SPELL" || type === "NULLIFY_CALL") {
            context.nullified = true;
            return;
        }

        throw effectQueueError(`未実装アクション: ${type}`);
    }

    function checkEffectCondition(condition, context) {
        if (!condition) return true;
        const dummyEntry = { owner: context.actor, zone: "CONTEXT", card: context.sourceCard || null };
        return checkCondition(condition, dummyEntry, context);
    }

    class EffectQueue {
        constructor() {
            this.queue = [];
            this.running = false;
        }

        enqueue(effect, context = {}) {
            if (!effect) throw effectQueueError("効果がありません。");
            this.queue.push({ effect, context });
            if (!this.running) this.run();
        }

        async run() {
            if (this.running) return;
            this.running = true;

            try {
                while (this.queue.length > 0) {
                    const item = this.queue.shift();
                    await this.executeEffect(item.effect, item.context);
                }
            } finally {
                if (global.render) global.render();
                this.running = false;
            }
        }

        async executeEffect(effect, context) {
            const executionContext = {
                actor: context.actor || global.gameState?.currentPlayer || "self",
                sourceCard: context.sourceCard || null,
                sourceUid: context.sourceUid || context.sourceCard?.uid || null,
                ...context
            };

            if (!checkEffectCondition(effect.condition, executionContext)) return;
            if (effect.optional && !executionContext.accepted) return;

            if (!executeCost(effect.cost || [], executionContext)) {
                throw effectQueueError("効果コストを支払えません。");
            }

            for (const action of effect.actions || []) {
                if (getGameState()?.gameOver) break;
                if (action.condition && !checkEffectCondition(action.condition, executionContext)) continue;
                await executeAction(action, executionContext);
            }
        }

        get length() {
            return this.queue.length;
        }

        clear() {
            this.queue = [];
        }
    }

    const effectQueue = new EffectQueue();

    global.ActionEngine = Object.freeze({
        queue: effectQueue,
        enqueueEffect(effect, context) {
            effectQueue.enqueue(effect, context);
        },
        executeEffect(effect, context) {
            return effectQueue.executeEffect(effect, context);
        },
        executeAction(action, context) {
            return executeAction(action, context || { actor: global.gameState?.currentPlayer || "self" });
        },
        resolveTargets(target, context) {
            return resolveTargets(target, context || { actor: global.gameState?.currentPlayer || "self" });
        },
        checkCondition(condition, entry, context) {
            return checkCondition(condition, entry, context || { actor: global.gameState?.currentPlayer || "self" });
        },
        hasRestriction(target, type, duration) {
            return hasRestriction(target, type, duration);
        },
        addRestriction(target, type, duration) {
            addRestriction(target, type, duration);
        },
        removeRestriction(target, type) {
            removeRestriction(target, type);
        },
        clearTimedRestrictions,
        getRestrictionList() {
            const gameState = getGameState();
            return gameState ? gameState.restrictions || [] : [];
        }
    });
})(window);
