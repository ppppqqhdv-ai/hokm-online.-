
const socket=io(window.location.origin);

socket.on("connect",()=>toast("اتصال به سرور برقرار شد."));
socket.on("connect_error", (err) => toast("خطای اتصال: " + err.message));
const $=id=>document.getElementById(id);
let state=null, myHand=[];
function show(id){["lobby","waiting","game"].forEach(x=>$(x).classList.toggle("hidden",x!==id));}
function toast(msg){$("toast").textContent=msg;$("toast").classList.remove("hidden");setTimeout(()=>$("toast").classList.add("hidden"),2600);}
function name(){return $("playerName").value.trim()||"بازیکن";}
$("createBtn").onclick=()=>socket.emit("create-room",{name:name()});
$("joinBtn").onclick=()=>socket.emit("join-room",{code:$("roomCode").value,name:name()});
$("copyBtn").onclick=async()=>{try{await navigator.clipboard.writeText(state.code);toast("کد اتاق کپی شد.");}catch(e){toast("کد اتاق: "+state.code)}};
$("backBtn").onclick=()=>show("lobby");
document.querySelectorAll("[data-suit]").forEach(b=>b.onclick=()=>socket.emit("choose-trump",b.dataset.suit));
$("nextRound").onclick=()=>socket.emit("next-round");
socket.on("error-message",toast);
socket.on("connect_error",()=>toast("اتصال به سرور برقرار نشد."));
socket.on("state",s=>{
  state=s;myHand=s.hand||[];
  if(s.phase==="waiting"){
    show("waiting");$("roomCodeText").textContent=s.code;$("waitMessage").textContent=s.message;
    $("playersWaiting").innerHTML=Array.from({length:4},(_,i)=>{let p=s.players[i];return `<div class="wait-seat"><b>${i+1}.</b>${p?p.name:"منتظر بازیکن..."}</div>`}).join("");
    return;
  }
  show("game");$("gameCode").textContent=s.code;
  $("score0").textContent=s.score[0];$("score1").textContent=s.score[1];
  for(let i=0;i<4;i++){const p=s.players[i];$("name"+i).textContent=(i===s.mySeat?"شما: ":"")+ (p?.name||"بازیکن");$("count"+i).textContent=(i===s.mySeat?myHand.length:s.hands[i])+" کارت";}
  $("trumpBadge").textContent="حکم "+(s.trump||"؟");
  $("gameMessage").textContent=s.message||"";
  $("turnBadge").textContent=s.turn===s.mySeat?"نوبت شماست":"";
  $("chooseTrump").classList.toggle("hidden",s.phase!=="choose-trump"||s.turn!==s.mySeat);
  $("roundOver").classList.toggle("hidden",s.phase!=="round-over");
  $("roundResult").textContent=s.message;
  $("nextRound").disabled=!(s.phase==="round-over"&&s.mySeat===s.dealer);
  renderTrick(s.trick||[]);renderHand();
});
function renderTrick(trick){
  const el=$("trick");el.innerHTML="";
  trick.forEach(p=>{const d=document.createElement("div");d.className="played "+(["♥","♦"].includes(p.card.suit)?"red":"");d.dataset.seat=p.seat;d.innerHTML=`<span class="tiny">${p.card.rank}</span>${p.card.suit}`;el.appendChild(d);});
}
function renderHand(){
  const el=$("hand");el.innerHTML="";
  myHand.forEach(card=>{
    const b=document.createElement("button");b.className="card "+(["♥","♦"].includes(card.suit)?"red":"");
    b.innerHTML=`<span class="rank">${card.rank}</span><span class="suit">${card.suit}</span>`;
    b.onclick=()=>socket.emit("play-card",card.id);
    b.disabled=!state||state.phase!=="playing"||state.turn!==state.mySeat;
    el.appendChild(b);
  });
}
