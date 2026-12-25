# SCN Viewer

Local Tauri / Three.js viewer for Stonefish robot geometry. Launch `scn-viewer /path/to/scene.scn` or use **Open**. With no argument, `scn-viewer` reopens the last scenario. On first launch or if the file was moved or deleted, it opens the file picker. Relative OBJ paths start at the scenario's directory. The app reads your files without editing them.

Drag to orbit, right-drag to pan, scroll to zoom. Select in the tree or viewport; **F** fits the selection, **Esc** clears it. The scan icon fits visible components. Toggle layers with the eye icons. Hide Visual or use X-ray to inspect internal volumes. **Ctrl+O** opens a file, **Ctrl+R** reloads. Auto-reload checks file metadata once a second and keeps the camera when reloading the same scene.

## Scope

- Reads robot base links, including compounds, with OBJ models, boxes, spheres and cylinders. Uses SCN looks; ignores OBJ material libraries. Positions are in meters and RPY is in radians (ZYX composition). Display axes are north, east, down.
- Amber arrows are local +X, independent of controller inversion or RPM. Camera frustums and four DVL beam guides illustrate orientation with short display lengths. Markers remain visible through geometry.
- Center estimates use uniform primitive volumes, assume no overlaps and omit unsupported contributions by suppressing the affected estimate. A mesh prevents mass estimation; a buoyant mesh also prevents buoyancy estimation. These are geometric estimates, not simulated measurements.
- No physics, ocean rendering, includes, expressions, articulated joints, standalone static/dynamic objects or live telemetry. Use literal numeric values. If parsing fails, the previous scene stays visible with an error.

## Development

Requires Node 22.12+, Rust, Linux Tauri 2 build prerequisites (GTK 3, WebKitGTK 4.1), and WebGL 2.

```sh
npm ci
npm start
npm run desktop
npx vitest run
cargo test --manifest-path src-tauri/Cargo.toml
```

`npm run desktop` builds `src-tauri/target/release/scn-viewer`. The frontend uses native Tauri commands; use `npm start` for development. Tests using the sibling `rovc` project expect the original example scenario and meshes.
