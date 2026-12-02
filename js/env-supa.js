/* Dispensa · sovaracing — ambiente Supabase.
   All'avvio legge tutte le tabelle in memoria; le operazioni lavorano in memoria (subito) e
   i salvataggi partono in sottofondo, in coda, con nuovi tentativi se la rete manca.
   La coda resta nel dispositivo finché non è salvata, così chiudere l'app non perde nulla. */
var EnvSupa = (function () {
  "use strict";
  var TAB = ["articoli", "prezzi", "movimenti", "pasti", "diario", "config", "attivita", "obiettivi"];
  var QKEY = "dispensa-coda-v1";
  var sb = null, DB = {}, coda = [], lavoro = false, ascolta = function () {};
  TAB.forEach(function (t) { DB[t] = []; });
  try { coda = JSON.parse(localStorage.getItem(QKEY) || "[]"); } catch (e) { coda = []; }

  function chiave(t) { return DispensaCore.CHIAVE[t]; }
  function salvaCoda() { try { localStorage.setItem(QKEY, JSON.stringify(coda)); } catch (e) {} ascolta(stato()); }
  function stato() { return { inCoda: coda.length, errore: stato.err || null }; }
  function pulita(o) { var r = {}; Object.keys(o).forEach(function (k) { var v = o[k]; r[k] = v === "" || v === undefined ? null : v; }); return r; }
  function uuid() { try { return crypto.randomUUID(); } catch (e) { return "x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); } }

  function metti(op) {
    // compatta: un upsert sulla stessa riga sostituisce il precedente ancora in coda
    if (op.op === "upsert") coda = coda.filter(function (x) { return !(x.op === "upsert" && x.t === op.t && x.id === op.id); });
    coda.push(op); salvaCoda(); svuota();
  }
  function svuota() {
    if (lavoro || !coda.length || !sb) return;
    lavoro = true;
    var op = coda[0], k = chiave(op.t), q;
    if (op.op === "upsert") q = sb.from(op.t).upsert(pulita(op.row), { onConflict: k });
    else if (op.op === "insertMany") q = sb.from(op.t).upsert(op.rows.map(pulita), { onConflict: k });
    else if (op.op === "delete") q = sb.from(op.t).delete().eq(k, op.id);
    else if (op.op === "clear") q = sb.from(op.t).delete().not(k, "is", null);
    q.then(function (r) {
      lavoro = false;
      if (r.error) { stato.err = r.error.message; ascolta(stato()); setTimeout(svuota, 5000); return; }
      stato.err = null; coda.shift(); salvaCoda(); svuota();
    }, function (e) { lavoro = false; stato.err = String(e && e.message || e); ascolta(stato()); setTimeout(svuota, 5000); });
  }
  window.addEventListener("online", svuota);

  var store = {
    rows: function (t) { return DB[t] || (DB[t] = []); },
    add: function (t, o) { if (!o[chiave(t)] && chiave(t) === "id") o.id = uuid(); store.rows(t).push(o); metti({ op: "upsert", t: t, id: o[chiave(t)], row: o }); },
    addMany: function (t, arr) {
      arr.forEach(function (o) { if (!o[chiave(t)] && chiave(t) === "id") o.id = uuid(); });
      Array.prototype.push.apply(store.rows(t), arr);
      for (var i = 0; i < arr.length; i += 500) metti({ op: "insertMany", t: t, rows: arr.slice(i, i + 500) });
    },
    set: function (t, id, o) {
      var rows = store.rows(t), k = chiave(t), i = rows.findIndex(function (r) { return r[k] === id; });
      if (i >= 0) rows[i] = o; else rows.push(o); metti({ op: "upsert", t: t, id: id, row: o });
    },
    del: function (t, id) { var k = chiave(t); DB[t] = store.rows(t).filter(function (r) { return r[k] !== id; }); metti({ op: "delete", t: t, id: id }); },
    clear: function (t) { DB[t] = []; metti({ op: "clear", t: t }); }
  };

  function leggi(t) {     // a pagine da 1000
    var out = [], da = 0;
    function pagina() {
      return sb.from(t).select("*").order(chiave(t)).range(da, da + 999).then(function (r) {
        if (r.error) throw new Error(t + ": " + r.error.message);
        out = out.concat(r.data); if (r.data.length < 1000) return out; da += 1000; return pagina();
      });
    }
    return pagina();
  }
  function riapplicaCoda() {   // quello che è ancora in coda vale più di quello letto dal server
    coda.forEach(function (op) {
      var k = chiave(op.t), rows = store.rows(op.t);
      if (op.op === "upsert") { var i = rows.findIndex(function (r) { return r[k] === op.id; }); if (i >= 0) rows[i] = op.row; else rows.push(op.row); }
      else if (op.op === "delete") DB[op.t] = rows.filter(function (r) { return r[k] !== op.id; });
    });
  }
  function caricaTutto() {
    return Promise.all(TAB.map(leggi)).then(function (res) {
      TAB.forEach(function (t, i) { DB[t] = res[i]; }); riapplicaCoda(); svuota(); return DB;
    });
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  var env = {
    store: store, uuid: uuid,
    clock: { parts: function () {
      var d = new Date(), date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
      var time = pad(d.getHours()) + ":" + pad(d.getMinutes());
      return { date: date, time: time, ts: date + "T" + time + ":" + pad(d.getSeconds()) };
    } }
  };
  return {
    env: env, TAB: TAB, caricaTutto: caricaTutto, stato: stato, svuota: svuota,
    init: function (url, key) { sb = window.supabase.createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" } }); return sb; },
    client: function () { return sb; },
    onStato: function (f) { ascolta = f; }
  };
})();
