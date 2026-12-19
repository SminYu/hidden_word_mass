// 방장(관리자) — 연결을 받고, 문제를 불러와 모든 추측을 채점하는 심판.
// 참가자 브라우저는 퍼즐 파일을 받지 않는다. 정답은 방장 브라우저에만 있다.
window.Host = (() => {
  "use strict";
  const { $, el, toast } = UI;
  const q = new URLSearchParams(location.search);
  const MAX_PLAYERS = 30;
  const HINT_SEC = Math.max(5, Number(q.get("hintsec")) || 30);  // 힌트 주기 (?hintsec= 는 시험용)
  const HINT_PTS = 2, SOLVE_PTS = 10;
  const NAME_MAX = 12;
  // 출제할 문제 세트 (data/<세트>/, config.json). hidden_word 의 예비 무한 모드 세트 inf3:
  // 매일 문제·무한 모드(inf)·inf2 와 정답·어근 묶음이 겹치지 않는다. 바꾸려면 이 이름만 고치면 된다.
  const PUZZLE_SET = "inf3";
  const PROTO = 1;

  let base = null;       // 표제어·설정 (engine.js)
  let pset = null;       // 문제 세트 { name, dir, key, count }
  let signal = null;     // 신호 교환 (net.js)
  let code = "";
  const players = new Map();  // pid → 참가자
  // 참가자 = { pid, token, name, conn, online, score, r: 이번 라운드 기록 }
  // r = { guesses: Map(단어 → {rank, score, family, correct, at}), best, count, hint, solve }
  const game = { phase: "lobby", total: 5, limit: 300, no: 0 };  // phase: lobby | playing | break | over
  let R = null;          // 지금(또는 방금 끝난) 라운드
  let tick = null;

  // ------------------------------------------------------------ 보내기
  const send = (p, m) => { if (p.online && p.conn) p.conn.send(m); };
  const broadcast = (m) => players.forEach((p) => send(p, m));
  const roster = () => [...players.values()].map((p) => ({ name: p.name, online: p.online }));
  const sendRoster = () => broadcast({ t: "roster", players: roster() });
  const elapsed = () => (R ? (R.endedAt || Date.now()) - R.start : 0);

  const newRound = () => ({ guesses: new Map(), best: null, count: 0, hint: 0, solve: 0 });

  // ------------------------------------------------------------ 연결
  async function onOffer(sid, _name, offer, sendAnswer) {
    try {
      const { pc, channel, answer } = await HWNet.acceptOffer(offer);
      await sendAnswer(answer);
      const ch = await HWNet.waitOpen(await channel);
      attach(new HWNet.Conn(pc, ch));
      signal?.forget(sid);
    } catch (e) {
      console.warn("연결 실패", e);
    }
  }

  function attach(conn) {
    let pid = null;
    conn.onmessage = (m) => {
      if (!pid) {
        if (m.t === "hello") pid = hello(conn, m);
        return;
      }
      const p = players.get(pid);
      if (p && p.conn === conn) onMessage(p, m);
    };
    conn.onclose = () => {
      const p = pid && players.get(pid);
      if (!p || p.conn !== conn) return;
      p.online = false;
      p.conn = null;
      sendRoster();
      render();
    };
  }

  const cleanName = (s) => String(s || "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

  function reject(conn, msg) {
    conn.send({ t: "reject", msg });
    setTimeout(() => conn.close(), 500);
    return null;
  }

  function hello(conn, m) {
    if (m.proto !== PROTO) return reject(conn, "버전이 다릅니다. 페이지를 새로 고침하세요.");
    const name = cleanName(m.name);
    if (!name) return reject(conn, "닉네임을 입력하세요.");
    // 다시 연결: 같은 탭이 보관한 pid·token 이 맞으면 점수·추측 기록을 이어 간다
    let p = typeof m.pid === "string" ? players.get(m.pid) : null;
    if (!(p && p.token === m.token)) p = null;
    const other = [...players.values()].find((x) => x.name === name && x !== p);
    if (!p && other && !other.online) p = other;  // 연결이 끊긴 같은 닉네임은 이어받기 (기기를 바꾼 경우)
    else if (other) return reject(conn, `‘${name}’은(는) 이미 쓰고 있는 닉네임입니다.`);
    if (!p) {
      if (players.size >= MAX_PLAYERS) return reject(conn, `방이 가득 찼습니다 (최대 ${MAX_PLAYERS}명).`);
      p = { pid: HWNet.randId(12), token: HWNet.randId(16), name, score: 0, r: newRound() };
      players.set(p.pid, p);
    }
    if (p.conn && p.conn !== conn) p.conn.close();
    p.conn = conn;
    p.online = true;
    p.name = name;
    conn.send({ t: "welcome", pid: p.pid, token: p.token, name: p.name, ...snapshot(p) });
    sendRoster();
    render();
    return p.pid;
  }

  // 들어오거나 다시 연결한 참가자에게 지금 상태를 그대로 보낸다
  function snapshot(p) {
    const s = { phase: game.phase, total: game.total, players: roster() };
    if (R && game.phase !== "lobby") {
      s.round = roundInfo();
      s.hints = R.hints;
      s.mine = [...p.r.guesses].map(([w, g]) => ({ w, ...g }));
      if (R.endMsg) { s.end = R.endMsg; s.top = R.top; }
    }
    return s;
  }

  const roundInfo = () => ({
    no: R.no, total: game.total, s1: R.z.s1, s10: R.z.s10, s1000: R.z.s1000,
    limit: R.limit, hintSec: HINT_SEC, elapsed: elapsed(),
  });

  // ------------------------------------------------------------ 참가자 메시지
  function onMessage(p, m) {
    if (m.t === "guess") guess(p, HW.norm(String(m.w || "")).slice(0, 20));
  }

  function guess(p, w) {
    if (!w) return;
    if (!R) return p.conn.send({ t: "err", w, msg: "아직 라운드가 시작되지 않았습니다." });
    let r;
    try { r = HW.evalGuess(R.z, w); } catch (e) { return p.conn.send({ t: "err", w, msg: e.message }); }
    const g = { score: r.score, rank: r.rank, family: r.family, correct: r.correct };
    if (R.endMsg) {  // 라운드가 끝난 뒤: 순위 확인용, 기록·점수에 안 들어감
      return p.conn.send({ t: "res", w, ...g, after: true });
    }
    if (p.r.guesses.has(w)) return p.conn.send({ t: "err", w, msg: `‘${w}’은(는) 이미 추측한 단어입니다.` });
    g.at = elapsed();
    p.r.guesses.set(w, g);
    p.r.count++;
    if (better(g, p.r.best)) p.r.best = { ...g, w };
    p.conn.send({ t: "res", w, ...g, idx: p.r.count });
    if (g.correct && !R.solver) {
      R.solver = p;
      R.solveAt = g.at;
      p.r.solve = SOLVE_PTS;
      endRound("solved");
      return;
    }
    render();
  }

  // 정답 > 파생어(🔥) > 순위가 높은 단어
  const level = (g) => (g.correct ? 2 : g.family ? 1 : 0);
  function better(a, b) {
    if (!b) return true;
    if (level(a) !== level(b)) return level(a) > level(b);
    if (level(a)) return a.at < b.at;
    return a.rank < b.rank;
  }

  // ------------------------------------------------------------ 힌트 (30초마다)
  // 지금까지 모든 참가자의 추측 중 정답과 가장 가까운 단어를 공개한다.
  // 단, 직전 힌트보다 더 가까운(순위가 높은) 추측이 없으면 이번 회차는 건너뛴다 (힌트·점수 없음).
  // 정답·파생어는 정답을 그대로 알려 주므로 제외. 같은 단어를 여럿이 넣었으면 먼저 넣은 사람.
  function giveHint() {
    if (!R || R.endMsg) return;
    R.ticks++;
    const at = R.ticks * HINT_SEC * 1000;
    const bar = R.hints.length ? R.hints[R.hints.length - 1].rank : Infinity;  // 직전 힌트 순위
    let best = null;
    for (const p of players.values()) {
      for (const [w, g] of p.r.guesses) {
        if (g.correct || g.family || g.rank >= bar) continue;
        if (!best || g.rank < best.g.rank || (g.rank === best.g.rank && g.at < best.g.at)) best = { p, w, g };
      }
    }
    if (!best) {
      broadcast({ t: "nohint", no: R.no, at });
      render();
      return;
    }
    best.p.r.hint += HINT_PTS;
    const h = { k: R.hints.length + 1, at, w: best.w, score: best.g.score, rank: best.g.rank, by: best.p.name };
    R.hints.push(h);
    broadcast({ t: "hint", no: R.no, h });
    render();
  }

  // ------------------------------------------------------------ 라운드
  function usedList() {
    try { return JSON.parse(localStorage.getItem(`hwm:used:${pset.name}`)) || []; } catch (_) { return []; }
  }
  // 문제 세트(PUZZLE_SET) 중 이 브라우저에서 아직 안 낸 것을 무작위로
  function pickPuzzle() {
    const count = pset.count;
    let used = usedList().filter((n) => n >= 1 && n <= count);
    if (used.length >= count) used = [];
    const set = new Set(used);
    const open = [];
    for (let n = 1; n <= count; n++) if (!set.has(n)) open.push(n);
    const n = open[Math.floor(Math.random() * open.length)];
    used.push(n);
    localStorage.setItem(`hwm:used:${pset.name}`, JSON.stringify(used));
    return n;
  }

  async function startRound() {
    const n = pickPuzzle();
    $("#next-btn").disabled = true;
    let z;
    try { z = await HW.loadPuzzle(base, n, pset); }
    catch (e) { toast(e.message); $("#next-btn").disabled = false; return; }
    finally { $("#next-btn").disabled = false; }
    game.no++;
    game.phase = "playing";
    players.forEach((p) => { p.r = newRound(); });
    R = { no: game.no, n, z, start: Date.now(), limit: game.limit, hints: [], ticks: 0, solver: null, endMsg: null };
    broadcast({ t: "round", round: roundInfo() });
    clearInterval(tick);
    tick = setInterval(onTick, 250);
    render();
  }

  function onTick() {
    if (!R || R.endMsg) return;
    const t = elapsed();
    if (R.limit && t >= R.limit * 1000) { endRound("time"); return; }
    while (t >= (R.ticks + 1) * HINT_SEC * 1000) giveHint();
    renderClock();
  }

  function endRound(reason) {
    if (!R || R.endMsg) return;
    R.endedAt = Date.now();
    clearInterval(tick);
    const all = [...players.values()];
    all.forEach((p) => { p.score += p.r.hint + p.r.solve; });
    const table = all
      .map((p) => ({ name: p.name, online: p.online, hint: p.r.hint, solve: p.r.solve, gain: p.r.hint + p.r.solve, score: p.score }))
      .sort((a, b) => b.score - a.score || b.gain - a.gain || a.name.localeCompare(b.name));
    const info = HW.answerInfo(R.z);
    const { top, ...answer } = info;
    game.phase = game.no >= game.total ? "over" : "break";
    R.top = top;
    R.endMsg = {
      t: "end", no: R.no, total: game.total, last: game.phase === "over", reason,
      solver: R.solver ? R.solver.name : null, solveAt: R.solveAt || null, answer, table,
    };
    broadcast(R.endMsg);
    broadcast({ t: "top", no: R.no, top });
    render();
  }

  function startGame() {
    if (!base) return;
    const n = parseInt($("#set-rounds").value, 10);
    game.total = Math.max(1, Math.min(30, Number.isInteger(n) ? n : 5));
    game.limit = parseInt($("#set-limit").value, 10) || 0;
    game.no = 0;
    // 연결이 끊긴 채로 남은 참가자는 새 게임에서 뺀다
    players.forEach((p) => { if (!p.online) players.delete(p.pid); p.score = 0; p.r = newRound(); });
    sendRoster();
    startRound();
  }

  function newGame() {
    game.phase = "lobby";
    game.no = 0;
    R = null;
    players.forEach((p) => { if (!p.online) players.delete(p.pid); p.score = 0; p.r = newRound(); });
    broadcast({ t: "lobby", players: roster() });
    render();
  }

  function kick(name) {
    const p = [...players.values()].find((x) => x.name === name);
    if (!p || !confirm(`${p.name} 님을 내보낼까요?`)) return;
    if (p.conn) { p.conn.send({ t: "kicked" }); const c = p.conn; setTimeout(() => c.close(), 300); }
    players.delete(p.pid);
    sendRoster();
    render();
  }

  // ------------------------------------------------------------ 화면
  // 실시간 순위: 정답 > 🔥 > 가장 가까운 단어 순위, 같으면 먼저 기록한 사람
  function liveRows() {
    return [...players.values()].sort((a, b) => {
      const x = a.r.best, y = b.r.best;
      if (!x || !y) return (x ? -1 : 0) + (y ? 1 : 0) || a.name.localeCompare(b.name);
      if (better(x, y)) return -1;
      if (better(y, x)) return 1;
      return x.at - y.at;
    });
  }

  function renderClock() {
    if (!R) return;
    const t = elapsed();
    const tm = UI.timerText(t, R.limit);
    $("#a-timer-cap").textContent = tm.cap;
    $("#a-timer").textContent = tm.text;
    $("#a-next-hint").textContent = R.endMsg ? "-" : UI.nextHint(t, HINT_SEC);
  }

  let queued = false;
  function render() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }

  function draw() {
    const list = roster();
    $("#player-count").textContent = `${list.filter((p) => p.online).length}${list.length ? ` / ${list.length}` : ""}`;
    const lobby = game.phase === "lobby";
    $("#a-lobby").hidden = !lobby;
    $("#a-round").hidden = lobby || !R;
    $("#a-result").hidden = lobby || !R || !R.endMsg;
    if (lobby) {
      UI.playerChips("#a-players", list, { onKick: (p) => kick(p.name) });
      $("#a-players-empty").hidden = list.length > 0;
      const online = list.filter((p) => p.online).length;
      $("#start-btn").disabled = !base || online < 1;
      $("#lobby-msg").textContent = !base ? "문제 데이터를 불러오는 중…"
        : online < 5 ? `참가자 ${online}명 · 5명 이상일 때 가장 재미있습니다.` : `참가자 ${online}명 · 시작할 수 있습니다.`;
      return;
    }
    if (!R) return;
    $("#a-round-no").textContent = `${R.no} / ${game.total}`;
    $("#a-s1").textContent = HW.fmt(R.z.s1);
    $("#a-s10").textContent = HW.fmt(R.z.s10);
    $("#a-s1000").textContent = HW.fmt(R.z.s1000);
    $("#a-answer").textContent = R.z.meta.word;
    $("#end-round-btn").hidden = !!R.endMsg;
    $("#reveal-btn").hidden = !!R.endMsg;
    if (R.endMsg) $("#a-answer").hidden = true;
    renderClock();
    // 실시간 순위 (단어는 숨기고 순위만)
    $("#a-live").replaceChildren(...liveRows().map((p, i) => {
      const tr = el("tr");
      if (!p.online) tr.className = "off";
      if (p.r.best?.correct) tr.classList.add("correct");
      const b = p.r.best;
      const cell = HW.proxCell(b ? { ...b, rank: b.rank } : {});
      if (!b) { cell.querySelector(".lbl").textContent = "-"; }
      else if (b.rank > HW.TOP) cell.querySelector(".lbl").textContent = `${b.rank.toLocaleString()}위`;
      tr.append(
        el("td", "c-no", b ? String(i + 1) : ""),
        el("td", "word", p.name + (p.online ? "" : " (끊김)") + (p.r.hint ? ` 💡${p.r.hint / HINT_PTS}` : "")),
        cell,
        el("td", "c-cnt", String(p.r.count)),
      );
      return tr;
    }));
    UI.renderHints("#a-hints", "#a-hints-empty", R.hints);
    if (R.endMsg) {
      $("#a-result-card").replaceChildren(UI.resultCard(R.endMsg, { onTop: () => UI.openTop(R.endMsg.answer.word, R.top) }));
      $("#next-btn").hidden = game.phase !== "break";
      $("#new-game-btn").hidden = game.phase !== "over";
      $("#next-btn").textContent = `다음 라운드 (${R.no + 1} / ${game.total})`;
    }
  }

  // ------------------------------------------------------------ 시작
  async function open() {
    $("#join").hidden = true;
    $("#admin").hidden = false;
    document.body.classList.add("is-admin");
    $("#start-btn").onclick = startGame;
    $("#next-btn").onclick = startRound;
    $("#new-game-btn").onclick = newGame;
    $("#end-round-btn").onclick = () => { if (confirm("이번 라운드를 끝내고 정답을 공개할까요?")) endRound("admin"); };
    $("#reveal-btn").onclick = () => {
      const a = $("#a-answer");
      a.hidden = !a.hidden;
      $("#reveal-btn").textContent = a.hidden ? "정답 보기" : "정답 숨기기";
    };
    $("#copy-code").onclick = () => code && UI.copy(code, "방 코드를 복사했습니다");
    $("#copy-link").onclick = () => code && UI.copy(inviteLink(), "초대 링크를 복사했습니다");
    $("#show-qr").onclick = () => code && $("#dlg-qr").showModal();
    $("#show-qr").disabled = true;
    $("#site-url").textContent = siteURL();
    $("#host-manual-btn").onclick = manualAnswer;
    window.addEventListener("beforeunload", (e) => {
      if (players.size) { e.preventDefault(); e.returnValue = ""; }
    });
    window.addEventListener("pagehide", () => { broadcast({ t: "bye" }); signal?.closeRoom(); });
    render();

    HW.loadBase()
      .then((b) => { pset = HW.puzzleSet(b.cfg, PUZZLE_SET); base = b; render(); })
      .catch((e) => { $("#lobby-msg").textContent = e.message; });

    signal = HWNet.signal();
    if (!signal) {
      $("#room-code").textContent = "수동";
      $("#join-guide").hidden = true;
      $("#admin-signal").textContent = "방 코드 서버(Firebase)를 쓸 수 없어 수동 연결만 가능합니다. 아래 ‘수동 연결로 참가자 받기’를 쓰세요.";
      $("#host-manual").open = true;
      return;
    }
    try {
      code = await signal.createRoom("admin", (sid, name, offer) =>
        onOffer(sid, name, offer, (answer) => signal.answer(sid, answer)));
      $("#room-code").textContent = code;
      showJoinGuide();
      $("#admin-signal").textContent = "참가자에게 방 코드나 초대 링크를 알려 주세요. 이 창을 닫으면 방이 사라집니다.";
      history.replaceState(null, "", `${location.pathname}?admin${signal.kind === "local" ? "&signal=local" : ""}`);
    } catch (e) {
      console.warn(e);
      $("#room-code").textContent = "수동";
      $("#join-guide").hidden = true;
      $("#admin-signal").textContent = `방을 만들지 못했습니다 (${e.message}). 수동 연결을 쓰거나 Firestore 규칙을 확인하세요.`;
      $("#host-manual").open = true;
    }
  }

  // 참가 주소 (검색 문자열 없이): 예) https://sminyu.github.io/hidden_word_mass/
  const siteURL = () => `${location.host}${location.pathname.replace(/index\.html$/, "")}`;

  // 방 코드 + QR 코드 참가 안내 (대기실 카드, 크게 보기 대화상자)
  function showJoinGuide() {
    const link = inviteLink();
    $("#lobby-qr").replaceChildren(UI.qr(link));
    $("#big-qr").replaceChildren(UI.qr(link));
    $("#code-inline").textContent = code;
    $("#big-code").textContent = code;
    $("#big-url").textContent = `QR을 찍거나 ${siteURL()} 에서 방 코드를 입력하세요`;
    $("#show-qr").disabled = false;
  }

  function inviteLink() {
    const u = new URL(location.href);
    u.search = "";
    u.searchParams.set("room", code);
    if (signal?.kind === "local") u.searchParams.set("signal", "local");
    return u.toString();
  }

  async function manualAnswer() {
    const btn = $("#host-manual-btn");
    btn.disabled = true;
    try {
      const p = await HWNet.decode($("#host-manual-offer").value);
      const { pc, channel, answer } = await HWNet.acceptOffer(p.d);
      $("#host-manual-answer").value = await HWNet.encode({ d: answer });
      $("#host-manual-offer").value = "";
      toast("응답 코드를 참가자에게 전달하세요");
      HWNet.waitOpen(await channel).then((ch) => attach(new HWNet.Conn(pc, ch))).catch((e) => toast(e.message));
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  return { open };
})();
