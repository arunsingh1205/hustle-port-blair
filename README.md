# Hustle Port Blair

A hobby GTA-style 3D game set on the real streets of Port Blair, Andaman. Plays in the browser on phones (touch controls) and computers (keyboard).

- Static site: `index.html` loads `game.js` and the `*.json` data files. No build step on Vercel.
- `lib/three` is three.js 0.170.0 (MIT) and `lib/fonts` are Teko and Rajdhani (SIL Open Font License), served from this site.
- `tools/` makes this build from the full game file: `mobile_v240.py` (touch + phone performance), `ui_v250.py` (fonts, HUD, loading and title screens), `build_site.py` (splits it into files).
