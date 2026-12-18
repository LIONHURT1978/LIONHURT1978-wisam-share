import { DurableObject } from "cloudflare:workers";

const enc = new TextEncoder();
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, POST, OPTIONS" }
});
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function derive(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return b64u(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromB64u(salt), iterations: 100000, hash: "SHA-256" }, key, 256));
}
async function sign(data, secret) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
async function issueToken(user, secret) {
  const head = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64u(enc.encode(JSON.stringify({ sub: user.id, username: user.username, exp: Math.floor(Date.now()/1000) + 60*60*24*30 })));
  const input = head + "." + body;
  return input + "." + await sign(input, secret);
}
async function verifyToken(token, secret) {
  try {
    const [h, p, sig] = token.split(".");
    if (!h || !p || !sig || await sign(h + "." + p, secret) !== sig) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64u(p)));
    return payload.exp > Math.floor(Date.now()/1000) ? payload : null;
  } catch { return null; }
}
async function auth(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return token ? verifyToken(token, env.AUTH_SECRET) : null;
}

async function ensureTransferSchema(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS transfers (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, files_json TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','connecting','completed','cancelled')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_transfers_receiver_status ON transfers(receiver_id, status, created_at)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_transfers_sender_status ON transfers(sender_id, status, created_at)").run();
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, POST, OPTIONS" } });
    try {
      if (url.pathname.startsWith("/api/transfers")) {
        if (!env.DB) return json({ error: "قاعدة البيانات غير متاحة" }, 503);
        await ensureTransferSchema(env.DB);
      }
      if (url.pathname === "/api/register" && request.method === "POST") {
        if (!env.DB) return json({ error: "إعداد الخادم ناقص: ربط قاعدة البيانات DB غير موجود في Cloudflare." }, 503);
        if (typeof env.AUTH_SECRET !== "string" || env.AUTH_SECRET.trim().length < 32) return json({ error: "إعداد الخادم ناقص: أضف AUTH_SECRET كـ Secret بطول 32 حرفاً على الأقل في Cloudflare Worker." }, 503);
        const { username, password } = await request.json();
        const name = String(username || "").trim().toLowerCase();
        if (!/^[a-z0-9_]{3,24}$/.test(name)) return json({ error: "اسم المستخدم يجب أن يكون 3-24 حرفاً إنجليزياً أو رقماً أو _" }, 400);
        if (typeof password !== "string" || password.length < 10 || password.length > 128) return json({ error: "كلمة المرور يجب ألا تقل عن 10 أحرف" }, 400);
        const id = crypto.randomUUID(), salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await derive(password, salt);
        try { await env.DB.prepare("INSERT INTO users (id, username, password_hash, password_salt) VALUES (?, ?, ?, ?)").bind(id, name, hash, salt).run(); }
        catch (error) {
          if (/unique|constraint/i.test(String(error?.message || error))) return json({ error: "اسم المستخدم مستخدم مسبقاً" }, 409);
          throw error;
        }
        const user = { id, username: name };
        return json({ token: await issueToken(user, env.AUTH_SECRET), user });
      }
      if (url.pathname === "/api/login" && request.method === "POST") {
        if (!env.DB) return json({ error: "إعداد الخادم ناقص: ربط قاعدة البيانات DB غير موجود في Cloudflare." }, 503);
        if (typeof env.AUTH_SECRET !== "string" || env.AUTH_SECRET.trim().length < 32) return json({ error: "إعداد الخادم ناقص: أضف AUTH_SECRET كـ Secret بطول 32 حرفاً على الأقل في Cloudflare Worker." }, 503);
        const { username, password } = await request.json();
        const name = String(username || "").trim().toLowerCase();
        const row = await env.DB.prepare("SELECT id, username, password_hash, password_salt FROM users WHERE username = ?").bind(name).first();
        if (!row || typeof password !== "string" || await derive(password, row.password_salt) !== row.password_hash) return json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" }, 401);
        const user = { id: row.id, username: row.username };
        return json({ token: await issueToken(user, env.AUTH_SECRET), user });
      }
      if (url.pathname === "/api/users" && request.method === "GET") {
        const payload = await auth(request, env);
        if (!payload) return json({ error: "انتهت الجلسة، سجل الدخول مجدداً" }, 401);
        const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 24);
        if (q.length < 2) return json({ users: [] });
        const result = await env.DB.prepare("SELECT id, username FROM users WHERE username LIKE ? AND id != ? ORDER BY username LIMIT 20").bind("%" + q.replace(/[\\%_]/g, "\\$&"), payload.sub).all();
        return json({ users: result.results || [] });
      }
      if (url.pathname === "/api/transfers" && request.method === "POST") {
        const payload = await auth(request, env);
        if (!payload) return json({ error: "انتهت الجلسة، سجل الدخول مجدداً" }, 401);
        if (!env.DB) return json({ error: "قاعدة البيانات غير متاحة" }, 503);
        const body = await request.json();
        const recipient = typeof body.recipient === "string" ? body.recipient : "";
        const files = Array.isArray(body.files) ? body.files.slice(0, 100) : [];
        if (!recipient || recipient === payload.sub || !files.length) return json({ error: "حدد مستلماً واحداً وملفاً واحداً على الأقل" }, 400);
        if (Array.isArray(body.recipients) && body.recipients.length > 1) return json({ error: "يسمح بإرسال الملفات إلى مستلم واحد فقط في كل طلب" }, 400);
        for (const file of files) {
          if (!file || typeof file.name !== "string" || file.name.length > 240 || !Number.isSafeInteger(file.size) || file.size < 0) return json({ error: "بيانات ملف غير صالحة" }, 400);
        }
        const recipientRow = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(recipient).first();
        if (!recipientRow) return json({ error: "لم يتم العثور على المستلم المحدد" }, 404);
        const now = new Date().toISOString();
        await env.DB.prepare("INSERT INTO transfers (id, sender_id, receiver_id, files_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
          .bind(crypto.randomUUID(), payload.sub, recipientRow.id, JSON.stringify(files), now, now).run();
        return json({ ok: true, queued: 1, message: "تم حفظ طلب الإرسال إلى مستلم واحد. الملفات نفسها لم تُرفع إلى الخادم." }, 201);
      }
      if (url.pathname === "/api/transfers" && request.method === "GET") {
        const payload = await auth(request, env);
        if (!payload) return json({ error: "انتهت الجلسة، سجل الدخول مجدداً" }, 401);
        if (!env.DB) return json({ error: "قاعدة البيانات غير متاحة" }, 503);
        const box = url.searchParams.get("box") === "outbox" ? "outbox" : "inbox";
        const column = box === "outbox" ? "t.sender_id" : "t.receiver_id";
        const rows = await env.DB.prepare(
          "SELECT t.id, t.sender_id, t.receiver_id, t.files_json, t.status, t.created_at, u.username AS other_username " +
          "FROM transfers t JOIN users u ON u.id = " + (box === "outbox" ? "t.receiver_id" : "t.sender_id") +
          " WHERE " + column + " = ? AND julianday(t.created_at) >= julianday('now', '-14 days') " +
          (box === "inbox" ? "AND t.status IN ('pending','accepted','connecting')" : "AND t.status IN ('pending','accepted','connecting','declined','completed')") +
          " ORDER BY t.created_at DESC LIMIT 100"
        ).bind(payload.sub).all();
        return json({ transfers: (rows.results || []).map(row => { let files = []; try { const parsed = JSON.parse(row.files_json || "[]"); if (Array.isArray(parsed)) files = parsed; } catch {} return { ...row, files, files_json: undefined }; }) });
      }
      if (url.pathname === "/api/transfers/respond" && request.method === "POST") {
        const payload = await auth(request, env);
        if (!payload) return json({ error: "انتهت الجلسة، سجل الدخول مجدداً" }, 401);
        const { id, decision } = await request.json();
        if (typeof id !== "string" || !["accepted", "declined"].includes(decision)) return json({ error: "طلب غير صالح" }, 400);
        const result = await env.DB.prepare("UPDATE transfers SET status = ?, updated_at = ? WHERE id = ? AND receiver_id = ? AND status = 'pending'")
          .bind(decision, new Date().toISOString(), id, payload.sub).run();
        if (!result.meta?.changes) return json({ error: "الطلب غير موجود أو تمت معالجته مسبقاً" }, 409);
        return json({ ok: true, status: decision });
      }
      if (url.pathname === "/api/transfers/claim" && request.method === "POST") {
        const payload = await auth(request, env);
        if (!payload) return json({ error: "انتهت الجلسة، سجل الدخول مجدداً" }, 401);
        const { id } = await request.json();
        if (typeof id !== "string") return json({ error: "طلب غير صالح" }, 400);
        const result = await env.DB.prepare("UPDATE transfers SET status = 'connecting', updated_at = ? WHERE id = ? AND sender_id = ? AND status IN ('accepted','connecting')")
          .bind(new Date().toISOString(), id, payload.sub).run();
        if (!result.meta?.changes) return json({ error: "لم تتم الموافقة على الطلب أو تمت معالجته" }, 409);
        return json({ ok: true });
      }
      if (url.pathname === "/ws") {
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "WebSocket upgrade required" }, 426);
        const payload = await verifyToken(url.searchParams.get("token") || "", env.AUTH_SECRET);
        if (!payload) return json({ error: "غير مصرح" }, 401);
        const id = env.SIGNAL.idFromName("global-hub");
        return env.SIGNAL.get(id).fetch(new Request("https://signal.internal/connect", { headers: { Upgrade: "websocket", "x-user-id": payload.sub, "x-username": payload.username } }));
      }
      if (url.pathname === "/health") {
        let databaseSchema = false;
        let databaseError = null;
        if (env.DB) {
          try {
            await env.DB.prepare("SELECT id, username, password_hash, password_salt FROM users LIMIT 0").all();
            await ensureTransferSchema(env.DB);
            await env.DB.prepare("SELECT id FROM transfers LIMIT 0").all();
            databaseSchema = true;
          } catch (error) {
            databaseError = String(error?.message || error).slice(0, 180);
          }
        }
        return json({
          ok: !!env.DB && databaseSchema && typeof env.AUTH_SECRET === "string" && env.AUTH_SECRET.trim().length >= 32 && !!env.SIGNAL,
          service: "WISAM SHARE signaling",
          config: {
            database: !!env.DB,
            databaseSchema,
            authSecret: typeof env.AUTH_SECRET === "string" && env.AUTH_SECRET.trim().length >= 32,
            signaling: !!env.SIGNAL
          },
          ...(databaseError ? { databaseError } : {})
        });
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      return json({ error: "حدث خطأ في الخادم", detail: String(error?.message || error) }, 500);
    }
  }
};

export class SignalHub extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const userId = request.headers.get("x-user-id");
    const username = request.headers.get("x-username");
    if (!userId || !username) return new Response("Unauthorized", { status: 401 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, username });
    server.send(JSON.stringify({ type: "connected", userId, username }));
    this.broadcast({ type: "presence", userId, username, online: true }, userId);
    return new Response(null, { status: 101, webSocket: client });
  }
  broadcast(message, exceptId) {
    for (const ws of this.ctx.getWebSockets()) {
      const info = ws.deserializeAttachment();
      if (info?.userId !== exceptId && ws.readyState === 1) ws.send(JSON.stringify(message));
    }
  }
  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 65536) return;
    let data;
    try { data = JSON.parse(message); } catch { return; }
    const sender = ws.deserializeAttachment();
    const allowed = new Set(["offer", "answer", "ice", "request", "accept", "decline", "cancel", "presence"]);
    if (!sender || !allowed.has(data.type) || typeof data.to !== "string" || data.to.length > 80) return;
    const packet = JSON.stringify({ ...data, from: sender.userId, fromUsername: sender.username });
    let delivered = false;
    for (const peer of this.ctx.getWebSockets()) {
      const info = peer.deserializeAttachment();
      if (info?.userId === data.to && peer.readyState === 1) { peer.send(packet); delivered = true; }
    }
    if (!delivered && ws.readyState === 1) ws.send(JSON.stringify({ type: "delivery-error", to: data.to, reason: "المستخدم غير متصل حالياً" }));
  }
  webSocketClose(ws) {
    const info = ws.deserializeAttachment();
    if (info) this.broadcast({ type: "presence", userId: info.userId, username: info.username, online: false }, info.userId);
  }
  webSocketError(ws) {
    try { ws.close(1011, "connection error"); } catch {}
  }
}
