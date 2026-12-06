#!/usr/bin/env python3
"""
Adds a SIMULTANEITY (diversity) factor to the Solar Load Profile & Sizing Calculator.

Usage (run in the folder that holds solar-calculator.html and solar-calculator.js):
    python3 apply_simultaneity_patch.py

What it does:
  * Non-essential loads are counted at an adjustable % (default 70%) when sizing the
    inverter, the battery discharge current and the generator. Essential loads stay at 100%.
  * Never goes below the largest single appliance (running or start-up).
  * Adds a slider in "System & Battery Sizing Parameters", shows the design load on the
    inverter card, in the technician note and in the CSV, and adds a line to the info page.

Safety: every edit must match exactly ONE place. If any anchor is missing or repeated,
NOTHING is written. Backups (.bak) are made before writing.
"""
import sys, shutil, os

HTML_EDITS = [
# 1. default state
("marginPct: 20,",
 r'''marginPct: 20,
        simPct: 70,'''),

# 2. loading saved state (old saves without simPct fall back to 70)
("marginPct: clamp(parsed.marginPct, 0, 50, 20),",
 r'''marginPct: clamp(parsed.marginPct, 0, 50, 20),
              simPct: Math.round(clamp(parsed.simPct, 30, 100, 70)),'''),

# 3. slider in the UI (new group inserted after the margin group)
(r'''<div class="param-help">Accounts for inverter conversion losses (about 10%), idle draw, cable drops, and future load growth (20%–30% recommended).</div>''',
 r'''<div class="param-help">Accounts for inverter conversion losses (about 10%), idle draw, cable drops, and future load growth (20%–30% recommended).</div>
          </div>

          <div class="param-group">
            <div class="param-label-row">
              <label class="param-label" for="inputSim">Simultaneity of Non-Essential Loads</label>
              <span class="param-value-badge" id="labelSim">70%</span>
            </div>
            <input type="range" id="inputSim" min="30" max="100" step="5" value="70" />
            <div class="param-help">Share of the non-essential load (kettle, iron, microwave, air-conditioner, tools...) assumed to run at the same moment. Essential loads always count at 100%. It lowers the inverter, battery discharge current and generator sizes, but never below the largest single appliance. Use 100% for a worst case where everything runs together; 50%–70% suits most homes and small shops.</div>'''),

# 4. sync slider from state
("el.selectAutonomy.value = String(state.autonomyDays);",
 r'''el.selectAutonomy.value = String(state.autonomyDays);
        document.getElementById("inputSim").value = state.simPct;
        document.getElementById("labelSim").textContent = `${state.simPct}%`;'''),

# 5. slider event handler
('el.selectAutonomy.addEventListener("change", (e) => {',
 r'''document.getElementById("inputSim").addEventListener("input", (e) => {
        state.simPct = Math.round(clamp(e.target.value, 30, 100, 70));
        document.getElementById("labelSim").textContent = `${state.simPct}%`;
        updateCalculationsUI();
      });

      el.selectAutonomy.addEventListener("change", (e) => {'''),

# 6. accumulators
("let maxBackupSurgeExtraW = 0;",
 r'''let maxBackupSurgeExtraW = 0;

        // Simultaneity: essential loads count 100%, non-essential loads count simPct% (for inverter, battery current, generator)
        const simF = clamp(state.simPct, 30, 100, 70) / 100;
        let divRunW = 0, divBackupRunW = 0, maxUnitW = 0, maxUnitPeakW = 0;'''),

# 7. per-row accumulation
("if (c.surgeExtraW > maxSurgeExtraW) maxSurgeExtraW = c.surgeExtraW;",
 r'''if (c.surgeExtraW > maxSurgeExtraW) maxSurgeExtraW = c.surgeExtraW;
          const divF = item.category === "essential" ? 1 : simF;
          divRunW += c.runningW * divF;
          if (c.qty > 0 && c.watts > maxUnitW) maxUnitW = c.watts;
          if (c.qty > 0 && c.watts * c.surge > maxUnitPeakW) maxUnitPeakW = c.watts * c.surge;'''),

# 8. backed-up subset accumulation
("if (c.surgeExtraW > maxBackupSurgeExtraW) maxBackupSurgeExtraW = c.surgeExtraW;",
 r'''if (c.surgeExtraW > maxBackupSurgeExtraW) maxBackupSurgeExtraW = c.surgeExtraW;
            divBackupRunW += c.runningW * divF;'''),

# 9. design loads (with floor at the largest single appliance)
("const backupPeakW = backupRunningW + maxBackupSurgeExtraW;",
 r'''// Design loads: never below the largest single appliance, running or starting
        const designRunW = Math.max(divRunW, maxUnitW);
        const designPeakW = Math.max(designRunW + maxSurgeExtraW, maxUnitPeakW);
        const designBackupRunW = divBackupRunW;
        const backupPeakW = designBackupRunW + maxBackupSurgeExtraW;'''),

# 10. inverter sizing uses design loads
("totalRunningW * INVERTER_HEADROOM,",
 "designRunW * INVERTER_HEADROOM,"),
("(estimatedPeakSurgeW / SURGE_CAPABILITY) * SURGE_MARGIN",
 "(designPeakW / SURGE_CAPABILITY) * SURGE_MARGIN"),

# 11. battery discharge current uses the diversified backed-up load
("const batteryLoadW = Math.min(recInverterKw * 1000, backupRunningW * INVERTER_HEADROOM);",
 "const batteryLoadW = Math.min(recInverterKw * 1000, designBackupRunW * INVERTER_HEADROOM);"),

# 12. return the new values
("hp, nightFraction, nightWh, chargeW,",
 "designRunW, designPeakW, designBackupRunW, simPct: Math.round(simF * 100),\n          hp, nightFraction, nightWh, chargeW,"),

# 13. inverter KPI card text
("el.kpiRunningLoad.textContent = `Connected running load: ${fmtNum(m.totalRunningW)} W · ",
 "el.kpiRunningLoad.textContent = `Connected load: ${fmtNum(m.totalRunningW)} W, design ${fmtNum(m.designRunW)} W at ${m.simPct}% simultaneity · "),

# 14. technician note
("The battery carries about <strong>${fmtNum(m.backupRunningW)} W</strong> of running load",
 "The battery carries about <strong>${fmtNum(m.designBackupRunW)} W</strong> of design running load"),
("to handle ${fmtNum(m.totalRunningW)} W continuous load and ${fmtNum(m.estimatedPeakSurgeW)} W startup surge",
 "to handle ${fmtNum(m.designRunW)} W design continuous load (${fmtNum(m.totalRunningW)} W connected; non-essential loads counted at ${m.simPct}% simultaneity) and ${fmtNum(m.designPeakW)} W startup surge"),

# 15. generator sizing
("(m.totalRunningW + chAc) * 1.25",
 "(m.designRunW + chAc) * 1.25"),
("(m.estimatedPeakSurgeW + chAc)",
 "(m.designPeakW + chAc)"),

# 16. CSV
('rows.push(["Total Connected Running Load (W)", m.totalRunningW]);',
 '''rows.push(["Total Connected Running Load (W)", m.totalRunningW]);
        rows.push(["Simultaneity of Non-Essential Loads (%)", m.simPct]);
        rows.push(["Design Running Load for Inverter (W)", Math.round(m.designRunW)]);
        rows.push(["Design Peak Surge for Inverter (W)", Math.round(m.designPeakW)]);'''),
]

JS_EDITS = [
("<li><strong>Peak start-up surge</strong>, which usually decides the inverter size.</li>",
 r'''<li><strong>Peak start-up surge</strong>, which usually decides the inverter size.</li>
                    <li><strong>Simultaneity factor</strong>: non-essential loads are counted at an adjustable share (default 70%) when sizing the inverter, battery discharge current and generator, so the inverter is not oversized for loads that never run together. Essential loads always count at 100%.</li>'''),
]

def patch(path, edits):
    if not os.path.exists(path):
        sys.exit(f"ERROR: {path} not found. Run this script in the folder that contains it.")
    with open(path, "r", encoding="utf-8", newline="") as f:
        text = f.read()
    for i, (old, new) in enumerate(edits, 1):
        n = text.count(old)
        if n != 1:
            sys.exit(f"ERROR in {path}, edit #{i}: expected 1 match, found {n}.\n  Anchor: {old[:90]!r}\nNothing was written.")
        text = text.replace(old, new)
    return text

html = patch("solar-calculator.html", HTML_EDITS)
js = patch("solar-calculator.js", JS_EDITS)

for name, content in (("solar-calculator.html", html), ("solar-calculator.js", js)):
    shutil.copyfile(name, name + ".bak")
    with open(name, "w", encoding="utf-8", newline="") as f:
        f.write(content)
print("Done. Updated solar-calculator.html and solar-calculator.js (backups saved as .bak).")
