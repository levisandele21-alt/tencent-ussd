#!/usr/bin/env python3
"""Usage: python3 patch_solar.py solar-calculator.html solar-calculator.js
Applies the 7 improvements. Aborts without writing anything if any anchor is missing."""
import re, sys, pathlib
hp, jp = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
ext = pathlib.Path(__file__).with_name('solar-ext.js').read_text(encoding='utf8')
partA, partB = ext.split('/*@@SPLIT@@*/')
h = hp.read_text(encoding='utf8')
def rep(old, new, n=1):
    global h
    c = h.count(old)
    if c != n: sys.exit(f'ANCHOR PROBLEM (found {c}, expected {n}): {old[:70]!r}')
    h = h.replace(old, new)
def rx(pat, new, flags=re.S):
    global h
    h, c = re.subn(pat, lambda m: new.replace('\\g<0>', m.group(0)), h, count=1, flags=flags)
    if c != 1: sys.exit(f'REGEX ANCHOR PROBLEM: {pat[:70]!r}')

# constants + state
rep('const PRESETS = APPLIANCE_LIBRARY', partA + '\n      const PRESETS = APPLIANCE_LIBRARY')
rep('battUnitAh: 100\n', 'battUnitAh: 100,\n        ext: Object.assign({}, EXT_DEFAULTS)\n')
rx(r'battUnitAh: clamp\(parsed\.battUnitAh, 5, 5000, 100\)', 'battUnitAh: clamp(parsed.battUnitAh, 5, 5000, 100),\n              ext: Object.assign({}, EXT_DEFAULTS, parsed.ext || {})')
rep('surge: Math.max(1, Number(l.surge) || 1),', 'surge: Math.max(1, Number(l.surge) || 1),\n                start: l.start === undefined ? 18 : clamp(l.start, 0, 23, 18),')
rep('id: nextId++,', 'id: nextId++,\n          start: itemData.start === undefined ? 18 : clamp(itemData.start, 0, 23, 18),')

# 1. hourly profile replaces the night-share guess
rep('const nightFraction = Math.min(1, Math.max(0.1, state.nightSharePct / 100));',
    '''const hp = hourlyProfile(state.loads.filter((l) => !essentialOnly || l.category === "essential"));
        const hpTotal = hp.reduce((a, b) => a + b, 0);
        const nightWh = hp.reduce((a, w, hr) => a + (sunHr(hr) ? 0 : w), 0);
        const nightFraction = hpTotal > 0 ? nightWh / hpTotal : 0;''')
rx(r'<input type="range" id="inputNightShare"[^>]*/>', '<input type="range" id="inputNightShare" style="display:none" disabled /><div id="hourlyChart"></div>')
rep('Energy the Battery Must Supply', 'Energy the Battery Must Supply (from hourly profile)')
rx(r'Share of the backed-up daily energy used when the sun is down.*?conservative whole-day battery\.', 'Worked out from each appliance\'s start hour and hours/day (table below) and the sun window set in the Site section. Loads running in sun hours are carried by the panels.')
rep('<th class="num-col">Active Hrs/Day</th>', '<th class="num-col">Active Hrs/Day</th>\n              <th class="num-col">Start Hr</th>')
rx(r'(data-field="hours"[^>]*/>\s*</td>)', '\\g<0>\n              <td class="num-col"><input type="number" class="table-input num-input" data-field="start" min="0" max="23" step="1" value="${item.start === undefined ? 18 : item.start}" aria-label="Start hour" /></td>')
rep('<td class="num-col" id="footDailyWh">', '<td></td><td class="num-col" id="footDailyWh">')
rep('${state.autonomyDays}d autonomy, ${state.nightSharePct}% of', '${state.autonomyDays}d autonomy, ${fmtNum(m.nightFraction * 100)}% of')
rep('`${state.nightSharePct}%`]', 'fmtNum(m.nightFraction * 100) + "%"]')
rx(r'document\.getElementById\("inputNightShare"\)\.value = state\.nightSharePct;\s*', '')
rx(r'document\.getElementById\("inputNightShare"\)\.addEventListener\("input".*?\}\);\s*\}\);', '', )

# 4. temperature-based cold Voc / hot Vmp
rep('state.panelVoc * COLD_VOC_FACTOR', 'state.panelVoc * coldF()', 3)
rep('state.panelVmp * 0.8', 'state.panelVmp * hotF()', 1)
rep('stringVmp * 0.8', 'stringVmp * hotF()', 4)

# 5. grid / generator charger in ATS-grid sizing
rep('const gridIb = Math.max(invIb, totalRunningW / (acDivisor * AC_PF));',
    '''const chargeW = state.ext.chargeOn ? Math.min(recInverterKw * 1000, totalBatteryAh * state.systemVoltage * state.ext.chargeC) / INVERTER_EFFICIENCY : 0;
        const gridIb = Math.max(invIb, (totalRunningW + chargeW) / (acDivisor * AC_PF));''')
rx(r'return \{\s*isHybrid, hybridChecks,', 'return {\n          hp, nightFraction, nightWh, chargeW,\n          isHybrid, hybridChecks,')

# wiring: render hooks, ext UI, init
rx(r'renderCables\(m\);\s*renderBreakdownChart\(m\);', 'renderCables(m);\n        renderBreakdownChart(m);\n        renderHourly(m);\n        renderExtOut(m);\n        renderRecs(m);')
rx(r'(document\.getElementById\("lenGrid"\)\.value = state\.lenGrid;)', '\\g<0>\n        syncExt();')
rx(r'(/\* =+\s*\n\s*8\. INITIALIZE)', partB + '\n      \\g<0>')
rx(r'syncControlsFromState\(\);\s*renderPresets\(\);\s*fullRender\(\);', 'syncControlsFromState();\n      renderPresets();\n      buildExt();\n      fullRender();')
hp.with_name(hp.stem + '.new.html').write_text(h, encoding='utf8')

# server: PVGIS proxy route
j = jp.read_text(encoding='utf8')
route = '''
    // Proxy to PVGIS (EU JRC) so the browser does not need cross-origin access. Needs Node 18+ (global fetch).
    app.get(basePath + '/pvgis', ...guard, async (req, res) => {
        const lat = Number(req.query.lat), lon = Number(req.query.lon);
        const angle = Math.min(90, Math.max(0, Number(req.query.angle) || 15));
        res.set('Cache-Control', 'no-store');
        if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return res.status(400).json({ error: 'Invalid coordinates' });
        if (typeof fetch !== 'function') return res.status(501).json({ error: 'This Node version has no fetch (needs Node 18+)' });
        try {
            const url = 'https://re.jrc.ec.europa.eu/api/v5_2/PVcalc?lat=' + lat + '&lon=' + lon + '&peakpower=1&loss=14&angle=' + angle + '&aspect=0&outputformat=json';
            const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
            if (!r.ok) throw new Error('PVGIS returned HTTP ' + r.status);
            const data = await r.json();
            const mon = data && data.outputs && data.outputs.monthly && data.outputs.monthly.fixed;
            const daily = Array.isArray(mon) ? mon.map(x => Number(x['H(i)_d'])) : [];
            if (daily.length !== 12 || daily.some(v => !Number.isFinite(v))) throw new Error('Unexpected PVGIS response');
            res.json({ daily, angle });
        } catch (e) {
            console.error('PVGIS lookup failed:', e.message);
            res.status(502).json({ error: e.message });
        }
    });
'''
i = j.rstrip().rfind('};')
if i < 0: sys.exit('Could not find end of solar-calculator.js module')
jp.with_name(jp.stem + '.new.js').write_text(j[:i] + route + j[i:], encoding='utf8')
print('OK: wrote', hp.stem + '.new.html', 'and', jp.stem + '.new.js', '- review, then rename over the originals')
