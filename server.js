const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  transports: ["websocket", "polling"],
  pingInterval: 25000,
  pingTimeout: 20000,
  cors: { origin: true, methods: ["GET", "POST"] }
});

app.use(express.static(path.join(__dirname)));
app.get("/health", (_req, res) => res.json({ ok: true, service: "hokm-online" }));

const PORT = process.env.PORT || 3000;
const rooms = new Map();
const SUITS = ["♠", "♥", "♦", "♣"];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const VALUE = Object.fromEntries(RANKS.map((r, i) => [r, i]));

function makeCode() {
  let code;
  do { code = crypto.randomBytes(3).toString("hex").toUpperCase(); }
  while (rooms.has(code));
  return code;
}
function makeToken() { return crypto.randomBytes(24).toString("hex"); }
function shuffledDeck() {
  const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ suit, rank, id: rank + suit })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
function safeName(value) {
  const name = String(value || "بازیکن").trim().slice(0, 18);
  return name || "بازیکن";
}
function teamOf(seat) { return seat % 2; }

function stateFor(room, seat) {
  return {
    code: room.code,
    players: room.players.map((p, i) => ({
      seat: i,
      name: p ? p.name : "",
      connected: !!(p && p.socketId)
    })),
    phase: room.phase,
    host: room.host,
    mySeat: seat,
    hakem: room.hakem,
    turn: room.turn,
    trump: room.trump,
    hands: room.hands.map((hand, i) => i === seat ? hand : hand.length),
    hand: room.hands[seat] || [],
    trick: room.trick,
    tricksWon: room.tricksWon,
    score: room.score,
    round: room.round,
    message: room.message,
    lastTrick: room.lastTrick || []
  };
}
function emitRoom(room) {
  room.players.forEach((player, seat) => {
    if (player && player.socketId) {
      io.to(player.socketId).emit("state", stateFor(room, seat));
    }
  });
}
function sendError(socket, message) {
  socket.emit("error-message", message);
}
function findPlayer(socket) {
  const code = socket.data.room;
  const seat = socket.data.seat;
  const room = code && rooms.get(code);
  if (!room || seat === undefined || !room.players[seat]) return null;
  return { room, seat, player: room.players[seat] };
}
function startRound(room) {
  const deck = shuffledDeck();
  room.hands = [[], [], [], []];
  deck.forEach((card, index) => room.hands[index % 4].push(card));
  room.hands.forEach(hand => hand.sort((a, b) =>
    SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || VALUE[a.rank] - VALUE[b.rank]
  ));
  room.trump = null;
  room.trick = [];
  room.lastTrick = [];
  room.tricksWon = [0, 0];
  room.phase = "choose-trump";
  room.turn = room.hakem;
  room.round += 1;
  room.message = `نوبت ${room.players[room.hakem].name} است تا حکم را انتخاب کند.`;
}
function cardStrength(card, lead, trump) {
  if (card.suit === trump) return 200 + VALUE[card.rank];
  if (card.suit === lead) return 100 + VALUE[card.rank];
  return VALUE[card.rank];
}
function finishTrick(room) {
  const lead = room.trick[0].card.suit;
  let winner = room.trick[0];
  for (const play of room.trick.slice(1)) {
    if (cardStrength(play.card, lead, room.trump) > cardStrength(winner.card, lead, room.trump)) {
      winner = play;
    }
  }
  const winningTeam = teamOf(winner.seat);
  room.tricksWon[winningTeam] += 1;
  room.lastTrick = room.trick.slice();
  room.trick = [];
  room.turn = winner.seat;

  if (room.tricksWon[0] >= 7 || room.tricksWon[1] >= 7 ||
      room.hands.every(hand => hand.length === 0)) {
    const won = room.tricksWon[0] > room.tricksWon[1] ? 0 : 1;
    room.score[won] += 1;
    room.phase = "round-over";
    room.winningTeam = won;
    room.message = `تیم ${won === 0 ? "شمال و جنوب" : "شرق و غرب"} این دست را برد!`;
  } else {
    room.message = `تیم ${winningTeam === 0 ? "شمال و جنوب" : "شرق و غرب"} این دور را برد.`;
  }
}
function attachSocket(socket, room, seat) {
  socket.join(room.code);
  socket.data.room = room.code;
  socket.data.seat = seat;
  room.players[seat].socketId = socket.id;
  emitRoom(room);
}

io.on("connection", socket => {
  console.log("PLAYER CONNECTED:", socket.id);

  socket.on("create-room", payload => {
    const code = makeCode();
    const player = { name: safeName(payload && payload.name), token: makeToken(), socketId: socket.id };
    const room = {
      code, players: [player, null, null, null], host: socket.id,
      phase: "waiting", hakem: 0, turn: 0, trump: null,
      hands: [[], [], [], []], trick: [], lastTrick: [],
      tricksWon: [0, 0], score: [0, 0], round: 0,
      message: "منتظر ورود سه بازیکن دیگر هستیم.",
      createdAt: Date.now()
    };
    rooms.set(code, room);
    socket.emit("created", { code, token: player.token, seat: 0 });
    attachSocket(socket, room, 0);
    console.log("ROOM CREATED:", code);
  });

  socket.on("join-room", payload => {
    const code = String(payload && payload.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return sendError(socket, "اتاق پیدا نشد. کد را بررسی کن.");
    if (room.phase !== "waiting") return sendError(socket, "بازی شروع شده و اتاق جا ندارد.");
    const seat = room.players.findIndex(p => p === null);
    if (seat < 0) return sendError(socket, "ظرفیت اتاق تکمیل است.");
    const player = { name: safeName(payload && payload.name), token: makeToken(), socketId: socket.id };
    room.players[seat] = player;
    attachSocket(socket, room, seat);
    socket.emit("joined", { code, token: player.token, seat });
    const count = room.players.filter(Boolean).length;
    if (count === 4) {
      room.hakem = 0;
      startRound(room);
      emitRoom(room);
    } else {
      room.message = `${4 - count} جای خالی باقی مانده است.`;
      emitRoom(room);
    }
    console.log("PLAYER JOINED:", code, seat);
  });

  socket.on("resume-player", payload => {
    const token = String(payload && payload.token || "");
    if (!token) return;
    for (const room of rooms.values()) {
      const seat = room.players.findIndex(p => p && p.token === token);
      if (seat !== -1) {
        const oldSocketId = room.players[seat].socketId;
        if (oldSocketId && oldSocketId !== socket.id) {
          const oldSocket = io.sockets.sockets.get(oldSocketId);
          if (oldSocket) oldSocket.disconnect(true);
        }
        attachSocket(socket, room, seat);
        socket.emit("resumed", { code: room.code, seat });
        console.log("PLAYER RESUMED:", room.code, seat);
        return;
      }
    }
    socket.emit("resume-failed");
  });

  socket.on("choose-trump", suit => {
    const found = findPlayer(socket);
    if (!found) return sendError(socket, "ابتدا وارد یک اتاق شو.");
    const { room, seat } = found;
    if (room.phase !== "choose-trump" || seat !== room.hakem || seat !== room.turn) {
      return sendError(socket, "فعلاً نوبت انتخاب حکم تو نیست.");
    }
    if (!SUITS.includes(suit)) return sendError(socket, "خال انتخاب‌شده معتبر نیست.");
    room.trump = suit;
    room.phase = "playing";
    room.turn = room.hakem;
    room.message = `حکم ${suit} انتخاب شد. ${room.players[room.turn].name} شروع می‌کند.`;
    emitRoom(room);
  });

  socket.on("play-card", cardId => {
    const found = findPlayer(socket);
    if (!found) return sendError(socket, "اتصال اتاق پیدا نشد.");
    const { room, seat } = found;
    if (room.phase !== "playing") return sendError(socket, "در حال حاضر بازی در جریان نیست.");
    if (seat !== room.turn) return sendError(socket, "هنوز نوبت تو نیست.");
    const hand = room.hands[seat];
    const index = hand.findIndex(card => card.id === cardId);
    if (index < 0) return sendError(socket, "این کارت در دست تو نیست.");
    const card = hand[index];
    const leadSuit = room.trick.length ? room.trick[0].card.suit : null;
    if (leadSuit && card.suit !== leadSuit && hand.some(c => c.suit === leadSuit)) {
      return sendError(socket, "باید از همان خالی که شروع شده کارت بیندازی.");
    }
    hand.splice(index, 1);
    room.trick.push({ seat, card });
    if (room.trick.length === 4) {
      finishTrick(room);
    } else {
      room.turn = (seat + 1) % 4;
      room.message = `نوبت ${room.players[room.turn].name} است.`;
    }
    emitRoom(room);
  });

  socket.on("next-round", () => {
    const found = findPlayer(socket);
    if (!found) return sendError(socket, "اتصال اتاق پیدا نشد.");
    const { room } = found;
    if (room.phase !== "round-over") return;
    room.hakem = room.turn;
    startRound(room);
    emitRoom(room);
  });

  socket.on("disconnect", reason => {
    const found = findPlayer(socket);
    if (!found) return;
    const { room, seat, player } = found;
    if (player.socketId === socket.id) player.socketId = null;
    room.message = `${player.name} قطع شد؛ می‌تواند با همان گوشی دوباره وصل شود.`;
    emitRoom(room);
    console.log("PLAYER DISCONNECTED:", socket.id, reason);
    setTimeout(() => {
      const current = rooms.get(room.code);
      if (current && current.players.every(p => !p || !p.socketId)) {
        rooms.delete(room.code);
        console.log("ROOM REMOVED:", room.code);
      }
    }, 10 * 60 * 1000);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Hokm Online listening on ${PORT}`);
});
