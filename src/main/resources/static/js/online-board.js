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
    MAIN:"メインフェイズ｜次はアタックフェイズです",
    ATTACK:"アタックフェイズ｜次はファイナルフェイズです",
    FINAL:"ファイナルフェイズ｜次はエンドフェイズです",
    END:"エンドフェイズ｜手番のプレイヤーが「ターンを交代」を押してください"
  };
  const abilities={soulguard:"ソウルガード",penetrate:"貫通",doubleattack:"2回攻撃",counterattack:"反撃",
    counter:"対抗",set:"設置",move:"移動"};
  const defaults=["preview-img-box","detail-name","detail-stats","detail-power","detail-text"]
    .map(id=>[id,$(id).textContent]);
  let current=null, connected=false, pending=false, selected=-1, preview=null;
  let handKey="", viewKey="", chatKey="", lastPhase="", catalogSize=-1, cutinTimer, messageTimer;
  const cardOf=p=>cards.get(p.id) || {name:p.id};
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
    $("self-hand").querySelector(".is-selected")?.classList.remove("is-selected");
    $("card-action-popover").hidden=true;
    selected=-1;
  }
  function resetPreview() {
    clearSelection();
    preview=null;
    $("inspect-btn").disabled=true;
    for(const [id,value] of defaults)text(id,value);
    $("inspect-card").close();
    for(const id of ["inspect-art","inspect-name","inspect-meta","inspect-numbers","inspect-effect"])text(id,"");
  }
  function showCard(p) {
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
    text("detail-text",[
      action+"コスト　ゲージ"+(c.cost?.gauge??0)+" / ライフ"+(c.cost?.life??0),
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

  function positionCharge() {
    const pop=$("card-action-popover");
    if(pop.hidden)return;
    const anchor=$("self-hand").children[selected];
    if(!anchor){clearSelection();return;}
    const r=anchor.getBoundingClientRect(), row=$("self-hand").getBoundingClientRect();
    const x=r.left+r.width/2, pad=pop.offsetWidth/2+10;
    if(x<row.left || x>row.right || r.bottom<0 || r.top>innerHeight){clearSelection();return;}
    pop.style.left=Math.max(pad,Math.min(innerWidth-pad,x))+"px";
    pop.style.top=Math.max(pop.offsetHeight+10,r.top-12)+"px";
  }
  window.addEventListener("resize",positionCharge);
  window.addEventListener("scroll",positionCharge,true);
  function handButton(p,index) {
    const c=cardOf(p);
    const btn=el("button","card-slot-mini face-up");
    btn.title=label(p);
    btn.setAttribute("aria-label",label(p));
    art(btn,p,"hand-card-image");
    btn.append(el("span","hand-card-type",c.type),el("span","hand-card-name",c.name+(p.secret?" ★":"")));
    btn.onclick=()=>{
      showCard(p);
      const same=selected===index;
      clearSelection();
      if(same || !playable())return;
      selected=index;
      btn.classList.add("is-selected");
      if(current.board.phase==="START"){
        $("card-action-popover").hidden=false;
        controls();
        positionCharge();
      }
    };
    btn.ontransitionend=positionCharge;
    return btn;
  }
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
    $(side+"-flag").replaceChildren("フラッグ",document.createElement("br"),info.world);
    const p=info.buddy,btn=$(side+"-buddy");
    const view=el("span","board-card-view"),footer=el("span","board-card-footer");
    btn.classList.add("has-board-card");
    btn.title=(own?"自分":"相手")+"のバディ　"+label(p);
    btn.setAttribute("aria-label",btn.title);
    art(view,p,"board-card-image");
    if(p.secret){
      const badges=el("span","board-card-top-badges");
      badges.append(el("span","board-card-secret","SEC"));
      view.append(badges);
    }
    footer.append(el("span","board-card-name",cardOf(p).name));
    view.append(footer);
    btn.replaceChildren(view);
    btn.onclick=()=>{clearSelection();showCard(p);};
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
    if(!e.target.closest(".status-badges-bar"))phasePanel(false);
    if(!e.target.closest("#openLog,#turnLog"))logPanel(false);
  });
  document.addEventListener("keydown",e=>{
    if(current && e.key==="Escape" && !$("inspect-card").open && !$("gameChat").open){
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
  function hide() {
    if(!current)return;
    clearTimeout(cutinTimer);clearTimeout(messageTimer);
    $("phase-cutin").hidden=$("lastMessage").hidden=$("chatDot").hidden=true;
    $("gameChat").close();
    $("room").append($("chat"));
    logPanel(false);phasePanel(false);resetPreview();expand(false);
    for(const id of ["self-hand","opponent-hand","moves","lastMessage","lastMove","matchInfo"])text(id,"");
    for(const id of ["self-buddy","opp-buddy"]){
      $(id).onclick=null;$(id).title="";$(id).removeAttribute("aria-label");$(id).replaceChildren();
    }
    current=null;handKey=viewKey=chatKey=lastPhase="";catalogSize=-1;
    switchScreen(false);
  }
  function playable() {
    return current && connected && !pending && !current.board.winner &&
      current.sync.phase!=="PAUSED" && current.board.active===current.sync.seat;
  }
  function controls() {
    if(!current)return;
    const b=current.board, step=phases.findIndex(t=>t.dataset.step===b.phase);
    const mine=current.sync.seat===b.active;
    const paused=!connected || current.sync.phase==="PAUSED";
    const show=mine && !paused && !b.winner;
    $("nextPhase").hidden=!show;
    $("skipEnd").hidden=!show || step>=3;
    $("nextPhase").disabled=$("skipEnd").disabled=!playable();
    text("nextPhase",step===4?"ターンを交代":step===3?"エンドへ進む":phases[step+1].textContent+"へ");
    $("chargeDraw").disabled=!playable() || !b.canCharge || selected<0;
    $("chargeDraw").title=b.canCharge?"ゲージに置いて1枚ドロー":b.charged?"このターンは使用済みです":"先攻1ターン目はチャージできません";
    text("turnLabel",b.winner?(b.winner===current.sync.seat?"あなたの勝利":"あなたの敗北"):
      paused?"一時停止中":mine?"あなたのターン":"相手のターン");
    $("turnLabel").classList.toggle("wait",!mine);
    $("battle-context").hidden=!paused && !b.winner;
    text("matchInfo",b.winner?"山札切れで対戦終了・戦績には残りません":!connected?"接続を確認しています":paused?"相手の再接続待ち":b.log.at(-1));
    text("action-hint-inline",show && b.canCharge?"手札を選んで「ゲージへ」でチャージ＆ドローできます":"");
  }
  async function move(op,params={}) {
    if(!playable())return;
    pending=true;
    controls();
    try { await BuddyLobby.send(op,params); }
    finally { pending=false;controls(); }
  }
  $("nextPhase").onclick=()=>move(current.board.phase==="END"?"END_TURN":"NEXT_PHASE");
  $("skipEnd").onclick=()=>{
    if(playable() && confirm("残りのフェイズを飛ばしてエンドフェイズに進みますか？"))move("SKIP_TO_END");
  };
  $("chargeDraw").onclick=()=>{
    if(selected>=0 && current.board.canCharge)move("CHARGE_DRAW",{handIndex:selected});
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
      hide();
      $("gameChat").append($("chat"));
      switchScreen(true);
      text("roomTag","ROOM "+s.code);
      text("order","あなたは"+order(first));
      text("self-hand-label",order(first)+"の手札");
      text("opponent-hand-label",order(!first)+"手札");
    }
    const logChanged=fresh || current.board.log.at(-1)!==b.log.at(-1);
    current=r;
    connected=live;
    $("quitGame").disabled=!live;
    $("reopen").hidden=live;
    if(!live || s.phase==="PAUSED" || b.winner) {
      clearSelection();
      $("phase-cutin").hidden=true;
    }
    controls();
    chat(r,fresh);
    const key=JSON.stringify([b,state.me.name,r.other.name]);
    if(!fresh && viewKey===key && catalogSize===cards.size)return;
    viewKey=key;
    const catalogChanged=catalogSize!==cards.size;
    catalogSize=cards.size;
    showPhase(b,live && s.phase!=="PAUSED" && (!fresh || starting));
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
      const draw=!fresh && nextKey!==handKey;
      handKey=nextKey;
      resetPreview();
      $("self-hand").replaceChildren(...b.hand.map(handButton));
      if(draw){
        $("self-hand").lastElementChild.classList.add("justDrawn");
        $("self-hand").scrollLeft=$("self-hand").scrollWidth;
      }
    }
  }
  $("openChat").onclick=()=>{
    $("lastMessage").hidden=$("chatDot").hidden=true;
    $("gameChat").showModal();
    $("history").scrollTop=$("history").scrollHeight;
  };
  $("closeChat").onclick=()=>$("gameChat").close();
  $("goHome").onclick=()=>{
    if(confirm("ホームに戻りますか？ 120秒以内にオンライン対戦を開くと復帰できます。"))location.assign("./home.html");
  };
  $("quitGame").onclick=()=>$("leave").onclick();
  $("reopen").onclick=()=>BuddyLobby.reconnect();
  return {show,hide};
};
