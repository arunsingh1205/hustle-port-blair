# Split a Port Blair Hustle phone build into a small page + data files (each < 20 MB) for hosting.
# usage: python3 build_site.py PortBlairHustle_mobile.html out_dir
import re, sys, os, json
src, outd = sys.argv[1], sys.argv[2]
os.makedirs(outd, exist_ok=True)
s = open(src).read()
ids, sizes = [], {}
def strip(m):
    ids.append(m.group(1)); open(os.path.join(outd, m.group(1) + '.json'), 'w').write(m.group(3)); sizes[m.group(1)] = len(m.group(3))
    return '<script id="%s"%s></script>' % (m.group(1), m.group(2))
s = re.sub(r'<script id="([^"]+)"([^>]*)>(.*?)</script>', strip, s, flags=re.S)
i = s.index('<script type="module">'); j = s.index('</script>', i)
game = s[i + len('<script type="module">'):j]
# fast base64 -> bytes (Uint8Array.from with a callback is very slow and memory hungry on phones)
n = game.count('Uint8Array.from(atob(src[k]), (c) => c.charCodeAt(0))')
game = game.replace('Uint8Array.from(atob(src[k]), (c) => c.charCodeAt(0))', 'window.__b64u8(src[k])')
for msg in ['Loading the driver and townsfolk…', 'Loading Vicky, autos and buses…']:
    a0 = "$('loadmsg').textContent = '%s';\n  for (const k of Object.keys(src)) {" % msg
    if a0 in game: game = game.replace(a0, a0 + " $('loadmsg').textContent = '%s ' + k + ' (' + (Object.keys(src).indexOf(k) + 1) + ' / ' + Object.keys(src).length + ')'; await new Promise((r) => setTimeout(r, 30));" % msg.rstrip('…'))
    else: print('no per-model message for', msg)
# a 3D model that never finishes loading on a phone must not freeze the game: give up after 25 s and use the simple stand-in
last_import = max(m.end() for m in re.finditer(r"^import .*?;\s*$", game, flags=re.M))
GUARD = """
{ const P = GLTFLoader.prototype.parse; GLTFLoader.prototype.parse = function (data, path, onLoad, onError) { let done = false;
  const t = setTimeout(() => { if (done) return; done = true; console.warn('model load timed out'); window.__slowModels = (window.__slowModels || 0) + 1; if (onError) onError(new Error('timeout')); }, 25000);
  return P.call(this, data, path, (g) => { if (done) return; done = true; clearTimeout(t); onLoad(g); }, (e) => { if (done) return; done = true; clearTimeout(t); if (onError) onError(e); }); }; }
"""
game = game[:last_import] + GUARD + game[last_import:]
# build the town step by step, with a message for each step and a breath between them
a = 'await loadModels(); await loadChars(); '; b = ' console.log("start-up complete");'
i0 = game.index(a) + len(a); i1 = game.index(b, i0)
stmts = [x.strip() for x in game[i0:i1].split('; ') if x.strip()]
stmts = [x[:-1] if x.endswith(';') else x for x in stmts]
steps = ',\n    '.join('[%s, () => { %s; }]' % (json.dumps(re.match(r'[\w.]+', x).group(0)), x) for x in stmts)
runner = ('const __steps = [\n    %s\n  ];\n  for (let __i = 0; __i < __steps.length; __i++) { const [__n, __f] = __steps[__i]; $(\'loadmsg\').textContent = \'Building Port Blair… \' + (__i + 1) + \' / \' + __steps.length + \' (\' + __n + \')\'; await new Promise((r) => setTimeout(r, 30));\n'
          '    const __t0 = performance.now(); try { __f(); } catch (e) { console.error(__n, e); window.__bootErr = (window.__bootErr || []).concat(__n + \': \' + (e && e.message || e)); } (window.__stepMs = window.__stepMs || []).push([__n, Math.round(performance.now() - __t0)]); }\n  if (window.__bootErr) setTimeout(() => { throw new Error(\'Some parts did not load: \' + window.__bootErr.join(\' | \')); }, 2000);\n ') % steps
game = game[:i0] + runner + game[i1:]
print('start-up steps:', len(stmts))
# the minimap's land colour is worked out at 1/6 size and stretched up (36x less work): it took most of the start-up time
a = '''  const img = g.createImageData(W, H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const X = HM.x0 + px / MAP_SCALE, Z = -(HM.y1 - py / MAP_SCALE); const h = heightAt(X, Z); const i = (py * W + px) * 4;'''
b = '''  const DS = 6, w6 = Math.ceil(W / DS), h6 = Math.ceil(H / DS), c6 = document.createElement('canvas'); c6.width = w6; c6.height = h6; const g6 = c6.getContext('2d');
  const img = g6.createImageData(w6, h6);
  for (let py = 0; py < h6; py++) for (let px = 0; px < w6; px++) {
    const X = HM.x0 + px * DS / MAP_SCALE, Z = -(HM.y1 - py * DS / MAP_SCALE); const h = heightAt(X, Z); const i = (py * w6 + px) * 4;'''
assert game.count(a) == 1, 'minimap loop'
game = game.replace(a, b)
a2 = "  g.putImageData(img, 0, 0);\n  const toPx"
assert game.count(a2) == 1, 'minimap put'
game = game.replace(a2, "  g6.putImageData(img, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(c6, 0, 0, w6 * DS, h6 * DS);\n  const toPx")
open(os.path.join(outd, 'game.js'), 'w').write(game)
total = sum(sizes.values())
LOADER = r"""<script>
(() => {
  const files = __FILES__, TOTAL = __TOTAL__;
  const show = (t, bad) => { const m = document.getElementById('loadmsg'); if (m) { m.textContent = t; if (bad) m.style.color = '#ff8a7a'; } };
  const report = (t) => { const ld = document.getElementById('load');
    if (ld && ld.style.display !== 'none') { show(t, true); return; }
    let b = document.getElementById('errbox'); if (!b) { b = document.createElement('div'); b.id = 'errbox'; b.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99;background:rgba(120,0,0,.88);color:#fff;font:12px/1.4 system-ui;padding:8px 10px;border-radius:8px;white-space:pre-wrap;max-height:40vh;overflow:auto'; document.body.appendChild(b); }
    b.textContent = (b.textContent ? b.textContent + '\n' : '') + t; };
  addEventListener('error', (e) => report('Error: ' + (e.message || (e.target && (e.target.src || e.target.href)) || 'unknown') + (e.lineno ? ' (line ' + e.lineno + ')' : '')), true);
  addEventListener('unhandledrejection', (e) => report('Error: ' + ((e.reason && (e.reason.message || e.reason)) || 'unknown')));
  window.__b64u8 = (b64) => { const bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; };
  try { const c = document.createElement('canvas'); if (!(c.getContext('webgl2') || c.getContext('webgl'))) { show('This browser could not start 3D graphics (WebGL is off). Try Chrome or Safari.', true); return; } } catch (e) {}
  let got = 0; const mb = (x) => (x / 1048576).toFixed(0);
  const tick = () => show('Downloading Port Blair… ' + mb(got) + ' / ' + mb(TOTAL) + ' MB');
  const load = async (id) => { const r = await fetch(id + '.json'); if (!r.ok) throw new Error('could not download ' + id + ' (' + r.status + ')');
    let t = ''; if (r.body && r.body.getReader) { const rd = r.body.getReader(), dec = new TextDecoder(); for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; t += dec.decode(value, { stream: true }); tick(); } t += dec.decode(); }
    else { t = await r.text(); got += t.length; tick(); }
    document.getElementById(id).textContent = t; };
  tick();
  Promise.all(files.map(load)).then(() => { show('Downloaded. Starting the engine…'); const g = document.createElement('script'); g.type = 'module'; g.src = 'game.js'; g.onerror = () => report('Error: the game engine (three.js) could not be loaded. Check your internet and reload.'); document.body.appendChild(g); })
    .catch((e) => show('Could not load the game: ' + e.message + '. Check your internet and reload.', true));
})();
</script>"""
loader = LOADER.replace('__FILES__', json.dumps(ids)).replace('__TOTAL__', str(total))
s = s[:i] + loader + s[j + len('</script>'):]
# three.js is served from this site (lib/three), not a CDN: some mobile networks block cdn.jsdelivr.net
s = s.replace('https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js', './lib/three/three.module.js').replace('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/', './lib/three/addons/')
a = "show('Downloaded. Starting the engine…');"
s = s.replace(a, a + " setTimeout(() => { const ld = document.getElementById('load'), m = document.getElementById('loadmsg'); if (ld && ld.style.display !== 'none' && m && m.textContent.indexOf('Starting the engine') >= 0) show('The game engine is taking too long to start. Check your internet, then reload the page.', true); }, 30000);")
open(os.path.join(outd, 'index.html'), 'w').write(s)
print('site ->', outd, 'files', ids, 'decoder swaps', n, 'MB', round(total / 1048576, 1))
for k, v in sizes.items():
    assert v < 19.5 * 1048576, k + ' too big for one file'
