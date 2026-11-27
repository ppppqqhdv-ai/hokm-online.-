
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  transports: ["polling", "websocket"],
  pingTimeout: 30000,
  pingInterval: 25000,
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});
app.use(express.static(__dirname));

const rooms = new Map();
const suits = ["♠", "♥", "♦", "♣"];
const ranks = ["2","3","4","5","6","7","8","9","10","J","Q","K","A"];
const rankValue = Object.fromEntries(ranks.map((r,i)=>[r,i]));

function shuffledDeck() {
  const deck = suits.flatMap(s => ranks.map(r => ({ suit:s, rank:r, id:r+s })));
  for (let i=deck.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [deck[i],deck[j]]=[deck[j],deck[i]];
  }
  return deck;
}
function roomCode() { return crypto.randomBytes(3).toString("hex").toUpperCase(); }
function publicState(room) {
  return {
    code: room.code,
    players: room.players.map((p,i)=>({seat:i,name:p.name,connected:!!p.socketId})),
    phase: room.phase,
    dealer: room.dealer,
    turn: room.turn,
    trump: room.trump,
    hands: room.hands.map((h,i)=>i===room.mySeat ? h : h.length),
    trick: room.trick,
    tricksWon: room.tricksWon,
    score: room.score,
    round: room.round,
    host: room.host,
    mySeat: room.mySeat,
    message: room.message
  };
}
function emitRoom(room) {
  room.players.forEach((p, seat) => {
    if (p.socketId) io.to(p.socketId).emit("state", {...publicState({...room,mySeat:seat}), hand:room.hands[seat] || []});
  });
}
function nextSeat(seat) { return (seat+1)%4; }
function startRound(room) {
  const deck=shuffledDeck();
  room.hands=[[],[],[],[]];
  // 13 cards per player; first 5 are dealt in batches, then remaining cards.
  for(let i=0;i<52;i++) room.hands[i%4].push(deck[i]);
  room.hands.forEach(h=>h.sort((a,b)=>suits.indexOf(a.suit)-suits.indexOf(b.suit) || rankValue[a.rank]-rankValue[b.rank]));
  room.trump=null;
  room.trick=[];
  room.tricksWon=[0,0];
  room.phase="choose-trump";
  room.turn=room.dealer;
  room.round++;
  room.message=`نوبت ${room.players[room.turn].name} است تا حکم را انتخاب کند.`;
}
function finishTrick(room) {
  const lead=room.trick[0].card.suit;
  let winning=room.trick[0];
  for(const play of room.trick.slice(1)) {
    const a=play.card, b=winning.card;
    const aTrump=a.suit===room.trump, bTrump=b.suit===room.trump;
    if ((aTrump&&!bTrump) || (aTrump===bTrump && a.suit===lead && b.suit===lead && rankValue[a.rank]>rankValue[b.rank])) winning=play;
    else if (aTrump && bTrump && rankValue[a.rank]>rankValue[b.rank]) winning=play;
  }
  const team=winning.seat%2;
  room.tricksWon[team]++;
  room.turn=winning.seat;
  room.lastTrick=room.trick;
  room.trick=[];
  if(room.tricksWon[0]>=7 || room.tricksWon[1]>=7 || room.hands.every(h=>h.length===0)) {
    const won=room.tricksWon[0]>room.tricksWon[1]?0:1;
    room.score[won]++;
    room.phase="round-over";
    room.message=`تیم ${won===0?"شمال-جنوب":"شرق-غرب"} این دست را برد!`;
  } else {
    room.message=`تیم ${team===0?"شمال-جنوب":"شرق-غرب"} این دور را برد.`;
  }
}
io.on("connection", socket => {
  socket.on("create-room", ({name}) => {
    let code=roomCode(); while(rooms.has(code)) code=roomCode();
    const room={code,players:[{name:(name||"بازیکن").slice(0,18),socketId:socket.id}],host:socket.id,
      phase:"waiting",dealer:0,turn:0,trump:null,hands:[[],[],[],[]],trick:[],tricksWon:[0,0],score:[0,0],round:0,message:"منتظر ورود سه بازیکن دیگر..."};
    rooms.set(code,room); socket.join(code); socket.data.room=code; socket.data.seat=0;
    emitRoom(room);
  });
  socket.on("join-room", ({code,name}) => {
    code=(code||"").trim().toUpperCase();
    const room=rooms.get(code);
    if(!room) return socket.emit("error-message","اتاق پیدا نشد.");
    if(room.phase!=="waiting" || room.players.length>=4) return socket.emit("error-message","این اتاق پر است یا بازی شروع شده.");
    const seat=room.players.length;
    room.players.push({name:(name||"بازیکن").slice(0,18),socketId:socket.id});
    socket.join(code); socket.data.room=code; socket.data.seat=seat;
    if(room.players.length===4) {
      room.dealer=Math.floor(Math.random()*4);
      startRound(room);
    } else room.message=`${4-room.players.length} جای خالی باقی مانده است.`;
    emitRoom(room);
  });
  socket.on("choose-trump", suit => {
    const room=rooms.get(socket.data.room), seat=socket.data.seat;
    if(!room || room.phase!=="choose-trump" || seat!==room.turn || !suits.includes(suit)) return;
    room.trump=suit; room.phase="playing"; room.turn=seat;
    room.message=`حکم ${suit} انتخاب شد. ${room.players[seat].name} شروع می‌کند.`;
    emitRoom(room);
  });
  socket.on("play-card", id => {
    const room=rooms.get(socket.data.room), seat=socket.data.seat;
    if(!room || room.phase!=="playing" || seat!==room.turn) return;
    const hand=room.hands[seat], idx=hand.findIndex(c=>c.id===id);
    if(idx<0) return;
    const card=hand[idx], lead=room.trick[0]?.card.suit;
    if(lead && card.suit!==lead && hand.some(c=>c.suit===lead)) return socket.emit("error-message","باید از همان خالِ شروع‌شده بازی کنی.");
    hand.splice(idx,1);
    room.trick.push({seat,card});
    if(room.trick.length===4) finishTrick(room);
    else room.turn=nextSeat(seat);
    emitRoom(room);
  });
  socket.on("next-round", () => {
    const room=rooms.get(socket.data.room), seat=socket.data.seat;
    if(!room || room.phase!=="round-over" || seat!==room.dealer) return;
    room.dealer=nextSeat(room.dealer); startRound(room); emitRoom(room);
  });
  socket.on("disconnect", () => {
    const room=rooms.get(socket.data.room); if(!room) return;
    const p=room.players[socket.data.seat]; if(p) p.socketId=null;
    room.message="یک بازیکن قطع شد. اگر دوباره وصل شود، می‌تواند وارد اتاق تازه شود.";
    emitRoom(room);
    setTimeout(()=>{ if(room.players.every(p=>!p.socketId)) rooms.delete(room.code); }, 60000);
  });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log(`Hokm Online running on port ${PORT}`));
