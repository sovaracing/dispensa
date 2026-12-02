/* Dispensa · sovaracing — ambiente "prova": dati solo su questo dispositivo (localStorage), partenza dai dati iniziali (seed.js). */
var EnvProva = (function () {
  "use strict";
  var KEY = "dispensa-sovaracing-prova-v1";
  var DB = null, memoria = false;

  function carica() {
    if (DB) return DB;
    try { var s = localStorage.getItem(KEY); if (s) DB = JSON.parse(s); } catch (e) { memoria = true; }
    if (!DB) azzera();
    ["attivita", "obiettivi", "pasti", "config"].forEach(function (t) { if (!DB[t]) DB[t] = []; });
    return DB;
  }
  function salva() { if (memoria) return; try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { memoria = true; } }
  function azzera() {
    var s = window.SEED || {};
    DB = { articoli: s.articoli || [], prezzi: s.prezzi || [], movimenti: s.movimenti || [], pasti: [], diario: s.diario || [], config: [] };
    salva();
  }
  function chiave(t) { return DispensaCore.CHIAVE[t]; }
  var store = {
    rows: function (t) { return carica()[t] || []; },
    add: function (t, o) { carica()[t].push(o); salva(); },
    addMany: function (t, arr) { Array.prototype.push.apply(carica()[t], arr); salva(); },
    set: function (t, id, o) {
      var rows = carica()[t], k = chiave(t), i = rows.findIndex(function (r) { return r[k] === id; });
      if (i >= 0) rows[i] = o; else rows.push(o); salva();
    },
    del: function (t, id) { var k = chiave(t); carica()[t] = carica()[t].filter(function (r) { return r[k] !== id; }); salva(); },
    clear: function (t) { carica()[t] = []; salva(); }
  };
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  var env = {
    store: store,
    uuid: function () { try { return crypto.randomUUID(); } catch (e) { return "x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); } },
    clock: { parts: function () {
      var d = new Date(), date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
      var time = pad(d.getHours()) + ":" + pad(d.getMinutes());
      return { date: date, time: time, ts: date + "T" + time + ":" + pad(d.getSeconds()) };
    } }
  };
  return { env: env, azzera: azzera, inMemoria: function () { return memoria; } };
})();
