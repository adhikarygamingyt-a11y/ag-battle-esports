/* AG BATTLE - player app logic (index.html) */
let tab='home',mode='login',topAmt=50,F='All',M=null;

/* ---------- referral ---------- */
function code(u){if(!u.ref){u.ref=mkCode();save()}return u.ref}
function applyRef(u,c){
  c=(c||'').trim().toUpperCase();
  if(!c)return 'none';
  if(u.refBy)return 'used';
  const r=S.users.find(x=>x.ref===c&&x.id!==u.id&&x.role!=='admin');
  if(!r)return 'invalid';
  u.refBy=r.id;u.coins+=+G().refUser;r.coins+=+G().refRef;return 'ok';
}
function copyRef(){const c=code(me());(navigator.clipboard?navigator.clipboard.writeText(c):Promise.reject()).then(()=>toast('Code copied'),()=>toast('Your code: '+c))}
function shareRef(){const c=code(me());const t=`Join ${G().appName} Free Fire eSports. Use my code ${c} to get ${G().refUser} free coins.`;if(navigator.share)navigator.share({text:t}).catch(()=>{});else copyRef()}
function claimRef(){const r=applyRef(me(),$('rc').value);if(r==='ok'){save();render();toast(`${G().refUser} coins added`)}else toast(r==='invalid'?'Invalid referral code':r==='used'?'Referral already used':'Enter a code')}

/* ---------- auth ---------- */
function setMode(m){mode=m;render()}
function register(){
  if(!G().registration)return toast('Registration is closed');
  const name=$('n').value.trim(),ign=$('ig').value.trim(),ffuid=$('fu').value.trim(),email=$('e').value.trim().toLowerCase(),pass=$('p').value;
  if(!name||!ign||!/^\d{6,14}$/.test(ffuid)||!/^\S+@\S+\.\S+$/.test(email)||pass.length<6)return toast('Fill all fields (valid UID, email, 6+ char password)');
  if(S.users.some(u=>u.email===email))return toast('Email already registered');
  const rc=($('rc').value||'').trim().toUpperCase();
  if(rc&&!S.users.some(x=>x.ref===rc&&x.role!=='admin'))return toast('Invalid referral code');
  const u={id:uid(),name,ign,ffuid,email,pass,coins:0,role:'player',banned:false,ref:mkCode(),joined:new Date().toLocaleDateString()};
  S.users.push(u);const r=applyRef(u,rc);S.me=u.id;save();tab='home';render();
  toast(r==='ok'?`Welcome. ${G().refUser} bonus coins added`:'Welcome to '+G().appName);
}
function login(){
  const email=$('e').value.trim().toLowerCase(),pass=$('p').value;
  const u=S.users.find(x=>x.email===email&&x.pass===pass);
  if(!u)return toast('Wrong email or password');
  if(u.role==='admin')return toast('Admins sign in from admin.html');
  if(u.banned)return toast('Account banned');
  S.me=u.id;save();tab='home';render();
}
async function google(){
  if(!G().registration&&!S.users.length)return;
  try{
    let email,name;
    if(CFG.FIREBASE.apiKey){
      await loadFB();
      const r=await firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());
      email=r.user.email;name=r.user.displayName||'Player';
    }else{
      email=(prompt('DEMO MODE: add Firebase keys in core.js for real Google login.\nEnter a Gmail to continue:')||'').trim().toLowerCase();
      if(!email)return;name=email.split('@')[0];
    }
    let u=S.users.find(x=>x.email===email);
    if(u&&u.role==='admin')return toast('Use a different Google account');
    if(!u){
      if(!G().registration)return toast('Registration is closed');
      u={id:uid(),name,ign:name,ffuid:'',email,pass:uid()+uid(),coins:0,role:'player',banned:false,ref:mkCode(),joined:new Date().toLocaleDateString()};S.users.push(u)}
    if(u.banned)return toast('Account banned');
    S.me=u.id;save();tab=u.ffuid?'home':'profile';render();
    if(!u.ffuid)toast('Add your Free Fire UID to join matches');
  }catch(e){toast('Google login failed')}
}
function loadFB(){
  if(window.firebase&&firebase.apps.length)return Promise.resolve();
  const l=s=>new Promise((res,rej)=>{const x=document.createElement('script');x.src=s;x.onload=res;x.onerror=rej;document.head.appendChild(x)});
  return l('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js')
   .then(()=>l('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth-compat.js'))
   .then(()=>firebase.initializeApp(CFG.FIREBASE));
}
function logout(){S.me=null;M=null;save();mode='login';render()}

/* ---------- player actions ---------- */
function openSlots(id){
  const u=me(),t=T(id);
  if(t.status!=='open')return toast('Registration is closed');
  if(!u.ffuid){toast('Add your Free Fire UID in Profile first');tab='profile';return render()}
  if(t.players.some(p=>p.u===u.id))return toast('Already registered');
  if(t.players.length>=t.slots)return toast('Match full');
  if(u.coins<t.fee){toast('Not enough coins. Add coins first');tab='wallet';return render()}
  M={tid:id,slot:0};render();
}
function pickSlot(s){M.slot=s;render()}
function closeM(){M=null;render()}
function confirmJoin(){
  const u=me(),t=T(M.tid);
  if(!M.slot)return toast('Select a slot');
  if(t.status!=='open')return toast('Registration is closed');
  if(t.players.some(p=>p.s===M.slot)){toast('Slot just taken. Pick another');return render()}
  if(u.coins<t.fee)return toast('Not enough coins');
  u.coins-=t.fee;t.players.push({u:u.id,s:M.slot});save();
  toast(`Registered in slot ${M.slot}`);M=null;render();
}
function saveProfile(){
  const ign=$('ig').value.trim(),ffuid=$('fu').value.trim();
  if(!ign||!/^\d{6,14}$/.test(ffuid))return toast('Enter valid name and UID');
  const u=me();u.ign=ign;u.ffuid=ffuid;save();toast('Saved');render();
}
function setAmt(a){topAmt=a;render()}
function setF(f){F=f;render()}
function payUPI(){
  const a=parseInt($('amt').value)||0;if(a<G().minTopup)return toast('Minimum Rs. '+G().minTopup);
  topAmt=a;
  location.href=`upi://pay?pa=${encodeURIComponent(G().upi)}&pn=${encodeURIComponent(G().appName)}&am=${a}&cu=INR&tn=${encodeURIComponent(G().appName+' coins')}`;
}
function submitUTR(){
  const a=parseInt($('amt').value)||0,utr=$('utr').value.trim();
  if(a<G().minTopup)return toast('Minimum Rs. '+G().minTopup);
  if(!/^\d{10,14}$/.test(utr))return toast('Enter valid 12-digit UTR / transaction ID');
  if(S.payments.some(p=>p.utr===utr))return toast('This UTR was already submitted');
  S.payments.push({id:uid(),user:S.me,amount:a,utr,status:'pending',at:new Date().toLocaleString()});
  save();render();toast('Submitted. Coins added after verification');
}

/* ---------- views ---------- */
const head=u=>`<div class="top">${brand()}<div class="bal"><small>BALANCE</small><b>${u.coins}</b></div></div>`;
const notice=()=>G().announcement?`<div class="notice">${esc(G().announcement)}</div>`:'';

function authView(){
  const reg=mode==='register'&&G().registration;
  if(G().maintenance)return `<div class="wrap"><div class="hero">${S.logo?`<img class="lg big" src="${S.logo}" alt="">`:brand()}</div><div class="card" style="text-align:center"><h2>Under maintenance</h2><p class="mute">${esc(G().appName)} is being updated. Please check back soon.</p>${G().announcement?`<div class="notice" style="margin:14px 0 0;text-align:left">${esc(G().announcement)}</div>`:''}</div></div>`;
  return `<div class="wrap"><div class="hero">${S.logo?`<img class="lg big" src="${S.logo}" alt="">`:`<div style="display:flex;justify-content:center">${brand()}</div>`}<p class="mute" style="margin-top:14px">Compete in custom rooms. Win rewards.</p></div>
  ${notice()}<div class="card"><h2>${reg?'Create account':'Sign in'}</h2>
  ${reg?`<input id="n" placeholder="Full name"><input id="ig" placeholder="Free Fire in-game name"><input id="fu" inputmode="numeric" placeholder="Free Fire UID">`:''}
  <input id="e" type="email" placeholder="Email"><input id="p" type="password" placeholder="Password">${reg?`<input id="rc" placeholder="Referral code (optional)" style="text-transform:uppercase">`:''}
  <button class="btn" onclick="${reg?'register':'login'}()">${reg?'Register':'Login'}</button>
  ${G().google?`<div class="or">OR</div><button class="btn g" onclick="google()">Continue with Google</button>`:''}
  <p class="mute" style="text-align:center;margin-top:16px">${reg?'Already registered? <a href="#" style="color:var(--cyan)" onclick="setMode(\'login\');return false">Login</a>':G().registration?'New player? <a href="#" style="color:var(--cyan)" onclick="setMode(\'register\');return false">Register</a>':'New registrations are currently closed.'}</p></div></div>`;
}
function tCard(t,u){
  const mine=t.players.find(p=>p.u===u.id),full=t.players.length>=t.slots,pct=Math.round(t.players.length/t.slots*100);
  const badge=mine?'<span class="badge reg">REGISTERED</span>':t.status==='done'?'<span class="badge warn">COMPLETED</span>':t.status==='closed'?'<span class="badge warn">CLOSED</span>':full?'<span class="badge full">FULL</span>':'<span class="badge">OPEN</span>';
  const dis=mine||full||t.status!=='open';
  const label=mine?'Slot '+mine.s+' booked':t.status==='done'?'Completed':t.status==='closed'?'Registration closed':full?'Match full':'Select slot and join';
  return `<div class="card" style="padding:10px">${bnr(t,130,badge)}
  <div style="padding:10px 4px 2px"><h3>${esc(t.title)}</h3>
  <div class="grid4"><div><small>Map</small><b>${esc(t.map)||'-'}</b></div><div><small>Time</small><b>${esc(t.time)||'-'}</b></div><div><small>Entry</small><b>${t.fee}</b></div><div><small>Prize</small><b style="color:var(--cyan)">${t.prize}</b></div></div>
  <div class="row mute"><span>Slots filled</span><span>${t.players.length} / ${t.slots}</span></div><div class="bar"><i style="width:${pct}%"></i></div>
  <button class="btn" ${dis?'disabled':''} onclick="openSlots('${t.id}')">${label}</button></div></div>`;
}
function slotModal(){
  const t=T(M.tid);
  const cells=Array.from({length:t.slots},(_,i)=>{const n=i+1,tk=t.players.some(p=>p.s===n);
    return `<button class="${tk?'t':M.slot===n?'sel':''}" ${tk?'disabled':`onclick="pickSlot(${n})"`}>${n}</button>`}).join('');
  return `<div class="modal" onclick="if(event.target===this)closeM()"><div class="sheet"><div class="row"><h3>${esc(t.title)}</h3><button class="btn sm ghost" onclick="closeM()">Close</button></div>
  <p class="mute" style="margin-top:4px">${esc(t.mode)} | ${esc(t.time)} | Entry ${t.fee} coins</p>
  <h2 style="margin-top:14px">Choose your slot</h2><div class="slots">${cells}</div>
  <div class="legend"><span><i></i>Available</span><span><i style="background:var(--blue);border-color:var(--blue)"></i>Selected</span><span><i style="border-style:dashed"></i>Taken</span></div>
  <button class="btn" onclick="confirmJoin()" ${M.slot?'':'disabled'}>${M.slot?`Confirm slot ${M.slot} | Pay ${t.fee} coins`:'Select a slot'}</button></div></div>`;
}
function playerView(){
  const u=me();let c='';
  if(G().maintenance)return `<div class="wrap">${head(u)}<div class="card" style="text-align:center"><h2>Under maintenance</h2><p class="mute">${esc(G().appName)} is being updated. Please check back soon.</p><button class="btn ghost" onclick="logout()">Logout</button></div></div>`;
  if(tab==='home'){
    const list=S.tournaments.filter(t=>F==='All'||t.mode===F);
    c=notice()+`<h2>Tournaments</h2><div class="tabs">${['All',...MODES].map(m=>`<button class="${F===m?'on':''}" onclick="setF('${m}')">${m}</button>`).join('')}</div>`+(list.map(t=>tCard(t,u)).join('')||'<p class="mute">No matches available.</p>');
  }
  if(tab==='mine'){const m=S.tournaments.filter(t=>t.players.some(p=>p.u===u.id));
    c=`<h2>My Matches</h2>`+(m.map(t=>{const s=t.players.find(p=>p.u===u.id).s;return `<div class="card" style="padding:10px">${bnr(t,90,`<span class="badge reg">SLOT ${s}</span>`)}<div style="padding:10px 4px 2px"><h3>${esc(t.title)}</h3><p class="mute">${esc(t.time)} | ${esc(t.map)}</p>
    <div class="grid4" style="grid-template-columns:1fr 1fr"><div><small>Room ID</small><b>${t.room?esc(t.room):'Pending'}</b></div><div><small>Password</small><b>${t.rpass?esc(t.rpass):'Pending'}</b></div></div></div></div>`}).join('')||'<p class="mute">You have not registered for any match.</p>');}
  if(tab==='wallet'){const my=S.payments.filter(p=>p.user===u.id).reverse();
    c=`<div class="card"><span class="lbl" style="margin:0">Available balance</span><div style="font-size:36px;font-weight:700;color:var(--cyan)">${u.coins}</div><p class="mute">Rs. 1 = ${G().coinRate} coin | Minimum Rs. ${G().minTopup}</p></div>
    <div class="card"><h2>Add coins</h2><div class="chips">${[20,50,100,200,500].map(a=>`<button onclick="setAmt(${a})">Rs. ${a}</button>`).join('')}</div>
    <input id="amt" type="number" inputmode="numeric" value="${topAmt}" placeholder="Amount in Rs.">
    <button class="btn" onclick="payUPI()">Step 1: Pay with UPI</button>
    <p class="mute" style="margin:14px 0 2px">Step 2: After payment, enter the 12-digit UTR / transaction ID</p>
    <input id="utr" inputmode="numeric" placeholder="UTR / Transaction ID"><button class="btn ghost" onclick="submitUTR()">Submit for verification</button></div>
    <h2>Payment history</h2>`+(my.map(p=>`<div class="card row"><div><b>Rs. ${p.amount}</b><div class="mute">${esc(p.at)} | ${esc(p.utr)}</div></div><span class="st s-${p.status}">${p.status}</span></div>`).join('')||'<p class="mute">No payments yet.</p>');}
  if(tab==='refer'){const n=S.users.filter(x=>x.refBy===u.id).length;
    c=`<h2>Refer and earn</h2><div class="card" style="text-align:center"><span class="lbl" style="margin:0">Your referral code</span><div style="font-size:32px;font-weight:800;letter-spacing:.2em;color:var(--cyan);margin:10px 0">${code(u)}</div><p class="mute">Friends get ${G().refUser} coins when they use your code, and you get ${G().refRef} coins.</p><button class="btn" onclick="copyRef()">Copy code</button><button class="btn ghost" onclick="shareRef()">Share</button></div>
    <div class="stats"><div class="stat"><b>${n}</b><small>Friends joined</small></div><div class="stat"><b>${n*G().refRef}</b><small>Coins earned</small></div></div>
    <div class="card"><h2>Have a code?</h2>`+(u.refBy?`<p class="mute">Referral code already used.</p>`:`<p class="mute">Enter a friend's code and get ${G().refUser} coins.</p><input id="rc" placeholder="Referral code" style="text-transform:uppercase"><button class="btn" onclick="claimRef()">Apply</button>`)+`</div>`}
  if(tab==='profile')c=`<div class="card"><h2>Profile</h2><p class="mute">${esc(u.email)}</p><span class="lbl">In-game name</span><input id="ig" value="${esc(u.ign)}"><span class="lbl">Free Fire UID</span><input id="fu" value="${esc(u.ffuid)}" inputmode="numeric"><button class="btn" onclick="saveProfile()">Save</button><button class="btn ghost" onclick="logout()">Logout</button></div>`;
  const n=(k,i,l)=>`<button class="${tab===k?'on':''}" onclick="tab='${k}';render()">${ic(i)}${l}</button>`;
  return `<div class="wrap">${head(u)}${c}</div><div class="nav"><div>${n('home','trophy','Matches')}${n('mine','cal','My Slots')}${n('wallet','wallet','Wallet')}${n('refer','gift','Refer')}${n('profile','user','Profile')}</div></div>${M?slotModal():''}`;
}
function render(){
  document.title=G().appName;
  const u=me();
  if(u&&(u.banned||u.role==='admin')){S.me=null;save()}
  const v=me();
  $('app').innerHTML=!v?authView():playerView();
}
render();
