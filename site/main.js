// 시작: ?admin 이면 관리자(방장), 아니면 참가 화면
(() => {
  "use strict";
  const { $ } = UI;
  document.querySelectorAll("[data-open]").forEach((b) => {
    b.onclick = () => $(`#dlg-${b.dataset.open}`).showModal();
  });
  document.querySelectorAll("dialog").forEach((d) =>
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));
  $("#theme-btn").onclick = () => {
    const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    localStorage.setItem("hw:theme", t);
  };
  $("#host-btn").onclick = () => Host.open();
  if (new URLSearchParams(location.search).has("admin")) Host.open();
  else Player.bind();
})();
