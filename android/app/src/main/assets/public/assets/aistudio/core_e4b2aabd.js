/* AG BATTLE - shared core (used by index.html and admin.html) */
/* ================= CONFIG: EDIT THESE ================= */
const CFG={
  ADMIN_EMAIL:'admin@agbattle.com', // first admin login (change inside Admin > Settings)
  ADMIN_PASS:'admin123',            // CHANGE THIS in Admin > Settings after first login
  DEFAULTS:{                        // starting values, all editable from the Admin panel
    appName:'AG BATTLE',upi:'8170847192@fam',coinRate:1,minTopup:10,
    refUser:10,refRef:10,announcement:'',maintenance:false,registration:true,google:true
  },
  FIREBASE:{apiKey:'',authDomain:'',projectId:'',appId:''} // fill for real Google login
};
const MODES=['BR Rank','CS Rank','Clash Squad','Solo','Duo','Squad','Custom Room'];
/* ====================================================== */
const K='agbattle_v1';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>Math.random().toString(36).slice(2,10);
const mkCode=()=>'AG'+Math.random().toString(36).slice(2,7).toUpperCase();
function seed(){return{
  users:[{id:'u0',name:'Admin',email:CFG.ADMIN_EMAIL,pass:CFG.ADMIN_PASS,ffuid:'',ign:'Admin',coins:0,role:'admin',banned:false}],
  tournaments:[
    {id:uid(),title:'Clash Squad Showdown',mode:'Clash Squad',map:'Bermuda',fee:20,prize:300,slots:12,time:'Today 8:00 PM',room:'',rpass:'',banner:'',status:'open',players:[]},
    {id:uid(),title:'BR Rank Grind',mode:'BR Rank',map:'Purgatory',fee:10,prize:200,slots:48,time:'Today 9:30 PM',room:'',rpass:'',banner:'',status:'open',players:[]},
    {id:uid(),title:'CS Rank Series',mode:'CS Rank',map:'Kalahari',fee:50,prize:1000,slots:24,time:'Tomorrow 7:00 PM',room:'',rpass:'',banner:'',status:'open',players:[]}
  ],payments:[],set:Object.assign({},CFG.DEFAULTS),mb:{},logo:'',me:null,adm:null};}
let S=null;
try{S=JSON.parse(localStorage.getItem(K)||'null')}catch(e){S=null}
if(!S)S=seed();
function save(){try{localStorage.setItem(K,JSON.stringify(S))}catch(e){toast('Storage full. Use smaller images.')}}
function migrate(){
  if(!S.mb)S.mb={};
  if(S.logo===undefined)S.logo='';
  if(S.adm===undefined)S.adm=null;
  if(!S.set){S.set=Object.assign({},CFG.DEFAULTS);if(S.upi&&S.upi!=='yourupi@bank')S.set.upi=S.upi}
  delete S.upi;
  for(const k in CFG.DEFAULTS)if(S.set[k]===undefined)S.set[k]=CFG.DEFAULTS[k];
  S.tournaments.forEach(t=>{
    t.players=(t.players||[]).map((p,i)=>typeof p==='string'?{u:p,s:i+1}:p);
    if(t.banner===undefined)t.banner='';
    if(!t.status)t.status='open';
  });
  S.users.forEach(u=>{if(!u.ref&&u.role!=='admin')u.ref=mkCode()});
  save();
}
migrate();
const G=()=>S.set;
const me=()=>S.users.find(u=>u.id===S.me);
const T=id=>S.tournaments.find(t=>t.id===id);
const U=id=>S.users.find(u=>u.id===id)||{};
function toast(m){const t=$('toast');if(!t)return;t.textContent=m;t.style.display='block';clearTimeout(t._t);t._t=setTimeout(()=>t.style.display='none',2600)}
/* keep index.html and admin.html in sync when both are open on the same site */
window.addEventListener('storage',e=>{
  if(e.key===K&&e.newValue){try{S=JSON.parse(e.newValue)}catch(x){return}
    if(typeof render==='function'&&!document.querySelector('input:focus,select:focus'))render()}
});

/* ---------- icons ---------- */
const P={
  trophy:'<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  cal:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  wallet:'<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2z"/><circle cx="16" cy="14.5" r="1"/>',
  gift:'<rect x="3" y="8" width="18" height="4"/><path d="M12 8v13M5 12v9h14v-9M12 8c-2 0-4-1-4-3s3-2 4 3zm0 0c2 0 4-1 4-3s-3-2-4 3z"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'
};
const ic=n=>`<svg class="i" viewBox="0 0 24 24">${P[n]}</svg>`;

/* ---------- branding and images ---------- */
function brand(){
  const n=G().appName.trim().split(/\s+/),a=esc(n[0]||''),b=esc(n.slice(1).join(' '));
  return `<div style="display:flex;align-items:center;gap:10px">${S.logo?`<img class="lg" src="${S.logo}" alt="">`:''}<div class="logo">${a}${b?' <b>'+b+'</b>':''}<small>FREE FIRE ESPORTS</small></div></div>`;
}
function readImg(file,cb,max=900){
  const r=new FileReader();
  r.onload=e=>{const im=new Image();im.onload=()=>{
    const sc=Math.min(1,max/im.width),c=document.createElement('canvas');
    c.width=im.width*sc;c.height=im.height*sc;c.getContext('2d').drawImage(im,0,0,c.width,c.height);
    cb(c.toDataURL('image/jpeg',.72))};im.src=e.target.result};
  r.readAsDataURL(file);
}
const bannerOf=t=>t.banner||S.mb[t.mode]||'';
const bnr=(t,h=130,badge='')=>{const b=bannerOf(t);
  return `<div class="bn" style="height:${h}px;${b?`background-image:url('${b}')`:''}">${badge}<div class="bn-in"><span class="bn-mode">${esc(t.mode)}</span></div></div>`};
