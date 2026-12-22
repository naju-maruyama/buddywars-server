/* 同じサーバーのホーム・フレンド・ロビーで招待を共有。入力値は永続化しない。 */
(() => {
  "use strict";
  const play = !!document.querySelector("#bw-lobby");
  const node = (tag,text) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
  };
  const button = (label,action) => {
    const b = node("button",label);
    b.type = "button";
    b.onclick = action;
    return b;
  };
  const notice = node("aside"), toastBox = node("div");
  notice.className = "bw-notification";
  toastBox.className = "bw-toast";
  notice.hidden = toastBox.hidden = true;
  toastBox.setAttribute("role","status");
  notice.setAttribute("aria-live","polite");
  document.body.append(notice,toastBox);
  const pending = new Map();
  let ws, state, seq = 0, active = false, disposed = false, attempts = 0, stopped = false;
  let retryTimer, watchTimer, toastTimer, offerUntil = 0, lastOffer;
  let listener = () => {};
  const statuses = {ONLINE:"オンライン",OFFLINE:"オフライン",PLAYING:"対戦中",ROOM:"ルーム待機中"};

  function toast(message) {
    toastBox.textContent = message;
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {toastBox.hidden = true;},4200);
  }
  function send(op,params={}) {
    if (!active || ws?.readyState !== WebSocket.OPEN) {
      toast("サーバーに接続してからお試しください。");
      return Promise.resolve(false);
    }
    const sync = state?.room?.sync;
    const msg = {op,seq:++seq,id:sync?.id || "",rev:sync?.revision ?? -1,...params};
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pending.delete(msg.seq);
        resolve(false);
        ws?.close();
      },15000);
      pending.set(msg.seq, ok => {clearTimeout(timer); resolve(ok);});
      ws.send(JSON.stringify(msg));
    });
  }
  async function invite(target) {
    if (await send("INVITE",{target})) {
      if (!play) location.assign("./online.html");
      else toast("フレンドに招待を送りました。");
    }
  }
  function attach(slot) {
    const f = state?.friends.find(x=>x.id === slot.dataset.friendId);
    const status = active && f ? f.status : null;
    const label = node("span",status ? statuses[status] : "接続確認中");
    if (status === "ONLINE") label.className="bw-live";
    slot.replaceChildren(label);
    if (state?.room) {
      const a = node("a","ルームに戻る");
      a.href="./online.html";
      slot.append(a);
    } else if (status === "ONLINE") slot.append(button("対戦に招待",()=>invite(f.id)));
  }

  function renderOffer() {
    const incoming = active && state?.incoming;
    if (!incoming) {
      notice.hidden=true;
      lastOffer=null;
      return;
    }
    offerUntil = performance.now()+incoming.leftMs;
    if (lastOffer === incoming.id) return;
    lastOffer = incoming.id;
    const title = node("strong","対戦の招待");
    const left = node("span");
    title.append(left);
    const actions=node("div");
    const respond = async op => {
      for (const b of actions.children) b.disabled=true;
      const ok = await send(op,{invitation:incoming.id});
      if (ok && op === "ACCEPT" && !play) location.assign("./online.html");
      for (const b of actions.children) b.disabled=false;
    };
    actions.append(button("承認",()=>respond("ACCEPT")),button("辞退",()=>respond("DECLINE")));
    notice.replaceChildren(title,node("p",incoming.from.name+" さんから対戦に招待されました。"),actions);
    const entry = document.getElementById("entry");
    if (entry?.open) {
      const hint = document.getElementById("hint");
      hint.textContent="招待が届きました。キャンセルで招待を確認できます。";
    }
    notice.hidden=false;
    updateOffer();
  }
  function updateOffer() {
    if (notice.hidden) return;
    const left = Math.max(0,Math.ceil((offerUntil-performance.now())/1000));
    notice.querySelector("span").textContent="　残り"+left+"秒";
  }
  function render() {
    renderOffer();
    document.querySelectorAll(".bw-friend-invite").forEach(attach);
    const menu = document.querySelector("#onlineBtn .menu-title");
    if (menu) menu.textContent = state?.room ? "ルームに戻る" : "オンライン対戦";
    listener(state,active,stopped);
  }
  function watch(current) {
    clearTimeout(watchTimer);
    watchTimer=setTimeout(()=>{if(ws===current) current.close();},27000);
  }
  function connect() {
    if (disposed || ws || stopped) return;
    clearTimeout(retryTimer);
    const url = new URL("/api/lobby",location.href);
    url.protocol=location.protocol==="https:" ? "wss:" : "ws:";
    if (play) url.searchParams.set("play","1");
    const current = new WebSocket(url);
    ws = current;
    watch(current);
    current.onmessage = e => {
      if (ws !== current) return;
      const packet=JSON.parse(e.data);
      watch(current);
      if (packet.heartbeat) return;
      const lostGame=play && !active && state?.room?.board && !state.room.board.winner && !packet.state.room;
      active=true; attempts=0;
      state=packet.state;
      if (packet.error || packet.notice) toast(packet.error || packet.notice);
      else if (lostGame) toast("対戦ルームが終了しているため復帰できません。");
      else if (packet.ack && state.room) toastBox.hidden=true;
      pending.get(packet.ack)?.(!packet.error);
      pending.delete(packet.ack);
      render();
    };
    current.onclose = async e => {
      if (ws !== current) return;
      ws=null; active=false;
      clearTimeout(watchTimer);
      pending.forEach(f=>f(false));
      pending.clear();
      if (disposed) return;
      if (e.code===4409) {
        stopped=true;
        toast("別のタブでオンライン対戦を開きました。");
      }
      render();
      if (stopped) return;
      try {
        const res=await fetch("/api/me",{cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(5000)});
        if(disposed || ws)return;
        if (res.status===401) {
          if (play) location.replace("./login.html?next=online.html");
          return;
        }
      } catch {}
      if (!disposed) retryTimer=setTimeout(connect,Math.min(8000,900*2**attempts++));
    };
  }
  function refresh() { if (active) send("REFRESH"); }
  window.BuddyLobby={send,invite,attach,refresh,toast,statuses,
    listen(fn){listener=fn;render();},
    reconnect(){stopped=false;attempts=0;if(ws)ws.close();else connect();}
  };
  window.addEventListener("pagehide",()=>{
    disposed=true; clearTimeout(retryTimer);clearTimeout(watchTimer);
    const old=ws;ws=null;active=false;old?.close();
    pending.forEach(f=>f(false));pending.clear();
  });
  window.addEventListener("online",()=>{ if(!active && !stopped && !disposed)connect(); });
  window.addEventListener("pageshow",()=>{if(disposed){disposed=false;render();connect();}});
  setInterval(updateOffer,500);
  setInterval(()=>{if(!document.hidden)refresh();},45000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
  connect();
})();
