const $ = (id) => document.getElementById(id);
const state = { mode: 'login', api: localStorage.getItem('wisam_api') || 'https://wisam-share-signal.iipswisam.workers.dev', token: localStorage.getItem('wisam_token') || '', user: JSON.parse(localStorage.getItem('wisam_user') || 'null'), files: [], socket: null, selectedUsers: new Map(), savedRecipients: [], peers: new Map(), incoming: new Map(), receiving: new Map(), receiveQueues: new Map(), seenTransfers: new Set(), polling: false, pollTimer: null };
const CHUNK = 48 * 1024;
let activeMode = 'login';

function apiBase() { return $('serverUrl').value.trim().replace(/\/$/, ''); }
function showMessage(message, error = false) { $('authMessage').textContent = message; $('authMessage').className = 'message ' + (error ? 'error' : ''); }
function setActivity(message) { $('activityLog').textContent = message; }
function setStatus(online, text) { $('connectionDot').className = 'dot ' + (online ? 'green' : ''); $('connectionText').textContent = text; }
function formatBytes(bytes) { if (!bytes) return '0 B'; const units=['B','KB','MB','GB','TB']; const i=Math.min(4,Math.floor(Math.log(bytes)/Math.log(1024))); return (bytes/Math.pow(1024,i)).toFixed(1)+' '+units[i]; }

function setMode(mode) {
  activeMode = mode;
  $('loginTab').classList.toggle('active', mode === 'login');
  $('registerTab').classList.toggle('active', mode === 'register');
  $('authButton').textContent = mode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب';
  $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  showMessage('');
}
$('loginTab').addEventListener('click', () => setMode('login'));
$('registerTab').addEventListener('click', () => setMode('register'));
$('serverUrl').value = state.api;

async function authAction() {
  const api = apiBase(), username = $('username').value.trim(), password = $('password').value;
  if (!/^https:\/\//i.test(api)) return showMessage('أدخل رابط خادم Cloudflare Worker أولاً.', true);
  if (!username || !password) return showMessage('أدخل اسم المستخدم وكلمة المرور.', true);
  $('authButton').disabled = true; showMessage('جارٍ التحقق...');
  try {
    const response = await fetch(api + (activeMode === 'login' ? '/api/login' : '/api/register'), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password })
    });
    const data = await response.json();
    if (!response.ok) {
      const message = data.error || 'تعذر إكمال العملية';
      const detail = data.detail ? ' — تفاصيل الخادم: ' + String(data.detail).slice(0, 240) : '';
      throw new Error(message + detail);
    }
    state.api = api; state.token = data.token; state.user = data.user;
    localStorage.setItem('wisam_api', api); localStorage.setItem('wisam_token', data.token); localStorage.setItem('wisam_user', JSON.stringify(data.user));
    enterApp();
  } catch (error) { showMessage(error.message || 'تعذر الاتصال بالخادم', true); }
  finally { $('authButton').disabled = false; }
}
$('authButton').addEventListener('click', authAction);
$('password').addEventListener('keydown', e => { if (e.key === 'Enter') authAction(); });

function enterApp() {
  loadSavedRecipients();
  $('authView').classList.add('hidden'); $('appView').classList.remove('hidden');
  $('profileName').textContent = state.user.username; $('welcomeName').textContent = state.user.username;
  connectSocket();
  startTransferPolling();
}
function logout() {
  // Stop polling and close every connection owned by the previous account.
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  state.polling = false;
  const oldSocket = state.socket; state.socket = null;
  if (oldSocket) {
    oldSocket.onopen = oldSocket.onclose = oldSocket.onerror = oldSocket.onmessage = null;
    try { oldSocket.close(1000, 'User logged out'); } catch {}
  }
  for (const peer of state.peers.values()) {
    try { peer.channel?.close(); } catch {}
    try { peer.pc?.close(); } catch {}
  }
  for (const transfer of state.receiving.values()) {
    if (transfer?.id) window.wisam?.cancelReceivedFile?.({ id: transfer.id }).catch?.(() => {});
  }
  state.token = ''; state.user = null; state.selectedUsers.clear(); state.seenTransfers.clear();
  state.files = []; state.savedRecipients = []; state.peers.clear(); state.incoming.clear();
  state.receiving.clear(); state.receiveQueues.clear();
  localStorage.removeItem('wisam_token'); localStorage.removeItem('wisam_user');
  // Reset the complete send/receive workspace; files already saved on disk remain untouched.
  $('profileName').textContent = '—'; $('welcomeName').textContent = '';
  $('searchInput').value = ''; $('usersList').textContent = 'ابدأ بكتابة اسم مستخدم للبحث.';
  $('selected').textContent = 'لم يتم اختيار ملفات بعد';
  $('transferStatus').textContent = 'جاهز لاستقبال طلبك';
  $('progressBar').style.width = '0%'; $('activityLog').textContent = 'لم تبدأ أي عملية نقل بعد.';
  setStatus(false, 'غير متصل');
  $('password').value = ''; $('username').value = '';
  $('appView').classList.add('hidden'); $('authView').classList.remove('hidden');
}
$('logoutButton').addEventListener('click', logout);

function connectSocket() {
  if (!state.api || !state.token) return;
  const wsUrl = state.api.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') + '/ws?token=' + encodeURIComponent(state.token);
  const socket = new WebSocket(wsUrl);
  state.socket = socket;
  // Ignore late events from a socket belonging to a logged-out account.
  socket.onopen = () => { if (state.socket === socket && state.token) setStatus(true, 'متصل بخادم الإشارات'); };
  socket.onclose = () => { if (state.socket === socket) setStatus(false, 'انقطع الاتصال بالخادم'); };
  socket.onerror = () => { if (state.socket === socket) setStatus(false, 'تعذر الاتصال'); };
  socket.onmessage = event => {
    if (state.socket !== socket || !state.token) return;
    let data; try { data = JSON.parse(event.data); } catch { return; }
    handleSignal(data).catch(err => { if (state.socket === socket) setActivity('خطأ: ' + err.message); });
  };
}
function signal(data) {
  if (!state.socket || state.socket.readyState !== WebSocket.OPEN) throw new Error('الاتصال بخادم الإشارات غير متاح');
  state.socket.send(JSON.stringify(data));
}
async function searchUsers() {
  const q = $('searchInput').value.trim();
  if (q.length < 2) { $('usersList').textContent = 'اكتب حرفين على الأقل.'; return; }
  $('usersList').textContent = 'جارٍ البحث...';
  try {
    const res = await fetch(state.api + '/api/users?q=' + encodeURIComponent(q), { headers: { authorization: 'Bearer ' + state.token } });
    const data = await res.json(); if (!res.ok) throw new Error(data.error || 'فشل البحث');
    $('usersList').replaceChildren();
    if (!data.users.length) { $('usersList').textContent = 'لا توجد حسابات مطابقة.'; return; }
    for (const user of data.users) {
      const row = document.createElement('div'); row.className = 'user-row';
      const label = document.createElement('span'); label.textContent = '@' + user.username;
      const checkbox = document.createElement('input'); checkbox.type = 'radio'; checkbox.name = 'transfer-recipient'; checkbox.setAttribute('aria-label', 'اختيار @' + user.username);
      checkbox.checked = state.selectedUsers.has(user.id);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) { state.selectedUsers.clear(); state.selectedUsers.set(user.id, user); }
        document.querySelectorAll('#usersList .user-row').forEach(item => item.classList.toggle('chosen', item.querySelector('input')?.checked));
        setActivity('المستلم المحدد: @' + user.username + '.');
      });
      row.classList.toggle('chosen', checkbox.checked);
      row.append(label, checkbox); $('usersList').append(row);
    }
  } catch (error) { $('usersList').textContent = error.message; }
}
$('searchButton').addEventListener('click', searchUsers);
$('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') searchUsers(); });

function savedRecipientsKey() { return 'wisam_saved_recipients_' + (state.user?.id || ''); }
function loadSavedRecipients() {
  try { state.savedRecipients = JSON.parse(localStorage.getItem(savedRecipientsKey()) || '[]'); } catch { state.savedRecipients = []; }
  renderSavedRecipients();
}
function persistSavedRecipients() { localStorage.setItem(savedRecipientsKey(), JSON.stringify(state.savedRecipients)); }
function renderSavedRecipients() {
  const root = $('savedRecipients'); if (!root) return;
  root.replaceChildren();
  if (!state.savedRecipients.length) { root.textContent = 'ستظهر هنا الحسابات التي ترسل إليها ملفات.'; return; }
  for (const user of state.savedRecipients) {
    const row = document.createElement('div'); row.className = 'user-row';
    const name = document.createElement('span'); name.textContent = '@' + user.username;
    const actions = document.createElement('div'); actions.className = 'saved-actions';
    const choose = document.createElement('button'); choose.className = 'secondary'; choose.textContent = 'اختيار';
    choose.addEventListener('click', () => { state.selectedUsers.clear(); state.selectedUsers.set(user.id, user); $('usersList').textContent = 'المستلم المحدد من القائمة المحفوظة: @' + user.username; setActivity('تم اختيار @' + user.username + ' من المستلمين المحفوظين.'); });
    const remove = document.createElement('button'); remove.className = 'remove-saved'; remove.textContent = 'حذف';
    remove.addEventListener('click', () => { state.savedRecipients = state.savedRecipients.filter(x => x.id !== user.id); persistSavedRecipients(); renderSavedRecipients(); });
    actions.append(choose, remove); row.append(name, actions); root.append(row);
  }
}

async function chooseFiles() {
  const files = await window.wisam.selectFiles();
  if (!files.length) return;
  state.files = files;
  $('selected').textContent = files.map(f => f.name + ' (' + formatBytes(f.size) + ')').join('، ');
  $('transferStatus').textContent = 'تم اختيار ' + files.length + ' ملف — ' + formatBytes(files.reduce((n,f)=>n+f.size,0));
  setActivity(state.selectedUser ? 'تم اختيار الملفات والمستلم. اضغط «إرسال طلب الاستلام» للمتابعة.' : 'تم اختيار الملفات. ابحث عن المستلم واختره ثم اضغط إرسال طلب الاستلام.');
}
$('chooseFiles').addEventListener('click', chooseFiles);
$('sendRequest').addEventListener('click', startRequest);

async function apiTransfers(box) {
  const response = await fetch(state.api + '/api/transfers?box=' + box, { headers: { authorization: 'Bearer ' + state.token } });
  const data = await response.json();
  if (!response.ok) throw new Error((data.error || 'تعذر تحديث قائمة طلبات الإرسال') + (data.detail ? ' — تفاصيل: ' + String(data.detail).slice(0, 220) : ''));
  return data.transfers || [];
}
async function startTransferPolling() {
  if (state.polling) return;
  state.polling = true;
  const poll = async () => {
    if (!state.token) return;
    try {
      const [inbox, outbox] = await Promise.all([apiTransfers('inbox'), apiTransfers('outbox')]);
      for (const item of inbox) {
        if (item.status === 'accepted' || item.status === 'connecting') { if (!state.peers.has(item.sender_id)) makePeer(item.sender_id, item.other_username, false); continue; }
        if (item.status !== 'pending' || state.seenTransfers.has(item.id)) continue;
        state.seenTransfers.add(item.id);
        const files = (item.files || []).map(f => f.name + ' (' + formatBytes(f.size) + ')').join('\\n');
        const yes = window.confirm('طلب استلام ملفات من @' + item.other_username + ':\\n' + files + '\\n\\nهل توافق؟');
        const response = await fetch(state.api + '/api/transfers/respond', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token }, body: JSON.stringify({ id: item.id, decision: yes ? 'accepted' : 'declined' }) });
        if (!response.ok) { state.seenTransfers.delete(item.id); continue; }
        if (yes) { state.incoming.set(item.sender_id, item); makePeer(item.sender_id, item.other_username, false); setActivity('وافقت على طلب @' + item.other_username + '. بانتظار اتصال المرسل.'); }
        else setActivity('رفضت طلب المشاركة من @' + item.other_username + '.');
      }
      for (const item of outbox) {
        if (!['accepted','connecting'].includes(item.status) || state.seenTransfers.has('sender:' + item.id)) continue;
        if (!state.socket || state.socket.readyState !== WebSocket.OPEN) continue;
        const claim = await fetch(state.api + '/api/transfers/claim', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token }, body: JSON.stringify({ id: item.id }) });
        if (!claim.ok) continue;
        const entry = makePeer(item.receiver_id, item.other_username, true);
        const offer = await entry.pc.createOffer(); await entry.pc.setLocalDescription(offer);
        signal({ type: 'offer', to: item.receiver_id, description: entry.pc.localDescription });
        state.seenTransfers.add('sender:' + item.id);
        $('transferStatus').textContent = 'وافق @' + item.other_username + ' — جارٍ الاتصال والإرسال.';
      }
    } catch (error) { setActivity('تعذر تحديث طلبات الانتظار: ' + error.message); }
  };
  await poll();
  state.pollTimer = setInterval(poll, 5000);
}
async function startRequest() {
  const recipients = [...state.selectedUsers.keys()];
  if (recipients.length !== 1) return setActivity('حدد مستلماً واحداً فقط من نتائج البحث.');
  if (!state.files.length) return setActivity('اختر ملفاً واحداً على الأقل أولاً.');
  try {
    const response = await fetch(state.api + '/api/transfers', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token }, body: JSON.stringify({ recipient: recipients[0], files: state.files.map(({name,size})=>({name,size})) }) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || 'تعذر إنشاء طلبات الإرسال');
    const chosen = state.selectedUsers.get(recipients[0]);
    if (chosen && !state.savedRecipients.some(x => x.id === chosen.id)) {
      state.savedRecipients.unshift({ id: chosen.id, username: chosen.username });
      persistSavedRecipients();
      renderSavedRecipients();
    }
    $('transferStatus').textContent = 'تم تسجيل طلب الإرسال إلى المستلم المحدد.';
    setActivity('طلبات الإرسال محفوظة. ستبدأ عملية النقل عند اتصال المستلمين وموافقتهم، بشرط بقاء الملفات متاحة على جهاز المرسل.');
  } catch (error) { setActivity(error.message); }
}

function makePeer(userId, username, initiator) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const entry = { pc, username, channel: null, candidates: [] };
  state.peers.set(userId, entry);
  pc.onicecandidate = event => { if (event.candidate) signal({ type: 'ice', to: userId, candidate: event.candidate }); };
  pc.onconnectionstatechange = () => setActivity('حالة الاتصال مع @' + username + ': ' + pc.connectionState);
  if (initiator) {
    entry.channel = pc.createDataChannel('wisam-files', { ordered: true });
    configureChannel(entry.channel, userId, username, true);
  } else {
    pc.ondatachannel = event => { entry.channel = event.channel; configureChannel(event.channel, userId, username, false); };
  }
  return entry;
}
function configureChannel(channel, userId, username, sender) {
  channel.binaryType = 'arraybuffer';
  channel.onopen = () => {
    setActivity('تم إنشاء اتصال مباشر مشفر مع @' + username + '.');
    if (sender) sendFiles(channel).catch(err => setActivity('تعذر إرسال الملفات: ' + err.message));
  };
  channel.onmessage = event => {
    const previous = state.receiveQueues.get(userId) || Promise.resolve();
    const next = previous.then(() => receiveData(event.data, userId, username)).catch(err => setActivity('خطأ في الاستلام: ' + err.message));
    state.receiveQueues.set(userId, next);
  };
  channel.onerror = () => setActivity('حدث خطأ في قناة نقل الملفات.');
  channel.onclose = () => setActivity('انتهى الاتصال مع @' + username + '.');
}
async function sendFiles(channel) {
  let sent = 0; const total = state.files.reduce((n,f)=>n+f.size,0);
  for (const file of state.files) {
    channel.send(JSON.stringify({ kind: 'file-start', name: file.name, size: file.size }));
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      while (channel.bufferedAmount > 1024 * 1024) await new Promise(resolve => setTimeout(resolve, 30));
      const data = await window.wisam.readFileChunk({ id: file.id, offset, length: Math.min(CHUNK, file.size - offset) });
      channel.send(data); sent += data.byteLength;
      const pct = total ? Math.round(sent / total * 100) : 100;
      $('progressBar').style.width = pct + '%'; $('transferStatus').textContent = 'جارٍ الإرسال: ' + pct + '%';
    }
    channel.send(JSON.stringify({ kind: 'file-end', name: file.name }));
  }
  $('transferStatus').textContent = 'اكتمل إرسال الملفات إلى الطرف الآخر.';
  setActivity('اكتمل إرسال ' + state.files.length + ' ملف عبر اتصال WebRTC مباشر.');
}
async function receiveData(data, userId, username) {
  const transfer = state.receiving.get(userId);
  if (typeof data === 'string') {
    const packet = JSON.parse(data);
    if (packet.kind === 'file-start') {
      const id = await window.wisam.beginReceivedFile({ name: packet.name });
      if (!id) { setActivity('ألغيت عملية حفظ الملف.'); return; }
      state.receiving.set(userId, { id, name: packet.name, size: packet.size, received: 0 });
      $('transferStatus').textContent = 'جارٍ استلام ' + packet.name;
    } else if (packet.kind === 'file-end' && transfer) {
      await window.wisam.finishReceivedFile({ id: transfer.id });
      state.receiving.delete(userId); $('transferStatus').textContent = 'تم استلام وحفظ ' + transfer.name;
      $('progressBar').style.width = '100%'; setActivity('تم استلام الملف وحفظه على جهازك: ' + transfer.name);
    }
    return;
  }
  if (!transfer) return;
  await window.wisam.appendReceivedFile({ id: transfer.id, data });
  transfer.received += data.byteLength;
  const pct = transfer.size ? Math.min(100, Math.round(transfer.received / transfer.size * 100)) : 100;
  $('progressBar').style.width = pct + '%'; $('transferStatus').textContent = 'استلام ' + transfer.name + ': ' + pct + '%';
}
async function handleSignal(data) {
  if (data.type === 'connected') { setStatus(true, 'متصل بخادم الإشارات'); return; }
  if (data.type === 'delivery-error') { setActivity(data.reason || 'المستخدم غير متصل'); return; }
  if (data.type === 'presence') return;
  if (data.type === 'request') {
    const files = (data.files || []).map(f => f.name + ' (' + formatBytes(f.size) + ')').join('\n');
    const yes = window.confirm('طلب استلام ملفات من @' + data.fromUsername + ':\n' + files + '\n\nهل توافق على الاستلام؟');
    signal({ type: yes ? 'accept' : 'decline', to: data.from });
    if (yes) { state.incoming.set(data.from, data); makePeer(data.from, data.fromUsername, false); setActivity('وافقت على استلام الملفات من @' + data.fromUsername + '. جارٍ إنشاء الاتصال.'); }
    else setActivity('رفضت طلب المشاركة من @' + data.fromUsername + '.');
    return;
  }
  if (data.type === 'accept') {
    const entry = makePeer(data.from, data.fromUsername, true);
    const offer = await entry.pc.createOffer(); await entry.pc.setLocalDescription(offer);
    signal({ type: 'offer', to: data.from, description: entry.pc.localDescription });
    $('transferStatus').textContent = 'وافق المستلم. جارٍ إنشاء الاتصال المباشر...'; return;
  }
  if (data.type === 'decline') { $('transferStatus').textContent = 'رفض المستلم طلب المشاركة.'; setActivity('رفض @' + data.fromUsername + ' استلام الملفات.'); return; }
  if (data.type === 'offer') {
    let entry = state.peers.get(data.from);
    if (!entry) entry = makePeer(data.from, data.fromUsername, false);
    await entry.pc.setRemoteDescription(data.description);
    for (const candidate of entry.candidates) await entry.pc.addIceCandidate(candidate);
    entry.candidates = [];
    const answer = await entry.pc.createAnswer(); await entry.pc.setLocalDescription(answer);
    signal({ type: 'answer', to: data.from, description: entry.pc.localDescription }); return;
  }
  if (data.type === 'answer') {
    const entry = state.peers.get(data.from); if (entry) await entry.pc.setRemoteDescription(data.description); return;
  }
  if (data.type === 'ice') {
    const entry = state.peers.get(data.from); if (!entry) return;
    if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate); else entry.candidates.push(data.candidate);
  }
}

if (state.token && state.user && state.api) {
  $('serverUrl').value = state.api;
  enterApp();
}
