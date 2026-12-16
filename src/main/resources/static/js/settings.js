/* =========================================================
   バディウォーズ 共通設定（テーマ・BGM）
   各ページの <head> で最初に読み込む（テーマの反映が一瞬遅れてちらつくのを防ぐため）
   使い方:
     BuddyWars.bgm.start("./audio/Neon.mp3");  // このページでBGMを流す
     BuddyWars.openSettings();                  // 設定ダイアログを開く
   ========================================================= */
(function () {
  "use strict";

  var STORAGE_KEY = "buddyWarsSettings";
  var LEGACY_MUTE_KEY = "buddyWarsBgmMuted"; // 旧バージョンのミュート設定
  var POSITION_KEY = "buddyWarsBgmPosition";
  var DEFAULTS = { theme: "dark", bgmMuted: false, bgmVolume: 50 };

  // ---------- 設定の読み書き ----------
  function normalize(data) {
    var volume = Number(data && data.bgmVolume);
    return {
      theme: data && data.theme === "light" ? "light" : "dark",
      bgmMuted: !!(data && data.bgmMuted),
      bgmVolume: isFinite(volume) ? Math.min(100, Math.max(0, Math.round(volume))) : DEFAULTS.bgmVolume,
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return normalize(JSON.parse(raw));
      var loaded = normalize(DEFAULTS);
      if (localStorage.getItem(LEGACY_MUTE_KEY) === "1") loaded.bgmMuted = true;
      return loaded;
    } catch (error) {
      return normalize(DEFAULTS);
    }
  }

  var settings = load();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (error) {
      // 保存できない環境でも、このページの間は設定が効く
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }
  applyTheme();

  function setSettings(patch) {
    settings = normalize(Object.assign({}, settings, patch));
    save();
    applyTheme();
    applyAudio();
    refreshDialog();
  }

  // ---------- BGM ----------
  var audio = null;
  var gestureWaiting = false;

  function applyAudio() {
    if (!audio) return;
    audio.volume = settings.bgmVolume / 100;
    if (settings.bgmMuted || settings.bgmVolume === 0) {
      audio.pause();
    } else {
      tryPlay();
    }
  }

  function waitForGesture() {
    if (gestureWaiting) return;
    gestureWaiting = true;
    var resume = function () {
      document.removeEventListener("click", resume);
      document.removeEventListener("keydown", resume);
      document.removeEventListener("touchend", resume);
      gestureWaiting = false;
      tryPlay();
    };
    document.addEventListener("click", resume);
    document.addEventListener("keydown", resume);
    document.addEventListener("touchend", resume);
  }

  function tryPlay() {
    if (!audio || settings.bgmMuted || settings.bgmVolume === 0) return;
    var result = audio.play();
    if (result && typeof result.catch === "function") {
      // ブラウザの仕様で、画面を操作する前は音を出せない。最初の操作で再生を始める
      result.catch(waitForGesture);
    }
  }

  function savePosition() {
    if (!audio || !isFinite(audio.currentTime)) return;
    try {
      sessionStorage.setItem(
        POSITION_KEY,
        JSON.stringify({ src: audio.getAttribute("data-src"), time: audio.currentTime, at: Date.now() })
      );
    } catch (error) {
      // 保存できなければ、次の画面では曲の頭から流れる
    }
  }

  function restorePosition(src) {
    try {
      var saved = JSON.parse(sessionStorage.getItem(POSITION_KEY) || "null");
      if (!saved || saved.src !== src || Date.now() - saved.at > 15000) return;
      var seek = function () {
        if (saved.time < (audio.duration || Infinity) - 1) audio.currentTime = saved.time;
      };
      if (audio.readyState >= 1) seek();
      else audio.addEventListener("loadedmetadata", seek, { once: true });
    } catch (error) {
      // 読み込めなければ曲の頭から
    }
  }

  function startBgm(src) {
    if (audio) return;
    audio = new Audio(src);
    audio.setAttribute("data-src", src);
    audio.loop = true;
    audio.preload = "auto";
    restorePosition(src);
    applyAudio();
    window.addEventListener("pagehide", savePosition);
    // 別のタブを見ている間は止める
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) audio.pause();
      else tryPlay();
    });
  }

  // ---------- 設定ダイアログ ----------
  var dialog = null;

  function buildDialog() {
    dialog = document.createElement("dialog");
    dialog.className = "bw-settings";
    dialog.setAttribute("aria-labelledby", "bwSettingsTitle");
    // Only static element names/attributes; all text is inserted as text nodes.
    function element(tag, attrs, ...children) {
      var node = document.createElement(tag);
      Object.entries(attrs || {}).forEach(function ([name, value]) {
        node.setAttribute(name, value);
      });
      children.forEach(function (child) {
        node.append(child);
      });
      return node;
    }
    dialog.append(
      element("div", { class: "bw-box" },
        element("div", { class: "bw-head" },
          element("h2", { id: "bwSettingsTitle" }, "設定"),
          element("button", { type: "button", class: "bw-x", "data-bw": "close", "aria-label": "設定を閉じる" }, "✕")
        ),
        element("section", { class: "bw-group" },
          element("h3", {}, "サウンド"),
          element("div", { class: "bw-row" },
            element("span", { id: "bwBgmLabel" }, "BGM"),
            element("button", { type: "button", class: "bw-switch", role: "switch", "aria-labelledby": "bwBgmLabel", "data-bw": "bgm-switch" },
              element("span", { class: "bw-knob" })
            )
          ),
          element("div", { class: "bw-row" },
            element("label", { for: "bwVolume" }, "BGM音量"),
            element("div", { class: "bw-slider" },
              element("input", { id: "bwVolume", type: "range", min: "0", max: "100", step: "5" }),
              element("output", { id: "bwVolumeOut", for: "bwVolume" })
            )
          )
        ),
        element("section", { class: "bw-group" },
          element("h3", {}, "表示テーマ"),
          element("div", { class: "bw-seg", role: "radiogroup", "aria-label": "表示テーマ" },
            element("button", { type: "button", role: "radio", "data-bw": "theme", "data-value": "dark" }, "🌙 ダーク"),
            element("button", { type: "button", role: "radio", "data-bw": "theme", "data-value": "light" }, "☀ ライト")
          ),
          element("p", { class: "bw-note" }, "ライトモードは、ホーム・デッキ選択画面に反映されます（対戦画面・カード一覧は準備中）。")
        ),
        element("div", { class: "bw-foot" },
          element("button", { type: "button", class: "bw-btn bw-ghost", "data-bw": "reset" }, "初期設定に戻す"),
          element("button", { type: "button", class: "bw-btn bw-primary", "data-bw": "close" }, "閉じる")
        )
      )
    );
    document.body.appendChild(dialog);

    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) {
        dialog.close(); // 枠の外（暗い部分）のクリックで閉じる
        return;
      }
      var control = event.target.closest("[data-bw]");
      if (!control) return;
      var action = control.getAttribute("data-bw");
      if (action === "close") dialog.close();
      else if (action === "bgm-switch") setSettings({ bgmMuted: !settings.bgmMuted });
      else if (action === "theme") setSettings({ theme: control.getAttribute("data-value") });
      else if (action === "reset") setSettings(DEFAULTS);
    });

    dialog.querySelector("#bwVolume").addEventListener("input", function (event) {
      setSettings({ bgmVolume: Number(event.target.value) });
    });
  }

  function refreshDialog() {
    if (!dialog) return;
    var sw = dialog.querySelector(".bw-switch");
    sw.setAttribute("aria-checked", String(!settings.bgmMuted));
    sw.setAttribute("title", settings.bgmMuted ? "BGMはオフです" : "BGMはオンです");
    var slider = dialog.querySelector("#bwVolume");
    slider.value = String(settings.bgmVolume);
    slider.disabled = settings.bgmMuted;
    slider.style.setProperty("--bw-fill", settings.bgmVolume + "%");
    dialog.querySelector("#bwVolumeOut").textContent = String(settings.bgmVolume);
    dialog.querySelectorAll('[data-bw="theme"]').forEach(function (button) {
      button.setAttribute("aria-checked", String(button.getAttribute("data-value") === settings.theme));
    });
  }

  function openSettings() {
    if (!dialog) buildDialog();
    refreshDialog();
    if (!dialog.open) dialog.showModal();
  }

  window.BuddyWars = {
    settings: {
      get: function () {
        return Object.assign({}, settings);
      },
      set: setSettings,
    },
    bgm: { start: startBgm },
    openSettings: openSettings,
  };
})();
