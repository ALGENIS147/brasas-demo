/* Brasas · conector de Supabase.
   Le da a la app la misma interfaz de base de datos que ya usa (db.collection / db.doc / onSnapshot / acquire) sobre la
   tabla `docs` de Supabase, más el usuario del personal (Supabase Auth + tabla `staff`) y las funciones seguras del
   portal del huésped (portal_*). Ver supabase/schema.sql y SUPABASE.md. */
(function () {
  'use strict';
  const PAGE = 1000;
  const STAFF_DOMAIN = 'brasas.local';   // el usuario «maria» entra a Supabase Auth como maria@brasas.local (igual en schema.sql)
  const loginEmail = login => { const v = String(login || '').trim().toLowerCase(); return v.includes('@') ? v : v + '@' + STAFF_DOMAIN; };

  function codeOf(e) {
    if (!e) return 'unavailable';
    const s = String(e.code || '') + ' ' + String(e.message || '');
    if (/42501|permission denied|row-level security|not_granted|JWT|401|403/i.test(s)) return 'not_granted';
    if (/P0002|not_found/i.test(s)) return 'not_found';
    if (/57014|statement timeout/i.test(s)) return 'busy';
    return 'unavailable';
  }
  function fail(e) { const x = new Error((e && e.message) || 'Error de Supabase'); x.code = codeOf(e); x.cause = e; return x; }
  const split = path => { const i = path.indexOf('/'); return [path.slice(0, i), path.slice(i + 1)]; };
  const randomId = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', b = crypto.getRandomValues(new Uint8Array(20)); let s = ''; for (const x of b) s += a[x % 62]; return s; };
  const snapDoc = (id, data) => ({ id, exists: data != null, data: () => data == null ? undefined : data });

  function createDb(sb) {
    const cache = new Map();          // col → Map(id → data), solo colecciones con onSnapshot
    const colSubs = new Map();        // col → Set({ cb, err })
    const docSubs = new Map();        // 'col/id' → Set({ cb, err })
    const docCache = new Map();       // 'col/id' → data | null
    let channel = null, joinedOnce = false;

    const notifyCol = col => { const m = cache.get(col); if (!m) return; const snap = { docs: [...m].map(([id, d]) => snapDoc(id, d)), metadata: { fromCache: false } }; for (const s of colSubs.get(col) || []) { try { s.cb(snap); } catch (e) { console.error(e); } } };
    const notifyDoc = key => { const d = docCache.has(key) ? docCache.get(key) : null; for (const s of docSubs.get(key) || []) { try { s.cb(snapDoc(split(key)[1], d)); } catch (e) { console.error(e); } } };
    const notifyErr = e => { for (const set of [...colSubs.values(), ...docSubs.values()]) for (const s of set) try { s.err && s.err(e); } catch {} };

    // Aplica un cambio local (escritura propia o evento en tiempo real) y avisa a quien escucha.
    function apply(col, id, data) {
      const m = cache.get(col);
      if (m) { if (data == null) m.delete(id); else m.set(id, data); notifyCol(col); }
      const key = col + '/' + id;
      if (docSubs.has(key)) { docCache.set(key, data); notifyDoc(key); }
    }

    async function loadCol(col, filter) {
      const out = [];
      for (let from = 0; ; from += PAGE) {
        let q = sb.from('docs').select('id,data').eq('col', col);
        if (filter) q = q.eq('data->>' + filter[0], String(filter[1]));
        const { data, error } = await q.order('id').range(from, from + PAGE - 1);
        if (error) throw fail(error);
        out.push(...data);
        if (data.length < PAGE) break;
      }
      return out;
    }
    async function reloadCol(col) { const rows = await loadCol(col); cache.set(col, new Map(rows.map(r => [r.id, r.data]))); notifyCol(col); }
    async function reloadDoc(key) { const [col, id] = split(key); const { data, error } = await sb.from('docs').select('data').eq('col', col).eq('id', id).maybeSingle(); if (error) throw fail(error); docCache.set(key, data ? data.data : null); notifyDoc(key); }
    async function resync() {
      try { await Promise.all([...colSubs.keys()].filter(c => colSubs.get(c).size).map(reloadCol).concat([...docSubs.keys()].filter(k => docSubs.get(k).size).map(reloadDoc))); }
      catch (e) { notifyErr(e); }
    }

    function ensureChannel() {
      if (channel) return;
      channel = sb.channel('brasas-docs')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
          const row = p.eventType === 'DELETE' ? p.old : p.new; if (!row || !row.col) return;
          apply(row.col, row.id, p.eventType === 'DELETE' ? null : row.data);
        })
        .subscribe(status => {
          if (status === 'SUBSCRIBED') { if (joinedOnce) resync(); joinedOnce = true; }   // tras reconectar: recupera lo perdido
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('Supabase realtime:', status);
        });
      // Al volver a la pestaña después de un rato, se vuelve a leer todo (el tiempo real pudo dormirse).
      let hiddenAt = 0;
      document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 60000) resync(); });
    }

    function docRef(path) {
      const [col, id] = split(path);
      return {
        id,
        async get() { const { data, error } = await sb.from('docs').select('data').eq('col', col).eq('id', id).maybeSingle(); if (error) throw fail(error); return snapDoc(id, data ? data.data : null); },
        async set(data) { const v = JSON.parse(JSON.stringify(data)); const { error } = await sb.from('docs').upsert({ col, id, data: v }); if (error) throw fail(error); apply(col, id, v); },
        async update(part) {
          const v = JSON.parse(JSON.stringify(part)); const { error } = await sb.rpc('doc_patch', { p_col: col, p_id: id, p_part: v }); if (error) throw fail(error);
          const m = cache.get(col), cur = m && m.get(id); if (cur) apply(col, id, { ...cur, ...v });
          else if (docCache.has(path) && docCache.get(path)) apply(col, id, { ...docCache.get(path), ...v });
        },
        async delete() { const { error } = await sb.from('docs').delete().eq('col', col).eq('id', id); if (error) throw fail(error); apply(col, id, null); },
        async acquire({ holder, ttlMs }) { const { data, error } = await sb.rpc('lease_acquire', { p_path: path, p_holder: holder, p_ttl_ms: ttlMs }); if (error) throw fail(error); return data; },
        onSnapshot(cb, err) {
          ensureChannel();
          const set = docSubs.get(path) || new Set(), sub = { cb, err }; set.add(sub); docSubs.set(path, set);
          reloadDoc(path).catch(e => err && err(e));
          return () => set.delete(sub);
        },
      };
    }
    function colRef(col, filter) {
      return {
        doc(id) { return docRef(col + '/' + (id || randomId())); },
        where(field, op, value) { if (op !== '==') throw new Error('Solo se admite where(campo, "==", valor)'); return colRef(col, [field, value]); },
        async get() { const rows = await loadCol(col, filter); return { docs: rows.map(r => snapDoc(r.id, r.data)), metadata: { fromCache: false } }; },
        onSnapshot(cb, err) {
          ensureChannel();
          const set = colSubs.get(col) || new Set(), sub = { cb, err }; set.add(sub); colSubs.set(col, set);
          if (cache.has(col)) Promise.resolve().then(() => cb({ docs: [...cache.get(col)].map(([id, d]) => snapDoc(id, d)), metadata: { fromCache: false } }));
          else reloadCol(col).catch(e => err && err(e));
          return () => set.delete(sub);
        },
      };
    }
    return { collection: c => colRef(c), doc: p => docRef(p) };
  }

  const initialsAvatar = name => { const t = String(name || '?').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase(); return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="32" fill="#8a5a3c"/><text x="32" y="41" font-family="Arial" font-size="24" fill="#fff" text-anchor="middle">${t.replace(/[<&>]/g, '')}</text></svg>`); };

  function createUser(sb, staff) {
    const cache = {};
    return {
      async me() { return { id: staff.id, name: staff.name, email: staff.email, avatarUrl: initialsAvatar(staff.name), isMe: true }; },
      async can() { return true; },
      async canEdit() { return staff.role === 'admin'; },
      async profiles(ids) {
        const miss = ids.filter(id => !(id in cache) && /^[0-9a-f-]{36}$/i.test(id));
        if (miss.length) { const { data } = await sb.from('staff').select('user_id,name').in('user_id', miss); for (const id of miss) cache[id] = null; for (const r of data || []) cache[r.user_id] = r.name; }
        const out = {}; for (const id of ids) if (cache[id] !== undefined && cache[id] !== null) out[id] = { name: cache[id], avatarUrl: initialsAvatar(cache[id]), isMe: id === staff.id };
        return out;
      },
    };
  }

  window.BrasasSupabase = {
    configured() { const c = window.BRASAS_SUPABASE; return !!(c && c.url && c.anonKey && window.supabase && window.supabase.createClient); },
    create() {
      const c = window.BRASAS_SUPABASE;
      const sb = window.supabase.createClient(c.url, c.anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'brasas-auth' } });
      let db = null;
      const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw fail(error); return data; };
      return {
        sb,
        async staff() {   // { id, name, role, email } si hay sesión de personal activo; null si no hay sesión; 'denied' si la cuenta no es personal
          const { data: { session } } = await sb.auth.getSession();
          if (!session) return null;
          const { data, error } = await sb.rpc('my_staff');
          if (error) throw fail(error);
          return data || 'denied';
        },
        async signIn(login, password) { const { error } = await sb.auth.signInWithPassword({ email: loginEmail(login), password }); if (error) { const x = new Error(error.message); x.code = /invalid/i.test(error.message) ? 'bad_login' : codeOf(error); throw x; } },
        async signOut() { try { await sb.auth.signOut(); } catch (e) { console.error(e); } },
        async resetPassword(email) { const { error } = await sb.auth.resetPasswordForEmail(String(email || '').trim(), { redirectTo: location.origin + location.pathname }); if (error) throw fail(error); },
        async updatePassword(password) { const { error } = await sb.auth.updateUser({ password }); if (error) throw fail(error); },
        onAuth(fn) { return sb.auth.onAuthStateChange((ev, session) => fn(ev, session)); },
        db() { return db || (db = createDb(sb)); },
        // Cuentas del personal (solo el admin): lista y crear/editar (usuario, nombre, rol, contraseña, activa).
        async listStaff() { const { data, error } = await sb.from('staff').select('user_id,username,name,role,active,extra').order('name'); if (error) throw fail(error); return data; },
        saveStaff: (username, name, role, password, active, extra) => rpc('admin_save_staff', { p_username: username, p_name: name, p_role: role, p_password: password || null, p_active: active, p_extra: extra ?? null }),
        // Copia de seguridad: todos los documentos (sin candados) y restaurarlos (upsert; lo creado después se conserva).
        async exportDocs() {
          const out = [];
          for (let from = 0; ; from += 1000) {
            const { data, error } = await sb.from('docs').select('col,id,data').order('col').order('id').range(from, from + 999);
            if (error) throw fail(error);
            out.push(...data.filter(r => r.col !== 'locks'));
            if (data.length < 1000) break;
          }
          return out;
        },
        async importDocs(rows, onStep) {
          for (let i = 0; i < rows.length; i += 400) {
            const { error } = await sb.from('docs').upsert(rows.slice(i, i + 400), { onConflict: 'col,id' });
            if (error) throw fail(error);
            onStep?.(Math.min(rows.length, i + 400), rows.length);
          }
        },
        usage: () => rpc('db_usage', {}),
        // Fotos del sitio: bucket público «fotos». Solo un admin puede subir (lo exige la base de datos). Devuelve la URL pública.
        async uploadImage(key, blob) {
          const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
          const path = `${String(key).replace(/[^a-z0-9_-]/gi, '')}-${Date.now()}.${ext}`;
          const { error } = await sb.storage.from('fotos').upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
          if (error) throw fail(error);
          return sb.storage.from('fotos').getPublicUrl(path).data.publicUrl;
        },
        user(staff) { return createUser(sb, staff); },
        // Peticiones de correo del portal (el panel las convierte en correos de la bandeja).
        async mailRequests() { const { data, error } = await sb.from('mail_requests').select('*').order('id').limit(50); if (error) throw fail(error); return data; },
        claimMail: id => rpc('mail_request_claim', { p_id: id }),
        onMailRequest(fn) { return sb.channel('brasas-mailreq').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mail_requests' }, () => fn()).subscribe(); },
        portal: {
          config: () => rpc('portal_config'),
          occupancy: (from, to) => rpc('portal_occupancy', { p_from: from, p_to: to }),
          create: p => rpc('portal_create', { p }),
          lookup: (code, room) => rpc('portal_lookup', { p_code: code, p_room: room }),
          history: (contact, room) => rpc('portal_history', { p_contact: contact, p_room: room }),
          update: (code, room, changes) => rpc('portal_update', { p_code: code, p_room: room, p_changes: changes }),
          cancel: (code, room) => rpc('portal_cancel', { p_code: code, p_room: room }),
        },
      };
    },
  };
})();
