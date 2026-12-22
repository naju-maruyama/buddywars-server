const fs=require('fs'), vm=require('vm'), assert=require('assert');
class El{
 constructor(tag='div'){this.tagName=tag;this.children=[];this.style={};this.dataset={};this.hidden=false;this.textContent='';this.className='';this.isConnected=true;
  this.classList={_s:new Set(),add:(...c)=>c.forEach(x=>this.classList._s.add(x)),remove:(...c)=>c.forEach(x=>this.classList._s.delete(x)),toggle:(c,f)=>{f?this.classList._s.add(c):this.classList._s.delete(c)},contains:c=>this.classList._s.has(c)};
  this._listeners={};}
 appendChild(c){this.children.push(c);return c} append(...cs){cs.forEach(c=>this.appendChild(c))}
 prepend(c){this.children.unshift(c)} replaceChildren(...cs){this.children=[...cs]}
 addEventListener(t,f){(this._listeners[t]??=[]).push(f)} removeEventListener(){}
 setAttribute(k,v){this[k]=v} getAttribute(k){return this[k]??null} remove(){this.isConnected=false}
 querySelector(){return null} querySelectorAll(){return[]} closest(){return null}
 getBoundingClientRect(){return{left:0,top:100,width:100,height:50}}
 click(){(this._listeners.click||[]).forEach(f=>f({stopPropagation(){},currentTarget:this,target:this}))}
 set innerHTML(v){this._html=v} get innerHTML(){return this._html||''}
}
const byId={};
const document={getElementById:id=>byId[id]??(byId[id]=new El()),createElement:t=>new El(t),createTextNode:t=>({textContent:t}),
 querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},elementFromPoint:()=>null};
byId['counter-dialog']=new El(); byId['counter-dialog'].hidden=true;
byId['counter-handoff-screen']=new El(); byId['counter-handoff-screen'].hidden=true;
const ctx={console,document,localStorage:{getItem:k=>k==='bwCounterMode'?'always':null},setTimeout,clearTimeout,queueMicrotask,Math,JSON,Promise};
ctx.window=ctx; ctx.globalThis=ctx; ctx.innerWidth=1200; ctx.innerHeight=800;
vm.createContext(ctx);
const base=require('path').join(__dirname,'../src/main/resources/static/');
vm.runInContext(fs.readFileSync(base+'js/action-engine.js','utf8'),ctx);
for(const lib of ['card-triggers','bw-effects'])vm.runInContext(fs.readFileSync(base+'js/'+lib+'.js','utf8'),ctx);
vm.runInContext(fs.readFileSync(base+'js/battle.js','utf8'),ctx);
const cards=vm.runInContext('BW55.prepare',ctx)(JSON.parse(fs.readFileSync(base+'data/cards.json','utf8')));
const TYPE={モンスター:'monster',アイテム:'item',魔法:'spell',必殺技:'finisher'};
for(const c of cards) ctx.CARD_MASTER[c.id]={...c,type:TYPE[c.type],abilities:c.attribute||[],race:c.race||[],text:c.effect||''};
let uid=0;
function mk(id,secret){const c=ctx.CARD_MASTER[id];return{...c,cost:{...c.cost},abilities:[...(c.abilities||[])],race:[...(c.race||[])],uid:id+'-'+(++uid),isSecret:!!(secret&&c.secretImage),rest:false,attacksThisTurn:0,soul:[],tempMods:[]}}
function reset(){
 const gs=ctx.gameState;
 gs.currentPlayer='self';gs.phaseIndex=1;gs.gameOver=false;gs.winner=null;gs.turnNumber=2;gs.attacksThisTurn=0;gs.firstTurn=false;gs.oncePerTurn={};gs.pendingCounter=false;gs.viewOwner=null;gs.counterHandoff=null;gs.pendingFinisherAttack=null;gs.scheduledDestroys=[];gs.selectedAttackSlot=null;gs.callMode=false;gs.selectedCardUid=null;gs.restrictions=[];
 for(const o of['self','opponent']){const p=gs.players[o];p.life=10;p.gauge=5;p.hand=[];p.drop=[];p.item=null;p.buddy=null;p.buddyCardId=null;p.setCards=[];p.field={left:null,center:null,right:null};p.deck=Array.from({length:20},()=>mk('BT01/0002'));}
 return gs;
}
const sleep=()=>new Promise(r=>setTimeout(r,5));
let handoffLog=[],handoffHandFaceUp=false;
async function drive(promise,choices){
 handoffLog=[];handoffHandFaceUp=false;
 let done=false,result,error; promise.then(r=>{done=true;result=r},e=>{done=true;error=e});
 for(let i=0;i<300&&!done;i++){
  await sleep();
  const handoff=byId['counter-handoff-screen'];
  if(handoff && !handoff.hidden){
   handoffLog.push(byId['counter-handoff-title'].textContent+byId['counter-handoff-message'].textContent);
   // 暗転中は手札が表向きで描画されていないこと
   const handEls=byId['self-hand']?byId['self-hand'].children:[];
   if(handEls.some(el=>el.children && el.children.length>0)) handoffHandFaceUp=true;
   const ok=byId['counter-handoff-ok-btn'];
   if(ok.onclick) ok.onclick(); else ok.click();
   continue;
  }
  const dlg=byId['counter-dialog'];
  if(!dlg.hidden){
   const opts=byId['counter-dialog-options'].children;
   const want=choices.shift();
   assert(want!==undefined,'unexpected dialog: '+opts.map(o=>o.children[0]?.textContent||o.textContent).join(' | '));
   const btn=want==='CANCEL'?opts[opts.length-1]:opts.find(o=>(o.children[0]?.textContent||'').includes(want));
   assert(btn,'choice not found: '+want+' in '+opts.map(o=>o.children[0]?.textContent).join(' | '));
   btn.click();
  }
 }
 assert(done,'promise did not finish'); if(error) throw error;
 assert(choices.length===0,'unused choices '+choices);
 return result;
}
(async()=>{
 let gs;
 // 1 secret image candidates
 const sec=mk('BT01/0056',true);
 assert.strictEqual(JSON.stringify(ctx.getCardImageCandidates(sec)),JSON.stringify([sec.secretImage,sec.image]));
 assert.strictEqual(JSON.stringify(ctx.getCardImageCandidates(mk('BT01/0056'))),JSON.stringify([sec.image]));
 console.log('1 secret ok');
 // 2 set spell placement + soul (0025) then 0101 destroys it with discard cost
 gs=reset(); gs.players.self.hand=[mk('BT01/0025')];
 await drive(ctx.useSpell('self',0),['CANCEL']);
 assert.strictEqual(gs.players.self.setCards.length,1);
 assert.strictEqual(gs.players.self.setCards[0].soul.length,3);
 gs.players.opponent.hand=[mk('BT01/0101'),mk('BT01/0002')]; gs.currentPlayer='opponent';
 await drive(ctx.useSpell('opponent',0),['ハチ公','スコーピオンドリル','CANCEL']);
 assert.strictEqual(gs.players.self.setCards.length,0);
 assert(gs.players.self.drop.some(c=>c.id==='BT01/0025'));
 assert(gs.players.opponent.drop.some(c=>c.id==='BT01/0002'),'discard cost paid');
 console.log('2 set+0101 ok');
 // 3 0100 discard cost destroys item
 gs=reset(); gs.players.opponent.item=mk('BT01/0104');
 gs.players.self.hand=[mk('BT01/0100'),mk('BT01/0003')];
 await drive(ctx.useSpell('self',0),['ゼロファングナイフ','シルフドラゴン','CANCEL']);
 assert.strictEqual(gs.players.opponent.item,null);
 console.log('3 0100 ok');
 // 4 main spells: 0019 mass destroy, 0031 once per turn, PR0014 buddy bonus
 gs=reset(); gs.players.opponent.field.left=mk('BT01/0003'); // def4000
 gs.players.opponent.field.right=mk('BT01/0001'); // def5000
 gs.players.self.hand=[mk('BT01/0019')];
 await drive(ctx.useSpell('self',0),['CANCEL']);
 assert.strictEqual(gs.players.opponent.field.left,null);
 assert.strictEqual(gs.players.opponent.field.right,null);
 gs=reset(); gs.players.self.hand=[mk('BT01/0031'),mk('BT01/0031')]; gs.players.self.gauge=5;
 await drive(ctx.useSpell('self',0),['CANCEL']);
 assert.strictEqual(gs.players.self.hand.length,3);
 assert.strictEqual(await ctx.useSpell('self',0),false,'once per turn');
 gs=reset(); const buddy=mk('BT01/0056'); buddy.isBuddy=true; gs.players.self.field.center=buddy; gs.players.self.buddyCardId='BT01/0056';
 gs.players.self.hand=[mk('PR/0014')]; const g0=gs.players.self.gauge;
 await drive(ctx.useSpell('self',0),['CANCEL']);
 assert.strictEqual(gs.players.self.gauge,g0+2);
 console.log('4 spells ok');
 // 5 0005 cost reduction
 gs=reset(); gs.players.self.field.left=mk('BT01/0005');
 assert.strictEqual(ctx.effectiveSpellCost('self',mk('BT01/0031')).gauge,0);
 assert.strictEqual(ctx.effectiveSpellCost('self',mk('BT01/0019')).gauge,2,'danger world not reduced');
 console.log('5 cost reduction ok');
 // 6 on-call 0013 optional draw; call extra soul 0001
 gs=reset(); gs.players.self.hand=[mk('BT01/0013')];
 await drive(ctx.callMonster('self',0,'center'),['CANCEL','発動する']);
 assert.strictEqual(gs.players.self.gauge,4); assert.strictEqual(gs.players.self.hand.length,1);
 gs=reset(); gs.players.self.hand=[mk('BT01/0001')]; gs.players.self.gauge=5;
 await drive(ctx.callMonster('self',0,'center'),['CANCEL']);
 assert.strictEqual(gs.players.self.field.center.soul.length,1);
 assert.strictEqual(gs.players.self.gauge,2);
 console.log('6 oncall+extra ok');
 // 7 0089 condition
 gs=reset(); gs.players.self.hand=[mk('BT01/0089')];
 assert.strictEqual(await ctx.callMonster('self',0,'center'),false);
 const dd=cards.filter(c=>c.type==='モンスター'&&(c.race||[]).includes('デュエルドラゴン')).slice(0,4);
 gs.players.self.drop=dd.map(c=>mk(c.id));
 await drive(ctx.callMonster('self',0,'center'),['CANCEL']);
 assert(gs.players.self.field.center);
 console.log('7 0089 ok');
 // 8 0032 life save
 gs=reset(); const coffin=mk('BT01/0032'); coffin.soul=[mk('BT01/0057'),mk('BT01/0002')];
 gs.players.self.setCards=[coffin]; gs.players.self.life=2;
 ctx.dealDamage('self',5);
 assert.strictEqual(gs.players.self.life,2); assert.strictEqual(gs.players.self.setCards.length,0);
 assert.strictEqual(gs.gameOver,false);
 console.log('8 coffin ok');
 // 9 OR01/0001 indestructible + damage -5 + effPower infinity
 gs=reset(); const maou=mk('OR01/0001'); gs.players.self.field.center=maou;
 assert(ctx.effPower(maou)===100000);
 assert.strictEqual(ctx.destroyMonster('self','center'),false);
 assert.strictEqual(gs.players.self.field.center,maou);
 ctx.dealDamage('self',7);
 assert.strictEqual(gs.players.self.life,8);
 console.log('9 maou ok');
 // 10 move counter
 gs=reset(); gs.phaseIndex=2;
 gs.players.self.field.left=mk('BT01/0078'); // 攻1000 < 防3000
 const mover=mk('BT01/0068'); gs.players.opponent.field.right=mover;
 await drive(ctx.attackMonster('self','left','player'),['仮眠ちゃん','CANCEL']);
 assert.strictEqual(gs.players.opponent.field.center,mover);
 assert.strictEqual(gs.players.opponent.life,10,'attack redirected to mover, no player damage');
 console.log('10 move ok');
 // 11 activate item 0034 rest damage; set activate 0067
 gs=reset(); const caster=mk('BT01/0034'); gs.players.self.item=caster;
 await drive(ctx.activateFieldCard('self',caster),[]);
 assert.strictEqual(caster.rest,true); assert.strictEqual(gs.players.opponent.life,9);
 gs=reset(); const sleepCard=mk('BT01/0067'); gs.players.self.setCards=[sleepCard]; gs.players.self.life=5;
 await drive(ctx.activateSetCard('self',sleepCard),[]);
 assert.strictEqual(gs.players.self.life,6); assert.strictEqual(gs.players.self.gauge,4);
 console.log('11 activate ok');
 // 12 0025 counter activation from set zone during attack
 gs=reset(); gs.phaseIndex=2; gs.players.self.field.left=mk('BT01/0002');
 const hachi=mk('BT01/0025'); hachi.soul=[mk('BT01/0003'),mk('BT01/0002'),mk('BT01/0002')]; // 0003 武装騎竜 size2 cost0
 gs.players.opponent.setCards=[hachi]; gs.players.opponent.life=3; gs.players.opponent.gauge=5;
 await drive(ctx.attackMonster('self','left','player'),['ハチ公','シルフドラゴン','センター','CANCEL']);
 assert.strictEqual(gs.players.opponent.field.center.id,'BT01/0003');
 assert.strictEqual(gs.players.opponent.setCards.length,0);
 assert.strictEqual(gs.players.opponent.life,3,'direct attack blocked by called center');
 console.log('12 hachi ok');
 // 13 continuous set bonus 0073
 gs=reset(); gs.players.self.field.left=mk('BT01/0003');
 const basePow=ctx.effPower(gs.players.self.field.left);
 gs.players.self.setCards=[mk('BT01/0073')];
 assert.strictEqual(ctx.effPower(gs.players.self.field.left),basePow+1000);
 console.log('13 continuous ok');
 console.log('ALL PASS');
})().catch(e=>{console.error(e);process.exit(1)});
