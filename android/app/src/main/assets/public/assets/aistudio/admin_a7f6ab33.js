/* AG BATTLE - admin panel logic (admin.html) */
let atab='dash',pf='pending',qv='';
const adm=()=>S.users.find(u=>u.id===S.adm&&u.role==='admin');

/* ---------- auth ---------- */
function adminLogin(){
  const email=$('e').value.trim().toLowerCase(),pass=$('p').value;
  const u=S.users.find(x=>x.role==='admin'&&x.email.toLowerCase()===email&&x.pass===pass);
  if(!u)return toast('Wrong admin email or password');
  S.adm=u.id;save();render();
}
function adminLogout(){S.adm=null;save();render()}

/* ---------- payments ---------- */
function payAct(id,ok){
  const p=S.payments.find(x=>x.id===id);if(!p||p.status!=='pending')return;
  p.status=ok?'approved':'rejected';p.by=adm().email;
  if(ok){U(p.user).coins+=Math.round(p.amount*G().coinRate)}
  save();render();toast(ok?'Approved. Coins added to player':'Rejected');
}
function setPF(f){pf=f;render()}
const payCard=p=>{const pu=U(p.user);
  return `<div class="card"><div class="row"><b>Rs. ${p.amount}</b><span class="st s-${p.status}">${p.status}</span></div><div class="mute">${esc(pu.ign)} | ${esc(pu.email)}<br>UTR: ${esc(p.utr)} | ${esc(p.at)}</div>
  ${p.status==='pending'?`<div class="gap"><button class="btn sm ok" onclick="payAct('${p.id}',true)">Approve</button><button class="btn sm bad" onclick="payAct('${p.id}',false)">Reject</button></div>`:''}</div>`};

/* ---------- tournaments ---------- */
function addT(){
  const g=i=>$(i).value.trim();
  if(!g('tt')||!g('tf')||!g('tp'))return toast('Fill title, entry fee and prize');
  const mk=b=>{S.tournaments.unshift({id:uid(),title:g('tt'),mode:g('tm'),map:g('tmap'),fee:+g('tf'),prize:+g('tp'),slots:Math.min(100,Math.max(2,+g('ts')||48)),time:g('tti'),room:'',rpass:'',banner:b||'',status:'open',players:[]});save();render();toast('Tournament created')};
  const f=$('tb').files[0];
  if(f)readImg(f,mk);else mk('');
}
function saveT(id){
  const t=T(id),g=k=>$(k+id).value.trim();
  const maxSlot=t.players.reduce((a,p)=>Math.max(a,p.s),0),slots=Math.min(100,+g('es')||t.slots);
  if(!g('et')||isNaN(+g('ef'))||isNaN(+g('ep')))return toast('Check title, fee and prize');
  if(slots<maxSlot)return toast('Slots cannot be less than the highest booked slot ('+maxSlot+')');
  Object.assign(t,{title:g('et'),mode:$('em'+id).value,map:g('emap'),time:g('eti'),fee:+g('ef'),prize:+g('ep'),slots,status:$('est'+id).value});
  save();render();toast('Tournament updated');
}
function setTBanner(id,inp){const f=inp.files[0];if(!f)return;readImg(f,b=>{T(id).banner=b;save();render();toast('Banner updated')})}
function clearTBanner(id){T(id).banner='';save();render()}
function setMBanner(m,inp){const f=inp.files[0];if(!f)return;readImg(f,b=>{S.mb[m]=b;save();render();toast('Mode banner updated')})}
function clearMBanner(m){delete S.mb[m];save();render()}
function delT(id){if(!confirm('Delete tournament? Entry fees will be refunded.'))return;
  const t=T(id);t.players.forEach(p=>{U(p.u).coins+=t.fee});
  S.tournaments=S.tournaments.filter(x=>x.id!==id);save();render()}
function removeP(tid,u){const t=T(tid);if(!confirm('Remove player and refund entry fee?'))return;
  t.players=t.players.filter(p=>p.u!==u);U(u).coins+=t.fee;save();render()}
function setRoom(id){const t=T(id);t.room=$('r'+id).value.trim();t.rpass=$('rp'+id).value.trim();save();toast('Room details published')}
function prize(id){const t=T(id);
  const w=prompt('Winner email (will receive '+t.prize+' coins):');if(!w)return;const u=S.users.find(x=>x.email===w.toLowerCase().trim());
  if(!u)return toast('User not found');u.coins+=t.prize;t.status='done';save();toast(`${t.prize} coins sent to ${u.ign}`);render()}

/* ---------- users ---------- */
function setQ(v){qv=v;render();const e=$('q');if(e){e.focus();e.setSelectionRange(v.length,v.length)}}
function adjCoins(id){const v=parseInt(prompt('Add (+) or remove (-) coins:'));if(isNaN(v))return;
  const u=U(id);u.coins=Math.max(0,u.coins+v);save();render()}
function ban(id){const u=U(id);u.banned=!u.banned;save();render()}
function resetPass(id){const v=prompt('New password for this player (min 6 characters):');if(!v)return;if(v.length<6)return toast('Too short');U(id).pass=v;save();toast('Password changed')}

/* ---------- settings ---------- */
function saveSettings(){
  const g=i=>$(i).value.trim(),s=G();
  if(!g('s_name'))return toast('App name is required');
  if(!/^[\w.\-]+@[\w.\-]+$/.test(g('s_upi')))return toast('Invalid UPI ID');
  const num=(i,min)=>{const v=+g(i);return isNaN(v)||v<min?null:v};
  const coin=num('s_coin',0.01),min=num('s_min',1),ru=num('s_ru',0),rr=num('s_rr',0);
  if([coin,min,ru,rr].includes(null))return toast('Check the number fields');
  Object.assign(s,{appName:g('s_name'),upi:g('s_upi'),coinRate:coin,minTopup:min,refUser:ru,refRef:rr,announcement:g('s_ann'),maintenance:$('s_mt').value==='1',registration:$('s_reg').value==='1',google:$('s_gl').value==='1'});
  save();render();toast('Settings saved');
}
function setLogo(inp){const f=inp.files[0];if(!f)return;readImg(f,b=>{S.logo=b;save();render();toast('Logo updated')},500)}
function clearLogo(){S.logo='';save();render()}
function changeCreds(){
  const a=adm(),cur=$('c_cur').value,ne=$('c_email').value.trim().toLowerCase(),np=$('c_new').value;
  if(cur!==a.pass)return toast('Current password is wrong');
  if(ne&&!/^\S+@\S+\.\S+$/.test(ne))return toast('Invalid email');
  if(np&&np.length<6)return toast('New password needs 6+ characters');
  if(ne&&ne!==a.email&&S.users.some(u=>u.email===ne))return toast('Email already in use');
  if(ne)a.email=ne;if(np)a.pass=np;save();render();toast('Admin login updated');
}
function exportData(){
  const b=new Blob([JSON.stringify(S)],{type:'application/json'}),a=document.createElement('a');
  a.href=URL.createObjectURL(b);a.download='ag-battle-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click();
}
function importData(inp){
  const f=inp.files[0];if(!f)return;
  const r=new FileReader();r.onload=e=>{try{
    const d=JSON.parse(e.target.result);if(!d.users||!d.tournaments)throw 0;
    if(!confirm('Replace ALL current data with this backup?'))return;
    S=d;S.adm=S.users.find(u=>u.role==='admin')?.id||null;migrate();render();toast('Backup restored')}catch(x){toast('Invalid backup file')}};
  r.readAsText(f);
}
function resetAll(){
  if(!confirm('Delete ALL players, payments and tournaments? This cannot be undone.'))return;
  if(prompt('Type RESET to confirm')!=='RESET')return;
  S=seed();save();render();toast('App reset');
}

/* ---------- views ---------- */
function loginView(){
  return `<div class="wrap"><div class="hero"><div style="display:flex;justify-content:center">${brand()}</div><p class="mute" style="margin-top:14px">Admin panel</p></div>
  <div class="card"><h2>Admin sign in</h2><input id="e" type="email" placeholder="Admin email"><input id="p" type="password" placeholder="Password" onkeydown="if(event.key==='Enter')adminLogin()"><button class="btn" onclick="adminLogin()">Login</button></div></div>`;
}
function f(label,id,val,type='text',extra=''){return `<span class="lbl">${label}</span><input id="${id}" type="${type}" value="${esc(val)}" ${extra}>`}
function yn(label,id,val){return `<span class="lbl">${label}</span><select id="${id}"><option value="1" ${val?'selected':''}>On</option><option value="0" ${val?'':'selected'}>Off</option></select>`}

function adminView(){
  const a=adm();let c='';
  const pend=S.payments.filter(p=>p.status==='pending'),players=S.users.filter(x=>x.role!=='admin');
  if(atab==='dash'){
    const rev=S.payments.filter(p=>p.status==='approved').reduce((x,p)=>x+p.amount,0);
    const circ=players.reduce((x,p)=>x+p.coins,0),regs=S.tournaments.reduce((x,t)=>x+t.players.length,0);
    c=`<div class="stats"><div class="stat"><b>${players.length}</b><small>Players</small></div><div class="stat"><b>${S.tournaments.filter(t=>t.status==='open').length}</b><small>Open tournaments</small></div><div class="stat"><b>${regs}</b><small>Slots booked</small></div><div class="stat"><b>${pend.length}</b><small>Pending payments</small></div><div class="stat"><b>Rs. ${rev}</b><small>Revenue</small></div><div class="stat"><b>${circ}</b><small>Coins with players</small></div></div>
    ${G().maintenance?'<div class="notice" style="border-left-color:var(--warn)">Maintenance mode is ON. Players cannot use the app.</div>':''}
    <h2>Pending payments</h2><div class="cols">${pend.map(payCard).join('')||'<p class="mute">Nothing to approve.</p>'}</div>`;}
  if(atab==='tour')c=`<div class="card" style="max-width:540px"><h2>New tournament</h2><input id="tt" placeholder="Title"><select id="tm">${MODES.map(m=>`<option>${m}</option>`).join('')}</select><input id="tmap" placeholder="Map (Bermuda, Purgatory...)"><input id="tti" placeholder="Time (Today 8 PM)"><input id="tf" type="number" placeholder="Entry fee (coins)"><input id="tp" type="number" placeholder="Prize (coins)"><input id="ts" type="number" placeholder="Total slots (default 48, max 100)">
    <span class="lbl">Banner image (optional, else the mode banner is used)</span><input id="tb" type="file" accept="image/*"><button class="btn" onclick="addT()">Create tournament</button></div><h2 style="margin-top:18px">All tournaments</h2><div class="cols">`+
    S.tournaments.map(t=>`<div class="card" style="padding:10px">${bnr(t,100,`<span class="badge ${t.status==='open'?'':'warn'}">${t.status.toUpperCase()}</span>`)}<div style="padding:10px 4px 0"><div class="row"><h3>${esc(t.title)}</h3><span class="mute">${t.players.length}/${t.slots} slots</span></div>
    ${f('Room ID','r'+t.id,t.room)}${f('Room password','rp'+t.id,t.rpass)}
    <div class="gap"><button class="btn sm" onclick="setRoom('${t.id}')">Publish room</button><button class="btn sm ok" onclick="prize('${t.id}')">Pay winner</button><button class="btn sm bad" onclick="delT('${t.id}')">Delete</button></div>
    <details><summary>Edit details</summary>${f('Title','et'+t.id,t.title)}<span class="lbl">Mode</span><select id="em${t.id}">${MODES.map(m=>`<option ${m===t.mode?'selected':''}>${m}</option>`).join('')}</select>${f('Map','emap'+t.id,t.map)}${f('Time','eti'+t.id,t.time)}${f('Entry fee','ef'+t.id,t.fee,'number')}${f('Prize','ep'+t.id,t.prize,'number')}${f('Total slots','es'+t.id,t.slots,'number')}
    <span class="lbl">Status</span><select id="est${t.id}"><option value="open" ${t.status==='open'?'selected':''}>Open for registration</option><option value="closed" ${t.status==='closed'?'selected':''}>Registration closed</option><option value="done" ${t.status==='done'?'selected':''}>Completed</option></select>
    <span class="lbl">Banner</span><input type="file" accept="image/*" onchange="setTBanner('${t.id}',this)">${t.banner?`<button class="btn sm ghost" style="margin-top:8px" onclick="clearTBanner('${t.id}')">Remove banner</button>`:''}
    <button class="btn" onclick="saveT('${t.id}')">Save changes</button></details>
    <details><summary>Slot list (${t.players.length})</summary><table><tr><th>Slot</th><th>Player</th><th>UID</th><th></th></tr>${t.players.slice().sort((x,y)=>x.s-y.s).map(p=>`<tr><td>${p.s}</td><td>${esc(U(p.u).ign)}</td><td>${esc(U(p.u).ffuid)}</td><td><button class="btn sm bad" onclick="removeP('${t.id}','${p.u}')">Remove</button></td></tr>`).join('')||'<tr><td colspan="4" class="mute">No players yet</td></tr>'}</table></details></div></div>`).join('')+'</div>';
  if(atab==='pay'){
    const list=S.payments.slice().reverse().filter(p=>pf==='all'||p.status===pf);
    c=`<div class="tabs">${['pending','approved','rejected','all'].map(k=>`<button class="${pf===k?'on':''}" onclick="setPF('${k}')">${k}</button>`).join('')}</div><div class="cols">${list.map(payCard).join('')||'<p class="mute">No payments here.</p>'}</div>`;}
  if(atab==='users'){
    const q=qv.toLowerCase(),list=players.filter(x=>!q||[x.ign,x.name,x.email,x.ffuid].some(v=>String(v||'').toLowerCase().includes(q)));
    c=`<input id="q" placeholder="Search name, email or UID" value="${esc(qv)}" oninput="setQ(this.value)" style="max-width:540px"><p class="mute" style="margin:6px 0 12px">${list.length} of ${players.length} players</p><div class="cols">`+
    (list.map(x=>`<div class="card"><div class="row"><b>${esc(x.ign)}</b><b style="color:var(--cyan)">${x.coins} coins</b></div><div class="mute">${esc(x.email)} | UID ${esc(x.ffuid)||'-'}${x.banned?' | <span class="s-rejected">BANNED</span>':''}</div><div class="mute">Referral code ${esc(x.ref||'-')}${x.refBy?' | referred by '+esc(U(x.refBy).ign):''}</div>
    <div class="gap"><button class="btn sm" onclick="adjCoins('${x.id}')">Adjust coins</button><button class="btn sm ghost" onclick="resetPass('${x.id}')">Reset password</button><button class="btn sm bad" onclick="ban('${x.id}')">${x.banned?'Unban':'Ban'}</button></div></div>`).join('')||'<p class="mute">No players found.</p>')+'</div>';}
  if(atab==='ban')c=`<p class="mute" style="margin-bottom:12px">Upload one banner per game mode. It is used for every tournament of that mode unless the tournament has its own banner.</p><div class="cols">`+
    MODES.map(m=>`<div class="card"><h3>${m}</h3><div class="thumb" style="${S.mb[m]?`background-image:url('${S.mb[m]}')`:''}">${S.mb[m]?'':'No banner uploaded'}</div><input type="file" accept="image/*" onchange="setMBanner('${m}',this)">${S.mb[m]?`<button class="btn sm ghost" style="margin-top:8px" onclick="clearMBanner('${m}')">Remove</button>`:''}</div>`).join('')+'</div>';
  if(atab==='set'){const s=G();
    c=`<div class="cols"><div class="card"><h2>App settings</h2>${f('App name','s_name',s.appName)}${f('Announcement shown to players (leave empty to hide)','s_ann',s.announcement)}${yn('Maintenance mode (blocks players)','s_mt',s.maintenance)}${yn('New registrations open','s_reg',s.registration)}${yn('Google login button','s_gl',s.google)}</div>
    <div class="card"><h2>Payments and coins</h2>${f('UPI ID (receives payments)','s_upi',s.upi)}${f('Coins per Rs. 1','s_coin',s.coinRate,'number','step="0.01"')}${f('Minimum top-up (Rs.)','s_min',s.minTopup,'number')}${f('Referral bonus: new player (coins)','s_ru',s.refUser,'number')}${f('Referral bonus: referrer (coins)','s_rr',s.refRef,'number')}<button class="btn" onclick="saveSettings()">Save all settings</button></div>
    <div class="card"><h2>App logo</h2>${S.logo?`<img class="lg big" style="margin:0 auto 10px" src="${S.logo}" alt="">`:'<p class="mute">No logo uploaded.</p>'}<input type="file" accept="image/*" onchange="setLogo(this)">${S.logo?`<button class="btn sm ghost" style="margin-top:8px" onclick="clearLogo()">Remove logo</button>`:''}</div>
    <div class="card"><h2>Admin login</h2><p class="mute">Signed in as ${esc(a.email)}</p>${f('Current password','c_cur','','password')}${f('New email (optional)','c_email','','email')}${f('New password (optional)','c_new','','password')}<button class="btn" onclick="changeCreds()">Update login</button></div>
    <div class="card"><h2>Backup and reset</h2><p class="mute">Download a backup of all players, payments and tournaments, or restore one.</p><button class="btn" onclick="exportData()">Download backup</button><span class="lbl">Restore from backup</span><input type="file" accept=".json,application/json" onchange="importData(this)"><button class="btn bad" onclick="resetAll()">Reset everything</button></div></div>`;}
  const tb=(k,l)=>`<button class="${atab===k?'on':''}" onclick="atab='${k}';render()">${l}</button>`;
  return `<div class="wrap wide"><div class="top">${brand()}<div class="gap" style="margin:0"><a class="btn sm ghost" href="index.html" target="_blank">Open app</a><button class="btn sm ghost" onclick="adminLogout()">Logout</button></div></div>
  <div class="tabs">${tb('dash','Dashboard')}${tb('tour','Tournaments')}${tb('pay','Payments'+(pend.length?' ('+pend.length+')':''))}${tb('users','Players')}${tb('ban','Banners')}${tb('set','Settings')}</div>${c}</div>`;
}
function render(){
  document.title=G().appName+' Admin';
  $('app').innerHTML=adm()?adminView():loginView();
}
render();
