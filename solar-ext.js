const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// APPROXIMATE planning values (peak sun hours, tilted plane). Replace with PVGIS figures for each site.
const SUN_TABLE = {
  "Nairobi": [5.8,6.0,5.7,5.0,4.6,4.4,4.2,4.6,5.5,5.6,5.0,5.3],
  "Mombasa": [6.0,6.3,6.1,5.2,4.6,4.7,4.6,5.0,5.8,6.0,5.8,5.8],
  "Kisumu": [5.6,5.9,5.5,4.9,5.0,5.2,5.0,5.2,5.6,5.5,5.1,5.2],
  "Nakuru": [6.0,6.2,5.9,5.2,4.9,4.7,4.4,4.7,5.5,5.6,5.3,5.6],
  "Eldoret": [5.9,6.1,5.7,5.1,5.0,4.9,4.5,4.7,5.5,5.6,5.2,5.6],
  "Nyeri": [5.6,5.9,5.6,4.9,4.4,4.1,3.8,4.1,5.0,5.2,4.8,5.2],
  "Kitui / Machakos": [5.8,6.1,5.8,5.1,4.8,4.7,4.6,5.0,5.9,5.8,5.1,5.3],
  "Garissa": [6.3,6.6,6.5,5.7,5.4,5.4,5.3,5.8,6.3,6.1,5.6,5.9],
  "Lodwar": [6.4,6.7,6.6,6.2,6.0,5.9,5.9,6.2,6.6,6.5,6.2,6.2]
};
// GENERIC presets: replace with the exact panels, inverters and batteries you stock (datasheet values).
const EQ_PANELS = [
  { n: "Generic 550 W (Voc 49.5, Vmp 41.5, Isc 14)", w: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.27, tcVmp: -0.35 },
  { n: "Generic 450 W (Voc 41.4, Vmp 34.5, Isc 13.9)", w: 450, voc: 41.4, vmp: 34.5, isc: 13.9, tcVoc: -0.27, tcVmp: -0.35 },
  { n: "Generic 400 W (Voc 37.5, Vmp 31.2, Isc 13.1)", w: 400, voc: 37.5, vmp: 31.2, isc: 13.1, tcVoc: -0.28, tcVmp: -0.36 },
  { n: "Generic 200 W 12 V (Voc 22.5, Vmp 18.5, Isc 11.2)", w: 200, voc: 22.5, vmp: 18.5, isc: 11.2, tcVoc: -0.30, tcVmp: -0.38 }
];
const EQ_HYBRIDS = [
  { n: "Generic 5 kW 48 V hybrid", sysV: 48, maxV: 500, minV: 125, mppts: 2, mppIn: 16, maxPv: 6500, battA: 100 },
  { n: "Generic 3.6 kW 24 V hybrid", sysV: 24, maxV: 450, minV: 90, mppts: 1, mppIn: 18, maxPv: 4500, battA: 120 },
  { n: "Generic 8 kW 48 V hybrid", sysV: 48, maxV: 500, minV: 125, mppts: 2, mppIn: 26, maxPv: 10400, battA: 190 }
];
const EQ_BATTS = [
  { n: "LiFePO4 51.2 V 100 Ah rack", unitV: 51.2, ah: 100, dod: 90, c: 0.5, sysV: 48 },
  { n: "LiFePO4 12.8 V 200 Ah", unitV: 12, ah: 200, dod: 90, c: 0.5, sysV: 48 },
  { n: "Tubular lead-acid 12 V 200 Ah", unitV: 12, ah: 200, dod: 50, c: 0.15, sysV: 48 },
  { n: "AGM / Gel 12 V 100 Ah", unitV: 12, ah: 100, dod: 50, c: 0.15, sysV: 24 }
];
const EXT_DEFAULTS = {
  sunStart: 8, sunEnd: 17, town: "Nairobi", month: "worst", lat: -1.29, lon: 36.82, tiltDeg: 15, pvgisMonthly: null,
  tcVoc: -0.27, tcVmp: -0.35, minTempC: 5, cellTempC: 65,
  chargeOn: false, chargeC: 0.2, badDays: 2, cloudFactor: 30, genOn: false, genOnPct: 30, genOffPct: 80,
  customer: "", siteName: "", tariff: 28, genCost: 70, basis: "grid", vatPct: 16,
  prices: { panelW: 35, invKw: 24000, ctrlA: 350, liKwh: 40000, leadKwh: 15000, cuMm2m: 40, prot: 3500, bosW: 8, labourPct: 10 }
};
/*@@SPLIT@@*/
      /* ======================================================================
         EXTENSIONS: hourly profile, monthly sun, equipment, simulation, grid/generator, quote, scenarios
         ====================================================================== */
      const $id = (i) => document.getElementById(i);
      const STR_KEYS = ["town", "month", "basis", "customer", "siteName"];
      const SCN_KEY = "solar_scenarios_v1";
      const STD_GEN_KVA = [3, 5, 7.5, 10, 15, 20, 30, 40, 60, 80, 100];

      function sunHr(h) { return h >= state.ext.sunStart && h < state.ext.sunEnd; }
      function coldF() { const e = state.ext; return Math.max(1, 1 + Math.abs(e.tcVoc) / 100 * (25 - e.minTempC)); }
      function hotF() { const e = state.ext; return Math.min(1, Math.max(0.5, 1 - Math.abs(e.tcVmp) / 100 * (e.cellTempC - 25))); }

      // Average demand (W) in each clock hour: each load runs from its start hour for its hours/day (wraps past midnight)
      function hourlyProfile(loads) {
        const h = new Array(24).fill(0);
        loads.forEach((it) => {
          const c = rowCalc(it);
          if (!c.runningW || !c.hours) return;
          const s = Math.floor(Number(it.start) || 0) % 24;
          let rem = c.hours;
          for (let k = 0; k < 24 && rem > 0; k++) { h[(s + k) % 24] += c.runningW * Math.min(1, rem); rem -= 1; }
        });
        return h;
      }

      function monthlyArr() {
        const e = state.ext;
        if (e.town === "PVGIS" && Array.isArray(e.pvgisMonthly) && e.pvgisMonthly.length === 12) return e.pvgisMonthly;
        return SUN_TABLE[e.town] || SUN_TABLE["Nairobi"];
      }
      function applySun() {
        const a = monthlyArr(), e = state.ext;
        const v = e.month === "worst" ? Math.min(...a) : a[Number(e.month)];
        state.sunHours = Math.round(clamp(v, 1, 10, 5) * 100) / 100;
        $id("inputSunHours").value = state.sunHours;
      }

      // Hour-by-hour battery simulation: 1 clear day, N bad-weather days, 1 recovery day. Battery starts full.
      function simulate(m) {
        const e = state.ext, cap = m.battBankKwh * 1000;
        if (!(cap > 0) || !(m.installedArrayWp > 0)) return null;
        const dod = Math.min(0.95, Math.max(0.3, state.dodPct / 100));
        const floorE = cap * (1 - dod), eff = Math.sqrt(m.battIsLead ? BATTERY_RTE_LEAD : BATTERY_RTE_LITHIUM);
        const span = Math.max(1, e.sunEnd - e.sunStart);
        const shape = [...Array(24).keys()].map((h) => (sunHr(h) ? Math.sin(Math.PI * (h + 0.5 - e.sunStart) / span) : 0));
        const shapeSum = shape.reduce((a, b) => a + b, 0) || 1;
        const bad = Math.min(5, Math.max(0, Math.round(e.badDays)));
        const factors = [1, ...Array(bad).fill(e.cloudFactor / 100), 1];
        const chDc = Math.min(m.recInverterKw * 1000 * INVERTER_EFFICIENCY, cap * e.chargeC);
        let E = cap, unmet = 0, unmetH = 0, loadSum = 0, genH = 0, genWh = 0, genRun = false, minSoc = 100;
        const soc = [];
        factors.forEach((f) => {
          for (let h = 0; h < 24; h++) {
            const loadAc = m.hp[h], load = loadAc / INVERTER_EFFICIENCY;
            const pv = m.dailyYieldWh * f * shape[h] / shapeSum;
            loadSum += loadAc;
            const s0 = (E - floorE) / Math.max(1, cap - floorE);
            if (e.genOn) { if (s0 < e.genOnPct / 100) genRun = true; if (s0 >= e.genOffPct / 100) genRun = false; } else genRun = false;
            if (genRun) {
              genH++; genWh += loadAc + chDc / INVERTER_EFFICIENCY;
              E = Math.min(cap, E + (pv + chDc) * eff);
            } else {
              const net = pv - load;
              if (net >= 0) E = Math.min(cap, E + net * eff);
              else {
                const need = -net, give = Math.min(need, Math.max(0, E - floorE) * eff);
                E -= give / eff;
                if (need - give > 1) { unmet += (need - give) * INVERTER_EFFICIENCY; unmetH++; }
              }
            }
            const sp = Math.max(0, (E - floorE) / Math.max(1, cap - floorE) * 100);
            soc.push(sp); if (sp < minSoc) minSoc = sp;
          }
        });
        return { soc, days: factors.length, factors, unmet, unmetH, loadSum, minSoc, genH, genWh };
      }

      function renderHourly(m) {
        const box = $id("hourlyChart"); if (!box) return;
        const max = Math.max(...m.hp, 1);
        box.innerHTML = `<div style="display:flex;align-items:flex-end;gap:2px;height:90px;">${m.hp.map((w, h) =>
          `<div title="${h}:00 – ${fmtNum(w)} W" style="flex:1;height:${Math.max(2, w / max * 100)}%;background:${sunHr(h) ? "var(--amber-400)" : "var(--navy-800)"};border-radius:2px 2px 0 0"></div>`).join("")}</div>
          <div style="display:flex;justify-content:space-between;font-size:.7rem;color:var(--slate-500)"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
          <div class="param-help">Amber = sun hours (panels carry the load). Dark = battery hours. Hourly peak <strong>${fmtNum(Math.max(...m.hp))} W</strong> against ${fmtNum(m.backupRunningW)} W if every backed-up load ran together. Battery-hours energy <strong>${fmtNum(m.nightWh)} Wh = ${fmtNum(m.nightFraction * 100)}%</strong> of the backed-up day. Set each appliance's <em>Start Hr</em> in the table.</div>`;
        const lb = $id("labelNightShare"); if (lb) lb.textContent = `${fmtNum(m.nightFraction * 100)}% (from profile)`;
      }

      function quoteCalc(m) {
        const e = state.ext, p = Object.assign({}, EXT_DEFAULTS.prices, e.prices), L = [];
        const add = (n, q, a) => { if (a > 0) L.push([n, q, Math.round(a)]); };
        add("Solar panels", `${m.panelCount} × ${fmtNum(state.panelWatts)} W`, m.installedArrayWp * p.panelW);
        add(`Inverter (${m.isHybrid ? "hybrid, built-in MPPT" : "pure sine wave"})`, `${fmtNum(m.recInverterKw, 1)} kW`, m.recInverterKw * p.invKw);
        if (!m.isHybrid) add("MPPT charge controller(s)", `${m.controllerCount} × ${m.controllerRating} A`, m.controllerCount * m.controllerRating * p.ctrlA);
        add(`Battery bank (${m.battIsLead ? "lead-acid" : "lithium"})`, `${fmtNum(m.battBankKwh, 2)} kWh, ${m.battUnits} units`, m.battBankKwh * (m.battIsLead ? p.leadKwh : p.liKwh));
        const cu = m.cableRuns.reduce((a, r) => a + r.res.size * r.lengthM * ((r.key === "inv" || r.key === "grid") && m.acPhases === 3 ? 4 : 2) * p.cuMm2m, 0);
        add("Copper cables", `${m.cableRuns.length} runs`, cu);
        add("Breakers, fuses, SPDs, ATS", `${m.protections.length} items`, m.protections.length * p.prot);
        add("Mounting & balance of system", `${fmtNum(m.installedArrayWp / 1000, 2)} kWp`, m.installedArrayWp * p.bosW);
        const base = L.reduce((a, l) => a + l[2], 0);
        add("Installation labour", `${p.labourPct}%`, base * p.labourPct / 100);
        const sub = L.reduce((a, l) => a + l[2], 0), vat = sub * e.vatPct / 100, total = sub + vat;
        const kwh = Math.min(m.dailyYieldWh, m.totalDailyWh) * 365 / 1000;
        const saving = kwh * (e.basis === "gen" ? e.genCost : e.tariff);
        return { L, sub, vat, total, kwh, saving, payback: saving > 0 ? total / saving : 0 };
      }

      function renderExtOut(m) {
        if (!$id("extSim")) return;
        const e = state.ext;
        const arr = monthlyArr(), mn = Math.min(...arr);
        $id("extSun").innerHTML = `<div style="display:grid;grid-template-columns:repeat(12,1fr);gap:4px;font-size:.72rem;text-align:center;">${arr.map((v, i) =>
          `<div style="padding:4px 0;border-radius:4px;background:${v === mn ? "var(--rose-50)" : "var(--slate-100)"};font-weight:${v === mn ? 800 : 600}"><div style="color:var(--slate-500)">${MONTHS[i]}</div>${v.toFixed(1)}</div>`).join("")}</div>
          <div class="param-help">Using <strong>${state.sunHours} h/day</strong> (${e.month === "worst" ? "worst month: " + MONTHS[arr.indexOf(mn)] : MONTHS[Number(e.month)]}) for ${escapeHtml(e.town)}. Built-in values are approximate: confirm with PVGIS.</div>`;

        const s = simulate(m);
        const chAc = Math.min(m.recInverterKw * 1000, m.battBankKwh * 1000 * e.chargeC) / INVERTER_EFFICIENCY;
        const genKva = nextStd(STD_GEN_KVA, (m.totalRunningW + chAc) * 1.25 / 0.8 / 1000);
        let html = "";
        if (!s) html = "Add loads to run the simulation.";
        else {
          const ok = s.unmetH === 0, n = s.soc.length;
          const pts = s.soc.map((v, i) => `${(i / (n - 1) * 300).toFixed(1)},${(100 - v).toFixed(1)}`).join(" ");
          html = `<div style="font-weight:700;color:${ok ? "#059669" : "#e11d48"};">${ok ? "Battery survives the bad-weather spell: no unmet load." : `Load goes unmet for ${s.unmetH} h (${fmtNum(s.unmet)} Wh, ${fmtNum(s.unmet / Math.max(1, s.loadSum) * 100, 1)}% of demand).`}</div>
            <svg viewBox="0 0 300 100" preserveAspectRatio="none" style="width:100%;height:110px;background:var(--slate-50);border:1px solid var(--slate-200);border-radius:6px;margin-top:6px;">
              ${s.factors.map((f, d) => `<rect x="${d * 300 / s.days}" y="0" width="${300 / s.days}" height="100" fill="${f < 1 ? "#cbd5e1" : "#fef3c7"}" opacity=".5"/>`).join("")}
              <polyline points="${pts}" fill="none" stroke="#059669" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>
            <div class="param-help">Battery state of charge over ${s.days} days (1 clear, ${s.days - 2} at ${e.cloudFactor}% sun, 1 clear). Lowest usable charge: <strong>${fmtNum(s.minSoc)}%</strong>.${e.genOn ? ` Generator ran <strong>${s.genH} h</strong> and produced about ${fmtNum(s.genWh / 1000, 1)} kWh.` : ""}</div>`;
        }
        html += `<div class="param-help" style="margin-top:6px;">Generator or grid charging sizing: charger draws about <strong>${fmtNum(chAc)} W AC</strong> (${e.chargeC}C). Suggested generator: <strong>${genKva} kVA</strong> (loads + charger + 25%).${e.chargeOn ? ` The ATS → grid run and breaker above already include this charger (${fmtNum(m.chargeW)} W).` : " Tick “charge from grid/generator” to include the charger in the ATS → grid cable and breaker."}</div>`;
        $id("extSim").innerHTML = html;

        const q = quoteCalc(m);
        $id("extBom").innerHTML = q.L.length === 0 ? "Add loads to build the quote." : `
          <div style="font-weight:700;margin-bottom:6px;">Quotation${e.customer ? " for " + escapeHtml(e.customer) : ""}${e.siteName ? " – " + escapeHtml(e.siteName) : ""} <span style="font-weight:500;color:var(--slate-500);">(${new Date().toISOString().slice(0, 10)})</span></div>
          <div class="table-wrapper"><table class="load-table" style="min-width:480px;"><thead><tr><th>Item</th><th>Quantity</th><th class="num-col">KES</th></tr></thead><tbody>
          ${q.L.map((l) => `<tr><td>${escapeHtml(l[0])}</td><td>${escapeHtml(l[1])}</td><td class="num-col">${fmtNum(l[2])}</td></tr>`).join("")}
          </tbody><tfoot><tr><td colspan="2">Subtotal</td><td class="num-col">${fmtNum(q.sub)}</td></tr><tr><td colspan="2">VAT ${e.vatPct}%</td><td class="num-col">${fmtNum(q.vat)}</td></tr><tr><td colspan="2">Total</td><td class="num-col">KES ${fmtNum(q.total)}</td></tr></tfoot></table></div>
          <div class="param-help">Solar energy used about ${fmtNum(q.kwh)} kWh/year, worth KES ${fmtNum(q.saving)}/year at KES ${e.basis === "gen" ? e.genCost + "/kWh (generator fuel)" : e.tariff + "/kWh (grid)"}. Simple payback: <strong>${q.payback > 0 ? fmtNum(q.payback, 1) + " years" : "n/a"}</strong>. Unit prices are placeholders: set your own below.</div>`;
        renderScn();
      }

      function scnGet() { try { return JSON.parse(localStorage.getItem(SCN_KEY)) || []; } catch (x) { return []; } }
      function scnSet(a) { try { localStorage.setItem(SCN_KEY, JSON.stringify(a.slice(-12))); } catch (x) { /* ignore */ } }
      function scnSave(name) {
        const m = computeMetrics(), q = quoteCalc(m), s = simulate(m), a = scnGet();
        a.push({ name, date: new Date().toISOString().slice(0, 10), state: JSON.parse(JSON.stringify(state)),
          sum: { chem: m.battIsLead ? "Lead-acid" : "Lithium", panels: m.panelCount, inv: m.recInverterKw, batt: +m.battBankKwh.toFixed(2), total: q.total, payback: q.payback, unmetH: s ? s.unmetH : 0 } });
        scnSet(a); renderScn();
      }
      function renderScn() {
        const box = $id("extScn"); if (!box) return;
        const a = scnGet();
        box.innerHTML = a.length === 0 ? `<div class="param-help">No saved scenarios yet. Name the current design and click Save, change something (e.g. lithium → lead-acid), save again, and compare.</div>` :
          `<div class="table-wrapper"><table class="load-table" style="min-width:640px;"><thead><tr><th>Name</th><th>Battery</th><th class="num-col">Panels</th><th class="num-col">Inverter kW</th><th class="num-col">Bank kWh</th><th class="num-col">Total KES</th><th class="num-col">Payback</th><th class="num-col">Unmet h</th><th></th></tr></thead><tbody>
          ${a.map((x, i) => `<tr><td>${escapeHtml(x.name)}<div class="cat-tag">${x.date}</div></td><td>${x.sum.chem}</td><td class="num-col">${x.sum.panels}</td><td class="num-col">${x.sum.inv}</td><td class="num-col">${x.sum.batt}</td><td class="num-col">${fmtNum(x.sum.total)}</td><td class="num-col">${x.sum.payback > 0 ? fmtNum(x.sum.payback, 1) + " y" : "n/a"}</td><td class="num-col">${x.sum.unmetH}</td>
          <td style="white-space:nowrap;"><button type="button" class="btn btn-secondary" data-act="scnLoad" data-i="${i}">Load</button> <button type="button" class="btn btn-secondary" data-act="scnDup" data-i="${i}">Duplicate</button> <button type="button" class="btn btn-danger-ghost" data-act="scnDel" data-i="${i}">Delete</button></td></tr>`).join("")}
          </tbody></table></div>`;
      }

      function syncExt() {
        document.querySelectorAll("[data-ext]").forEach((n) => {
          const v = state.ext[n.dataset.ext];
          if (n.type === "checkbox") n.checked = !!v; else if (v !== undefined && v !== null) n.value = v;
        });
        document.querySelectorAll("[data-price]").forEach((n) => { n.value = Object.assign({}, EXT_DEFAULTS.prices, state.ext.prices)[n.dataset.price]; });
      }

      function applyPreset(kind, idx) {
        const e = state.ext;
        if (kind === "panel") {
          const p = EQ_PANELS[idx]; if (!p) return;
          Object.assign(state, { panelWatts: p.w, panelVoc: p.voc, panelVmp: p.vmp, panelIsc: p.isc });
          e.tcVoc = p.tcVoc; e.tcVmp = p.tcVmp;
          ["inputPanelWatts:panelWatts", "inputVoc:panelVoc", "inputVmp:panelVmp", "inputIsc:panelIsc"].forEach((s) => { const [i, k] = s.split(":"); $id(i).value = state[k]; });
        } else if (kind === "hybrid") {
          const p = EQ_HYBRIDS[idx]; if (!p) return;
          Object.assign(state, { inverterType: "hybrid", systemVoltage: p.sysV, hybridMaxV: p.maxV, hybridMinV: p.minV, hybridMppts: p.mppts, hybridMppIn: p.mppIn, hybridMaxPvW: p.maxPv, hybridBattA: p.battA });
        } else if (kind === "batt") {
          const p = EQ_BATTS[idx]; if (!p) return;
          Object.assign(state, { battUnitV: p.unitV, battUnitAh: p.ah, dodPct: p.dod, dischargeC: p.c, systemVoltage: p.sysV });
        }
        syncControlsFromState(); updateCalculationsUI();
      }

      async function fetchPvgis() {
        const e = state.ext, st = $id("pvgisStatus");
        st.textContent = "Fetching…";
        try {
          const r = await fetch(`/solar-calculator/pvgis?lat=${encodeURIComponent(e.lat)}&lon=${encodeURIComponent(e.lon)}&angle=${encodeURIComponent(e.tiltDeg)}`);
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || r.status);
          e.pvgisMonthly = j.daily.map((x) => Math.round(x * 100) / 100); e.town = "PVGIS";
          syncExt(); applySun(); st.textContent = "PVGIS data loaded."; updateCalculationsUI();
        } catch (err) { st.textContent = "PVGIS failed: " + err.message + ". Use the built-in table."; }
      }

      function buildExt() {
        const sec = document.createElement("section");
        sec.className = "card"; sec.id = "extCard";
        const F = (k, l, extra = "", type = "number") => `<div><label class="param-help" for="x_${k}">${l}</label><input id="x_${k}" data-ext="${k}" type="${type}" class="form-control" ${extra}></div>`;
        const S = (k, l, opts) => `<div><label class="param-help" for="x_${k}">${l}</label><select id="x_${k}" data-ext="${k}" class="form-control">${opts.map((o) => `<option value="${o[0]}">${o[1]}</option>`).join("")}</select></div>`;
        const C = (k, l) => `<label style="display:flex;gap:8px;align-items:center;font-weight:600;"><input type="checkbox" data-ext="${k}"> ${l}</label>`;
        const P = (k, l) => `<div><label class="param-help">${l}</label><input type="number" min="0" data-price="${k}" class="form-control"></div>`;
        const PS = (kind, l, arr) => `<div><label class="param-help">${l}</label><select class="form-control" data-act="preset-${kind}"><option value="">— choose (generic: replace with your stock) —</option>${arr.map((p, i) => `<option value="${i}">${p.n}</option>`).join("")}</select></div>`;
        const grid = (inner) => `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px;">${inner}</div>`;
        sec.innerHTML = `
          <div class="card-header"><div><h2 class="card-title">Site, Equipment, Simulation &amp; Quote</h2>
          <p class="card-subtitle">Monthly sun, panel/inverter/battery presets, hour-by-hour battery simulation, grid/generator charging, KES quotation and scenarios</p></div></div>
          <div class="card-body">
            <h3 class="card-title" style="margin-bottom:8px;">1. Hourly load window &amp; site sun</h3>
            ${grid(F("sunStart", "Battery not needed from hour (sun up)", 'min="0" max="23" step="1"') + F("sunEnd", "…until hour (sun down)", 'min="1" max="24" step="1"') +
              S("town", "Town (monthly sun)", [...Object.keys(SUN_TABLE).map((t) => [t, t]), ["PVGIS", "PVGIS (fetched for lat/lon)"]]) +
              S("month", "Design month", [["worst", "Worst month (auto)"], ...MONTHS.map((mm, i) => [i, mm])]))}
            ${grid(F("lat", "Latitude", 'step="0.01"') + F("lon", "Longitude", 'step="0.01"') + F("tiltDeg", "Panel tilt (°)", 'min="0" max="90"') +
              `<div style="align-self:end;"><button type="button" class="btn btn-secondary" data-act="pvgis">Fetch from PVGIS</button> <span id="pvgisStatus" class="param-help"></span></div>`)}
            <div id="extSun" style="margin-bottom:18px;"></div>

            <h3 class="card-title" style="margin-bottom:8px;">2. Equipment presets &amp; temperature coefficients</h3>
            ${grid(PS("panel", "Panel", EQ_PANELS) + PS("hybrid", "Hybrid inverter", EQ_HYBRIDS) + PS("batt", "Battery", EQ_BATTS))}
            ${grid(F("tcVoc", "Voc temp. coeff. (%/°C)", 'step="0.01"') + F("tcVmp", "Vmp temp. coeff. (%/°C)", 'step="0.01"') + F("minTempC", "Coldest panel temp. (°C)", 'step="1"') + F("cellTempC", "Hot cell temp. (°C)", 'step="1"'))}

            <h3 class="card-title" style="margin-bottom:8px;">3. Grid / generator charging &amp; bad-weather simulation</h3>
            ${grid(`<div style="align-self:end;">${C("chargeOn", "Battery also charges from grid / generator")}</div>` + F("chargeC", "Charger rate (C)", 'min="0.05" max="1" step="0.05"') +
              F("badDays", "Bad-weather days", 'min="0" max="5" step="1"') + F("cloudFactor", "Sun on bad days (%)", 'min="5" max="100" step="5"') +
              `<div style="align-self:end;">${C("genOn", "Generator starts when battery is low")}</div>` + F("genOnPct", "Gen start at usable charge (%)", 'min="5" max="80" step="5"') + F("genOffPct", "Gen stop at (%)", 'min="20" max="100" step="5"'))}
            <div id="extSim" class="tech-note-box" style="margin-top:0;margin-bottom:18px;"></div>

            <h3 class="card-title" style="margin-bottom:8px;">4. Customer quote (KES)</h3>
            ${grid(F("customer", "Customer", 'maxlength="80"', "text") + F("siteName", "Site / location", 'maxlength="80"', "text") + F("tariff", "Grid tariff (KES/kWh)", 'min="0" step="0.5"') +
              F("genCost", "Generator cost (KES/kWh)", 'min="0" step="1"') + S("basis", "Payback against", [["grid", "Grid tariff"], ["gen", "Generator fuel"]]) + F("vatPct", "VAT (%)", 'min="0" max="30" step="1"'))}
            <details style="margin-bottom:12px;"><summary style="cursor:pointer;font-weight:700;">Unit prices (placeholders: set your own)</summary><div style="margin-top:10px;">
            ${grid(P("panelW", "Panels KES/W") + P("invKw", "Inverter KES/kW") + P("ctrlA", "MPPT KES per A") + P("liKwh", "Lithium KES/kWh") + P("leadKwh", "Lead-acid KES/kWh") + P("cuMm2m", "Copper KES per mm²·m") + P("prot", "Protection KES/item") + P("bosW", "Mounting KES/W") + P("labourPct", "Labour %"))}</div></details>
            <div id="extBom" style="margin-bottom:18px;"></div>

            <h3 class="card-title" style="margin-bottom:8px;">5. Scenarios</h3>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;"><input id="scnName" class="form-control" style="max-width:260px;" placeholder="Scenario name, e.g. Lithium 48V"><button type="button" class="btn btn-primary" data-act="scnSaveNew">Save current design</button></div>
            <div id="extScn"></div>
          </div>`;
        document.querySelector(".app-footer").insertAdjacentElement("beforebegin", sec);
        const pvc = $id("pvConnBox");
        if (pvc) { const rb = document.createElement("div"); rb.className = "tech-note-box"; rb.id = "recBox"; rb.style.display = "none"; pvc.insertAdjacentElement("afterend", rb); }
        sec.querySelectorAll("[data-ext]").forEach((n) => {
          if (n.type === "checkbox") n.checked = !!state.ext[n.dataset.ext]; else n.value = state.ext[n.dataset.ext];
        });
        syncExt();
        const onExt = (ev) => {
          const t = ev.target;
          if (t.dataset.price) { state.ext.prices = Object.assign({}, EXT_DEFAULTS.prices, state.ext.prices, { [t.dataset.price]: Math.max(0, parseFloat(t.value) || 0) }); updateCalculationsUI(); return; }
          if (t.dataset.act && t.dataset.act.startsWith("preset-")) { if (ev.type === "change" && t.value !== "") { applyPreset(t.dataset.act.slice(7), Number(t.value)); t.value = ""; } return; }
          const k = t.dataset.ext; if (!k) return;
          const v = t.type === "checkbox" ? t.checked : (STR_KEYS.includes(k) ? t.value : parseFloat(t.value));
          if (typeof v === "number" && !Number.isFinite(v)) return;
          state.ext[k] = v;
          if (k === "town" || k === "month") applySun();
          updateCalculationsUI();
        };
        sec.addEventListener("input", onExt); sec.addEventListener("change", onExt);
        sec.addEventListener("click", (ev) => {
          const b = ev.target.closest("button[data-act]"); if (!b) return;
          const act = b.dataset.act, i = Number(b.dataset.i), a = scnGet();
          if (act === "pvgis") fetchPvgis();
          else if (act === "scnSaveNew") { scnSave(($id("scnName").value || "").trim() || "Scenario " + (a.length + 1)); $id("scnName").value = ""; showToast("Scenario saved"); }
          else if (act === "scnDup" && a[i]) { a.push(Object.assign({}, a[i], { name: a[i].name + " copy" })); scnSet(a); renderScn(); }
          else if (act === "scnDel" && a[i]) { a.splice(i, 1); scnSet(a); renderScn(); }
          else if (act === "scnLoad" && a[i]) {
            state = JSON.parse(JSON.stringify(a[i].state)); state.ext = Object.assign({}, EXT_DEFAULTS, state.ext);
            nextId = state.loads.reduce((mx, it) => Math.max(mx, it.id), 0) + 1;
            syncControlsFromState(); fullRender(); showToast("Scenario loaded");
          }
        });
      }

      // Turns warnings into concrete fixes with numbers
      function renderRecs(m) {
        const box = $id("recBox"); if (!box) return;
        const recs = [], hot = state.panelVmp * hotF(), maxS = m.pvOptions.maxSeries, minV = m.pvOptions.minVmp, maxV = m.pvOptions.maxV;
        if (m.panelCount > 0) {
          if (m.vocTooHigh) {
            recs.push(`One panel's cold Voc (${fmtNum(state.panelVoc * coldF())} V) is above the ${maxV} V limit. Pick ${m.isHybrid ? "an inverter" : "a controller"} with a higher PV voltage rating, or a panel with a lower Voc.`);
          } else if (m.lowStringVoltage) {
            const need = Math.ceil(minV / hot);
            if (need <= maxS) {
              const strings = Math.ceil(m.minPanelCount / need), wired = need * strings;
              const inputs = m.isHybrid ? Math.max(1, Math.min(state.hybridMppts, strings)) : 1, perIn = Math.ceil(strings / inputs);
              const extra = wired - m.minPanelCount, extraKwh = extra * state.panelWatts * state.sunHours * state.performanceRatio / 100000;
              let t = `<strong>Option A – more panels in series:</strong> wire <strong>${need} panels in series</strong> (hot ${fmtNum(need * hot)} V ≥ ${minV} V; cold Voc ${fmtNum(need * state.panelVoc * coldF())} V ≤ ${maxV} V)${strings > 1 ? ` in ${strings} parallel strings` : ""}. That is <strong>${wired} panels (${fmtNum(wired * state.panelWatts)} W)</strong> against ${m.minPanelCount} needed${extra > 0 ? `: ${extra} extra, about ${fmtNum(extraKwh, 1)} kWh/day more, which also helps on cloudy days and may allow a smaller battery` : ""}.`;
              if (m.isHybrid && perIn * state.panelIsc > state.hybridMppIn) t += ` <strong style="color:#e11d48;">Check:</strong> ${perIn} string(s) per input is ${fmtNum(perIn * state.panelIsc, 1)} A, above the ${fmtNum(state.hybridMppIn, 1)} A input limit: use more MPPT inputs.`;
              if (m.isHybrid && state.hybridMaxPvW > 0 && wired * state.panelWatts > state.hybridMaxPvW) t += ` <strong style="color:#e11d48;">Check:</strong> ${fmtNum(wired * state.panelWatts)} W is above the inverter's ${fmtNum(state.hybridMaxPvW)} W PV limit.`;
              recs.push(t);
            } else {
              recs.push(`<strong>No series length fits this inverter:</strong> you need at least ${need} panels in series for ${minV} V, but ${maxV} V allows only ${maxS}. Choose an inverter with a higher PV voltage limit or a lower MPPT minimum, or panels with a higher Vmp.`);
            }
            const hs = m.stringVmp * hotF();
            recs.push(`<strong>${m.isHybrid ? "Option B – different inverter" : "Option B – lower battery voltage or other controller"}:</strong> ${m.isHybrid ? `keep the current ${m.panelsPerString}-panel string and choose an inverter whose MPPT minimum is below about <strong>${fmtNum(Math.floor(hs * 0.95))} V</strong>.` : `use a lower battery voltage (the controller needs about battery volts + 15 V), or a controller that accepts this string voltage.`}`);
          }
          m.hybridChecks.filter((c) => !c.ok).forEach((c) => {
            if (c.label.startsWith("Array power")) recs.push(`Array is ${fmtNum(m.installedArrayWp)} W against a ${fmtNum(state.hybridMaxPvW)} W limit: keep to ${Math.floor(state.hybridMaxPvW / state.panelWatts)} panels of ${fmtNum(state.panelWatts)} W, or choose a larger inverter.`);
            else if (c.label.startsWith("Current per MPPT")) { const per = Math.floor(state.hybridMppIn / state.panelIsc); recs.push(per < 1 ? `One panel's Isc (${state.panelIsc} A) exceeds the ${fmtNum(state.hybridMppIn, 1)} A input limit: choose another inverter or panel.` : `Put at most <strong>${per}</strong> string(s) on each MPPT input (${fmtNum(state.hybridMppIn, 1)} A limit), use more inputs, or lengthen the strings and use fewer.`); }
            else if (c.label.startsWith("Battery discharge")) recs.push(state.systemVoltage < 48 ? `Battery current is ${fmtNum(m.invDcAmps)} A: move to a <strong>48 V</strong> bank to cut it to about ${fmtNum(m.invDcAmps * state.systemVoltage / 48)} A.` : `Battery current is ${fmtNum(m.invDcAmps)} A against ${fmtNum(state.hybridBattA)} A: choose an inverter with a higher battery current rating, or reduce the backed-up load (Essential only).`);
          });
        }
        box.style.display = recs.length ? "block" : "none";
        box.innerHTML = recs.length ? `<strong>Recommended fixes:</strong><ol style="margin:6px 0 0;padding-left:20px;line-height:1.55;">${recs.map((r) => `<li>${r}</li>`).join("")}</ol>` : "";
      }
