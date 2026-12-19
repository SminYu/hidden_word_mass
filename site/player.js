// 참가자 — 방장에게 단어를 보내고 채점 결과·힌트·점수를 받아 보여 준다.
window.Player = (() => {
  "use strict";
  const { $, el, toast } = UI;
  const PROTO = 1;

  let conn = null;
  let code = "";        // 방 코드 (수동 연결이면 "")
  let name = "";
  let ended = false;    // 내보내졌거나 방이 닫혀 다시 연결하지 않음
  let phase = "lobby";
  let total = 0;
  let round = null;     // { no, total, s1, s10, s1000, limit, hintSec, t0 (이 기기 기준 시작 시각) }
  let hints = [];
  let mine = [];        // [{w, score, rank, family, correct, idx, after}]
  let latest = null;
  let endMsg = null;
  let top = null;
  let roster = [];
  const pending = new Set();

  const sessKey = () => `hwm:s:${code || "manual"}`;
  const session = () => { try { return JSON.parse(sessionStorage.getItem(sessKey())) || {}; } catch (_) { return {}; } };
  // 시스템 시각 기준 (performance.now 는 일부 휴대폰에서 화면이 꺼진 동안 멈춰 시계가 밀린다).
  // 기기 시계가 틀려도 상관없도록 관리자가 보낸 '경과 시간'과의 차이(t0)만 쓴다.
  const now = () => Date.now();
  const elapsed = () => (round ? round.frozen ?? now() - round.t0 : 0);  // 라운드가 끝나면 멈춤

  function msg(text, ok = false) {
    const m = $("#message");
    m.textContent = text || "";
    m.classList.toggle("ok", ok);
  }
  function joinMsg(text) { $("#join-msg").textContent = text || ""; }

  // ------------------------------------------------------------ 연결
  function readForm() {
    name = $("#join-name").value.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 12);
    if (!name) { joinMsg("닉네임을 입력하세요."); $("#join-name").focus(); return false; }
    localStorage.setItem("hwm:name", name);
    return true;
  }

  async function join() {
    if (!readForm()) return;
    code = HWNet.normCode($("#join-code").value);
    $("#join-code").value = code;
    if (code.length !== HWNet.CODE_LEN) { joinMsg("6자리 방 코드를 입력하세요."); $("#join-code").focus(); return; }
    await connectByCode();
  }

  async function connectByCode() {
    const signal = HWNet.signal();
    if (!signal) {
      joinMsg("방 코드 연결을 쓸 수 없습니다. 아래 수동 연결을 이용하세요.");
      $("#join-manual").open = true;
      return;
    }
    $("#join-btn").disabled = true;
    $("#reconnect-btn").disabled = true;
    joinMsg("연결하는 중…");
    try {
      const { pc, channel, offer } = await HWNet.makeOffer();
      const answer = await signal.join(code, HWNet.randId(12), name, offer);
      await pc.setRemoteDescription(answer);
      await HWNet.waitOpen(channel);
      start(new HWNet.Conn(pc, channel));
    } catch (e) {
      joinMsg(e.message);
      if (!$("#player").hidden) toast(e.message);
    } finally {
      signal.close();
      $("#join-btn").disabled = false;
      $("#reconnect-btn").disabled = false;
    }
  }

  let manualPc = null, manualCh = null;
  async function manualOffer() {
    if (!readForm()) return;
    code = "";
    const btn = $("#manual-offer-btn");
    btn.disabled = true;
    try {
      const { pc, channel, offer } = await HWNet.makeOffer();
      manualPc = pc;
      manualCh = channel;
      $("#manual-offer").value = await HWNet.encode({ d: offer, name });
      joinMsg("연결 코드를 방장에게 보내고, 받은 응답 코드를 붙여넣으세요.");
    } catch (e) { joinMsg(e.message); } finally { btn.disabled = false; }
  }
  async function manualConnect() {
    if (!manualPc) { joinMsg("먼저 내 연결 코드를 만드세요."); return; }
    try {
      const p = await HWNet.decode($("#manual-answer").value);
      await manualPc.setRemoteDescription(p.d);
      joinMsg("연결하는 중…");
      await HWNet.waitOpen(manualCh);
      start(new HWNet.Conn(manualPc, manualCh));
    } catch (e) { joinMsg(e.message); }
  }

  function start(c) {
    conn = c;
    ended = false;
    conn.onmessage = onMessage;
    conn.onclose = () => {
      if (conn !== c) return;
      conn = null;
      if (ended) return;
      $("#p-conn").hidden = false;
      $("#reconnect-btn").hidden = !code;
      msg("방장과 연결이 끊어졌습니다.");
    };
    const s = session();
    conn.send({ t: "hello", proto: PROTO, name, pid: s.pid, token: s.token });
  }

  function leave(text) {
    ended = true;
    conn?.close();
    conn = null;
    $("#player").hidden = true;
    $("#join").hidden = false;
    joinMsg(text);
  }

  // ------------------------------------------------------------ 메시지
  function onMessage(m) {
    switch (m.t) {
      case "reject":
        conn = null;  // 곧 방장이 연결을 닫는다: 끊김 경고를 띄우지 않음
        $("#player").hidden = true;
        $("#join").hidden = false;
        joinMsg(m.msg);
        break;
      case "welcome":
        sessionStorage.setItem(sessKey(), JSON.stringify({ pid: m.pid, token: m.token, name: m.name }));
        name = m.name;
        joinMsg("");
        $("#join").hidden = true;
        $("#player").hidden = false;
        $("#p-conn").hidden = true;
        $("#p-name").textContent = name;
        if (code) history.replaceState(null, "", `${location.pathname}?room=${code}${location.search.includes("signal=local") ? "&signal=local" : ""}`);
        applySnapshot(m);
        break;
      case "roster":
        roster = m.players;
        renderWait();
        break;
      case "lobby":
        phase = "lobby";
        roster = m.players;
        round = null; endMsg = null; top = null; hints = []; mine = []; latest = null;
        render();
        break;
      case "round":
        newRound(m.round);
        render();
        $("#guess").focus();
        break;
      case "res": {
        pending.delete(m.w);
        if (!round) break;
        const g = { w: m.w, score: m.score, rank: m.rank, family: m.family, correct: m.correct };
        if (m.after) { g.after = true; g.idx = mine.filter((x) => x.after).length + 1; }
        else g.idx = m.idx;
        mine.push(g);
        latest = g;
        if (g.after) msg(g.correct ? "정답입니다. (라운드가 끝난 뒤라 점수에는 들어가지 않습니다)" : "", true);
        else if (g.family) msg("🔥 정답과 어근이 같은 단어입니다! 기본 형태를 떠올려 보세요.", true);
        else msg("");
        renderBoard();
        break;
      }
      case "err":
        pending.delete(m.w);
        msg(m.msg);
        break;
      case "hint":
        if (!round || m.no !== round.no) break;
        resync(m.h.at);
        hints.push(m.h);
        latest = mine.find((g) => g.w === m.h.w) || hintRow(m.h);
        renderBoard();
        toast(`💡 힌트: ‘${m.h.w}’ (${m.h.by} +2점)`);
        break;
      case "nohint":
        if (!round || m.no !== round.no) break;
        resync(m.at);
        toast("더 가까운 추측이 없어 이번 힌트는 건너뜁니다");
        break;
      case "end":
        if (round) round.frozen = elapsed();
        endMsg = m;
        phase = m.last ? "over" : "break";
        render();
        break;
      case "top":
        if (endMsg && m.no === endMsg.no) top = m.top;
        renderResult();
        break;
      case "kicked":
        sessionStorage.removeItem(sessKey());
        leave("방장이 방에서 내보냈습니다.");
        break;
      case "bye":
        leave("방장이 방을 닫았습니다.");
        break;
    }
  }

  // 힌트 회차(관리자 기준 at 밀리초)마다 시계를 관리자에 맞춘다: 화면이 꺼졌다 켜진 휴대폰의 밀림 보정
  function resync(at) {
    if (!round || round.frozen !== undefined || typeof at !== "number") return;
    round.t0 = now() - at;
    renderClock();
  }

  function newRound(r) {
    round = { ...r, t0: now() - r.elapsed };
    total = r.total;
    phase = "playing";
    hints = []; mine = []; latest = null; endMsg = null; top = null;
    pending.clear();
    msg("");
  }

  function applySnapshot(m) {
    phase = m.phase;
    total = m.total;
    roster = m.players || [];
    round = null; endMsg = null; top = null; hints = []; mine = []; latest = null;
    if (m.round) {
      newRound(m.round);
      phase = m.phase;
      hints = m.hints || [];
      mine = (m.mine || []).sort((a, b) => a.at - b.at).map((g, i) => ({ ...g, idx: i + 1 }));
      if (m.end) { endMsg = m.end; top = m.top || null; round.frozen = m.round.elapsed; }
    }
    render();
  }

  // ------------------------------------------------------------ 추측
  function submit() {
    const input = $("#guess");
    const w = HW.norm(input.value);
    if (!w || !round) return;
    if (!conn) { msg("방장과 연결되어 있지 않습니다."); return; }
    const dup = mine.find((g) => g.w === w);
    const hh = hintOf(w);
    if (dup || hh) {
      latest = dup || hintRow(hh);
      msg(dup ? `‘${w}’은(는) 이미 추측한 단어입니다.` : `‘${w}’은(는) 이미 힌트로 공개된 단어입니다.`);
      input.value = "";
      renderBoard();
      return;
    }
    if (pending.has(w)) return;
    pending.add(w);
    conn.send({ t: "guess", w });
    input.value = "";
    input.focus();
  }

  // ------------------------------------------------------------ 화면
  // 힌트는 hidden_word 처럼 추측 표 안에 💡 줄로 넣는다.
  // 내가 이미 넣은 단어가 힌트가 되면 따로 줄을 만들지 않는다. 제공자·시각은 마우스를 올리면 보인다.
  const hintOf = (w) => hints.find((h) => h.w === w);
  const hintRow = (h) => ({ w: h.w, score: h.score, rank: h.rank, hint: h });
  function boardRows() {
    const own = new Set(mine.map((g) => g.w));
    return [...mine, ...hints.filter((h) => !own.has(h.w)).map(hintRow)];
  }

  function row(g) {
    const tr = el("tr");
    if (g.correct) tr.className = "correct";
    if (g.after) tr.classList.add("after");
    const no = el("td", "c-no", g.hint ? "💡" : g.after ? `+${g.idx}` : String(g.idx));
    if (g.after) no.title = "라운드가 끝난 뒤 추측 (점수에 들어가지 않음)";
    const word = el("td", "word", g.w);
    const h = g.hint || hintOf(g.w);
    if (h) {
      const t = `힌트 ${h.k} · ${UI.clock(h.at)} 공개 · ${h.by} +2점`;
      no.title = t;
      word.title = t;
    }
    tr.append(no, word, el("td", "c-score", HW.fmt(g.score)), HW.proxCell(g));
    return tr;
  }

  function renderBoard() {
    const rows = boardRows();
    const list = rows.sort((a, b) => (b.correct - a.correct) || (b.score - a.score));
    $("#latest").replaceChildren(latest ? row(latest) : "");
    $("#list").replaceChildren(...list.map(row));
    $("#empty").hidden = rows.length > 0;
    $("#guesses").hidden = rows.length === 0;
  }

  function renderWait() {
    UI.playerChips("#p-players", roster, { meName: name });
  }

  function renderResult() {
    const box = $("#p-result-card");
    if (!endMsg) { box.replaceChildren(); return; }
    const guessed = new Set(mine.map((g) => g.w));
    const card = UI.resultCard(endMsg, {
      meName: name,
      onTop: top ? () => UI.openTop(endMsg.answer.word, top, guessed) : null,
    });
    card.append(el("p", "meta wait-next", endMsg.last
      ? "모든 라운드가 끝났습니다. 수고하셨습니다!"
      : "방장이 다음 라운드를 시작하기를 기다리는 중입니다. 그동안 단어를 넣어 순위를 확인할 수 있습니다."));
    box.replaceChildren(card);
  }

  function renderClock() {
    if (!round) {
      ["#p-round-no", "#p-timer", "#p-next-hint"].forEach((s) => { $(s).textContent = "-"; });
      return;
    }
    $("#p-round-no").textContent = `${round.no} / ${total}`;
    const t = elapsed();
    const tm = UI.timerText(t, round.limit);
    $("#p-timer-cap").textContent = tm.cap;
    $("#p-timer").textContent = tm.text;
    $("#p-next-hint").textContent = endMsg ? "-" : UI.nextHint(t, round.hintSec);
  }

  function render() {
    const inRound = !!round && phase !== "lobby";
    $("#p-wait").hidden = inRound;
    $("#p-round").hidden = !inRound;
    renderWait();
    renderClock();
    if (!inRound) return;
    $("#p-s1").textContent = HW.fmt(round.s1);
    $("#p-s10").textContent = HW.fmt(round.s10);
    $("#p-s1000").textContent = HW.fmt(round.s1000);
    $("#guess").placeholder = endMsg ? "다른 단어의 순위도 확인" : "추측할 단어를 입력하세요";
    renderResult();
    renderBoard();
  }

  // ------------------------------------------------------------ 시작
  function bind() {
    $("#join-btn").onclick = join;
    $("#join-code").addEventListener("input", (e) => { e.target.value = HWNet.normCode(e.target.value); });
    [$("#join-name"), $("#join-code")].forEach((i) => i.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); join(); }
    }));
    $("#manual-offer-btn").onclick = manualOffer;
    $("#manual-connect-btn").onclick = manualConnect;
    $("#reconnect-btn").onclick = connectByCode;
    $("#submit").onclick = submit;
    $("#guess").addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (e.isComposing || e.keyCode === 229) return;  // 한글 조합 중 Enter 중복 방지
      e.preventDefault();
      submit();
    });
    // 시계는 페이지가 열려 있는 동안 계속 돈다 (방을 나갔다 다시 들어와도 멈추지 않게)
    setInterval(renderClock, 250);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) renderClock(); });
    $("#join-name").value = localStorage.getItem("hwm:name") || "";
    const room = HWNet.normCode(new URLSearchParams(location.search).get("room"));
    if (room) {
      $("#join-code").value = room;
      $("#join-title").textContent = `방 ${room}에 참가`;
      code = room;
      // 이 탭에서 이미 참가했던 방이면(새로 고침 등) 같은 닉네임으로 바로 다시 연결
      const s = session();
      if (s.pid && s.name) {
        $("#join-name").value = s.name;
        join();
        return;
      }
    }
    ($("#join-name").value && room ? $("#join-btn") : !$("#join-name").value ? $("#join-name") : $("#join-code")).focus();
  }

  return { bind };
})();
