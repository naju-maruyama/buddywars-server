let life = 10;
function changeLife(amount) {
life += amount;
document.getElementById('life').innerText = life;
}

document.getElementById("test-life-minus").addEventListener("click", () => changeLife(-1));
