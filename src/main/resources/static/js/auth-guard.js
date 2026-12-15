/*
 * ログイン状態の確認用ヘルパー（サーバー経由で開いたときだけ動く）
 *
 *   BuddyAuth.requireLogin()  … ログイン済みなら {username} を返す。未ログインなら login.html へ移動。
 *   BuddyAuth.logout()        … ログアウトして login.html へ移動。
 *
 * Live Server など、Spring Boot以外で開いたときは /api/me が存在しないため、
 * 何もせず null を返す（画面デザインの確認はこれまで通り行える）。
 */
(function () {
  "use strict";

  async function fetchMe() {
    var res = await fetch("/api/me", { credentials: "same-origin" });
    if (res.status === 401) return null; // 未ログイン
    if (!res.ok) throw new Error("api unavailable: " + res.status);
    return res.json();
  }

  async function requireLogin() {
    try {
      var me = await fetchMe();
      if (!me) {
        var current = location.pathname.split("/").pop() || "home.html";
        if (current === "index.html" && new URLSearchParams(location.search).get("mode") === "deck") current += "?mode=deck";
        location.replace("./login.html?next=" + encodeURIComponent(current));
        return null;
      }
      return me;
    } catch (e) {
      console.warn("[BuddyAuth] サーバーAPIに接続できないため、ログイン確認をスキップしました。", e);
      return null;
    }
  }

  async function logout() {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
    } finally {
      location.href = "./login.html";
    }
  }

  window.BuddyAuth = { fetchMe: fetchMe, requireLogin: requireLogin, logout: logout };
})();
