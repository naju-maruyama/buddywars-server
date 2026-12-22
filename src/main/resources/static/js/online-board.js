/* 表示はローカル対戦と共通の battle.css。手札と手番はサーバーから届いた本人用の盤面を使う。 */
window.BuddyOpening = function(cards) {
  "use strict";
  const $=id=>document.getElementById(id);
  const text=(id,value)=>{ $(id).textContent=value; };
  const el=(tag,cls,value)=>{
    const item=document.createElement(tag);
    item.className=cls;
    if(value!=null)item.textContent=value;
    return item;
  };
  const order=first=>first?"先攻":"後攻";
  const phases=[...$("phaseTrack").children];
  const guides={
    START:"スタートフェイズ｜後攻1ターン目以降は手札からチャージ＆ドローできます",
    MAIN:"メインフェイズ｜コール・装備・魔法の使用・起動ができます",
    ATTACK:"アタックフェイズ｜光っているカードで攻撃できます",
    FINAL:"ファイナルフェイズ｜手札から必殺技を使用できます",
    END:"エンドフェイズ｜終了時の効果を処理しています"
  };
  const abilities={soulguard:"ソウルガード",penetrate:"貫通",doubleattack:"2回攻撃",counterattack:"反撃",
    counter:"対抗",set:"設置",move:"移動"};
  const defaults=["preview-img-box","detail-name","detail-stats","detail-power","detail-text"]
    .map(id=>[id,$(id).textContent]);
  let current=null, connected=false, pending=false, selected=null, preview=null;
  let handKey="", viewKey="", chatKey="", lastPhase="", catalogSize=-1, cutinTimer, messageTimer;
  function cardOf(p){
    let base=cards.get(p.id) || {name:p.id};
    if(current)for(const f of [current.board.self,current.board.opponent]){
      const monster=Object.values(f.monsters).find(m=>m.card===p);
      if(monster && (monster.powerBonus || monster.defenseBonus || monster.retaliation))
        return {...base,power:(base.power==="∞"?999999:base.power)+monster.powerBonus,
          defense:base.defense+monster.defenseBonus,boosted:true,
          attribute:[...new Set([...(base.attribute||[]),...(monster.retaliation?["counterattack"]:[])])]};
      if(f.item===p && f.itemMod?.power)base={...base,power:base.power+f.itemMod.power,boosted:true};
      if(f.item===p && f.finish?.type==="ITEM_ATTACK")return {...base,power:base.power+f.finish.power,
        critical:base.critical+f.finish.critical,attribute:[...new Set([...(base.attribute||[]),"penetrate"])],boosted:true};
    }
    return base;
  }
  const label=p=>cardOf(p).name+(p.secret?"（シークレット）":"");
  function art(box,p,cls) {
    const data=BuddyCardArt.resolve(cards,p.id+(p.secret?"#sec":""));
    const missing=()=>{
      box.classList.add("image-unavailable");
      if(cls==="card-preview-image") {
        const fallback=el("div","card-data-preview");
        fallback.append(el("strong","",label(p)),el("span","",p.id));
        box.append(fallback);
      }
    };
    box.classList.remove("image-unavailable");
    if(!data){missing();return;}
    const img=el("img",cls);
    img.alt=cls==="card-preview-image"?label(p):"";
    img.draggable=false;
    img.onerror=()=>{ if(img.parentNode===box){img.remove();missing();} };
    img.src=data.image;
    box.prepend(img);
  }
  function clearSelection() {
    combat.reset();
    $("self-hand").querySelector(".is-selected")?.classList.remove("is-selected");
    $("card-action-popover").hidden=true;
    buddyIntent=false;
    selected=null;
    aiming=false;
    $("callPrompt").hidden=true;
    dragging=null;
    markTargets(null);
    if($("costChoice").open)$("costChoice").close();
    if(current)controls();
  }
  function resetPreview() {
    clearSelection();
    preview=null;
    $("inspect-btn").disabled=true;
    for(const [id,value] of defaults)text(id,value);
    $("inspect-card").close();
    for(const id of ["inspect-art","inspect-name","inspect-meta","inspect-numbers","inspect-effect"])text(id,"");
  }
  function showCard(p,spell=null) {
    preview=p;
    const c=cardOf(p);
    $("inspect-btn").disabled=false;
    $("preview-img-box").replaceChildren();
    art($("preview-img-box"),p,"card-preview-image");
    text("detail-name",label(p));
    text("detail-stats",[c.world,c.type,c.size==null?"":"サイズ "+c.size].filter(Boolean).join(" ／ "));
    text("detail-power",[["power","攻"],["defense","防"],["critical","打"]].filter(([k])=>c[k]!=null)
      .map(([k,name])=>name+" "+c[k]).join("　"));
    const action=c.type==="モンスター"?"コール":c.type==="アイテム"?"装備":"使用";
    const attrs=(c.attribute||[]).map(key=>abilities[key]||key);
    const gauge=c.cost?.gauge??0;
    const paid=spell && spell.gauge<gauge ? gauge+" → "+spell.gauge+"（軽減後）" : gauge;
    text("detail-text",[
      action+"コスト　ゲージ"+paid+" / ライフ"+(c.cost?.life??0)+(c.cost?.discard?" / 手札"+c.cost.discard+"枚":""),
      "種族/属性："+(c.race?.join("、")||"なし"),
      "能力："+(attrs.join("、")||"なし"),
      c.effect || "効果テキストはありません。"
    ].join("\n"));
    $("detail-name").parentElement.scrollTop=0;
  }
  $("inspect-btn").onclick=()=>{
    if(!preview)return;
    $("inspect-art").replaceChildren();
    art($("inspect-art"),preview,"card-preview-image");
    text("inspect-meta",preview.id+"　"+$("detail-stats").textContent);
    text("inspect-name",label(preview));
    text("inspect-numbers",$("detail-power").textContent);
    $("inspect-numbers").hidden=!$("detail-power").textContent;
    text("inspect-effect",$("detail-text").textContent);
    $("inspect-card").showModal();
    $("inspect-card").scrollTop=0;
  };
  $("inspect-close").onclick=()=>$("inspect-card").close();

  const slotNames={left:"レフト",center:"センター",right:"ライト",item:"装備カード",buddy:"バディ"};
  const actions={QUICK:"使用",CALL:"コール",CALL_BUDDY:"バディコール",EQUIP:"装備",CAST:"使用",SET:"設置",FINISH:"必殺技を使用"};
  const planFor=index=>current?.board.plays?.[index] ?? current?.board.spells?.[index] ?? current?.board.specials?.[index];
  const anchorFor=index=>$("self-hand").children[index];
  const sourceFor=index=>current.board.hand[index];
  let buddyIntent=false;
  const canBuddy=index=>planFor(index)?.op==="CALL" && !current.board.self.buddyUsed &&
    current.board.hand[index]?.id===current.board.self.buddy.id;
  let aiming=false,dragging=null;
  function markTargets(plan) {
    for(const slot of ["left","center","right","item"]){
      const btn=$("self-"+slot);
      const legal=!!plan?.targets.some(t=>t.slot===slot);
      btn.classList.toggle("call-target",legal);
      btn.classList.remove("drag-target");
      btn.tabIndex=legal || btn.classList.contains("has-board-card")?0:-1;
    }
  }
  function positionActions() {
    const pop=$("card-action-popover");
    if(pop.hidden)return;
    const anchor=anchorFor(selected);
    if(!anchor){clearSelection();return;}
    const r=anchor.getBoundingClientRect(), row=$("self-hand").getBoundingClientRect();
    const x=r.left+r.width/2, pad=pop.offsetWidth/2+10;
    if((selected>=0 && (x<row.left || x>row.right)) || r.bottom<0 || r.top>innerHeight){clearSelection();return;}
    pop.style.left=Math.max(pad,Math.min(innerWidth-pad,x))+"px";
    pop.style.top=Math.max(pop.offsetHeight+10,r.top-12)+"px";
  }
  window.addEventListener("resize",positionActions);
  window.addEventListener("scroll",positionActions,true);
  function selectCard(index) {
    const same=selected===index;
    clearSelection();
    showCard(sourceFor(index),current.board.spells?.[index] ?? current.board.specials?.[index]);
    if(same || !playable())return;
    const charge=index>=0 && current.board.phase==="START";
    const plan=planFor(index);
    if(!charge && !plan){
      if(index>=0 && current.board.phase==="MAIN" && current.board.self.revealing<0)
        BuddyLobby.toast(cardOf(sourceFor(index)).type==="必殺技"?"必殺技はファイナルフェイズで使えます。":"このカードはまだオンラインで使用できません。");
      return;
    }
    selected=index;
    anchorFor(index).classList.add("is-selected");
    $("chargeDraw").hidden=!charge;
    $("placeCard").hidden=!plan || !!plan.reason;
    $("buddyCall").hidden=!canBuddy(index) || !!plan.reason;
    $("placeReason").hidden=!plan?.reason;
    text("placeReason",plan?.reason||"");
    text("placeCard",plan?actions[plan.op]:"");
    $("spellCost").hidden=!["CAST","SET","FINISH","QUICK"].includes(plan?.op) || !!plan.reason;
    if(!$("spellCost").hidden){
      const base=cardOf(sourceFor(index)).cost?.gauge||0;
      text("spellCost","ゲージ "+plan.gauge+(base>plan.gauge?"（軽減後）":"")+
        (plan.life?" ／ ライフ "+plan.life:"")+(plan.discard?" ／ 手札 "+plan.discard+"枚":""));
    }
    $("card-action-popover").hidden=false;
    controls();
    positionActions();
  }
  $("placeCard").onclick=()=>beginPlay(false);
  $("buddyCall").onclick=()=>beginPlay(true);
  function beginPlay(buddy){
    const plan=planFor(selected);
    if(!playable() || !plan || plan.reason)return;
    $("card-action-popover").hidden=true;
    if(["SET","FINISH","QUICK"].includes(plan.op)){
      const handIndex=selected;
      clearSelection();
      return move(plan.op,{handIndex});
    }
    if(plan.op==="CAST")return cast(selected,plan);
    if(plan.op==="EQUIP")return place(selected,"item");
    buddyIntent=buddy;
    aiming=true;
    markTargets(plan);
    controls();
    text("callPrompt","「"+label(sourceFor(selected))+"」の"+(buddy?"バディ":"")+"コール先を選んでください");
    $("callPrompt").hidden=false;
  };

  // 選択中はローカル表示のみ。確定時に一度だけ、選び始めた盤面の版番号で送る。
  function choose(title,message,options,cancelLabel="やめる") {
    const dialog=$("costChoice");
    text("costTitle",title);
    text("cancelCost",cancelLabel);
    text("counter-dialog-message",message);
    return new Promise(resolve=>{
      let value=null;
      $("costOptions").replaceChildren(...options.map(o=>{
        const btn=el("button","counter-option-btn",o.label);
        if(o.detail)btn.append(el("span","counter-option-detail",o.detail));
        btn.onclick=()=>{value=o.value;dialog.close();};
        return btn;
      }));
      $("cancelCost").onclick=()=>dialog.close();
      dialog.addEventListener("close",()=>resolve(value),{once:true});
      dialog.showModal();
      $("costOptions").scrollTop=0;
    });
  }
  async function cast(index,plan) {
    const {sync,board}=current, title=label(board.hand[index]);
    const valid=()=>playable() && current.sync.id===sync.id && current.sync.revision===sync.revision;
    clearSelection();
    let targetIndex=-1;
    const discard=[],recover=[];
    if(plan.targets.length){
      targetIndex=await choose(title,"破壊する対象を選んでください。",plan.targets.map(({own,slot},value)=>{
        const field=own?board.self:board.opponent;
        const p=slot==="item"?field.item:field.monsters[slot].card, c=cardOf(p);
        return {value,label:(own?"自分":"相手")+"の"+slotNames[slot]+"「"+label(p)+"」",
          detail:slot==="item"?"アイテム":"サイズ "+c.size+" ／ 攻 "+c.power+" ／ 防 "+c.defense};
      }));
      if(targetIndex===null || !valid())return;
    }
    while(discard.length<plan.discard){
      const picked=await choose(title+"の使用コスト","捨てる手札を選んでください（残り"+(plan.discard-discard.length)+"枚）。",
        board.hand.flatMap((p,i)=>i===index || discard.includes(i)?[]:[{value:i,label:label(p),detail:"手札 "+(i+1)+" ／ "+cardOf(p).type}]));
      if(picked===null || !valid())return;
      discard.push(picked);
    }
    while(recover.length<plan.limit){
      const options=plan.recoverable.filter(i=>!recover.includes(i)).map(i=>{
        const p=board.self.drop[i];
        return {value:i,label:label(p),detail:"ドロップ "+(i+1)+" ／ "+cardOf(p).type};
      });
      options.push({value:-1,label:recover.length?"ここまでにする":"加えない",detail:recover.length+"枚で使用を確定"});
      const picked=await choose(title,"ドロップから手札に加えるカードを選んでください（"+recover.length+" / "+plan.limit+"枚）。",options);
      if(picked===null || !valid())return;
      if(picked===-1)break;
      recover.push(picked);
    }
    if(valid())move("CAST",{rev:sync.revision,handIndex:index,targetIndex,discard,recover});
  }
  async function place(index,slot,drag=false) {
    const plan=planFor(index);
    if(!playable() || !plan || plan.reason || $("costChoice").open)return;
    const choices=plan.targets.filter(t=>t.slot===slot);
    if(!choices.length){BuddyLobby.toast("この枠には配置できません。光っている枠を選んでください。");return;}
    const {sync,board}=current, field=board.self;
    const p=sourceFor(index), cost=cardOf(p).cost||{};
    const valid=()=>playable() && sync.id===current.sync.id && sync.revision===current.sync.revision;
    const existing=field.monsters[slot];
    let op=buddyIntent && canBuddy(index)?"CALL_BUDDY":plan.op;
    clearSelection();
    if(drag && canBuddy(index)){
      op=await choose(label(p),"コール方法を選んでください。",[
        {label:"バディコール",detail:"成立時にバディギフトでライフ＋1（対戦中1回）",value:"CALL_BUDDY"},
        {label:"通常コール",value:"CALL"}]);
      if(!op || !valid())return;
    }
    if(existing){
      const ok=await choose("入れ替えの確認",slotNames[slot]+"の「"+label(existing.card)+"」をドロップに置いて「"+label(p)+"」をコールしますか？",
        [{label:"入れ替えてコール",detail:"ゲージ "+(cost.gauge||0)+" ／ ライフ "+(cost.life||0),value:true}]);
      if(!ok || !valid())return;
    }
    let target=choices[0], soulIndex=-1;
    if(target.release.length){
      target=await choose(label(p)+"のコールコスト",cost.destroyOwnSize?"破壊するモンスターを選んでください。":"ドロップに置くモンスターを選んでください。",
        choices.map(t=>({label:t.release.map(k=>slotNames[k]+"「"+label(field.monsters[k].card)+"」").join(" ＋ "),value:t})));
      if(!target || !valid())return;
    }
    if(plan.soulChoices.length){
      soulIndex=await choose(label(p),"ドロップからソウルに入れるカードを選んでください。",
        plan.soulChoices.map(i=>({label:label(field.drop[i]),detail:cardOf(field.drop[i]).type,value:i})));
      if(soulIndex===null || !valid())return;
    }
    const discard=[];
    while(discard.length<plan.discard){
      const picked=await choose(label(p)+"の装備コスト","捨てる手札を選んでください（残り"+(plan.discard-discard.length)+"枚）。",
        board.hand.flatMap((c,i)=>i===index || discard.includes(i)?[]:[{label:label(c),detail:"手札 "+(i+1)+" ／ "+cardOf(c).type,value:i}]));
      if(picked===null || !valid())return;
      discard.push(picked);
    }
    if(valid())move(op,{rev:sync.revision,handIndex:index,targetIndex:plan.targets.indexOf(target),replace:!!existing,soulIndex,discard});
  }
  function handButton(p,index) {
    const c=cardOf(p);
    const btn=el("button","card-slot-mini face-up");
    btn.title=label(p);
    btn.setAttribute("aria-label",label(p));
    art(btn,p,"hand-card-image");
    btn.append(el("span","hand-card-type",c.type),el("span","hand-card-name",c.name+(p.secret?" ★":"")));
    btn.onclick=()=>selectCard(index);
    btn.ontransitionend=positionActions;
    btn.ondragstart=e=>{
      const plan=planFor(index);
      if(!playable() || !plan?.targets?.length || plan.op==="CAST" || plan.reason){e.preventDefault();return;}
      clearSelection();
      dragging=index;
      e.dataTransfer.setData("application/x-buddy-hand","move");
      e.dataTransfer.effectAllowed="move";
      markTargets(plan);
    };
    btn.ondragend=()=>{dragging=null;markTargets(null);};
    return btn;
  }
  function renderSlot(side,key,p,soulCount=0) {
    const btn=$(side+"-"+key), own=side==="self", title=slotNames[key];
    btn.classList.toggle("has-board-card",!!p);
    btn.title=(own?"自分":"相手")+"の"+title+(p?"　"+label(p):"");
    btn.setAttribute("aria-label",btn.title);
    const active=own && p && current.board.activeSlots.includes(key);
    btn.classList.toggle("available-effect",!!active);
    btn.tabIndex=p?0:-1;
    btn.onclick=()=>{
      if(combat.select(own,key))return;
      if(own && aiming && key!=="buddy" && key!=="item")return place(selected,key);
      clearSelection();
      if(p)showCard(p);
      if(active && playable())move("ACTIVATE",{target:key});
    };
    if(own && key!=="buddy"){
      const accepts=()=>dragging!==null && playable() && planFor(dragging)?.targets?.some(t=>t.slot===key);
      btn.ondragover=e=>{if(accepts()){e.preventDefault();btn.classList.add("drag-target");}};
      btn.ondragleave=()=>btn.classList.remove("drag-target");
      btn.ondrop=e=>{
        e.preventDefault();
        if(!accepts())return;
        const index=dragging;
        dragging=null;
        markTargets(null);
        place(index,key,true);
      };
    }
    if(!p){btn.textContent=title;return;}
    const view=el("span","board-card-view"),footer=el("span","board-card-footer");
    const badges=el("span","board-card-top-badges"),c=cardOf(p);
    const rested=current.board.combat?.[own?"rested":"opponentRested"]?.includes(key);
    if(rested){
      view.classList.add("is-rested");
      btn.title+=" ／ レスト";
    }
    art(view,p,"board-card-image");
    badges.append(el("span","board-card-type",c.type));
    if(active){
      badges.append(el("span","effect-tag","起動"));
      btn.title+=" ／ クリックで起動";
    }
    if(key==="buddy"){
      const used=current.board[own?"self":"opponent"].buddyUsed;
      btn.title+=used?" ／ バディギフト使用済み":" ／ 手札からバディコールできます";
      if(used)badges.append(el("span","board-card-rest","ギフト済"));
    }
    if(p.secret)badges.append(el("span","board-card-secret","SEC"));
    if(soulCount){
      const count=el("span","soul-count","魂 "+soulCount);
      btn.title+=" ／ ソウル "+soulCount+"枚";
      btn.setAttribute("aria-label",btn.title);
      badges.append(count);
    }
    if(current.board[own?"self":"opponent"].cannotAttack?.includes(key)){
      badges.append(el("span","board-card-rest","攻撃不可"));
      btn.title+=" ／ このターン攻撃不可";
    }
    if(rested)badges.append(el("span","board-card-rest","レスト"));
    btn.setAttribute("aria-label",btn.title);
    footer.append(el("span","board-card-name",c.name));
    if(key!=="buddy" && (key!=="item" || c.boosted))footer.append(el("span","board-card-mini-stats"+(c.boosted?" boosted":""),
      "攻"+c.power+(key==="item"?"":" / 防"+c.defense)+" / 打"+c.critical));
    view.append(badges,footer);
    btn.replaceChildren(view);
  }
  function openDrop(own,drop) {
    clearSelection();
    text("dropTitle",(own?"自分":"相手")+"のドロップ　"+drop.length+"枚");
    $("dropList").replaceChildren(...drop.slice().reverse().map(p=>{
      const btn=el("button","drop-card");
      art(btn,p,"drop-card-image");
      btn.append(el("span","drop-card-name",label(p)));
      btn.onclick=()=>{showCard(p);$("inspect-btn").click();};
      return btn;
    }));
    $("dropViewer").showModal();
  }
  $("closeDrop").onclick=()=>$("dropViewer").close();
  function field(side,info,name) {
    const own=side==="self";
    const owner=$(side+"-player-info").querySelector(".field-owner-label");
    owner.textContent=(own?"自分":"相手")+"フィールド　"+name;
    owner.title=name;
    text(side+"-life",info.life);
    text(side+"-gauge",info.gauge);
    const count=Math.max(4,Math.min(8,info.gauge));
    $(side+"-gauge-bar").replaceChildren(...Array.from({length:count},(_,i)=>
      el("div","gauge-cell"+(i<info.gauge?" available":""))));
    $(side+"-deck").replaceChildren("デッキ",document.createElement("br"),info.deckCount+"枚");
    $(side+"-deck").classList.toggle("is-empty",!info.deckCount);
    $(side+"-flag").dataset.world=info.world;
    $(side+"-flag").replaceChildren("フラッグ",document.createElement("br"),info.world);
    text(own?"total-size":"opp-size",info.size);
    for(const key of ["left","center","right"]){
      const unit=info.monsters[key];
      renderSlot(side,key,unit?.card,unit?.soulCount);
    }
    renderSlot(side,"buddy",info.buddy);
    renderSlot(side,"item",info.item);
    special.render(side,info);
    const drop=$(side+"-drop");
    drop.replaceChildren("ドロップ",document.createElement("br"),info.drop.length+"枚");
    drop.disabled=!info.drop.length;
    drop.classList.toggle("can-view",!!info.drop.length);
    drop.onclick=()=>openDrop(own,info.drop);
  }

  function togglePanel(trigger,id,open) {
    $(id).hidden=!open;
    $(trigger).setAttribute("aria-expanded",String(open));
  }
  function logPanel(open) {
    togglePanel("openLog","turnLog",open);
    if(open){
      $("logDot").hidden=true;
      $("moves").scrollTop=$("moves").scrollHeight;
    }
  }
  const phasePanel=open=>togglePanel("phase-badge-btn","phase-popover",open);
  $("openLog").onclick=()=>logPanel($("turnLog").hidden);
  $("closeLog").onclick=()=>logPanel(false);
  $("phase-badge-btn").onclick=()=>phasePanel($("phase-popover").hidden);
  $("phase-cutin").onclick=()=>{$("phase-cutin").hidden=true;};
  document.addEventListener("click",e=>{
    if(!current)return;
    if(selected!==null && e.target.closest("#center-board") &&
       !e.target.closest("button,#turnLog"))clearSelection();
    if(!e.target.closest(".status-badges-bar"))phasePanel(false);
    if(!e.target.closest("#openLog,#turnLog"))logPanel(false);
  });
  document.addEventListener("keydown",e=>{
    if(current && !$("onlineDecision").open && e.key==="Escape" && !$("inspect-card").open && !$("gameChat").open && !$("costChoice").open && !$("dropViewer").open){
      phasePanel(false);logPanel(false);clearSelection();
    }
  });
  function expand(on) {
    clearSelection();
    $("center-board").classList.toggle("hand-expanded",on);
    text("toggle-hand-view",on?"手札を戻す":"手札拡大");
    $("toggle-hand-view").setAttribute("aria-pressed",String(on));
  }
  $("toggle-hand-view").onclick=()=>expand(!$("center-board").classList.contains("hand-expanded"));

  function switchScreen(visible) {
    $("lobbyCss").media=visible?"not all":"all";
    $("battleCss").media=$("openingCss").media=visible?"all":"not all";
    $("battle").hidden=!visible;
    $("lobbyPage").hidden=visible;
    window.scrollTo(0,0);
  }
  let detached=false;
  const special=BuddySpecial({$,el,room:()=>current,playable,choose,move,showCard,clearSelection,cardOf,label,slotNames});
  const combat=BuddyCombat({$,text,el,room:()=>current,playable,showCard,cardOf,label,slotNames,choose,move,controls});
  const result=$("game-over-screen");
  $("result-review").onclick=()=>result.close();
  $("show-result").onclick=()=>result.showModal();
  async function homeAfterGame(){
    if(!detached && connected && !(await BuddyLobby.send("LEAVE")))return;
    location.assign("./home.html");
  }
  $("result-home-btn").onclick=homeAfterGame;
  let voting=false;
  function renderResult(){
    const info=current?.result;
    if(!info)return;
    const saved=$("resultSave"),btn=$("rematch");
    saved.dataset.state=info.save;
    saved.textContent=({SAVED:"戦績を保存しました",SAVING:"戦績を保存中…",RETRY:"戦績の保存を再試行中です",FAILED:"戦績を保存できませんでした"})[info.save] || "";
    const locked=detached || info.otherLeft || !connected || info.offline;
    btn.hidden=detached || info.otherLeft;
    btn.disabled=voting || locked;
    text("rematch",info.requested?"再戦希望を取り消す":info.otherRequested?"再戦を受ける":"再戦を希望");
    text("rematchHint",detached?"ルームが終了しました":info.otherLeft?"相手が退出しました":
      !connected?"サーバーに再接続中…":info.offline?"相手の再接続を待っています":
      info.requested?"相手の返答を待っています":info.otherRequested?"相手が再戦を希望しています。同じデッキで再戦します。":
      "両者が希望すると、同じデッキで先攻・後攻を再抽選します。");
  }
  $("rematch").onclick=async()=>{
    if(voting || !current?.result || detached || !connected)return;
    voting=true;
    renderResult();
    try {await BuddyLobby.send(current.result.requested?"CANCEL_REMATCH":"REMATCH");}
    finally {voting=false;renderResult();}
  };
  function showResult(b) {
    for(const id of ["inspect-card","costChoice","dropViewer","gameChat"])$(id).close();
    const won=b.winner===current.sync.seat;
    text("game-over-title",won?"あなたの勝利":"あなたの敗北");
    result.querySelector(".game-over-panel").classList.toggle("loss",!won);
    const loser=won?"相手":"あなた";
    const reasons={
      DISCONNECT:loser+"が120秒以内に再接続できませんでした。",
      SURRENDER:loser+"が投了しました。",CHESS:"「王手！！」による特殊勝利",
      LIFE:loser+"のライフが0になりました。",DECK:loser+"の山札が0枚になりました。"
    };
    text("game-over-result",reasons[current.result?.reason] || b.log.at(-1));
    text("resultRound",order(b.active===b.first)+" "+b.turn+"ターン目");
    const first=b.first===current.sync.seat;
    const row=(field,name,goesFirst)=>{
      const col=el("div","final-side");
      col.append(el("small","",order(goesFirst)+" ・ "+field.world),
        el("strong","",name),el("span","","ライフ "+field.life));
      return col;
    };
    $("resultPlayers").replaceChildren(row(b.self,"自分",first),row(b.opponent,current.other.name,!first));
    if(!result.open)result.showModal();
  }
  function hide(force=false) {
    if(!current)return;
    // 相手が先にホームへ戻っても、すでに受信した結果と最終盤面はこのタブで確認できる。
    if(!force && current.board.winner){
      detached=true;
      renderResult();
      $("openChat").disabled=$("quitGame").disabled=true;
      $("gameChat").close();
      $("reopen").hidden=true;
      return;
    }
    result.close();
    stopDecision();
    clearTimeout(outcomeTimer);$("duelOutcome").hidden=true;
    combat.hide();
    clearTimeout(cutinTimer);clearTimeout(messageTimer);
    $("phase-cutin").hidden=$("lastMessage").hidden=$("chatDot").hidden=true;
    $("gameChat").close();
    $("dropViewer").close();
    $("room").append($("chat"));
    logPanel(false);phasePanel(false);resetPreview();expand(false);
    for(const id of ["self-hand","opponent-hand","moves","lastMessage","lastMove","matchInfo"])text(id,"");
    $("dropList").replaceChildren();
    for(const side of ["self","opp"])for(const key of [...Object.keys(slotNames),"drop"]){
      const id=side+"-"+key;
      $(id).onclick=null;$(id).title="";$(id).removeAttribute("aria-label");$(id).replaceChildren();
    }
    current=null;handKey=viewKey=chatKey=lastPhase="";catalogSize=-1;
    switchScreen(false);
  }
  // 自分のターン外にも届く。選択肢と残り時間の正本はサーバー側にある。
  const dialog=$("onlineDecision");
  let decisionKey="", deadline=0, interval, answering="";
  function stopDecision(){
    clearInterval(interval);
    decisionKey=answering="";
    if(dialog.open)dialog.close();
  }
  function updateClock(){
    const d=current?.board.decision;
    if(!d || !connected || current.sync.phase==="PAUSED")return;
    const left=Math.max(0,Math.ceil((deadline-performance.now())/1000));
    const status=left?"残り "+left+" 秒":"判定中…";
    if(d.mine || d.duel){
      text("decisionClock",status);
      $("decisionClock").classList.toggle("urgent",left<=5);
    }else text("matchInfo","相手が選択中　／　"+status);
  }
  async function answer(option,key){
    if(!key || key!==decisionKey || answering || !dialog.open || !current?.board.decision?.mine)return;
    answering=key;
    for(const btn of dialog.querySelectorAll("button"))btn.disabled=true;
    try{await BuddyLobby.send("ANSWER",{option});}
    finally{
      if(answering===key){
        answering="";
        for(const btn of dialog.querySelectorAll("button"))btn.disabled=false;
      }
    }
  }
  dialog.oncancel=e=>{e.preventDefault();if(!current?.board.decision?.duel)answer(-1,decisionKey);};
  function showDeclared(list){
    const box=$("declaredCards");
    box.hidden=!list.length;
    box.replaceChildren(...list.map(p=>{
      const c=cardOf(p), row=el("article","declaration");
      const artBox=el("div","declaration-art");
      art(artBox,p,"declared-image");
      const info=el("div","declaration-info");
      const stats=[["size","サイズ"],["power","攻"],["defense","防"],["critical","打"]]
        .filter(([k])=>c[k]!=null).map(([k,n])=>n+c[k]);
      info.append(el("strong","",label(p)),el("small","",[c.type,...stats].join("　")));
      const tags=[...(c.race||[]),...(c.attribute||[]).map(k=>abilities[k]||k)];
      if(tags.length)info.append(el("small","",tags.join(" ／ ")));
      row.append(artBox,info,el("div","declared-effect",c.effect||"効果なし"));
      return row;
    }));
    box.scrollTop=0;
  }
  let outcomeTimer;
  function showDuelResult(result){
    clearTimeout(outcomeTimer);
    text("duelOutcome","じゃんけん　"+result.outcome+"　｜　自分 "+result.mine+"　対　相手 "+result.theirs);
    $("duelOutcome").hidden=false;
    outcomeTimer=setTimeout(()=>{$("duelOutcome").hidden=true;},3600);
  }
  function syncDecision(){
    const {sync,board}=current,d=board.decision;
    if(!connected || sync.phase==="PAUSED" || board.winner || !d)return stopDecision();
    const key=sync.id+"/"+sync.revision+"/"+d.mine;
    deadline=performance.now()+d.remainingMs;
    updateClock();
    if(key===decisionKey)return;
    stopDecision();
    decisionKey=key;
    interval=setInterval(updateClock,200);
    if(!d.mine && !d.duel)return;
    for(const id of ["inspect-card","dropViewer","gameChat","costChoice"])if($(id).open)$(id).close();
    dialog.classList.toggle("duel",d.duel);
    dialog.classList.toggle("side-choice",!d.duel);
    text("decisionTitle",d.duel?"じゃんけん　／　"+d.title:d.title);
    let lead="";
    if(d.duel){
      const r=board.duelResult;
      lead="第"+d.round+"戦　";
      if(d.round>1&&r)lead+="前回　"+r.outcome+"（自分 "+r.mine+" ／ 相手 "+r.theirs+"）\n";
      lead+=d.mine?"手を選んでください。":"選択済みです。相手を待っています。";
      lead+="\n";
    }
    text("decisionMessage",lead+d.message);
    showDeclared(d.declared||[]);
    $("decisionPass").hidden=d.duel;
    text("decisionPass",d.cancel);
    $("decisionPass").disabled=false;
    $("decisionPass").onclick=()=>answer(-1,key);
    $("decisionOptions").replaceChildren(...d.buttons.map((opt,i)=>{
      const btn=el("button","counter-option-btn",opt.label);
      if(d.duel){
        const icon=el("span","gesture",["✊","✌","✋"][i]);
        icon.setAttribute("aria-hidden","true");
        btn.prepend(icon);
      }
      if(opt.detail)btn.append(el("span","counter-option-detail",opt.detail));
      btn.onclick=()=>answer(i,key);
      return btn;
    }));
    $("decisionOptions").scrollTop=0;
    dialog.showModal();
  }
  function playable() {
    return current && connected && !pending && !current.board.winner && !current.board.decision &&
      current.sync.phase!=="PAUSED" && !current.board.combat?.retaliation.length && current.board.active===current.sync.seat;
  }
  function controls() {
    if(!current)return;
    const b=current.board, step=phases.findIndex(t=>t.dataset.step===b.phase);
    const mine=current.sync.seat===b.active;
    const paused=!connected || current.sync.phase==="PAUSED";
    const waiting=!b.winner && !!b.combat?.retaliation.length;
    const show=mine && !paused && !b.winner && !waiting && !b.decision;
    const reveal=b.self.revealing>=0;
    const locked=reveal || b.self.finish;
    $("show-result").hidden=!b.winner;
    $("nextPhase").hidden=!show || !!b.self.finish || step>=3;
    $("skipEnd").hidden=!show || !!locked || step>=4;
    $("nextPhase").disabled=$("skipEnd").disabled=!playable();
    text("nextPhase",reveal?"ソウルを選択":step>=3?"ターン終了":phases[step+1].textContent+"へ");
    $("chargeDraw").disabled=!playable() || !b.canCharge || selected===null || selected<0;
    $("chargeDraw").title=b.canCharge?"ゲージに置いて1枚ドロー":b.charged?"このターンは使用済みです":"先攻1ターン目はチャージできません";
    text("turnLabel",b.winner?(b.winner===current.sync.seat?"あなたの勝利":"あなたの敗北"):
      paused?"一時停止中":waiting?(mine?"相手の反撃待ち":"反撃対象を選択"):mine?"あなたのターン":"相手のターン");
    $("turnLabel").classList.toggle("wait",!mine);
    $("battle-context").hidden=!paused && !b.winner && !waiting && !b.decision;
    text("matchInfo",b.winner?b.log.at(-1):!connected?"接続を確認しています":paused?"相手の再接続待ち":waiting?"反撃対象を選択中":b.log.at(-1));
    $("buddyCall").disabled=$("placeCard").disabled=!playable();
    text("action-hint-inline",aiming?"コール先の枠（レフト・センター・ライト）を選んでください":
      show && b.phase==="MAIN"?"手札からコール　／　金枠のカードを選んで起動":
      show && b.canCharge?"手札を選んで「ゲージへ」でチャージ＆ドローできます":"");
    if(show && reveal)text("action-hint-inline","公開したソウルからコールするか選んでください");
    if(show && b.phase==="FINAL")text("action-hint-inline","手札から必殺技を選択できます");
    if(!paused && !b.winner && b.opponent.revealing>=0){
      $("battle-context").hidden=false;
      text("matchInfo","相手がソウルを選択中");
    }
    combat.render(show);
    if(b.decision && !paused && !b.winner) {
      text("turnLabel",b.decision.mine?"あなたの選択":"相手の選択待ち");
      if(b.decision.mine)text("matchInfo",b.decision.title);
      else updateClock();
    }
  }
  async function move(op,params={}) {
    if(op==="RETALIATE"){
      if(!connected || pending || !current || current.sync.phase==="PAUSED" ||
        current.board.active===current.sync.seat || !current.board.combat.retaliation.includes(params.target))return;
    } else if(!playable())return;
    pending=true;
    controls();
    try { await BuddyLobby.send(op,params); }
    finally { pending=false;controls(); }
  }
  $("nextPhase").onclick=()=>current.board.self.revealing>=0?special.resolve():move("NEXT_PHASE");
  $("skipEnd").onclick=()=>{
    if(playable())move("END_TURN");
  };
  $("chargeDraw").onclick=()=>{
    if(selected!==null && selected>=0 && current.board.canCharge)move("CHARGE_DRAW",{handIndex:selected});
  };
  function showPhase(b,announce) {
    const next=b.turn+"/"+b.active+"/"+b.phase;
    const changed=next!==lastPhase;
    lastPhase=next;
    for(const tab of phases){
      const on=tab.dataset.step===b.phase;
      tab.classList.toggle("current",on);
      if(on)tab.setAttribute("aria-current","step");
      else tab.removeAttribute("aria-current");
      if(on)text("phase-badge-label",tab.textContent);
    }
    text("round",b.winner?"対戦終了":order(b.active===b.first)+b.turn+"T");
    text("phase-guidance",guides[b.phase]);
    text("lastMove",b.log.at(-1));
    if(!changed)return;
    clearSelection();phasePanel(false);
    if(!announce || b.winner)return;
    text("phase-cutin-title",b.phase+" PHASE");
    text("phase-cutin-sub",guides[b.phase]);
    clearTimeout(cutinTimer);
    $("phase-cutin").hidden=false;
    cutinTimer=setTimeout(()=>{$("phase-cutin").hidden=true;},1500);
  }
  function chat(r,fresh) {
    const key=JSON.stringify(r.chat);
    if(chatKey===key)return;
    chatKey=key;
    const last=r.chat.at(-1);
    if($("gameChat").open) $("history").scrollTop=$("history").scrollHeight;
    else if(!fresh && last && last.seat!==r.sync.seat) {
      text("lastMessage",$("history").lastElementChild.textContent);
      $("lastMessage").hidden=$("chatDot").hidden=false;
      clearTimeout(messageTimer);
      messageTimer=setTimeout(()=>{$("lastMessage").hidden=true;},4200);
    }
  }
  function show(state,live,starting) {
    const r=state.room,s=r.sync,b=r.board;
    if(!b){hide();return;}
    const first=b.first===s.seat, fresh=current?.sync.id!==s.id;
    if(fresh){
      if(current?.board.winner)starting=true;
      hide(true);
      detached=false;
      $("gameChat").append($("chat"));
      switchScreen(true);
      text("roomTag","ROOM "+s.code);
      text("order","あなたは"+order(first));
      text("self-hand-label",order(first)+"の手札");
      text("opponent-hand-label",order(!first)+"手札");
    }
    const changed=!fresh && current.sync.revision!==s.revision;
    const previous=fresh?null:current.board.combat?.last;
    const finished=b.winner && (fresh || !current.board.winner);
    const drew=!fresh && b.self.deckCount<current.board.self.deckCount && b.phase==="START";
    if(changed){
      clearSelection();
      $("dropViewer").close();
    }
    const logChanged=fresh || (changed && s.phase!=="PAUSED" && current.sync.phase!=="PAUSED")
      || current.board.log.at(-1)!==b.log.at(-1);
    const placed=changed && logChanged && current.board.phase==="MAIN" && b.phase==="MAIN";
    const handGain=fresh?0:b.hand.length-current.board.hand.length;
    const returned=placed && Object.keys(b.self.monsters).length<Object.keys(current.board.self.monsters).length;
    const gained=handGain>0 ? handGain+(placed && !returned && b.active===s.seat?1:0) : 0;
    const finishedAttack=changed && !!current.board.self.finish && !b.self.finish;
    const usedFinisher=changed && current.board.phase==="FINAL" && b.phase==="FINAL" &&
      (b.self.handCount<current.board.self.handCount || b.opponent.handCount<current.board.opponent.handCount);
    if(!fresh && b.duelResult && !b.decision?.duel && b.duelResult.number!==current.board.duelResult?.number)
      showDuelResult(b.duelResult);
    current=r;
    connected=live;
    $("openChat").disabled=!live || !!b.winner;
    $("quitGame").disabled=!live;
    text("quitGame",b.winner?"退出":"投了");
    $("reopen").hidden=live;
    if(!live || s.phase==="PAUSED" || b.winner) {
      clearSelection();
      $("phase-cutin").hidden=true;
    }
    controls();
    chat(r,fresh);
    combat.sync(live && !b.winner,changed,previous);
    if(!live || s.phase==="PAUSED"){
      for(const id of ["gameChat","dropViewer","inspect-card"])$(id).close();
    }
    syncDecision();
    if(finishedAttack)resetPreview();
    if(finished)showResult(b);
    if(b.winner)renderResult();
    const key=JSON.stringify([b,state.me.name,r.other.name]);
    if(!fresh && viewKey===key && catalogSize===cards.size)return;
    viewKey=key;
    const catalogChanged=catalogSize!==cards.size;
    catalogSize=cards.size;
    showPhase(b,live && s.phase!=="PAUSED" && (!fresh || starting));
    if((placed || usedFinisher) && live && !b.winner && logChanged)
      BuddyLobby.toast(b.log.at(-1));
    if(logChanged){
      $("moves").replaceChildren(...b.log.map(msg=>el("div","",msg)));
      if($("turnLog").hidden)$("logDot").hidden=false;
      else $("moves").scrollTop=$("moves").scrollHeight;
    }
    field("self",b.self,state.me.name);
    field("opp",b.opponent,r.other.name);
    text("self-hand-count",b.hand.length);
    text("opponent-hand-count",b.opponent.handCount);
    $("opponent-hand").replaceChildren(...Array.from({length:b.opponent.handCount},()=>el("span","card-slot-mini")));
    const nextKey=JSON.stringify([b.self.deckCount,b.hand]);
    if(nextKey!==handKey || catalogChanged){
      handKey=nextKey;
      resetPreview();
      $("self-hand").replaceChildren(...b.hand.map(handButton));
      if((drew || gained) && b.hand.length){
        for(const btn of Array.from($("self-hand").children).slice(-(gained || 1)))btn.classList.add("justDrawn");
        $("self-hand").scrollLeft=$("self-hand").scrollWidth;
      }
    }
    Array.from($("self-hand").children).forEach((btn,i)=>{
      btn.draggable=!!b.plays?.[i]?.targets.length;
      btn.classList.toggle("buddy-ready",btn.draggable && canBuddy(i));
    });
  }
  $("openChat").onclick=()=>{
    $("lastMessage").hidden=$("chatDot").hidden=true;
    $("gameChat").showModal();
    $("history").scrollTop=$("history").scrollHeight;
  };
  $("closeChat").onclick=()=>$("gameChat").close();
  $("goHome").onclick=()=>{
    if(current.board.winner)return homeAfterGame();
    if(confirm("一時的にホームに戻りますか？ 切断から120秒以内に復帰しないと敗北になります。"))location.assign("./home.html");
  };
  $("quitGame").onclick=async()=>{
    if(!current || !connected)return;
    if(current.board.winner)return homeAfterGame();
    if(!confirm("投了するとあなたの敗北になります。投了しますか？"))return;
    $("quitGame").disabled=true;
    try { await BuddyLobby.send("SURRENDER"); }
    finally { $("quitGame").disabled=!connected || detached; }
  };
  $("reopen").onclick=()=>BuddyLobby.reconnect();
  return {show,hide};
};
