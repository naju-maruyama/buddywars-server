/* 1台対戦用 battle.js のローカル状態には触れず、サーバーから届いた本人用の盤面を描画する。 */
window.BuddyOpening = function(cards) {
  "use strict";
  const $=id=>document.getElementById(id);
  const text=(id,val)=>{ $(id).textContent=val; };
  const el=(tag,cls,value)=>{
    const element=document.createElement(tag);
    element.className=cls;
    if (value!=null) element.textContent=value;
    return element;
  };
  let roomId="", renderedSize=-1, introTimer, activeCard;
  const label=piece=>(cards.get(piece.id)?.name || piece.id)+(piece.secret?"（SEC）":"");
  const order=first=>first?"先攻":"後攻";
  function art(container,piece,cls) {
    const imgData=BuddyCardArt.resolve(cards,piece.id+(piece.secret?"#sec":""));
    if (!imgData) return;
    const img=el("img",cls);
    img.alt="";
    img.onerror=()=>img.remove();
    img.src=imgData.image;
    container.prepend(img);
  }
  function select(piece,source,btn) {
    activeCard?.classList.remove("chosen");
    activeCard=btn;
    btn.classList.add("chosen");
    const card=cards.get(piece.id);
    const stats=[card?.type,card?.world];
    for(const [key,title] of [["size","サイズ"],["power","攻撃"],["critical","打撃"],["defense","防御"]]) {
      if (card?.[key]!=null) stats.push(title+" "+card[key]);
    }
    text("cardSource",source);
    text("cardTitle",label(piece));
    text("cardStats",stats.filter(Boolean).join("　"));
    text("cardText",card?.effect || (card?"効果なし":"カード情報を読み込み中…"));
    const fallback=el("div","artFallback");
    fallback.dataset.world=card?.world || "";
    fallback.append(el("span","",card?.type || "カード"),el("strong","",label(piece)),el("small","",piece.id));
    $("largeArt").replaceChildren(fallback);
    art($("largeArt"),piece,"artBig");
    $("cardText").parentElement.scrollTop=0;
  }
  function face(btn,piece,source) {
    btn.replaceChildren(el("span","miniTitle",label(piece)));
    art(btn,piece,"hand-card-image");
    btn.title=source+"　"+label(piece);
    btn.onclick=()=>select(piece,source,btn);
  }
  function field(side,info,name,first) {
    const panel=$(side+"-player-info");
    panel.querySelector(".field-owner-label").textContent=order(first)+"　"+name;
    panel.classList.toggle("firstSide",first);
    text(side+"-life",info.life);
    text(side+"-gauge",info.gauge);
    $(side+"-gauge-bar").replaceChildren(...Array.from({length:info.gauge},()=>el("span","gauge-cell available")));
    $(side+"-deck").replaceChildren(el("span","","山札"),el("b","",info.deckCount));
    const flag=$(side+"-flag");
    flag.replaceChildren(el("span","","フラッグ"),el("b","",info.world));
    flag.dataset.world=info.world;
    face($(side+"-buddy"),info.buddy,(side==="self"?"自分":"相手")+"のバディ");
  }
  function switchScreen(visible) {
    $("lobbyCss").media=visible?"not all":"all";
    $("battleCss").media=$("openingCss").media=visible?"all":"not all";
    $("battle").hidden=!visible;
    $("lobbyPage").hidden=visible;
    window.scrollTo(0,0);
  }
  function hide() {
    if(!roomId)return;
    clearTimeout(introTimer);
    $("intro").hidden=true;
    $("gameChat").close();
    $("room").append($("chat"));
    switchScreen(false);
    roomId=""; renderedSize=-1; activeCard=null;
    for (const id of ["self-hand","opponent-hand","largeArt","cardSource","cardTitle","cardStats","cardText","matchNames","lastMessage"]) {
      $(id).replaceChildren();
    }
    for (const id of ["self-buddy","opp-buddy"]) {
      $(id).onclick=null; $(id).title=""; $(id).replaceChildren(); $(id).classList.remove("chosen");
    }
  }
  function show(state,live,starting) {
    const r=state.room, s=r.sync, board=r.board;
    if(!board){hide();return;}
    const first=board.first===s.seat;
    const paused=s.phase==="PAUSED";
    const fresh=roomId!==s.id;
    if(fresh){
      hide();
      roomId=s.id;
      $("gameChat").append($("chat"));
      switchScreen(true);
      text("roomTag","ROOM　"+s.code);
      text("order","あなたは"+order(first));
      text("drawResult","あなたは"+order(first));
      text("matchNames",state.me.name+"　 VS 　"+r.other.name);
      if(starting && !paused && live) {
        $("intro").hidden=false;
        introTimer=setTimeout(()=>{$("intro").hidden=true;},2300);
      }
    }
    $("quitGame").disabled=!live;
    $("reopen").hidden=live;
    text("matchInfo",!live?"接続を確認しています":paused?"再接続待ち":"初期盤面の確認中　・　カードを選んで詳細を表示");
    const last=r.chat.at(-1);
    text("lastMessage",last?(last.seat===s.seat?"自分":r.other.name)+"　"+state.phrases[last.phrase]:"定型文チャットを開く　›");
    if($("gameChat").open) $("history").scrollTop=$("history").scrollHeight;
    if(!fresh && renderedSize===cards.size) return;
    renderedSize=cards.size;
    field("self",board.self,state.me.name,first);
    field("opp",board.opponent,r.other.name,!first);
    text("self-hand-count",board.hand.length);
    text("opponent-hand-count",board.opponent.handCount);
    $("opponent-hand").replaceChildren(...Array.from({length:board.opponent.handCount},()=>el("span","card-slot-mini")));
    const hand=board.hand.map(piece=>{
      const btn=el("button","card-slot-mini face-up");
      face(btn,piece,"自分の手札");
      return btn;
    });
    $("self-hand").replaceChildren(...hand);
    text("action-hint-inline","手札は自分にだけ表示されます");
    select(board.self.buddy,"自分のバディ",$("self-buddy"));
  }
  $("openChat").onclick=$("lastMessage").onclick=()=>{
    $("gameChat").showModal();
    $("history").scrollTop=$("history").scrollHeight;
  };
  $("closeChat").onclick=()=>$("gameChat").close();
  $("quitGame").onclick=()=>$("leave").onclick();
  $("reopen").onclick=()=>BuddyLobby.reconnect();
  return {show,hide};
};
