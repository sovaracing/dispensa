/* Dispensa · sovaracing — LOGICA COMUNE
   Lo stesso file gira nel browser (modalità prova, dati nel dispositivo) e in Google Apps Script (copiato come Core.gs).
   Nessuna dipendenza, tutto sincrono. L'ambiente (env) fornisce l'archivio (store) e l'orologio.

   Regole principali
   - Giacenza di un articolo in un posto (casa / lavoro) = somma dei movimenti: inventario e carico (+), scarico (−), rettifica (±).
   - Ogni pasto "casa" o "lavoro" scarica la dispensa di quel posto; se non basta, il resto si prende dall'altro posto.
   - Pasto "dai miei": costo zero, nessuno scarico, non entra nello storico prezzi; si calcola il risparmio al costo medio.
   - Pasto "fuori": costo scritto a mano, nessuno scarico.
   - Costo medio = media pesata dei prezzi degli ultimi 12 mesi (per grammo o per pezzo).
   - Dopo uno scarico, se il residuo è sotto mezza porzione o sotto la soglia % della confezione, si propone di azzerare. */
var DispensaCore = (function () {
  "use strict";
  var VERSIONE = "v0.3";
  var DATA_VERSIONE = "02/12/2026";

  /* Schema delle tabelle (anche intestazioni del Foglio). Colonne nuove SOLO in fondo. Tipo: n numero, b sì/no, j JSON. */
  var SCHEMA = {
    articoli: [["id"], ["nome"], ["cat"], ["zona"], ["unita"], ["formato", "n"], ["porzione", "n"], ["gPezzo", "n"], ["kcal", "n"], ["c", "n"], ["p", "n"], ["f", "n"],
      ["fornitore"], ["sempre", "b"], ["scortaMin", "n"], ["lotto", "n"], ["consumoSett", "n"], ["rxScontrino"], ["rxMfp"], ["attivo", "b"], ["note"]],
    prezzi: [["data"], ["art"], ["fornitore"], ["descr"], ["qta", "n"], ["prezzoConf", "n"], ["prezzoKg", "n"], ["prezzoPz", "n"], ["doc"], ["id"]],
    movimenti: [["id"], ["ts"], ["data"], ["art"], ["dove"], ["tipo"], ["qta", "n"], ["prezzo", "n"], ["fornitore"], ["rif"], ["nota"]],
    pasti: [["id"], ["ts"], ["data"], ["pasto"], ["art"], ["nome"], ["qta", "n"], ["unita"], ["dove"], ["kcal", "n"], ["c", "n"], ["p", "n"], ["f", "n"],
      ["costo", "n"], ["risparmio", "n"], ["fornitore"], ["nota"]],
    diario: [["data"], ["kcal", "n"], ["c", "n"], ["p", "n"], ["f", "n"], ["fonte"]],
    config: [["chiave"], ["valore", "j"]],
    attivita: [["id"], ["ts"], ["data"], ["tipo"], ["minuti", "n"], ["watt", "n"], ["kcal", "n"], ["nota"]],
    obiettivi: [["dal"], ["kcal", "n"], ["cMin", "n"], ["cMax", "n"], ["pMin", "n"], ["pMax", "n"], ["fMin", "n"], ["fMax", "n"]]
  };
  var CHIAVE = { articoli: "id", prezzi: "id", movimenti: "id", pasti: "id", diario: "data", config: "chiave", attivita: "id", obiettivi: "dal" };
  var ATTIVITA = [["palestra", "Palestra"], ["bici", "Bici"], ["altro", "Altro"]];

  var PASTI = ["Colazione", "Pranzo", "Merenda", "Cena", "Spuntini", "Bici"];
  var DOVE = [["casa", "Casa"], ["lavoro", "Lavoro"], ["miei", "Dai miei"], ["fuori", "Fuori"]];
  var ZONE = [["frigo", "Frigo"], ["freezer", "Freezer"], ["dispensa", "Dispensa"], ["sport", "Sport"]];
  var DEF_CFG = {
    obiettivoKcal: 2400, obiettivoC: 330, obiettivoP: 130, obiettivoF: 65,
    sogliaAzzeraPct: 5,        // % della confezione sotto cui proporre l'azzeramento (oltre a mezza porzione)
    mesiCostoMedio: 12,
    pastoDefault: "auto",      // auto: in base all'ora
    kcalMinPalestra: 4         // kcal al minuto in palestra (serie pesanti con recuperi lunghi)
  };

  /* ---------- utilità ---------- */
  function r1(x) { return Math.round(x * 10) / 10; }
  function r2(x) { return Math.round(x * 100) / 100; }
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
  function err(msg) { var e = new Error(msg); e.utente = true; return e; }
  function oggiMeno(data, mesi) { var d = new Date(data + "T12:00:00"); d.setMonth(d.getMonth() - mesi); return d.toISOString().slice(0, 10); }
  function idx(rows, k) { var m = {}; rows.forEach(function (r) { m[r[k]] = r; }); return m; }

  /* ---------- calcoli puri (usati anche dalla pagina) ---------- */
  function macro(a, qta) {           // qta in grammi (unita g) o pezzi (unita pz)
    var k = a.unita === "pz" ? qta : qta / 100;
    return { kcal: r1(num(a.kcal) * k), c: r1(num(a.c) * k), p: r1(num(a.p) * k), f: r1(num(a.f) * k) };
  }
  function giacenze(movimenti) {     // { art: { casa: n, lavoro: n, tot: n } }
    var g = {};
    movimenti.forEach(function (m) {
      var x = g[m.art] || (g[m.art] = { casa: 0, lavoro: 0, tot: 0 });
      var q = num(m.qta); x[m.dove] = r1((x[m.dove] || 0) + q); x.tot = r1(x.tot + q);
    });
    return g;
  }
  function costiMedi(prezzi, articoli, oggi, mesi) {   // { art: { medio, ultimo, minimo, n, ultimoFornitore } } per g o pz
    var da = oggiMeno(oggi, mesi || 12), A = idx(articoli, "id"), out = {};
    prezzi.slice().sort(function (a, b) { return a.data < b.data ? -1 : 1; }).forEach(function (p) {
      var a = A[p.art]; if (!a) return;
      var unit = a.unita === "pz" ? num(p.prezzoPz) : num(p.prezzoKg) / 1000;
      if (!unit) return;
      var q = num(p.qta) || 1, peso = q * (a.unita === "pz" ? 1 : num(a.formato) || 1);
      var x = out[p.art] || (out[p.art] = { somma: 0, peso: 0, ultimo: 0, minimo: Infinity, n: 0, ultimoFornitore: "", ultimaData: "" });
      x.ultimo = unit; x.ultimoFornitore = p.fornitore; x.ultimaData = p.data; x.n++;
      if (unit < x.minimo) x.minimo = unit;
      if (p.data >= da) { x.somma += unit * peso; x.peso += peso; }
    });
    Object.keys(out).forEach(function (k) {
      var x = out[k]; x.medio = x.peso ? x.somma / x.peso : x.ultimo; if (x.minimo === Infinity) x.minimo = x.ultimo;
      delete x.somma; delete x.peso;
    });
    return out;
  }
  function stato(a, tot) {
    if (tot <= 0) return "finito";
    if (a.sempre && num(a.scortaMin) && tot < num(a.scortaMin)) return "sotto";
    return "ok";
  }
  function daComprare(a, tot) {      // confezioni da comprare (0 se non serve)
    if (!a.sempre || !num(a.scortaMin) || tot >= num(a.scortaMin)) return 0;
    var fmt = num(a.formato) || 1, lotto = num(a.lotto) || fmt;
    var serve = Math.max(lotto, num(a.scortaMin) - tot);
    return Math.max(1, Math.ceil(serve / fmt));
  }
  function proponiAzzera(a, residuo, cfg) {
    if (residuo <= 0) return false;
    var soglia = Math.max(num(a.porzione) * 0.5, num(a.formato) * num(cfg.sogliaAzzeraPct) / 100);
    if (a.unita === "pz") soglia = Math.min(soglia, 0.5);
    return residuo < soglia;
  }
  function totaliGiorno(pasti, diario, data) {
    var p = pasti.filter(function (x) { return x.data === data; });
    if (!p.length) { var d = diario.filter(function (x) { return x.data === data; })[0]; return d ? { kcal: num(d.kcal), c: num(d.c), p: num(d.p), f: num(d.f), fonte: d.fonte || "MFP", costo: null } : null; }
    var t = { kcal: 0, c: 0, p: 0, f: 0, costo: 0, risparmio: 0, fonte: "app" };
    p.forEach(function (x) { ["kcal", "c", "p", "f", "costo", "risparmio"].forEach(function (k) { t[k] += num(x[k]); }); });
    ["kcal", "c", "p", "f"].forEach(function (k) { t[k] = Math.round(t[k]); }); t.costo = r2(t.costo); t.risparmio = r2(t.risparmio);
    return t;
  }

  /* Obiettivo valido in una data: l'ultimo con "dal" <= data. Cambiare obiettivi da una data in poi non tocca i giorni prima. */
  function obiettivoDel(obiettivi, cfg, data) {
    var o = (obiettivi || []).filter(function (x) { return String(x.dal) <= data; }).sort(function (a, b) { return a.dal < b.dal ? 1 : -1; })[0];
    if (o) return { dal: o.dal, kcal: num(o.kcal), cMin: num(o.cMin), cMax: num(o.cMax), pMin: num(o.pMin), pMax: num(o.pMax), fMin: num(o.fMin), fMax: num(o.fMax) };
    cfg = cfg || DEF_CFG;
    return { dal: null, kcal: num(cfg.obiettivoKcal), cMin: num(cfg.obiettivoC) * 0.9, cMax: num(cfg.obiettivoC) * 1.1, pMin: num(cfg.obiettivoP) * 0.9, pMax: num(cfg.obiettivoP) * 1.1, fMin: num(cfg.obiettivoF) * 0.85, fMax: num(cfg.obiettivoF) * 1.15 };
  }
  function kcalAttivita(a, cfg) {      // kcal inserite a mano vincono; altrimenti palestra = minuti × kcal/min, bici = kJ (watt × secondi / 1000)
    if (num(a.kcal) > 0 && a.manuale) return Math.round(num(a.kcal));
    if (a.tipo === "palestra" && num(a.minuti) > 0) return Math.round(num(a.minuti) * num((cfg || DEF_CFG).kcalMinPalestra || 4));
    if (a.tipo === "bici" && num(a.minuti) > 0 && num(a.watt) > 0) return Math.round(num(a.watt) * num(a.minuti) * 60 / 1000);
    return Math.round(num(a.kcal));
  }
  function attivitaGiorno(attivita, data) {
    return (attivita || []).filter(function (x) { return String(x.data) === data; }).reduce(function (s, x) { return s + num(x.kcal); }, 0);
  }

  /* ---------- operazioni (scrivono nell'archivio) ---------- */
  function create(env) {
    var S = env.store;
    function nowTs() { return env.clock.parts().ts; }
    function oggi() { return env.clock.parts().date; }
    function cfg() {
      var c = {}; Object.keys(DEF_CFG).forEach(function (k) { c[k] = DEF_CFG[k]; });
      S.rows("config").forEach(function (r) { c[r.chiave] = r.valore; });
      return c;
    }
    function articolo(id) { var a = S.rows("articoli").filter(function (x) { return x.id === id; })[0]; if (!a) throw err("Articolo non trovato: " + id); return a; }
    function mov(o) { o.id = env.uuid(); o.ts = nowTs(); S.add("movimenti", o); return o; }

    var A = {
      info: function () { return { app: "Dispensa sovaracing", versione: VERSIONE, data: DATA_VERSIONE }; },
      dati: function (p) {
        var da = p && p.daData ? p.daData : oggiMeno(oggi(), 4);
        return {
          articoli: S.rows("articoli"), prezzi: S.rows("prezzi"), movimenti: S.rows("movimenti"),
          pasti: p && p.tuttiPasti ? S.rows("pasti") : S.rows("pasti").filter(function (x) { return x.data >= da; }),
          diario: S.rows("diario"), config: cfg(), oggi: oggi(), versione: VERSIONE,
          attivita: S.rows("attivita") || [], obiettivi: S.rows("obiettivi") || []
        };
      },
      aggiungiPasto: function (p) {
        var c = cfg(), qta = num(p.qta) || (p.art ? 0 : 1), data = p.data || oggi();
        if (!(qta > 0)) throw err("Quantità mancante");
        if (PASTI.indexOf(p.pasto) < 0) throw err("Pasto non valido");
        var row = { id: env.uuid(), ts: nowTs(), data: data, pasto: p.pasto, art: p.art || "", nome: "", qta: qta, unita: "g", dove: p.dove || "casa",
          kcal: 0, c: 0, p: 0, f: 0, costo: 0, risparmio: 0, fornitore: p.fornitore || "", nota: p.nota || "" };
        var out = { pasto: row, movimenti: [], proposte: [] };
        if (p.art) {
          var a = articolo(p.art), m = macro(a, qta), cm = costiMedi(S.rows("prezzi"), [a], oggi(), c.mesiCostoMedio)[a.id];
          var unit = cm ? cm.medio : 0;
          row.nome = a.nome; row.unita = a.unita; row.kcal = m.kcal; row.c = m.c; row.p = m.p; row.f = m.f;
          if (row.dove === "casa" || row.dove === "lavoro") {
            row.costo = r2(unit * qta);
            var g = giacenze(S.rows("movimenti"))[a.id] || { casa: 0, lavoro: 0 };
            var altro = row.dove === "casa" ? "lavoro" : "casa";
            var qui = Math.max(0, Math.min(qta, g[row.dove] || 0)), resto = r1(qta - qui);
            var daAltro = Math.min(resto, Math.max(0, g[altro] || 0));
            if (qui + daAltro < qta) qui = r1(qta - daAltro);          // la giacenza può andare sotto zero: si corregge con la conta
            if (qui > 0) out.movimenti.push(mov({ data: data, art: a.id, dove: row.dove, tipo: "scarico", qta: -qui, prezzo: "", fornitore: "", rif: row.id, nota: "" }));
            if (daAltro > 0) out.movimenti.push(mov({ data: data, art: a.id, dove: altro, tipo: "scarico", qta: -daAltro, prezzo: "", fornitore: "", rif: row.id, nota: "dall'altra dispensa" }));
            var g2 = giacenze(S.rows("movimenti"))[a.id] || { casa: 0, lavoro: 0 };
            ["casa", "lavoro"].forEach(function (d) { if (proponiAzzera(a, g2[d] || 0, c)) out.proposte.push({ art: a.id, nome: a.nome, dove: d, residuo: g2[d], unita: a.unita }); });
          } else if (row.dove === "miei") { row.costo = 0; row.risparmio = r2(unit * qta); }
          else if (row.dove === "fuori") { row.costo = r2(num(p.prezzo)); }
        } else {                                                        // voce libera (bar, autogrill...)
          if (!p.nome) throw err("Scegli un articolo o scrivi il nome");
          row.nome = p.nome; row.unita = p.unita || "pz"; row.kcal = r1(num(p.kcal)); row.c = r1(num(p.c)); row.p = r1(num(p.p)); row.f = r1(num(p.f));
          row.costo = row.dove === "miei" ? 0 : r2(num(p.prezzo));
        }
        S.add("pasti", row);
        return out;
      },
      eliminaPasto: function (p) {
        S.del("pasti", p.id);
        S.rows("movimenti").filter(function (m) { return m.rif === p.id; }).forEach(function (m) { S.del("movimenti", m.id); });
        return { ok: true };
      },
      rettifica: function (p) {       // porta la giacenza di un posto al valore contato
        var a = articolo(p.art), g = giacenze(S.rows("movimenti"))[a.id] || {}, att = num(g[p.dove]);
        var delta = r1(num(p.nuova) - att);
        if (!delta) return { movimento: null };
        return { movimento: mov({ data: oggi(), art: a.id, dove: p.dove, tipo: "rettifica", qta: delta, prezzo: "", fornitore: "", rif: p.motivo || "conta", nota: p.nota || "" }) };
      },
      carico: function (p) {          // acquisto: confezioni × formato (o quantità libera)
        var a = articolo(p.art), conf = num(p.confezioni) || 0, qta = num(p.qta) || conf * num(a.formato);
        if (!(qta > 0)) throw err("Quantità mancante");
        var data = p.data || oggi(), out = {};
        out.movimento = mov({ data: data, art: a.id, dove: p.dove || "casa", tipo: "carico", qta: qta, prezzo: num(p.prezzoTot), fornitore: p.fornitore || a.fornitore, rif: "", nota: p.nota || "" });
        if (num(p.prezzoTot) > 0) {
          var n = conf || (a.unita === "pz" ? qta / (num(a.formato) || 1) : qta / (num(a.formato) || qta));
          var pc = r2(num(p.prezzoTot) / (n || 1));
          var pr = { data: data, art: a.id, fornitore: p.fornitore || a.fornitore, descr: "manuale", qta: r2(n), prezzoConf: pc,
            prezzoKg: a.unita === "g" ? r2(num(p.prezzoTot) / qta * 1000) : "", prezzoPz: a.unita === "pz" ? r2(num(p.prezzoTot) / qta) : "", doc: "" };
          S.add("prezzi", pr); out.prezzo = pr;
        }
        return out;
      },
      salvaArticolo: function (p) {
        var a = p.articolo || {}; if (!a.nome) throw err("Nome mancante");
        if (!a.id) a.id = String(a.nome).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) + "_" + env.uuid().slice(0, 4);
        var c = {}; SCHEMA.articoli.forEach(function (col) { c[col[0]] = a[col[0]] === undefined ? "" : a[col[0]]; });
        if (c.attivo === "") c.attivo = true;
        S.set("articoli", c.id, c); return { articolo: c };
      },
      salvaAttivita: function (p) {
        var c = cfg(), data = p.data || oggi();
        if (!p.tipo) throw err("Scegli il tipo");
        var row = { id: p.id || env.uuid(), ts: nowTs(), data: data, tipo: p.tipo, minuti: num(p.minuti) || "", watt: num(p.watt) || "", kcal: 0, nota: p.nota || "" };
        row.kcal = kcalAttivita({ tipo: p.tipo, minuti: p.minuti, watt: p.watt, kcal: p.kcal, manuale: num(p.kcal) > 0 }, c);
        if (!(row.kcal > 0)) throw err("Servono minuti (palestra), watt e minuti (bici) o le kcal");
        S.set("attivita", row.id, row); return { attivita: row };
      },
      eliminaAttivita: function (p) { S.del("attivita", p.id); return { ok: true }; },
      salvaObiettivo: function (p) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dal || "")) throw err("Data non valida");
        var o = { dal: p.dal }; ["kcal", "cMin", "cMax", "pMin", "pMax", "fMin", "fMax"].forEach(function (k) { o[k] = num(p[k]); });
        if (!(o.kcal > 0)) throw err("Manca il target kcal");
        S.set("obiettivi", o.dal, o); return { obiettivo: o };
      },
      eliminaObiettivo: function (p) { S.del("obiettivi", p.dal); return { ok: true }; },
      salvaConfig: function (p) { S.set("config", p.chiave, { chiave: p.chiave, valore: p.valore }); return { config: cfg() }; },
      importa: function (p) {         // primo caricamento del Foglio (solo tabelle vuote o con sostituisci)
        var t = p.tabella; if (!SCHEMA[t]) throw err("Tabella sconosciuta");
        if (p.inizio && S.rows(t).length && !p.sostituisci) throw err("La tabella " + t + " non è vuota");
        if (p.inizio && p.sostituisci) S.clear(t);
        S.addMany(t, p.righe || []); return { n: S.rows(t).length };
      }
    };
    return {
      call: function (action, params) { if (!A[action]) throw err("Azione sconosciuta: " + action); return A[action](params || {}); }
    };
  }

  return {
    VERSIONE: VERSIONE, DATA_VERSIONE: DATA_VERSIONE, SCHEMA: SCHEMA, CHIAVE: CHIAVE, PASTI: PASTI, DOVE: DOVE, ZONE: ZONE, DEF_CFG: DEF_CFG, ATTIVITA: ATTIVITA,
    create: create,
    calc: { macro: macro, giacenze: giacenze, costiMedi: costiMedi, stato: stato, daComprare: daComprare, proponiAzzera: proponiAzzera, totaliGiorno: totaliGiorno, obiettivoDel: obiettivoDel, kcalAttivita: kcalAttivita, attivitaGiorno: attivitaGiorno, r1: r1, r2: r2 }
  };
})();
if (typeof module !== "undefined") module.exports = DispensaCore;
