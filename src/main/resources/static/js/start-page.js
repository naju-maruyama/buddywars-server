// ---------- 画面タップで次の画面へ ----------
const NEXT_PAGE = "home.html";
const startScreen = document.getElementById("startScreen");
let leaving = false;

function goNext() {
  if (leaving) return;
  leaving = true;
  startScreen.classList.add("is-leaving");
  setTimeout(() => {
    window.location.href = NEXT_PAGE;
  }, 350);
}

startScreen.addEventListener("click", goNext);
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    goNext();
  }
});

// 省電力モードなどで自動再生が止められた場合は、最初のタップで再生を試みる
const video = document.getElementById("startVideo");
video.play().catch(() => {});
