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
const ctx={console,document,localStorage:{getItem:k=>k==='bwCounterMode'?'always':null},setTimeout,clearTimeout,Math,JSON,Promise};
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
function mk(id){const c=ctx.CARD_MASTER[id];return{...c,cost:{...c.cost},abilities:[...(c.abilities||[])],race:[...(c.race||[])],uid:id+'-'+(++uid),rest:false,attacksThisTurn:0,soul:[],tempMods:[]}}
function reset(){
 const gs=ctx.gameState;
 gs.currentPlayer='self';gs.phaseIndex=2;gs.gameOver=false;gs.winner=null;gs.turnNumber=2;gs.attacksThisTurn=0;gs.firstTurn=false;gs.oncePerTurn={};gs.pendingCounter=false;gs.viewOwner=null;gs.counterHandoff=null;gs.selectedAttackSlot=null;gs.callMode=false;gs.selectedCardUid=null;
 for(const o of['self','opponent']){const p=gs.players[o];p.life=10;p.gauge=5;p.hand=[];p.drop=[];p.item=null;p.buddy=null;p.field={left:null,center:null,right:null};p.deck=Array.from({length:10},()=>mk('BT01/0002'));}
 return gs;
}
const sleep=()=>new Promise(r=>setTimeout(r,5));
// dialog driver: choices = array of substrings to click in order; 'CANCEL' clicks cancel
let handoffLog=[],handoffHandFaceUp=false;
async function drive(promise,choices){
 handoffLog=[];handoffHandFaceUp=false;
 let done=false,result; promise.then(r=>{done=true;result=r});
 for(let i=0;i<200&&!done;i++){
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
 assert(done,'promise did not finish'); assert(choices.length===0,'unused choices '+choices);
 return result;
}
(async()=>{
 let gs;
 // 1 no counter -> direct attack resolves, no dialog
 gs=reset(); gs.players.self.field.left=mk('BT01/0002');
 gs.players.self.hand=[mk('BT01/0003')]; gs.players.opponent.hand=[mk('BT01/0003')];
 await drive(ctx.attackMonster('self','left','player'),['CANCEL','CANCEL']);
 assert.strictEqual(handoffLog.length,2,'handoff to defender and back to attacker');
 assert(handoffLog[0].includes('後攻プレイヤー'),'first handoff to non-turn player: '+handoffLog[0]);
 assert(handoffLog[1].includes('先攻プレイヤー'),'second handoff back to turn player');
 assert.strictEqual(handoffHandFaceUp,false,'hand hidden during handoff');
 assert.strictEqual(ctx.currentViewOwner(),'self','view back to turn player');
 assert.strictEqual(gs.players.opponent.life,10-ctx.CARD_MASTER['BT01/0002'].critical); console.log('1 ok');
 // 2 0024 negate + gauge
 gs=reset(); gs.players.self.field.left=mk('BT01/0002'); gs.players.opponent.hand=[mk('BT01/0024')];
 const g0=gs.players.opponent.gauge;
 await drive(ctx.attackMonster('self','left','player'),['メテオボルケーノ','CANCEL']);
 assert.strictEqual(gs.players.opponent.life,10); assert.strictEqual(gs.players.opponent.gauge,g0+1); assert.strictEqual(ctx.currentViewOwner(),'self'); console.log('2 ok');
 // 3 0030 negate call
 gs=reset(); gs.phaseIndex=1; const mon=mk('BT01/0002'); assert(mon.size<=2); gs.players.self.hand=[mon]; gs.players.opponent.hand=[mk('BT01/0030')];
 await drive(ctx.callMonster('self',0,'center'),['締め出し撃退術','CANCEL']); assert.strictEqual(ctx.currentViewOwner(),'self');
 assert.strictEqual(gs.players.self.field.center,null); assert(gs.players.self.drop.includes(mon)); console.log('3 ok');
 // 4 0059 negate spell
 gs=reset(); gs.phaseIndex=1; const spell=cards.find(c=>c.id==='BT01/0057'); // 無条件の通常魔法（ボッジュパリン）
 gs.players.self.hand=[mk(spell.id)]; gs.players.self.gauge=9; gs.players.opponent.hand=[mk('BT01/0059')]; gs.players.opponent.gauge=5;
 await drive(ctx.useSpell('self',0),['エクスプロージョン','CANCEL']);
 assert.strictEqual(gs.players.opponent.gauge,3); assert(gs.players.opponent.drop.some(c=>c.id==='BT01/0059')); console.log('4 ok',spell.id);
 // 5 0015 bounce attacker
 gs=reset(); const atk=mk('BT01/0002'); gs.players.self.field.left=atk; gs.players.opponent.hand=[mk('BT01/0015')];
 await drive(ctx.attackMonster('self','left','player'),['水流ビリオス','スコーピオンドリル','CANCEL']);
 assert.strictEqual(gs.players.self.field.left,null); assert(gs.players.self.hand.includes(atk)); assert.strictEqual(gs.players.opponent.life,10); console.log('5 ok');
 // 6 0058 redirect + counterattack
 gs=reset(); const atk2=mk('BT01/0001'); gs.players.self.field.left=atk2; // size3 power7000
 const handMon=cards.find(c=>c.type==='モンスター'&&c.size===1&&c.cost.gauge===0);
 gs.players.opponent.hand=[mk('BT01/0058'),mk(handMon.id)]; gs.players.opponent.gauge=5;
 await drive(ctx.attackMonster('self','left','player'),['反逆の合図',handMon.name,'センター','CANCEL','CANCEL']);
 assert.strictEqual(gs.players.opponent.life,10);
 assert.strictEqual(gs.players.self.field.left,null,'counterattack should destroy attacker'); console.log('6 ok',handMon.id);
 // 7 0028 field sacrifice
 gs=reset(); gs.players.self.field.left=mk('BT01/0002'); gs.players.opponent.field.right=mk('BT01/0028');
 await drive(ctx.attackMonster('self','left','player'),['守護神河野']);
 assert.strictEqual(gs.players.opponent.life,10); assert.strictEqual(gs.players.opponent.field.right,null); console.log('7 ok');
 // 8 0033 main: drop 6x72柱, call up to 3 size1
 gs=reset(); gs.phaseIndex=1;
 const pillar=cards.filter(c=>c.type==='モンスター'&&c.size===1&&(c.race||[]).includes('72柱'));
 assert(pillar.length>0,'no size1 72柱');
 gs.players.self.drop=Array.from({length:6},()=>mk(pillar[0].id));
 gs.players.self.hand=[mk('BT01/0033')]; gs.players.self.gauge=5; gs.players.self.life=10;
 await drive(ctx.useSpell('self',0),['CANCEL',pillar[0].name,pillar[0].name,'CANCEL']);
 const called=['left','center','right'].filter(s=>gs.players.self.field[s]).length;
 assert.strictEqual(called,2); assert.strictEqual(gs.players.self.drop.length,0); assert.strictEqual(gs.players.self.life,9); console.log('8 ok',pillar[0].id);
 // 9 0040 weapon destroy
 gs=reset(); const weapon=cards.find(c=>c.type==='アイテム'&&(c.race||[]).includes('武器'));
 gs.players.self.item=mk(weapon.id); gs.players.opponent.hand=[mk('BT01/0040')];
 await drive(ctx.attackMonster('self','item','player'),['ウェポンブレイカー','CANCEL']);
 assert.strictEqual(gs.players.self.item,null); assert.strictEqual(gs.players.opponent.life,10); console.log('9 ok',weapon.id);
 // 10 counter to counter: defender 0024, attacker 0059 negates it -> attack hits
 gs=reset(); gs.players.self.field.left=mk('BT01/0002'); gs.players.self.hand=[mk('BT01/0059')]; gs.players.self.gauge=5;
 gs.players.opponent.hand=[mk('BT01/0024')];
 await drive(ctx.attackMonster('self','left','player'),['メテオボルケーノ','エクスプロージョン','CANCEL','CANCEL']); assert.strictEqual(ctx.currentViewOwner(),'self');
 assert(gs.players.opponent.life<10); console.log('10 ok');
 // 11 call with no counter cards anywhere: handoff + pass-only dialog still shown
 gs=reset(); gs.phaseIndex=1; const mon11=mk('BT01/0002'); gs.players.self.hand=[mon11]; gs.players.opponent.hand=[mk('BT01/0003')];
 await drive(ctx.callMonster('self',0,'center'),['CANCEL']);
 assert.strictEqual(gs.players.self.field.center,mon11,'call resolves after pass');
 assert.strictEqual(handoffLog.length,2,'handoff to opponent and back');
 assert(handoffLog[0].includes('後攻プレイヤー') && handoffLog[0].includes('端末を受け取って'));
 assert.strictEqual(ctx.currentViewOwner(),'self');
 console.log('11 ok');
 console.log('ALL PASS');
})().catch(e=>{console.error(e);process.exit(1)});
