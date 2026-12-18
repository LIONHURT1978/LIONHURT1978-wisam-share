const $=id=>document.getElementById(id);
const S={mode:"login",api:"https://wisam-share-signal.iipswisam.workers.dev",token:"",user:null,socket:null,selected:new Map(),savedRecipients:[],files:[],peers:new Map(),incoming:new Map(),pendingIce:new Map(),receiving:new Map(),seenTransfers:new Set(),pollTimer:null};
const CHUNK=48*1024;
function msg(t,err=false){$("authMsg").textContent=t;$("authMsg").className="msg"+(err?" error":"")}
function activity(t){$("activity").textContent=t}
function status(on,t){$("dot").className=on?"on":"";$("connection").textContent=t}
function bytes(n){if(!n)return"0 B";let u=["B","KB","MB","GB"],i=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)));return(n/1024**i).toFixed(1)+" "+u[i]}
function setMode(m){S.mode=m;$("loginTab").classList.toggle("active",m==="login");$("registerTab").classList.toggle("active",m==="register");$("authBtn").textContent=m==="login"?"تسجيل الدخول":"إنشاء الحساب";msg("")}
$("loginTab").onclick=()=>setMode("login");$("registerTab").onclick=()=>setMode("register");
$("authBtn").onclick=auth;
async function auth(){
 S.api=$("api").value.trim().replace(/\/$/,"");const username=$("username").value.trim(),password=$("password").value;
 if(!/^https:\/\//i.test(S.api))return msg("أدخل رابط الخادم الصحيح.",true);
 if(!username||!password)return msg("أدخل اسم المستخدم وكلمة المرور.",true);
 $("authBtn").disabled=true;msg("جارٍ الاتصال بالخادم...");
 try{const r=await fetch(S.api+ (S.mode==="login"?"/api/login":"/api/register"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username,password})});const d=await r.json();if(!r.ok)throw Error((d.error||"تعذر تسجيل الدخول")+(d.detail?" — "+d.detail:""));S.token=d.token;S.user=d.user;localStorage.setItem("wisam_mobile_api",S.api);localStorage.setItem("wisam_mobile_token",S.token);localStorage.setItem("wisam_mobile_user",JSON.stringify(S.user));enter()}catch(e){msg(e.message,true)}finally{$("authBtn").disabled=false}
}
function enter(){loadSavedRecipients();$("auth").classList.add("hidden");$("home").classList.remove("hidden");$("logout").classList.remove("hidden");connect();startPolling()}
function logout(){
 const oldSocket=S.socket;S.socket=null;
 if(oldSocket){oldSocket.onopen=oldSocket.onclose=oldSocket.onerror=oldSocket.onmessage=null;try{oldSocket.close(1000,"User logged out")}catch{}}
 for(const p of S.peers.values()){try{p.ch?.close()}catch{}try{p.pc?.close()}catch{}}
 if(S.pollTimer){clearInterval(S.pollTimer);S.pollTimer=null}
 S.token="";S.user=null;S.selected.clear();S.savedRecipients=[];S.files=[];S.seenTransfers.clear();
 S.peers.clear();S.incoming.clear();S.pendingIce.clear();S.receiving.clear();
 localStorage.removeItem("wisam_mobile_token");localStorage.removeItem("wisam_mobile_user");
 $("search").value="";$("users").textContent="ابحث عن مستخدم للبدء.";
 $("files").value="";$("picked").textContent="لم يتم اختيار ملفات";
 $("transferMsg").textContent="جاهز للإرسال."; $("bar").style.width="0%";
 $("received").replaceChildren();activity("لم تبدأ أي عملية نقل بعد.");
 $("home").classList.add("hidden");$("auth").classList.remove("hidden");$("logout").classList.add("hidden");
 $("password").value="";$("username").value="";status(false,"غير متصل");
}
$("logout").onclick=logout;
function connect(){const u=S.api.replace(/^https:/,"wss:").replace(/^http:/,"ws:")+"/ws?token="+encodeURIComponent(S.token);S.socket=new WebSocket(u);S.socket.onopen=()=>status(true,"متصل بخادم الإشارات");S.socket.onclose=()=>status(false,"انقطع الاتصال");S.socket.onerror=()=>status(false,"تعذر الاتصال");S.socket.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch{return}handle(d).catch(x=>activity("خطأ: "+x.message))}}
function signal(d){if(!S.socket||S.socket.readyState!==WebSocket.OPEN)throw Error("الاتصال بالخادم غير متاح");S.socket.send(JSON.stringify(d))}
$("searchBtn").onclick=search;$("search").onkeydown=e=>{if(e.key==="Enter")search()};
async function search(){const q=$("search").value.trim();if(q.length<2)return $("users").textContent="اكتب حرفين على الأقل."; $("users").textContent="جارٍ البحث...";try{const r=await fetch(S.api+"/api/users?q="+encodeURIComponent(q),{headers:{authorization:"Bearer "+S.token}});const d=await r.json();if(!r.ok)throw Error(d.error||"فشل البحث");$("users").replaceChildren();if(!d.users.length){$("users").textContent="لا توجد حسابات مطابقة.";return}for(const u of d.users){const row=document.createElement("div");row.className="user";const name=document.createElement("b");name.textContent="@"+u.username;const b=document.createElement("input");b.type="radio";b.name="transfer-recipient";b.checked=S.selected.has(u.id);b.onchange=()=>{if(b.checked){S.selected.clear();S.selected.set(u.id,u)}document.querySelectorAll("#users .user").forEach(x=>x.classList.toggle("selected",!!x.querySelector("input")?.checked));activity("المستلم المحدد: @"+u.username)};row.classList.toggle("selected",b.checked);row.append(name,b);$("users").append(row)}}catch(e){$("users").textContent=e.message}}
$("files").onchange=e=>{S.files=Array.from(e.target.files||[]);$("picked").textContent=S.files.length?S.files.map(f=>f.name+" ("+bytes(f.size)+")").join("، "):"لم يتم اختيار ملفات";$("transferMsg").textContent="تم اختيار "+S.files.length+" ملف"};
$("send").onclick=async()=>{if(S.selected.size!==1)return activity("حدد مستلماً واحداً فقط أولاً.");if(!S.files.length)return activity("اختر ملفاً واحداً على الأقل.");try{const r=await fetch(S.api+"/api/transfers",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+S.token},body:JSON.stringify({recipient:[...S.selected.keys()][0],files:S.files.map(f=>({name:f.name,size:f.size}))})});const d=await r.json();if(!r.ok)throw Error(d.error||"تعذر إنشاء الطلب");const chosen=S.selected.get([...S.selected.keys()][0]);if(chosen&&!S.savedRecipients.some(x=>x.id===chosen.id)){S.savedRecipients.unshift({id:chosen.id,username:chosen.username});persistSavedRecipients();renderSavedRecipients()}$("transferMsg").textContent="تم حفظ طلب الإرسال إلى المستلم المحدد.";activity("ستبدأ عملية النقل عند اتصال المستلمين وموافقتهم. أبقِ التطبيق والملفات متاحة على جهازك.")}catch(e){activity(e.message)}};
function savedKey(){return "wisam_mobile_saved_recipients_"+(S.user?.id||"")}\nfunction loadSavedRecipients(){try{S.savedRecipients=JSON.parse(localStorage.getItem(savedKey())||"[]")}catch{S.savedRecipients=[]}renderSavedRecipients()}\nfunction persistSavedRecipients(){localStorage.setItem(savedKey(),JSON.stringify(S.savedRecipients))}\nfunction renderSavedRecipients(){const root=$("savedRecipients");if(!root)return;root.replaceChildren();if(!S.savedRecipients.length){root.textContent="ستظهر هنا الحسابات التي ترسل إليها ملفات.";return}for(const u of S.savedRecipients){const row=document.createElement("div");row.className="user saved-user";const label=document.createElement("span");label.textContent="@"+u.username;const choose=document.createElement("button");choose.textContent="اختيار";choose.onclick=()=>{S.selected.clear();S.selected.set(u.id,u);$("users").textContent="المستلم المحدد من القائمة المحفوظة: @"+u.username;activity("تم اختيار @"+u.username+" من المستلمين المحفوظين.")};const remove=document.createElement("button");remove.textContent="حذف";remove.className="remove-saved";remove.onclick=()=>{S.savedRecipients=S.savedRecipients.filter(x=>x.id!==u.id);persistSavedRecipients();renderSavedRecipients()};row.append(label,choose,remove);root.append(row)}}\nasync function pollBox(box){const r=await fetch(S.api+"/api/transfers?box="+box,{headers:{authorization:"Bearer "+S.token}});const d=await r.json();if(!r.ok)throw Error((d.error||"تعذر تحديث الطلبات")+(d.detail?" — تفاصيل: "+String(d.detail).slice(0,220):""));return d.transfers||[]}
function startPolling(){if(S.pollTimer)clearInterval(S.pollTimer);const poll=async()=>{if(!S.token)return;try{const [inbox,outbox]=await Promise.all([pollBox("inbox"),pollBox("outbox")]);for(const item of inbox){if(item.status==="accepted"||item.status==="connecting"){if(!S.peers.has(item.sender_id))peer(item.sender_id,item.other_username,false);continue}if(item.status!=="pending"||S.seenTransfers.has(item.id))continue;S.seenTransfers.add(item.id);const list=(item.files||[]).map(f=>f.name+" ("+bytes(f.size)+")").join("\\n");const yes=confirm("طلب استلام ملفات من @"+item.other_username+":\\n"+list+"\\n\\nهل توافق؟");const r=await fetch(S.api+"/api/transfers/respond",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+S.token},body:JSON.stringify({id:item.id,decision:yes?"accepted":"declined"})});if(!r.ok){S.seenTransfers.delete(item.id);continue}if(yes){S.incoming.set(item.sender_id,item);peer(item.sender_id,item.other_username,false);activity("وافقت على طلب @"+item.other_username+". بانتظار اتصال المرسل")}else activity("تم رفض طلب @"+item.other_username)}for(const item of outbox){if(!["accepted","connecting"].includes(item.status)||S.seenTransfers.has("sender:"+item.id))continue;if(!S.socket||S.socket.readyState!==WebSocket.OPEN)continue;const claim=await fetch(S.api+"/api/transfers/claim",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+S.token},body:JSON.stringify({id:item.id})});if(!claim.ok)continue;const p=peer(item.receiver_id,item.other_username,true),o=await p.pc.createOffer();await p.pc.setLocalDescription(o);signal({type:"offer",to:item.receiver_id,description:p.pc.localDescription});$("transferMsg").textContent="وافق @"+item.other_username+"، جارٍ الاتصال والإرسال"}}catch(e){activity("تعذر تحديث الطلبات: "+e.message)}};poll();S.pollTimer=setInterval(poll,5000)}
function peer(id,name,initiator){const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});const p={pc,name,ch:null,ice:[]};S.peers.set(id,p);pc.onicecandidate=e=>{if(e.candidate)signal({type:"ice",to:id,candidate:e.candidate})};pc.onconnectionstatechange=()=>activity("اتصال @"+name+": "+pc.connectionState);if(initiator){p.ch=pc.createDataChannel("wisam-files",{ordered:true});setupChannel(p.ch,id,name,true)}else pc.ondatachannel=e=>{p.ch=e.channel;setupChannel(e.channel,id,name,false)};return p}
function setupChannel(ch,id,name,sender){ch.binaryType="arraybuffer";ch.onopen=()=>{activity("تم الاتصال مباشرة مع @"+name);if(sender)sendFiles(ch).catch(e=>activity("فشل الإرسال: "+e.message))};ch.onmessage=e=>receive(e.data,id,name).catch(x=>activity("خطأ استلام: "+x.message));ch.onclose=()=>activity("انتهى الاتصال مع @"+name)}
async function sendFiles(ch){let total=S.files.reduce((n,f)=>n+f.size,0),sent=0;for(const f of S.files){ch.send(JSON.stringify({kind:"file-start",name:f.name,size:f.size,type:f.type}));for(let off=0;off<f.size;off+=CHUNK){while(ch.bufferedAmount>1024*1024)await new Promise(r=>setTimeout(r,30));const a=await f.slice(off,off+CHUNK).arrayBuffer();ch.send(a);sent+=a.byteLength;$("bar").style.width=(total?Math.round(sent/total*100):100)+"%";$("transferMsg").textContent="جارٍ الإرسال "+(total?Math.round(sent/total*100):100)+"%"}ch.send(JSON.stringify({kind:"file-end",name:f.name}))}activity("اكتمل إرسال الملفات.");$("transferMsg").textContent="اكتمل الإرسال."}
function toBase64(buffer){const bytes=new Uint8Array(buffer);let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));return btoa(binary)}
async function receive(data,id,name){
 let t=S.receiving.get(id);
 if(typeof data==="string"){
  const p=JSON.parse(data);
  if(p.kind==="file-start"||p.kind==="start"){
   const mime=p.type||"application/octet-stream";let nativeId=null;
   if(window.AndroidGallery&&typeof window.AndroidGallery.begin==="function"){
    nativeId=window.AndroidGallery.begin(p.name,mime);
    if(!nativeId||nativeId.startsWith("ERROR:"))throw Error(nativeId||"تعذر إنشاء ملف في الهاتف");
   }
   S.receiving.set(id,{id:nativeId,name:p.name,size:p.size,chunks:[],got:0,type:mime});
   activity("جارٍ استلام "+p.name+" من @"+name);$("transferMsg").textContent="جارٍ استلام "+p.name;
  }else if((p.kind==="file-end"||p.kind==="end")&&t){
   if(t.id&&window.AndroidGallery){
    const result=window.AndroidGallery.finish(t.id);if(result&&String(result).startsWith("ERROR:"))throw Error(result);
    activity("تم حفظ الملف في Pictures/WISAM SHARE: "+t.name);
   }else{
    const blob=new Blob(t.chunks,{type:t.type}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=t.name;a.textContent="حفظ الملف المستلم: "+t.name;a.className="received-link";
    $("received").append(a);a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    activity("اكتمل الاستلام. استخدم رابط الحفظ لتنزيل "+t.name);
   }
   S.receiving.delete(id);$("transferMsg").textContent="تم استلام "+t.name+" وحفظه.";$("bar").style.width="100%";
  }
  return;
 }
 if(!t)return;
 if(t.id&&window.AndroidGallery){
  const result=window.AndroidGallery.append(t.id,toBase64(data));if(result&&String(result).startsWith("ERROR:"))throw Error(result);
 }else t.chunks.push(data);
 t.got+=data.byteLength;const pct=t.size?Math.min(100,Math.round(t.got/t.size*100)):100;
 $("bar").style.width=pct+"%";$("transferMsg").textContent="استلام "+t.name+": "+pct+"%";
}
async function handle(d){
 if(d.type==="connected"){status(true,"متصل بخادم الإشارات");return}
 if(d.type==="delivery-error"){activity(d.reason||"المستخدم غير متصل");return}
 if(d.type==="request"){const list=(d.files||[]).map(f=>f.name+" ("+bytes(f.size)+")").join("\n");const ok=confirm("طلب استلام ملفات من @"+d.fromUsername+":\n"+list+"\n\nهل توافق؟");signal({type:ok?"accept":"decline",to:d.from});if(ok){S.incoming.set(d.from,d);peer(d.from,d.fromUsername,false);activity("وافقت على استلام الملفات من @"+d.fromUsername)}else activity("تم رفض الطلب");return}
 if(d.type==="accept"){const p=peer(d.from,d.fromUsername,true),o=await p.pc.createOffer();await p.pc.setLocalDescription(o);signal({type:"offer",to:d.from,description:p.pc.localDescription});$("transferMsg").textContent="وافق المستلم. جارٍ الاتصال...";return}
 if(d.type==="decline"){activity("رفض @"+d.fromUsername+" استلام الملفات");return}
 if(d.type==="offer"){let p=S.peers.get(d.from)||peer(d.from,d.fromUsername,false);await p.pc.setRemoteDescription(d.description);for(const c of p.ice)await p.pc.addIceCandidate(c);p.ice=[];const a=await p.pc.createAnswer();await p.pc.setLocalDescription(a);signal({type:"answer",to:d.from,description:p.pc.localDescription});return}
 if(d.type==="answer"){const p=S.peers.get(d.from);if(p)await p.pc.setRemoteDescription(d.description);return}
 if(d.type==="ice"){const p=S.peers.get(d.from);if(!p)return;if(p.pc.remoteDescription)await p.pc.addIceCandidate(d.candidate);else p.ice.push(d.candidate)}
}
const savedToken=localStorage.getItem("wisam_mobile_token"),savedUser=localStorage.getItem("wisam_mobile_user");if(savedToken&&savedUser){S.token=savedToken;S.user=JSON.parse(savedUser);S.api=localStorage.getItem("wisam_mobile_api")||S.api;$("api").value=S.api;enter()}
