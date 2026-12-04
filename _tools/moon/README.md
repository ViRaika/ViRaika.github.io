# Moon assets (offline bake)

The hero Moon is a pre-lit picture, not something computed in the browser.

- `moon-bake.js` – deterministic procedural lunar surface (height field, craters, maria, rays, cast shadows, AO) lit by the hero's fixed key light. Pure Node, no dependencies.
- `build-moon-assets.py` – bakes at 2048 px, box-downsamples to 1024 px, derives 512 px, writes WebP into `assets/moon/`.

    python3 -I _tools/moon/build-moon-assets.py

Runtime (`assets/js/home-animation.js`) picks `moon-1024.webp` or `moon-512.webp` by on-screen size, reads a darkness density from the picture, and falls back to a smooth shaded sphere if the file is missing.

To base the bake on real data, replace the height/albedo synthesis in `moon-bake.js` with an orthographic resample of the NASA SVS CGI Moon Kit (LROC colour + LOLA elevation) and keep the same lighting and output sizes.

`_tools` is prefixed with an underscore, so Jekyll does not publish it.
