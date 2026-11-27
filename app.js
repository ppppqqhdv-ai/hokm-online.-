(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const socket = io({
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000
  });

  let state = null;
  let myHand = [];
  let toastTimer = null;
  const TOKEN_KEY = "hokm_player_token_v2";

  function toast(message) {
    $("toast").textContent = message;
    $("toast").classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.add("hidden"), 3200);
  }
  function setConnection(connected, text) {
    $("connection").classList.toggle("online", connected);
    $("connection").querySelector("span").textContent = text;
  }
  function show(section) {
    ["lobby", "waiting", "game"].forEach(id => $(id).classList.toggle("hidden", id !== section));
  }
  function playerName() {
    return $("playerName").value.trim() || "بازیکن";
  }
  function savePlayer(info) {
    if (info && info.token) localStorage.setItem(TOKEN_KEY, info.token);
  }
  function renderWaiting(s) {
    show("waiting");
    $("roomCodeText").textContent = s.code;
    $("waitMessage").textContent = s.message || "";
    $("playersWaiting").innerHTML = s.players.map((p, i) => {
      const label = p.name ? escapeHtml(p.name) : "منتظر بازیکن...";
      const status = p.name ? (p.connected ? "متصل" : "قطع") : "خالی";
      return `<div class="wait-seat"><b>${i + 1}</b><span>${label}</span><small>${status}</small></div>`;
    }).join("");
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }
  function renderState(s) {
    state = s;
    myHand = s.hand || [];
    if (s.phase === "waiting") return renderWaiting(s);
    show("game");
    $("gameCode").textContent = s.code;
    $("score0").textContent = s.score[0];
    $("score1").textContent = s.score[1];
    $("trumpBadge").textContent = "حکم " + (s.trump || "؟");
    $("gameMessage").textContent = s.message || "";
    $("turnBadge").textContent = s.turn === s.mySeat ? "نوبت توست" : `نوبت ${s.players[s.turn]?.name || "بازیکن"}`;
    for (let i = 0; i < 4; i++) {
      const p = s.players[i];
      $("name" + i).textContent = (i === s.mySeat ? "شما: " : "") + (p?.name || "بازیکن");
      $("count" + i).textContent = (i === s.mySeat ? myHand.length : s.hands[i]) + " کارت";
      $("slot" + i).classList.toggle("active-turn", s.turn === i);
      $("slot" + i).classList.toggle("disconnected", !p?.connected);
    }
    $("chooseTrump").classList.toggle("hidden", !(s.phase === "choose-trump" && s.mySeat === s.hakem));
    $("roundOver").classList.toggle("hidden", s.phase !== "round-over");
    $("roundResult").textContent = s.message || "این دست تمام شد.";
    $("nextRound").disabled = s.phase !== "round-over";
    renderTrick(s.trick || []);
    renderHand();
  }
  function renderTrick(trick) {
    const el = $("trick");
    el.innerHTML = "";
    trick.forEach(play => {
      const card = document.createElement("div");
      card.className = "played-card" + (["♥", "♦"].includes(play.card.suit) ? " red" : "");
      card.innerHTML = `<b>${escapeHtml(play.card.rank)}</b><span>${escapeHtml(play.card.suit)}</span><small>${escapeHtml(state.players[play.seat]?.name || "")}</small>`;
      el.appendChild(card);
    });
  }
  function renderHand() {
    const el = $("hand");
    el.innerHTML = "";
    myHand.forEach(card => {
      const button = document.createElement("button");
      button.className = "playing-card" + (["♥", "♦"].includes(card.suit) ? " red" : "");
      button.innerHTML = `<b>${escapeHtml(card.rank)}</b><span>${escapeHtml(card.suit)}</span>`;
      button.disabled = !state || state.phase !== "playing" || state.turn !== state.mySeat;
      button.addEventListener("click", () => socket.emit("play-card", card.id));
      el.appendChild(button);
    });
  }

  socket.on("connect", () => {
    setConnection(true, "متصل به سرور");
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) socket.emit("resume-player", { token });
    else toast("اتصال برقرار شد؛ اتاق بساز یا وارد شو.");
  });
  socket.on("disconnect", () => setConnection(false, "ارتباط قطع شد؛ تلاش مجدد..."));
  socket.on("connect_error", err => {
    setConnection(false, "خطای اتصال");
    console.error("Socket.IO connection error:", err.message, err.description, err.context);
    toast("اتصال برقرار نشد: " + err.message);
  });
  socket.on("state", renderState);
  socket.on("created", savePlayer);
  socket.on("joined", savePlayer);
  socket.on("resumed", info => toast("دوباره وارد اتاقت شدی."));
  socket.on("resume-failed", () => {
    localStorage.removeItem(TOKEN_KEY);
    show("lobby");
    toast("اتصال قبلی پیدا نشد؛ یک اتاق جدید بساز یا وارد اتاق شو.");
  });
  socket.on("error-message", toast);

  $("createBtn").addEventListener("click", () => {
    if (!socket.connected) return toast("هنوز به سرور وصل نشدی؛ چند لحظه صبر کن.");
    socket.emit("create-room", { name: playerName() });
  });
  $("joinBtn").addEventListener("click", () => {
    if (!socket.connected) return toast("هنوز به سرور وصل نشدی؛ چند لحظه صبر کن.");
    const code = $("roomCode").value.trim().toUpperCase();
    if (!code) return toast("کد اتاق را وارد کن.");
    socket.emit("join-room", { code, name: playerName() });
  });
  $("copyBtn").addEventListener("click", async () => {
    const code = $("roomCodeText").textContent;
    try {
      await navigator.clipboard.writeText(code);
      toast("کد اتاق کپی شد.");
    } catch {
      toast("کد اتاق: " + code);
    }
  });
  $("backBtn").addEventListener("click", () => show("lobby"));
  document.querySelectorAll("[data-suit]").forEach(button => {
    button.addEventListener("click", () => socket.emit("choose-trump", button.dataset.suit));
  });
  $("nextRound").addEventListener("click", () => socket.emit("next-round"));
})();
