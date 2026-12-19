// 히든 워드 퍼즐 엔진 — 방장 브라우저가 문제를 풀어 점수를 계산한다 (hidden_word 의 app.js 에서 분리).
// 데이터: data/words.json, data/config.json, data/<세트>/NNNN.bin (build_puzzles.py 가 생성)
// 참가자 화면은 데이터를 받지 않고 표시 함수(proxCell 등)만 쓴다.
window.HW = (() => {
  "use strict";
  const TOP = 1000;
  const ANSWER = 10000, FAMILY = -32768;
  const INF_KEY = 1000000;  // build_puzzles.py 의 INF_KEY (무한 모드 키스트림 번호 = n + INF_KEY)

  // 문제 세트 → { name, dir, key(키스트림 번호 = 문제 번호 + key), count }
  //   "p"   : 매일 문제 (key 0, cfg.count)
  //   "inf" : 무한 모드 (key 1,000,000, cfg.inf)
  //   그 밖 : 예비 세트 inf2·inf3 … (cfg.spare 의 key·count)
  function puzzleSet(cfg, name) {
    if (name === "p") return { name, dir: "p", key: 0, count: cfg.count };
    if (name === "inf") return { name, dir: "inf", key: INF_KEY, count: cfg.inf.count };
    const s = (cfg.spare || []).find((x) => x.name === name);
    if (!s) throw new Error(`문제 세트 ‘${name}’이(가) config.json 에 없습니다.`);
    return { name, dir: name, key: s.key, count: s.count };
  }

  async function getJSON(path) {
    const r = await fetch(path, { cache: "no-cache" });
    if (!r.ok) throw new Error(`데이터를 불러오지 못했습니다 (${path})`);
    return r.json();
  }

  // 표제어 목록과 설정: { cfg, words, index: Map(단어 → 번호) }
  async function loadBase() {
    const [cfg, words] = await Promise.all([getJSON("data/config.json"), getJSON("data/words.json")]);
    return { cfg, words, index: new Map(words.map((w, i) => [w, i])) };
  }

  function todayN(cfg) {
    const kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);  // 한국 시간 날짜
    const d = Math.round((Date.parse(kst) - Date.parse(cfg.start)) / 864e5) + 1;
    return Math.max(1, Math.min(d, cfg.count));
  }

  const dateOf = (cfg, n) => new Date(Date.parse(cfg.start) + (n - 1) * 864e5).toISOString().slice(0, 10);

  function unmask(buf, n) {
    // build_puzzles.py 의 keystream() 과 같은 xorshift32
    const b = new Uint8Array(buf);
    let x = ((Math.imul(n, 0x9E3779B1) ^ 0x5EED1234) >>> 0) || 1;
    for (let i = 0; i < b.length; i += 4) {
      x = (x ^ (x << 13)) >>> 0;
      x = (x ^ (x >>> 17)) >>> 0;
      x = (x ^ (x << 5)) >>> 0;
      for (let k = 0; k < 4 && i + k < b.length; k++) b[i + k] ^= (x >>> (8 * k)) & 255;
    }
    return b;
  }

  // 퍼즐 하나를 불러온다. set = puzzleSet() 의 결과
  async function loadPuzzle(base, n, set) {
    const r = await fetch(`data/${set.dir}/${String(n).padStart(4, "0")}.bin`, { cache: "no-cache" });
    if (!r.ok) throw new Error("없는 문제입니다.");
    const b = unmask(await r.arrayBuffer(), n + set.key);
    if (String.fromCharCode(...b.subarray(0, 4)) !== "GKP1") throw new Error("퍼즐 파일이 올바르지 않습니다.");
    const len = new DataView(b.buffer).getUint32(4, true);
    const meta = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len)));
    const scores = new Int16Array(b.buffer.slice(8 + len));
    const ranked = [];
    for (let i = 0; i < scores.length; i++) if (scores[i] !== ANSWER && scores[i] !== FAMILY) ranked.push(i);
    ranked.sort((a, c) => scores[c] - scores[a] || a - c);
    const rank = new Int32Array(scores.length);
    ranked.forEach((i, k) => { rank[i] = k + 1; });
    return {
      n, set: set.name, base, meta, scores, rank, order: ranked, fam: new Map(meta.fam),
      s1: scores[ranked[0]] / 100, s10: scores[ranked[9]] / 100, s1000: scores[ranked[999]] / 100,
    };
  }

  const ENDINGS = /(었다|았다|였다|었어|았어|했어|해요|어요|아요|습니다|니다|는|은|을|를|이|가|에|의|들)$/;

  // 단어 번호 i 의 결과: { word, score, rank, correct, family }
  function entry(z, i) {
    const word = z.base.words[i];
    const s = z.scores[i];
    if (s === ANSWER) return { word, score: 100, rank: null, correct: true, family: false };
    if (s === FAMILY) return { word, score: z.fam.get(i) / 100, rank: null, correct: false, family: true };
    return { word, score: s / 100, rank: z.rank[i], correct: false, family: false };
  }

  function evalGuess(z, word) {
    const i = z.base.index.get(word);
    if (i === undefined) {
      let m = `‘${word}’은(는) 단어 목록에 없습니다.`;
      if (word.length > 1 && ENDINGS.test(word)) m += " 조사·어미를 빼고 기본형(예: 먹다, 사랑)으로 입력해 보세요.";
      throw new Error(m);
    }
    return entry(z, i);
  }

  // 지금까지 가장 가까운 순위(best)의 절반 순위 단어. 1,000위 안이 없으면 500위.
  function hintWord(z, best) {
    if (best !== null && best <= 1) throw new Error("이미 가장 가까운 단어를 찾았습니다.");
    const target = best === null || best > TOP ? 500 : Math.max(1, Math.floor(best / 2));
    return entry(z, z.order[target - 1]);
  }

  function answerInfo(z) {
    const m = z.meta;
    return {
      word: m.word, origin: m.origin, pos: m.pos, wtype: m.wtype, grade: m.grade, meaning: m.meaning,
      top: z.order.slice(0, TOP).map((i) => [z.base.words[i], z.scores[i] / 100]),
    };
  }

  const norm = (w) => w.normalize("NFC").replace(/\s+/g, "");
  const fmt = (x) => x.toFixed(2);

  // 로그 척도: 1위 → 1, 10위 → 0.67, 100위 → 0.33, 1000위 → 0
  const closeness = (rank) => Math.max(0, 1 - Math.log10(rank) / 3);
  const heat = (rank) => `hsl(${Math.round(215 * (1 - closeness(rank)))} 75% 52%)`;  // 파랑(멀다) → 빨강(가깝다)

  // 표의 순위 칸 (막대 포함)
  function proxCell(g) {
    const td = document.createElement("td");
    td.className = "c-rank";
    const box = document.createElement("div");
    box.className = "prox";
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("div");
    fill.className = "fill";
    if (g.correct) {
      lbl.textContent = "정답!";
      fill.style.width = "100%";
      fill.style.background = "var(--win)";
    } else if (g.family) {
      lbl.textContent = "🔥 어근 같음";
      fill.style.width = "100%";
      fill.style.background = "hsl(20 85% 55%)";
    } else if (g.rank && g.rank <= TOP) {
      lbl.textContent = `${g.rank}위`;
      fill.style.width = `${4 + 96 * closeness(g.rank)}%`;
      fill.style.background = heat(g.rank);
    } else {
      lbl.textContent = "1000위 밖";
      box.classList.add("cold");
    }
    bar.append(fill);
    box.append(lbl, bar);
    td.append(box);
    return td;
  }

  return {
    TOP, getJSON, loadBase, puzzleSet, todayN, dateOf, loadPuzzle, entry, evalGuess, hintWord, answerInfo,
    norm, fmt, closeness, heat, proxCell,
  };
})();
