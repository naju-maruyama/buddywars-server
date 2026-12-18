class Node{
 constructor(tag){this.tagName=tag;this.children=[];this.className="";this.attrs={};this.dataset={};this.value="";this._text="";this.listeners={};this.classList={add:(v)=>{this.className+=" "+v},toggle(){},contains(){return false},remove(){}};}
 append(...items){this.children.push(...items);}
 appendChild(n){this.append(n);return n;}
 replaceChildren(...items){this.children=items;}
 set textContent(v){this._text=String(v);this.children=[];}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join("");}
 setAttribute(k,v){this.attrs[k]=String(v);}
 addEventListener(k,f){this.listeners[k]=f;}
}
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const path=require("node:path");
const base=path.resolve(process.argv[2]||".","src/main/resources/static");
const cards=require(path.join(base,"data/cards.json")),decks=require(path.join(base,"data/decks.json"));
const read=f=>fs.readFileSync(path.join(base,"js",f+".js"),"utf8");
Object.assign(Node.prototype,{getAttribute(k){return this.attrs[k] || this[k]},remove(){},prepend(el){this.children.unshift(el)},getBoundingClientRect(){return {left:30,width:100,height:140,top:400}},querySelectorAll(){return []}})
function ctx(storage={}){
 const nodes={};const el=id=>nodes[id]??=Object.assign(new Node('div'),{style:{},hidden:true});
 const c={queueMicrotask,document:{getElementById:el,createElement:t=>Object.assign(new Node(t),{style:{}}),createTextNode:t=>({textContent:t}),body:new Node('body'),addEventListener(){},querySelector(){return null},querySelectorAll(){return []}},localStorage:{setItem:(k,v)=>storage[k]=v,getItem:k=>storage[k]},fetch:async url=>({ok:true,json:async()=>url.includes('decks')?decks:cards}),addEventListener(){},URLSearchParams,console,location:{search:''},matchMedia:()=>({matches:true}),setTimeout:fn=>fn(),clearTimeout(){},alert:s=>{throw Error(s)},srcCards:cards,srcDecks:decks};c.window=c;
 vm.createContext(c);c.run=s=>vm.runInContext(s,c);c.el=el;return c;
}
function prepare(deck,id,buddy=false,mode="auto",reverse=false){
 const storage={}, c=ctx(storage);
 c.run(read("world-rules"));c.run(read("index-page").split("// ---------- BGM・設定 ----------")[0]);
 c.run('cards=srcCards;decks=srcDecks;cards.forEach(i=>cardsById.set(i.id,i));selectedDecks[1]=buildDeckSelection(getDeck("'+deck+'"));selectedDecks[2]=buildDeckSelection(getDeck("magic_deck"));decided[1]=decided[2]=true;currentScreen="ready";');
 const d=c.run('selectedDecks[1]');
 if(id){
  const donor=Object.keys(d.cards).find(x=>x!==d.buddyCardId&&d.cards[x]>(d.secretCards[x]||0)&&d.cards[x]>1);
  d.cards[donor]--;d.cards[id]=1;if(buddy)d.buddyCardId=id;
 }
 c.el('counterMode').value=mode;if(reverse)c.run('[selectedDecks[1],selectedDecks[2]]=[selectedDecks[2],selectedDecks[1]]'); c.run('startBattle()');assert(c.location.href==='battle.html');
 const b=ctx(storage);
 for(const file of ['world-rules','action-engine','card-triggers','bw-effects','battle'])b.run(read(file));return b;
}
const tick=()=>new Promise(r=>setImmediate(r));
async function run(b,promise,...steps){
 let done=false,error,result;
 promise.then(x=>{done=true;result=x},e=>{error=e;done=true});
 await tick();
 for(const step of steps){
  if(error)throw error;
  assert(!done,"余分な確認 "+step);
  const btn=b.el("counter-handoff-ok-btn");
  if(!b.el('counter-handoff-screen').hidden) {
   assert(!b.el("self-hand").children.some(n=>n.className.includes('face-up')));
   assert.equal(b.el('detail-name').textContent,'カードを選択してください');
   assert(b.el('battle-wrapper').inert);
   if(step==='pass'){
    assert(!b.el("counter-pass-btn").hidden);b.el("counter-pass-btn").onclick();
   }else{assert.equal(step,'ok','引き渡し待ち '+step);btn.onclick()}
  } else {
   assert(!b.el("counter-dialog").hidden,"選択待ち "+step);
   const options=b.el("counter-dialog-options").children;
   const opt=options.find(x=>x.textContent.includes(step));
   assert(opt,"候補なし "+step+" / "+options.map(x=>x.textContent).join(' '));
   opt.listeners.click({stopPropagation(){}});
  }
  await tick();
 }
 if(error)throw error;
 assert(done,"応答待ち "+b.el('counter-handoff-title').textContent+' '+b.el('counter-dialog-title').textContent);
 assert(!b.gameState.pendingCounter && !b.gameState.counterHandoff && !b.gameState.attackResolving);
 assert.equal(b.currentViewOwner(),b.gameState.currentPlayer);
 return result;
}
let b,s,p,o,c;
async function reset(mode='auto'){
 b=prepare('magic_deck',null,false,mode);await b.setupInitialState();
 s=b.gameState;p=s.players.self;o=s.players.opponent;c=b.createCard;
 s.phaseIndex=2;s.turnNumber=2;s.firstTurn=false;p.hand=[];o.hand=[];
 p.field.left=c('BT01/0046');p.field.right=c('BT01/0047');
}
function attack(slots=['left','right'],target="player",...steps){return run(b,b.attackMonster("self",slots,target),...steps)}
const action=(type,count=1,ifSuccess=false)=>({type,count,ifSuccess});
const rule=(event,steps=[action("HEAL")],settings={})=>({event,optional:false,limit:"NONE",cost:{gauge:0,life:0,discard:0},conditions:[],steps,...settings});
const set=(card,...rules)=>{card.effectRules=rules;return card};
const fire=(card,event='CALL',...steps)=>run(b,b.run('BW51').trigger('self',card,event),...steps);
(async()=>{
 const preset=rule("CALL",[action("DESTROY"),action("DRAW",1,true)],{cost:{gauge:2,life:0,discard:0},optional:true});
 for(const mode of ["accept","short","cancel","soul","none"]){
  await reset();p.field.left=p.field.right=null;s.phaseIndex=1;
  p.hand=[set(c("OR01/0002"),preset)];delete p.hand[0].triggers;
  if(mode!=="none")o.field.left=c("BT01/0018");
  if(mode==="soul")o.field.left.soul.push(c("BT01/0001"));
  if(mode==="short")p.gauge=1;
  const go=["soul","accept"].includes(mode);
  await run(b,b.callMonster("self",0,"center"),...(go?["発動する","レフト"]:mode==="cancel"?["使わない"]:[]));
  assert.equal(p.gauge,go?0:mode==="short"?1:2,mode);
  assert.equal(p.hand.length,mode==="accept"?1:0,mode);
 }
 console.log("OK: real call and gated destroy, soulguard, no target, decline, insufficient");
 await reset();
 const m=p.field.left;
 const price=rule("CALL",[action("DRAW")],{cost:{life:1,gauge:2,discard:1},optional:true,limit:"COPY"});
 set(m,price);p.hand=[c("OR01/0002")];
 await fire(m,"CALL","発動","発動をやめる");assert.equal(p.gauge,2);assert.equal(p.life,10);assert.equal(p.hand.length,1);
 await fire(m,"CALL","発動","リュミナ");assert.equal(p.gauge,0);assert.equal(p.life,9);assert.equal(p.hand.length,1);
 p.gauge=3;await fire(m);assert.equal(p.gauge,3);
 await reset(); const once=rule("CALL",undefined,{limit:"ID",conditions:[{type:"LIFE",value:4},{type:"EMPTY",value:true}]});
 p.field.right=set(c(p.field.left.id),once);set(p.field.left,once);await fire(p.field.left);assert.equal(p.life,10);
 p.life=3;await fire(p.field.left);await fire(p.field.right);assert.equal(p.life,4);
 await b.endTurn();await b.endTurn();await b.endTurn();await b.endTurn();await fire(p.field.left);assert.equal(p.life,5);
 console.log("OK: limits, costs, cancel, conditions");
 await reset();set(p.field.left,rule("ATTACK"),rule("LINK"),rule("HIT"));
 await attack();assert.equal(p.life,13);
 await reset();set(p.field.left,rule("KILL"));o.field.left=set(c('BT01/0038'),rule('DEFEND'),rule('DESTROYED',[action("HEAL")],{optional:true}));
 await attack(undefined,"left","ok","発動","ok");assert.equal(p.life,11);assert.equal(o.life,12);
 await reset();set(p.field.left,...["MAIN","BATTLE","FINAL","END"].map(ev=>rule(ev)));s.phaseIndex=0;
 o.field.left=set(c("BT01/0038"),rule("START"));
 for(let i=0;i<4;i++)await b.nextPhase();assert.equal(p.life,14);
 await b.endTurn();assert.equal(o.life,11);await b.endTurn();await b.endTurn();await b.endTurn();assert.equal(p.life,15);
 console.log("OK: attack, link, hit, defense, kill, destroyed, handoff, phases and skip");
 await reset();s.phaseIndex=1;const spell=set(c("OR01/0004"),rule("CAST",[action("HEAL"),action("DAMAGE"),action("DRAIN"),action("MILL"),action("FOE_MILL"),action("GAUGE")]));
 delete spell.actions;p.hand=[spell];const start=p.deck.length;
 await run(b,b.useSpell("self",0));assert.equal(p.life,11);assert.equal(o.life,9);assert.equal(o.gauge,1);assert.equal(p.deck.length,start-2);
 await reset();s.phaseIndex=1;p.hand=[spell];o.hand=[c('BT01/0059')];await run(b,b.useSpell('self',0),'ok','エクスプロージョン','ok');assert.equal(p.life,10);
 await reset();o.field.center=c("BT01/0038");p.drop=[c("OR01/0002")];set(p.field.left,rule("CALL",[action("BOUNCE"),action("RETURN"),action("RECOVER")]));
 await fire(p.field.left,"CALL","センター","ライト","リュミナ");assert.equal(o.hand.length,1);assert.equal(p.hand.length,2);
 await reset();p.deck=[c('BT01/0002')];set(p.field.left,rule('CALL',[action("DRAW"),action("HEAL")]));await fire(p.field.left);assert(s.gameOver&&p.life===10);
 await reset();set(p.field.left,rule("CALL",[action("BAD")]));await fire(p.field.left);assert.equal(p.life,10);
 console.log("OK: cast/cancel, zone transfers, stop on deck out and invalid data");
 await reset();s.phaseIndex=0;set(p.field.left,...["START_END","MAIN_END","BATTLE_END","FINAL_END"].map(ev=>rule(ev)));
 for(let i=0;i<4;i++)await b.nextPhase();assert.equal(p.life,14);
 await reset();s.phaseIndex=1;set(p.field.left,...["MAIN_END","BATTLE_END","FINAL_END","END"].map(ev=>rule(ev)));
 await b.endTurn();assert.equal(p.life,12);
 await reset();p.item=c("BT01/0034");p.hand=[c("OR01/0002")];p.drop=[c("OR01/0003")];o.field.left=c("BT01/0038");
 const conditions=[["GAUGE",2],["HAND",1],["DROP",1],["FIELD",2],["FOE_FIELD",1],["FOE_LIFE",10],["RACE",p.field.left.race[0]],["FOE_RACE","デュエルドラゴン"],["WEAPON",true],["FOE_EMPTY",true]];
 for(const [type,value] of conditions){
  set(p.field.left,rule("CALL",undefined,{conditions:[{type,value}]}));
  const before=p.life;await fire(p.field.left);assert.equal(p.life,before+1,type);
 }
 await reset();p.field.left=c("OR01/0002");p.gauge=3;set(p.field.left,rule("CALL"));
 await fire(p.field.left);assert.equal(p.life,10);
 await reset();p.field.left=set(c("BT01/0046"),rule("CALL",[action("DAMAGE"),action("HEAL",1,true)]));o.field.left=c("OR01/0001");await fire(p.field.left);assert.equal(p.life,10);
 console.log("OK: end phases, skipped phases, remaining conditions, legacy conflict, reduced damage");
})().catch(e=>{console.error(e);process.exitCode=1});
