(function () {
  "use strict";

  var mode = "login"; // "login" | "register"
  var $ = function (id) {
    return document.getElementById(id);
  };

  // ログイン後の移動先。?next=xxx.html のとき、同じフォルダのhtmlだけ許可する
  function nextPage() {
    var n = new URLSearchParams(location.search).get("next") || "";
    return (n === "index.html?mode=deck" || /^[A-Za-z0-9_-]+\.html$/.test(n)) ? "./" + n : "./home.html";
  }

  function showError(msg) {
    $("error").textContent = msg || "";
  }

  function setMode(m) {
    mode = m;
    var isRegister = m === "register";
    $("tabLogin").setAttribute("aria-selected", String(!isRegister));
    $("tabRegister").setAttribute("aria-selected", String(isRegister));
    $("usernameHint").hidden = !isRegister;
    $("passwordHint").hidden = !isRegister;
    $("confirmWrap").hidden = !isRegister;
    $("password").setAttribute(
      "autocomplete",
      isRegister ? "new-password" : "current-password"
    );
    $("submitBtn").textContent = isRegister ? "登録して始める" : "ログイン";
    $("subtitle").textContent = isRegister
      ? "新しいアカウントを作成します"
      : "アカウントにログインして始めよう";
    showError("");
  }

  var CONNECT_ERROR =
    "サーバーに接続できませんでした。Spring Bootが起動しているか、正しいURLから開いているか確認してください。";

  function fallbackMessage(res) {
    if (res.status === 401) return "ユーザー名またはパスワードが違います";
    if (res.status === 403) return "セキュリティ確認に失敗しました。画面を再読み込みしてください。";
    if (res.status === 429) return "試行回数の上限です。少し時間をおいてください。";
    return CONNECT_ERROR;
  }

  async function messageOf(res) {
    try {
      var json = await res.json();
      if (json && json.message) return json.message;
    } catch (e) {
      /* JSONではない応答 */
    }
    return fallbackMessage(res);
  }

  function postLogin(username, password) {
    var body = new URLSearchParams();
    body.set("username", username);
    body.set("password", password);
    return BuddyApi.fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body,
      credentials: "same-origin",
    });
  }

  function postRegister(username, password) {
    return BuddyApi.fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username, password: password }),
      credentials: "same-origin",
    });
  }

  $("tabLogin").addEventListener("click", function () {
    setMode("login");
  });
  $("tabRegister").addEventListener("click", function () {
    setMode("register");
  });

  $("authForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    showError("");

    var username = $("username").value.trim();
    var password = $("password").value;

    if (!username || !password) {
      showError("ユーザー名とパスワードを入力してください");
      return;
    }
    if (mode === "register" && password !== $("confirm").value) {
      showError("パスワード（確認）が一致しません");
      return;
    }

    $("submitBtn").disabled = true;
    try {
      if (mode === "register") {
        var reg = await postRegister(username, password);
        if (!reg.ok) {
          showError(await messageOf(reg));
          return;
        }
      }
      // 登録直後もそのままログインする
      var res = await postLogin(username, password);
      if (!res.ok) {
        showError(await messageOf(res));
        return;
      }
      location.href = nextPage();
    } catch (err) {
      showError(err.message || CONNECT_ERROR);
    } finally {
      $("submitBtn").disabled = false;
    }
  });

  // すでにログイン済みなら、ログイン画面を飛ばして先へ進む
  fetch("/api/me", { credentials: "same-origin" })
    .then(function (res) {
      if (res.ok) location.replace(nextPage());
    })
    .catch(function () {});
})();
