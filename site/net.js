// WebRTC 연결과 신호(signaling) 교환.
// 방장 브라우저를 가운데 두고 참가자마다 DataChannel 하나씩 잇는 별(star) 구조.
// 신호 교환 방법
//   firebase : Firestore 문서에 Offer/Answer 를 잠깐 저장 (firebase-config.js 가 있을 때, 6자리 방 코드)
//   local    : 같은 브라우저의 다른 탭끼리 BroadcastChannel (?signal=local, 개발·시험용)
//   manual   : Offer/Answer 코드를 메신저 등으로 직접 주고받기 (위 두 가지가 안 될 때)
window.HWNet = (() => {
  "use strict";
  const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
  const ICE_WAIT_MS = 3000;      // 후보 수집이 끝나지 않아도 이 시간이 지나면 모은 것까지만 보낸다
  const SRFLX_GRACE_MS = 400;    // 공인 주소(srflx) 후보를 얻으면 잠깐만 더 기다리고 보낸다
  const ANSWER_WAIT_MS = 30000;  // 참가자가 방장 응답을 기다리는 시간
  const OPEN_WAIT_MS = 20000;    // 응답을 받은 뒤 채널이 열리기까지 기다리는 시간
  const ROOMS = "hwmRooms";       // Firestore 컬렉션
  const CODE_LEN = 6;

  const randId = (n = 12) => {
    const a = "abcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => a[x % 36]).join("");
  };
  const randCode = () => {
    const v = crypto.getRandomValues(new Uint32Array(1))[0] % 10 ** CODE_LEN;
    return String(v).padStart(CODE_LEN, "0");
  };
  const normCode = (v) => String(v || "").replace(/\D/g, "").slice(0, CODE_LEN);
  const timeout = (ms, text) => new Promise((_, rej) => setTimeout(() => rej(new Error(text)), ms));

  // ------------------------------------------------------------ SDP
  // 후보를 모은 뒤의 SDP 를 한 번에 보낸다 (trickle 없음 → 신호 교환이 Offer 1개·Answer 1개로 끝남).
  // 수집이 끝나거나, 공인 주소(srflx)를 얻고 조금 지나거나, ICE_WAIT_MS 가 지나면 그때까지 모은 것으로 보낸다.
  function waitIce(pc) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        pc.removeEventListener("icegatheringstatechange", check);
        pc.removeEventListener("icecandidate", onCand);
        resolve();
      };
      const check = () => { if (pc.iceGatheringState === "complete") done(); };
      const onCand = (e) => {
        if (!e.candidate) { done(); return; }
        if (/ typ srflx /.test(e.candidate.candidate)) setTimeout(done, SRFLX_GRACE_MS);
      };
      pc.addEventListener("icegatheringstatechange", check);
      pc.addEventListener("icecandidate", onCand);
      setTimeout(done, ICE_WAIT_MS);
    });
  }
  const desc = (d) => ({ type: d.type, sdp: d.sdp });

  // 참가자: DataChannel 을 만들고 Offer 생성
  async function makeOffer() {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const channel = pc.createDataChannel("hw", { ordered: true });
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    return { pc, channel, offer: desc(pc.localDescription) };
  }

  // 방장: Offer 를 받아 Answer 생성. channel 은 참가자 쪽에서 열리면 resolve.
  async function acceptOffer(offer) {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const channel = new Promise((resolve) => { pc.ondatachannel = (e) => resolve(e.channel); });
    await pc.setRemoteDescription(offer);
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIce(pc);
    return { pc, channel, answer: desc(pc.localDescription) };
  }

  function waitOpen(channel) {
    if (channel.readyState === "open") return Promise.resolve(channel);
    return Promise.race([
      new Promise((resolve, reject) => {
        channel.addEventListener("open", () => resolve(channel), { once: true });
        channel.addEventListener("close", () => reject(new Error("연결이 닫혔습니다.")), { once: true });
      }),
      timeout(OPEN_WAIT_MS, "연결하지 못했습니다. 두 기기가 서로 닿지 않는 네트워크(회사·학교망, 일부 모바일 데이터)일 수 있습니다."),
    ]);
  }

  // ------------------------------------------------------------ 연결 (JSON 메시지, 큰 메시지는 조각내기)
  // DataChannel 한 메시지는 브라우저마다 16KB 안팎이 안전하므로 4,000자(UTF-8 최대 12KB)씩 자른다.
  const PART = 4000;
  class Conn {
    constructor(pc, channel) {
      this.pc = pc;
      this.ch = channel;
      this.onmessage = null;
      this.onclose = null;
      this.parts = new Map();
      this.closed = false;
      channel.onmessage = (e) => this._recv(e.data);
      channel.onclose = () => this._closed();
      pc.addEventListener("connectionstatechange", () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") this._closed();
      });
    }
    send(obj) {
      if (this.closed || this.ch.readyState !== "open") return;
      const s = JSON.stringify(obj);
      if (s.length <= PART) { this.ch.send(s); return; }
      const id = randId(6), n = Math.ceil(s.length / PART);
      for (let i = 0; i < n; i++) this.ch.send(JSON.stringify({ t: "_part", id, i, n, d: s.slice(i * PART, (i + 1) * PART) }));
    }
    _recv(data) {
      let m;
      try { m = JSON.parse(data); } catch (_) { return; }
      if (!m || typeof m !== "object") return;
      if (m.t === "_part") {
        if (typeof m.id !== "string" || !(m.n > 0 && m.n < 1000) || typeof m.d !== "string") return;
        const p = this.parts.get(m.id) || [];
        p[m.i] = m.d;
        this.parts.set(m.id, p);
        if (p.filter((x) => x !== undefined).length === m.n) {
          this.parts.delete(m.id);
          this._recv(p.join(""));
        }
        return;
      }
      this.onmessage?.(m);
    }
    _closed() {
      if (this.closed) return;
      this.closed = true;
      this.onclose?.();
    }
    close() {
      try { this.ch.close(); } catch (_) {}
      try { this.pc.close(); } catch (_) {}
      this._closed();
    }
  }

  // ------------------------------------------------------------ 수동 연결 코드
  function compactSdp(sdp) {
    return sdp.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean)
      .filter((l) => !/^a=candidate:.*\stcp\s/iu.test(l))
      .filter((l) => l !== "a=end-of-candidates" && l !== "a=ice-options:trickle")
      .join("\r\n") + "\r\n";
  }
  const toB64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
  const fromB64 = (v) => Uint8Array.from(
    atob(v.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(v.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  async function pipe(bytes, stream) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  }
  // payload: { d: {type, sdp}, ...그 밖의 값 } → "HW1.xxxxx"
  async function encode(payload) {
    const text = JSON.stringify({ ...payload, d: [payload.d.type, compactSdp(payload.d.sdp)] });
    const raw = new TextEncoder().encode(text);
    if ("CompressionStream" in window) {
      try { return `HW1.Z${toB64(await pipe(raw, new CompressionStream("deflate-raw")))}`; } catch (_) {}
    }
    return `HW1.J${toB64(raw)}`;
  }
  async function decode(code) {
    const v = String(code || "").replace(/\s+/g, "");
    if (!v.startsWith("HW1.")) throw new Error("연결 코드가 올바르지 않습니다.");
    let bytes = fromB64(v.slice(5));
    if (v[4] === "Z") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
    const p = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(p.d)) throw new Error("연결 코드가 올바르지 않습니다.");
    return { ...p, d: { type: p.d[0], sdp: p.d[1] } };
  }

  // ------------------------------------------------------------ 신호 교환: Firestore
  // 구조: hwmRooms/{방 코드} = {game, hostName, createdAt, expiresAt}
  //       hwmRooms/{방 코드}/peers/{참가자 id} = {name, offer, answer}
  function firebaseConfig() {
    const c = window.HWM_FIREBASE_CONFIG;
    if (!c || !c.apiKey || !c.projectId || typeof firebase === "undefined") return null;
    if (Object.values(c).join(" ").includes("PASTE_")) return null;
    return c;
  }

  class FirebaseSignal {
    constructor() {
      const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig());
      this.db = app.firestore();
      this.stop = [];
      this.kind = "firebase";
    }
    async createRoom(hostName, onOffer) {
      const ts = firebase.firestore.FieldValue.serverTimestamp();
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = randCode();
        const ref = this.db.collection(ROOMS).doc(code);
        if ((await ref.get()).exists) continue;
        await ref.set({
          game: "hidden_word_mass", hostName, createdAt: ts,
          expiresAt: firebase.firestore.Timestamp.fromMillis(Date.now() + 6 * 3600e3),  // TTL 정책용
        });
        this.room = ref;
        const seen = new Set();
        this.stop.push(ref.collection("peers").onSnapshot((snap) => {
          snap.docChanges().forEach((ch) => {
            const d = ch.doc.data();
            if (ch.type === "removed" || seen.has(ch.doc.id) || !d.offer || d.answer) return;
            seen.add(ch.doc.id);
            onOffer(ch.doc.id, String(d.name || ""), d.offer);
          });
        }, (e) => console.warn("peers 구독 실패", e)));
        return code;
      }
      throw new Error("빈 방 코드를 만들지 못했습니다.");
    }
    async answer(peerId, answer) {
      await this.room.collection("peers").doc(peerId).set({ answer }, { merge: true });
    }
    // 연결된 뒤에는 SDP(주소 정보)를 지운다
    async forget(peerId) {
      try { await this.room.collection("peers").doc(peerId).set({ offer: null, answer: null, done: true }, { merge: true }); } catch (_) {}
    }
    async join(code, peerId, name, offer) {
      const room = this.db.collection(ROOMS).doc(code);
      const snap = await room.get();
      if (!snap.exists || snap.data().game !== "hidden_word_mass") throw new Error("방을 찾지 못했습니다. 방 코드를 확인하세요.");
      if (snap.data().closed) throw new Error("이미 닫힌 방입니다.");
      const ref = room.collection("peers").doc(peerId);
      await ref.set({ name, offer, at: firebase.firestore.FieldValue.serverTimestamp() });
      return Promise.race([
        new Promise((resolve) => {
          const un = ref.onSnapshot((s) => {
            const a = s.data()?.answer;
            if (a) { un(); resolve(a); }
          });
          this.stop.push(un);
        }),
        timeout(ANSWER_WAIT_MS, "방장이 응답하지 않습니다. 방장 화면이 열려 있는지 확인하세요."),
      ]);
    }
    async closeRoom() {
      try { await this.room?.set({ closed: true }, { merge: true }); } catch (_) {}
    }
    close() { this.stop.forEach((f) => { try { f(); } catch (_) {} }); this.stop = []; }
  }

  // ------------------------------------------------------------ 신호 교환: BroadcastChannel (같은 브라우저 시험용)
  class LocalSignal {
    constructor() {
      this.bc = new BroadcastChannel("hwm-signal");
      this.kind = "local";
      this.handlers = new Set();
      this.bc.onmessage = (e) => this.handlers.forEach((h) => h(e.data));
    }
    on(h) { this.handlers.add(h); return () => this.handlers.delete(h); }
    async createRoom(_hostName, onOffer) {
      this.code = randCode();
      this.on((m) => {
        if (m.code !== this.code) return;
        if (m.kind === "ping") this.bc.postMessage({ code: this.code, kind: "pong" });
        if (m.kind === "offer") onOffer(m.peerId, m.name, m.offer);
      });
      return this.code;
    }
    async answer(peerId, answer) { this.bc.postMessage({ code: this.code, kind: "answer", peerId, answer }); }
    async forget() {}
    async join(code, peerId, name, offer) {
      await Promise.race([
        new Promise((resolve) => {
          const off = this.on((m) => { if (m.code === code && m.kind === "pong") { off(); resolve(); } });
          this.bc.postMessage({ code, kind: "ping" });
        }),
        timeout(1500, "방을 찾지 못했습니다. 방 코드를 확인하세요."),
      ]);
      return Promise.race([
        new Promise((resolve) => {
          const off = this.on((m) => {
            if (m.code === code && m.kind === "answer" && m.peerId === peerId) { off(); resolve(m.answer); }
          });
          this.bc.postMessage({ code, kind: "offer", peerId, name, offer });
        }),
        timeout(ANSWER_WAIT_MS, "방장이 응답하지 않습니다."),
      ]);
    }
    async closeRoom() {}
    close() { this.bc.close(); }
  }

  // 쓸 수 있는 신호 교환 방법. 없으면 null (수동 연결만 가능).
  function signal() {
    const q = new URLSearchParams(location.search).get("signal");
    if (q === "local" && "BroadcastChannel" in window) return new LocalSignal();
    if (q === "manual") return null;
    if (firebaseConfig()) {
      try { return new FirebaseSignal(); } catch (e) { console.warn("Firebase 초기화 실패", e); }
    }
    return null;
  }

  return { randId, normCode, CODE_LEN, makeOffer, acceptOffer, waitOpen, Conn, encode, decode, signal };
})();
