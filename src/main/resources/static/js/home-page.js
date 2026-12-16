// 聖龍：透過動画が再生されるまでは静止画を表示
const mascot = document.getElementById("homeMascot");
const mascotVideo = document.getElementById("homeMascotVideo");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let mascotPageReady = false;

mascotVideo.addEventListener("playing", () => {
  if (!reduceMotion.matches && !document.hidden) mascot.classList.add("is-playing");
});
mascotVideo.addEventListener("error", () => {
  mascot.classList.remove("is-playing");
});

function syncMascotMotion() {
  if (reduceMotion.matches || document.hidden || !mascotPageReady) {
    mascotVideo.pause();
    mascot.classList.remove("is-playing");
  } else {
    mascotVideo.muted = true;
    // メニュー・背景が読み込まれた後に動画の転送を開始する。
    if (!mascotVideo.hasAttribute("src")) {
      mascotVideo.src = mascotVideo.dataset.src;
    }
    mascotVideo.play().then(() => {
      if (!reduceMotion.matches && !document.hidden && !mascotVideo.paused) {
        mascot.classList.add("is-playing");
      }
    }).catch(() => mascot.classList.remove("is-playing"));
  }
}

if (reduceMotion.addEventListener) {
  reduceMotion.addEventListener("change", syncMascotMotion);
} else if (reduceMotion.addListener) {
  reduceMotion.addListener(syncMascotMotion);
}
document.addEventListener("visibilitychange", syncMascotMotion);
function startMascotAfterPageLoad() {
  mascotPageReady = true;
  syncMascotMotion();
}
if (document.readyState === "complete") {
  startMascotAfterPageLoad();
} else {
  window.addEventListener("load", startMascotAfterPageLoad, { once: true });
}

// BGM（スタート画面のクリック直後なら自動で鳴る。鳴らない場合は最初の操作で開始）
BuddyWars.bgm.start("./audio/Neon.mp3");

document
  .getElementById("openSettings")
  .addEventListener("click", () => BuddyWars.openSettings());

// ログイン確認：未ログインなら login.html へ移動。
// （Live Server など、サーバーAPIが無い環境では何もしない）
BuddyAuth.requireLogin().then((me) => {
  if (!me) return;
  const userChip = document.getElementById("userChip");
  const logoutBtn = document.getElementById("logoutBtn");
  userChip.textContent = "👤 マイページ";
  fetch("/api/profiles/me", { credentials: "same-origin", cache: "no-store" })
    .then(res => res.ok ? res.json() : null)
    .then(data => { if (data?.profile?.playerName) userChip.textContent = "👤 " + data.profile.playerName + " ｜ マイページ"; })
    .catch(() => {});
  const count = document.getElementById("friendCount");
  const refreshFriendCount = async () => {
    if (document.hidden) return;
    try {
      const res = await fetch("/api/friends/count", {credentials:"same-origin",cache:"no-store"});
      if (!res.ok) throw new Error();
      const data = await res.json();
      count.textContent = String(data.incoming);
      count.hidden = !(data.incoming > 0);
      count.setAttribute("aria-label", `受信申請 ${data.incoming}件`);
    } catch { count.hidden = true; }
  };
  refreshFriendCount();
  setInterval(refreshFriendCount, 30000);
  document.addEventListener("visibilitychange", refreshFriendCount);
  window.addEventListener("pageshow", refreshFriendCount);
  userChip.style.display = "inline-block";
  logoutBtn.style.display = "inline-block";
  logoutBtn.addEventListener("click", () => BuddyAuth.logout());
});

// ②は近日公開：押したら案内を数秒だけ表示
const toast = document.getElementById("homeToast");
let toastTimer = null;
document.getElementById("onlineBtn").addEventListener("click", () => {
  toast.textContent = "オンライン対戦は近日公開予定です";
  toast.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-show"), 2400);
});
