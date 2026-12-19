// 관리자·참가자 화면이 함께 쓰는 표시 함수
window.UI = (() => {
  "use strict";
  const $ = (s) => document.querySelector(s);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove("show"), 1800);
  }

  async function copy(text, done = "복사했습니다") {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch (_) { prompt("아래 내용을 복사하세요", text); }
  }

  // 밀리초 → 0:00
  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  // 남은 시간 표시: 제한 시간이 있으면 남은 시간, 없으면 경과 시간
  function timerText(elapsed, limit) {
    return limit ? { cap: "남은 시간", text: clock(limit * 1000 - elapsed) } : { cap: "경과", text: clock(elapsed) };
  }
  // 다음 힌트까지 남은 초
  function nextHint(elapsed, hintSec) {
    const per = hintSec * 1000;
    return `${Math.ceil((per - (elapsed % per)) / 1000)}초`;
  }

  const rankLabel = (b) => {
    if (!b) return "-";
    if (b.correct) return "정답!";
    if (b.family) return "🔥 어근 같음";
    return b.rank <= HW.TOP ? `${b.rank}위` : `${b.rank.toLocaleString()}위 (1000위 밖)`;
  };

  // 힌트 목록의 한 줄
  function hintItem(h) {
    const li = el("li", "hint-item");
    const head = el("div", "hint-head");
    head.append(el("span", "hint-no", `💡 ${h.k}`), el("span", "hint-at", clock(h.at)));
    li.append(head);
    if (!h.w) {
      li.classList.add("none");
      li.append(el("div", "hint-word", "공개할 추측이 없습니다"));
      return li;
    }
    const body = el("div", "hint-body");
    body.append(el("span", "hint-word", h.w), el("span", "hint-score", HW.fmt(h.score)));
    const tbl = document.createElement("div");
    tbl.className = "hint-bar";
    tbl.append(HW.proxCell({ rank: h.rank }).firstChild);
    li.append(body, tbl, el("div", "hint-by", `${h.by} +2점`));
    return li;
  }

  function renderHints(listSel, emptySel, hints) {
    const ol = $(listSel);
    ol.replaceChildren(...[...hints].reverse().map(hintItem));
    $(emptySel).hidden = hints.length > 0;
  }

  // 점수 순위 표. rows: [{name, hint, solve, gain, score, me?}] (score 내림차순)
  function scoreTable(rows, { title = "점수 순위", meName = null } = {}) {
    const wrap = el("section", "scores");
    wrap.append(el("h3", null, title));
    const t = el("table", "ranking");
    const head = el("thead");
    const hr = el("tr");
    ["#", "닉네임", "힌트", "정답", "이번 라운드", "총점"].forEach((h, i) => {
      const th = el("th", ["c-no", "", "c-num", "c-num", "c-num", "c-num"][i], h);
      hr.append(th);
    });
    head.append(hr);
    const body = el("tbody");
    let prev = null, place = 0;
    rows.forEach((r, i) => {
      if (r.score !== prev) { place = i + 1; prev = r.score; }
      const tr = el("tr");
      if (meName && r.name === meName) tr.className = "me";
      if (place === 1) tr.classList.add("first");
      tr.append(
        el("td", "c-no", place === 1 ? "🏆" : String(place)),
        el("td", "word", r.name + (r.online === false ? " (나감)" : "")),
        el("td", "c-num", r.hint ? `+${r.hint}` : "-"),
        el("td", "c-num", r.solve ? `+${r.solve}` : "-"),
        el("td", "c-num gain", r.gain ? `+${r.gain}` : "0"),
        el("td", "c-num total", String(r.score)),
      );
      body.append(tr);
    });
    t.append(head, body);
    wrap.append(t);
    return wrap;
  }

  // 라운드 결과 카드. e = round-end 메시지
  function resultCard(e, { meName = null, onTop = null } = {}) {
    const box = el("section", "result" + (e.solver ? "" : " gaveup"));
    const reasons = { solved: "", time: "제한 시간이 끝났습니다", admin: "방장이 라운드를 끝냈습니다" };
    const h = el("h2");
    if (e.solver) h.textContent = e.solver === meName ? `🎉 정답! ${clock(e.solveAt)} 만에 가장 먼저 맞혔습니다 (+10점)` : `🎉 ${e.solver} 님이 ${clock(e.solveAt)} 만에 맞혔습니다`;
    else h.textContent = `${reasons[e.reason] || "라운드가 끝났습니다"} · 정답은 이 단어였습니다`;
    const a = e.answer;
    const ans = el("div");
    ans.append(el("span", "answer", a.word),
      el("span", "meta", [a.origin, a.pos, a.wtype, a.grade ? `${a.grade}등급` : ""].filter(Boolean).join(" · ")));
    const mean = el("p", "meaning", a.meaning);
    box.append(el("p", "round-tag", `라운드 ${e.no} / ${e.total}${e.last ? " · 마지막 라운드" : ""}`), h, ans, mean);
    if (onTop) {
      const row = el("div", "row");
      const b = el("button", null, "가까운 단어 1,000개");
      b.onclick = onTop;
      row.append(b);
      box.append(row);
    }
    box.append(scoreTable(e.table, { title: e.last ? "🏁 최종 순위" : `점수 순위 (라운드 ${e.no} 후)`, meName }));
    return box;
  }

  function openTop(word, top, guessed = new Set()) {
    $("#top-title").textContent = `‘${word}’과(와) 가까운 단어`;
    const ol = $("#top-list");
    ol.replaceChildren(...top.map(([w, s], i) => {
      const li = el("li");
      li.append(el("span", "r", `${i + 1}.`), el(guessed.has(w) ? "b" : "span", null, w), el("span", "s", HW.fmt(s)));
      return li;
    }));
    $("#dlg-top").showModal();
    ol.scrollTop = 0;
  }

  // 대기실 참가자 목록. players: [{name, online}], onKick(name) 이 있으면 내보내기 버튼
  function playerChips(sel, players, { onKick = null, meName = null } = {}) {
    $(sel).replaceChildren(...players.map((p) => {
      const li = el("li", "chip" + (p.online ? "" : " off") + (p.name === meName ? " me" : ""));
      li.append(el("span", null, p.name));
      if (!p.online) li.append(el("small", null, "연결 끊김"));
      if (onKick) {
        const x = el("button", "kick", "✕");
        x.title = `${p.name} 내보내기`;
        x.onclick = () => onKick(p);
        li.append(x);
      }
      return li;
    }));
  }

  // QR 코드 (vendor/qrcode.js, MIT). 크기는 CSS 로 맞춘다.
  function qr(text) {
    const box = el("div", "qr");
    if (typeof qrcode !== "function") { box.textContent = "QR 코드를 만들 수 없습니다."; return box; }
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true, alt: "참가 링크 QR 코드" });
    return box;
  }

  return { $, el, toast, qr, copy, clock, timerText, nextHint, rankLabel, renderHints, scoreTable, resultCard, openTop, playerChips };
})();
