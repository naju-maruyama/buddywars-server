const fs = require('fs'), vm = require('vm'), assert = require('assert');
class El {
    constructor(tag = 'div') {
        this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.hidden = false;
        this.textContent = ''; this.className = ''; this.isConnected = true;
        this.classList = {
            _s: new Set(),
            add: (...c) => c.forEach(x => this.classList._s.add(x)),
            remove: (...c) => c.forEach(x => this.classList._s.delete(x)),
            toggle: (c, f) => { f ? this.classList._s.add(c) : this.classList._s.delete(c); },
            contains: c => this.classList._s.has(c)
        };
        this._listeners = {};
    }
    appendChild(c) { this.children.push(c); return c; }
    append(...cs) { cs.forEach(c => this.appendChild(c)); }
    prepend(c) { this.children.unshift(c); }
    replaceChildren(...cs) { this.children = [...cs]; }
    addEventListener(t, f) { (this._listeners[t] ??= []).push(f); }
    removeEventListener() {}
    setAttribute(k, v) { this[k] = v; }
    getAttribute(k) { return this[k] ?? null; }
    remove() { this.isConnected = false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    closest() { return null; }
    getBoundingClientRect() { return { left: 0, top: 100, width: 100, height: 50 }; }
    click() { (this._listeners.click || []).forEach(f => f({ stopPropagation() {}, currentTarget: this, target: this })); }
    set innerHTML(v) { this._html = v; }
    get innerHTML() { return this._html || ''; }
}
const byId = {};
const document = {
    getElementById: id => byId[id] ?? (byId[id] = new El()),
    createElement: t => new El(t),
    createTextNode: t => ({ textContent: t }),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, elementFromPoint: () => null
};
byId['counter-dialog'] = new El(); byId['counter-dialog'].hidden = true;
byId['counter-handoff-screen'] = new El(); byId['counter-handoff-screen'].hidden = true;
const ctx = { console, document, localStorage: { getItem:k=>k==='bwCounterMode'?'always':null }, setTimeout, clearTimeout, Math, JSON, Promise };
ctx.window = ctx; ctx.globalThis = ctx; ctx.innerWidth = 1200; ctx.innerHeight = 800;
vm.createContext(ctx);
const base = require('path').join(__dirname, '../src/main/resources/static/');
vm.runInContext(fs.readFileSync(base + 'js/action-engine.js', 'utf8'), ctx);
for(const lib of ['card-triggers','bw-effects'])vm.runInContext(fs.readFileSync(base+'js/'+lib+'.js','utf8'),ctx);
vm.runInContext(fs.readFileSync(base + 'js/battle.js', 'utf8'), ctx);

const cards=vm.runInContext('BW55.prepare',ctx)(JSON.parse(fs.readFileSync(base + 'data/cards.json', 'utf8')));
const TYPE = { モンスター: 'monster', アイテム: 'item', 魔法: 'spell', 必殺技: 'finisher' };
for (const c of cards) {
    ctx.CARD_MASTER[c.id] = { ...c, type: TYPE[c.type], abilities: c.attribute || [], race: c.race || [], text: c.effect || '' };
}
let uid = 0;
function mk(id) {
    const c = ctx.CARD_MASTER[id];
    return { ...c, cost: { ...c.cost }, abilities: [...(c.abilities || [])], race: [...(c.race || [])], uid: id + '-' + (++uid), rest: false, attacksThisTurn: 0, soul: [], tempMods: [] };
}
function reset() {
    const gs = ctx.gameState;
    gs.currentPlayer = 'self'; gs.phaseIndex = 3; gs.gameOver = false; gs.winner = null;
    gs.turnNumber = 2; gs.attacksThisTurn = 0; gs.firstTurn = false; gs.oncePerTurn = {};
    gs.pendingCounter = false; gs.viewOwner = null; gs.counterHandoff = null; gs.pendingFinisherAttack = null;
    gs.selectedAttackSlot = null; gs.callMode = false; gs.selectedCardUid = null;
    for (const o of ['self', 'opponent']) {
        const p = gs.players[o];
        p.life = 10; p.gauge = 5; p.hand = []; p.drop = []; p.item = null; p.buddy = null;
        p.field = { left: null, center: null, right: null };
        p.deck = Array.from({ length: 10 }, () => mk('BT01/0002'));
    }
    return gs;
}
const sleep = () => new Promise(r => setTimeout(r, 5));
let handoffLog = [];
async function drive(promise, choices) {
    handoffLog = [];
    let done = false, result;
    promise.then(r => { done = true; result = r; });
    for (let i = 0; i < 200 && !done; i++) {
        await sleep();
        const handoff = byId['counter-handoff-screen'];
        if (handoff && !handoff.hidden) {
            handoffLog.push(byId['counter-handoff-title'].textContent+byId['counter-handoff-message'].textContent);
            const ok = byId['counter-handoff-ok-btn'];
            if (ok.onclick) ok.onclick(); else ok.click();
            continue;
        }
        const dlg = byId['counter-dialog'];
        if (!dlg.hidden) {
            const opts = byId['counter-dialog-options'].children;
            const want = choices.shift();
            assert(want !== undefined, 'unexpected dialog');
            const btn = want === 'CANCEL'
                ? opts[opts.length - 1]
                : opts.find(o => (o.children[0]?.textContent || '').includes(want));
            assert(btn, 'choice not found: ' + want);
            btn.click();
        }
    }
    assert(done, 'promise did not finish');
    assert(choices.length === 0, 'unused choices ' + choices);
    return result;
}
const chessIds = cards.filter(c => (c.race || []).includes('チェス')).map(c => c.id);

(async () => {
    let gs;
    // 0 コスト修正17枚
    const target = {
        'BT01/0016': [3, 0], 'BT01/0032': [2, 0], 'BT01/0033': [2, 1], 'BT01/0059': [2, 0],
        'BT01/0060': [1, 0], 'BT01/0061': [2, 0], 'BT01/0066': [1, 0], 'BT01/0070': [1, 0],
        'BT01/0072': [2, 0], 'BT01/0073': [1, 0], 'BT01/0087': [2, 0], 'BT01/0099': [2, 0],
        'BT01/0100': [0, 0], 'BT01/0101': [0, 0], 'PR/0013': [3, 0], 'TD02/0013': [2, 0],
        'TD02/0015': [2, 0]
    };
    for (const [id, [g, l]] of Object.entries(target)) {
        const c = cards.find(x => x.id === id);
        assert(c, id + ' missing');
        assert.deepStrictEqual([c.cost.gauge, c.cost.life], [g, l], id + ' cost');
    }
    console.log('0 costs ok');

    // 1 BT01/0016 条件違反：センターに72柱なし → コスト未払い・手札に残る
    gs = reset(); gs.players.self.hand = [mk('BT01/0016')];
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    assert.strictEqual(gs.players.self.gauge, 5);
    assert.strictEqual(gs.players.self.hand.length, 1);
    assert.strictEqual(gs.players.opponent.life, 10);
    gs.players.self.field.center = mk('BT01/0002'); // 72柱でない
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    assert.strictEqual(gs.players.self.gauge, 5);
    console.log('1 ok');

    // 2 BT01/0016 成功：3ダメージ、ゲージ3支払い
    gs = reset(); gs.players.self.hand = [mk('BT01/0016')];
    gs.players.self.field.center = mk('BT01/0004'); // 72柱
    assert.strictEqual(ctx.useFinisher('self', 0), true);
    assert.strictEqual(gs.players.self.gauge, 2);
    assert.strictEqual(gs.players.opponent.life, 7);
    assert.strictEqual(gs.players.self.hand.length, 0);
    assert(gs.players.self.drop.some(c => c.id === 'BT01/0016'));
    console.log('2 ok');

    // 3 TD01/0015 条件違反（ライフ5／センター占有）と成功（4ダメージで勝利）
    gs = reset(); gs.players.self.hand = [mk('TD01/0015')]; gs.players.opponent.life = 5;
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    assert.strictEqual(gs.players.self.gauge, 5);
    gs.players.opponent.life = 4; gs.players.opponent.field.center = mk('BT01/0002');
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    gs.players.opponent.field.center = null; gs.players.self.field.center = mk('BT01/0002');
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    gs.players.self.field.center = null;
    assert.strictEqual(ctx.useFinisher('self', 0), true);
    assert.strictEqual(gs.players.self.gauge, 1);
    assert.strictEqual(gs.players.opponent.life, 0);
    assert.strictEqual(gs.gameOver, true);
    assert.strictEqual(gs.winner, 'self');
    console.log('3 ok');

    // 4 BT01/0074 条件違反各種
    gs = reset(); gs.players.self.hand = [mk('BT01/0074')];
    gs.players.opponent.life = 4;
    gs.players.self.field.left = mk('BT01/0096'); // チェス、スタンド
    gs.players.self.drop = chessIds.slice(0, 4).map(mk); // 4種類
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'drop 4 kinds');
    gs.players.self.drop = chessIds.slice(0, 5).map(mk);
    gs.players.self.field.left.rest = true;
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'no stand chess');
    gs.players.self.field.left.rest = false;
    gs.players.self.field.center = mk('BT01/0002');
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'center occupied');
    gs.players.self.field.center = null;
    gs.players.opponent.life = 5;
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'opp life 5');
    assert.strictEqual(gs.players.self.gauge, 5, 'cost not paid on failures');
    console.log('4 ok');

    // 5 BT01/0074 成功：攻撃待ち→フェイズ進行不可→非チェス拒否→チェス攻撃でダメージ→勝利
    gs = reset(); gs.players.self.hand = [mk('BT01/0074')];
    gs.players.opponent.life = 4;
    gs.players.self.field.left = mk('BT01/0096'); // チェス 打撃力1
    gs.players.self.field.right = mk('BT01/0002'); // 非チェス
    gs.players.self.drop = chessIds.slice(0, 5).map(mk);
    assert.strictEqual(ctx.useFinisher('self', 0), true);
    assert.strictEqual(gs.players.self.gauge, 2);
    assert(gs.pendingFinisherAttack && gs.pendingFinisherAttack.kind === 'chess');
    ctx.nextPhase(); assert.strictEqual(gs.phaseIndex, 3, 'nextPhase blocked');
    ctx.endTurn(); assert.strictEqual(gs.phaseIndex, 3, 'endTurn blocked');
    assert.strictEqual(gs.currentPlayer, 'self');
    assert.strictEqual(await ctx.attackMonster('self', 'right', 'player'), false, 'non-chess rejected');
    assert(gs.pendingFinisherAttack, 'pending remains after rejected attacker');
    await drive(ctx.attackMonster('self', 'left', 'player'), ['CANCEL', 'CANCEL']);
    assert.strictEqual(gs.players.opponent.life, 3);
    assert.strictEqual(gs.gameOver, true, 'win by 王手');
    assert.strictEqual(gs.winner, 'self');
    assert.strictEqual(gs.pendingFinisherAttack, null);
    console.log('5 ok');

    // 6 BT01/0074 攻撃が対抗で無効化 → 勝利にならず、攻撃待ち解消
    gs = reset(); gs.players.self.hand = [mk('BT01/0074')];
    gs.players.opponent.life = 4;
    gs.players.self.field.left = mk('BT01/0096');
    gs.players.self.drop = chessIds.slice(0, 5).map(mk);
    gs.players.opponent.hand = [mk('BT01/0024')]; // 攻撃無効化
    assert.strictEqual(ctx.useFinisher('self', 0), true);
    await drive(ctx.attackMonster('self', 'left', 'player'), ['メテオボルケーノ', 'CANCEL']);
    assert.strictEqual(gs.players.opponent.life, 4);
    assert.strictEqual(gs.gameOver, false);
    assert.strictEqual(gs.pendingFinisherAttack, null);
    ctx.nextPhase(); assert.strictEqual(gs.phaseIndex, 4, 'phase can proceed after attack');
    console.log('6 ok');

    // 7 TD02/0015 条件違反（武器なし／センター占有／武器レスト）
    gs = reset(); gs.players.self.hand = [mk('TD02/0015')];
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'no weapon');
    gs.players.self.item = mk('BT01/0011'); // 武器
    gs.players.self.field.center = mk('BT01/0002');
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'center occupied');
    gs.players.self.field.center = null;
    gs.players.self.item.rest = true;
    assert.strictEqual(ctx.useFinisher('self', 0), false, 'weapon rested');
    assert.strictEqual(gs.players.self.gauge, 5);
    console.log('7 ok');

    // 8 TD02/0015 成功：強化→センター攻撃で貫通→攻撃後に強化解除
    gs = reset(); gs.players.self.hand = [mk('TD02/0015')];
    const weapon = mk('BT01/0011'); // 攻撃力2000 打撃力2
    gs.players.self.item = weapon;
    gs.players.opponent.field.center = mk('BT01/0002'); // 防御力1000
    assert.strictEqual(ctx.useFinisher('self', 0), true);
    assert.strictEqual(gs.players.self.gauge, 3);
    assert(gs.pendingFinisherAttack && gs.pendingFinisherAttack.kind === 'weapon');
    assert.strictEqual(ctx.effPower(weapon), 6000);
    assert.strictEqual(ctx.effCritical(weapon), 4);
    ctx.nextPhase(); assert.strictEqual(gs.phaseIndex, 3, 'nextPhase blocked');
    // 防御側確認（対抗なし）と、攻撃側の太陽のグローブ確認をどちらもキャンセルする
    await drive(ctx.attackMonster('self', 'item', 'center'), ['CANCEL', 'CANCEL']);
    assert.strictEqual(gs.players.opponent.field.center, null, 'center destroyed');
    assert.strictEqual(gs.players.opponent.life, 6, 'penetrate 4 damage');
    assert.strictEqual(ctx.effPower(weapon), 2000, 'buff removed after attack');
    assert.strictEqual(ctx.effCritical(weapon), 2);
    assert.strictEqual(gs.pendingFinisherAttack, null);
    console.log('8 ok');

    // 9 フェイズ違いでは使用不可
    gs = reset(); gs.phaseIndex = 2;
    gs.players.self.hand = [mk('BT01/0016')];
    gs.players.self.field.center = mk('BT01/0004');
    assert.strictEqual(ctx.useFinisher('self', 0), false);
    assert.strictEqual(gs.players.self.gauge, 5);
    console.log('9 ok');

    console.log('ALL PASS');
})().catch(e => { console.error(e); process.exit(1); });
