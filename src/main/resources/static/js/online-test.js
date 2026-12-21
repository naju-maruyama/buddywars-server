(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const write = (id, value) => { $(id).textContent = value; };
  const actions = {create:"CREATE", attack:"ATTACK", direct:"DIRECT",
                   counter:"COUNTER", pass:"PASS", leave:"LEAVE"};
  let socket, snapshot, retry, timeout, lastUpdate = 0, retries = 0, generation = 0;
  let active = false, pending = false, suspended = false;

  function lock(locked) {
    pending = locked;
    for (const id of [...Object.keys(actions), "enter", "code"]) {
      $(id).disabled = !active || locked;
    }
  }

  function clock() {
    const r = snapshot?.room;
    const label = r?.phase === "PAUSED" ? "再接続まで" : r?.phase === "CHOICE" ? "対抗期限まで" : "";
    if (!label || !active) { write("timer", ""); return; }
    const total = r.phase === "PAUSED" ? r.graceMs : r.choiceMs;
    const left = Math.max(0, Math.ceil((total - (performance.now() - lastUpdate)) / 1000));
    write("timer", left ? label + " " + left + "秒" : "サーバーの判定を待っています");
  }

  function show(data) {
    snapshot = data;
    lastUpdate = performance.now();
    const r = data.room;
    write("identity", "プレイヤー　" + data.name);
    write("notice", data.notice || "");
    $("lobby").hidden = !!r;
    $("room").hidden = !r;
    $("identity").hidden = !!r;
    lock(false);
    clock();
    if (!r) return;
    write("number", r.code);
    write("seat", r.seat + "　自分");
    write("otherSeat", (r.seat === "A" ? "B" : "A") + "　相手");
    write("self", data.name);
    write("other", r.partner || "未参加");
    write("revision", "更新番号 " + r.revision);
    write("result", r.resolved ? "処理 " + r.resolved + "回目 ｜ " + r.result : "処理 0回");
    $("attackGroup").hidden = !(r.phase === "READY" && r.mine);
    $("choiceGroup").hidden = !(r.phase === "CHOICE" && r.mine);
    const labels = {
      WAIT: "相手にルームIDを伝えてください",
      PAUSED: "相手の再接続を待っています",
      READY: r.mine ? "あなたの攻撃です" : "相手の攻撃を待っています",
      CHOICE: r.mine ? "攻撃を受けました。対抗しますか？" : "相手が対抗を選んでいます"
    };
    write("status", labels[r.phase]);
  }

  function send(op) {
    if (pending || !active || socket?.readyState !== WebSocket.OPEN) return;
    const r = snapshot.room;
    const msg = r ? {op, id:r.id, revision:r.revision} : {op};
    if (op === "JOIN") msg.code = $("code").value;
    lock(true);
    socket.send(JSON.stringify(msg));
    watch(9000);
  }

  function watch(ms) {
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      socket?.close();
      offline("サーバーから応答がありません。");
    }, ms);
  }

  function offline(message, stop = false) {
    generation++;
    clearTimeout(timeout);
    clearTimeout(retry);
    active = false;
    socket = null;
    lock(true);
    $("connection").classList.remove("live");
    $("retry").hidden = false;
    write("connection", stop ? "切断" : "再接続中");
    write("notice", message);
    if (!stop && !suspended) retry = setTimeout(connect, Math.min(5000, 800 * 2 ** retries++));
  }

  async function connect() {
    if (suspended) return;
    const current = ++generation;
    clearTimeout(retry);
    $("retry").hidden = true;
    write("connection", retries ? "再接続中" : "接続中");
    watch(12000);
    try {
      const me = await BuddyAuth.fetchMe();
      if (current !== generation) return;
      if (!me) {
        clearTimeout(timeout);
        location.replace("./login.html?next=online-test.html");
        return;
      }
      const url = new URL("/api/ws", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket = ws;
      ws.onmessage = event => {
        if (current !== generation) return;
        const data = JSON.parse(event.data);
        if (data.heartbeat) { if (!pending) watch(27000); return; }
        watch(27000);
        active = true;
        retries = 0;
        $("connection").classList.add("live");
        write("connection", (url.protocol === "wss:" ? "WSS" : "WS") + " 接続中");
        show(data);
      };
      ws.onclose = ({code}) => {
        if (current !== generation) return;
        if (code === 4409) offline("別のタブで接続しました。こちらで続ける場合は再接続してください。", true);
        else if (code === 4429) offline("操作が集中しました。少し待ってから再接続してください。", true);
        else offline("接続が切れました。自動で再接続します。");
      };
    } catch {
      if (current === generation) offline("接続できません。サーバーとネットワークを確認してください。");
    }
  }

  for (const [id, op] of Object.entries(actions)) $(id).onclick = () => send(op);
  $("join").onsubmit = e => { e.preventDefault(); send("JOIN"); };
  $("retry").onclick = connect;
  window.addEventListener("pagehide", () => {
    suspended = true;
    generation++;
    clearTimeout(retry);
    clearTimeout(timeout);
    socket?.close();
    active = false;
    lock(true);
  });
  window.addEventListener("pageshow", () => {
    if (suspended) { suspended = false; connect(); }
  });
  setInterval(clock, 250);
  lock(true);
  connect();
})();
