import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  Focus,
  Grid3X3,
  Hexagon,
  Layers3,
  LoaderCircle,
  Mouse,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Scan,
  Settings2,
  TriangleAlert,
  Wind,
  Radio,
  Orbit,
  Axis3d,
  Check,
  Rotate3d,
} from "lucide-react";
import {
  assemble,
  colors,
  type Item,
  type Model,
  type Source,
  type Layer,
} from "./model";
import { viewport, views, modes, type View, type Mode } from "./view";
import "./style.css";

const initial = () => new Set(["Physical", "Internals", "Centers"]);
const store = create<{
  model?: Model;
  busy: boolean;
  error: string;
  selected: string;
  hidden: Set<string>;
  watch: boolean;
}>(() => ({
  busy: false,
  error: "",
  selected: "",
  hidden: initial(),
  watch: true,
}));
const select = (selected: string) => store.setState({ selected });
function toggle(key: string) {
  const hidden = new Set(store.getState().hidden);
  if (hidden.has(key)) hidden.delete(key);
  else hidden.add(key);
  store.setState({ hidden });
}
let last = "";
async function load(choose = false) {
  const { model, busy } = store.getState();
  if (busy) return;
  store.setState({ busy: true });
  try {
    const source = await invoke<Source | null>("scenario", { choose });
    if (!source) return;
    last = JSON.stringify(source.versions);
    const next = await assemble(source, model);
    if (next.items.length) {
      await invoke("remember_scene").catch((e) =>
        next.warnings.push(`Could not save the last scenario: ${e}`),
      );
    }
    const same = model?.source.path === source.path;
    const { selected, hidden } = store.getState();
    store.setState({
      model: next,
      error: "",
      hidden: same ? hidden : initial(),
      selected:
        same && next.items.some((i) => i.id === selected) ? selected : "",
    });
  } catch (e) {
    store.setState({ error: String(e) });
    last = JSON.stringify(await invoke("versions"));
  } finally {
    store.setState({ busy: false });
  }
}
const icons = {
  Visual: Box,
  Physical: Hexagon,
  Internals: Boxes,
  Thrusters: Wind,
  Sensors: Radio,
  Centers: Crosshair,
};
function Branch({ layer, items }: { layer: Layer; items: Item[] }) {
  const { hidden, selected } = store();
  const [fold, setFold] = useState(false);
  const Icon = icons[layer],
    off = hidden.has(layer);
  return (
    <div className="branch">
      <div className="row">
        <button className="grow" onClick={() => setFold(!fold)}>
          {fold ? <ChevronRight /> : <ChevronDown />}
          <Icon color={colors[layer]} />
          {layer}
          <small>{items.length}</small>
        </button>
        <button title={`Toggle ${layer}`} onClick={() => toggle(layer)}>
          {off ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {!fold &&
        items.map((i) => (
          <div
            key={i.id}
            className={
              "row leaf " +
              (selected === i.id ? "active " : "") +
              (off || hidden.has(i.id) ? "muted" : "")
            }
          >
            <button
              title={i.name}
              className="grow"
              onClick={() => select(i.id)}
            >
              <i style={{ background: i.color }} />
              <span className="truncate">{i.name}</span>
            </button>
            <button
              title={`Toggle ${i.name}`}
              onClick={() => {
                if (off) {
                  toggle(layer);
                  if (hidden.has(i.id)) toggle(i.id);
                } else toggle(i.id);
              }}
            >
              {off || hidden.has(i.id) ? <EyeOff /> : <Eye />}
            </button>
          </div>
        ))}
    </div>
  );
}
function Values({ values }: { values: Record<string, string> }) {
  return (
    <dl>
      {Object.entries(values).map(([key, v]) => (
        <div key={key}>
          <dt>{key.replaceAll("_", " ")}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Vector({
  title,
  values,
  labels = "XYZ",
}: {
  title: string;
  values: number[];
  labels?: string;
}) {
  return (
    <section>
      <h3>{title}</h3>
      <div className="vector">
        {values.map((v, i) => (
          <div key={i}>
            <b>{labels[i]}</b>
            {Number(v.toFixed(5))}
          </div>
        ))}
      </div>
    </section>
  );
}
function Inspector({
  model,
  item,
  focus,
}: {
  model: Model;
  item?: Item;
  focus: () => void;
}) {
  if (!item) {
    const list = model.items;
    return (
      <>
        <section>
          <div className="title">
            <FileCode2 />
            {model.source.path.split("/").pop()}
          </div>
          <p className="path">{model.source.path}</p>
        </section>
        <section>
          <h3>Scenario</h3>
          <Values
            values={{
              Robots: String(new Set(list.map((i) => i.robot)).size),
              "OBJ files": String(model.cache.size),
              Thrusters: String(
                list.filter((i) => i.layer === "Thrusters").length,
              ),
              Sensors: String(list.filter((i) => i.layer === "Sensors").length),
            }}
          />
        </section>
        <section>
          <h3>Coordinates</h3>
          <Values
            values={{
              "X axis": "North",
              "Y axis": "East",
              "Z axis": "Down",
              Distance: "Meters",
              Rotation: "Radians",
            }}
          />
        </section>
        <section>
          <h3>Overlays</h3>
          <p>
            Amber arrows show each thruster’s local +X axis. Mint lines show
            camera frustums and DVL beams.
          </p>
          <p>Select a component to inspect its pose and properties.</p>
        </section>
      </>
    );
  }
  const { pose, layer, color } = item,
    rot = pose.rotation;
  const Icon = icons[layer];
  const pos = pose.position
    .clone()
    .applyQuaternion(pose.parent!.quaternion)
    .add(pose.parent!.position);
  return (
    <>
      <section>
        <div className="title">
          <Icon color={color} />
          {item.name}
        </div>
        <p>
          {item.robot} / {layer} / {item.kind}
        </p>
        <button className="outlined" onClick={focus}>
          <Focus />
          Frame selection
        </button>
      </section>
      <Vector title="Link position · m" values={pose.position.toArray()} />
      <Vector
        title="Roll / Pitch / Yaw · rad"
        labels="RPY"
        values={[rot.x, rot.y, rot.z]}
      />
      <Vector title="World NED · m" values={pos.toArray()} />
      {layer === "Thrusters" && (
        <Vector
          title="Axis in link frame"
          values={pose.position
            .clone()
            .set(1, 0, 0)
            .applyQuaternion(pose.quaternion)
            .toArray()}
        />
      )}
      <section>
        <h3>Properties</h3>
        <Values values={item.details} />
        {layer === "Centers" && (
          <p>Estimated from uniform primitive volumes.</p>
        )}
      </section>
    </>
  );
}
function App() {
  const { model, busy, error, selected, hidden, watch } = store();
  const stage = useRef<HTMLDivElement>(null),
    viewer = useRef<ReturnType<typeof viewport> | null>(null);
  const [mode, setMode] = useState<Mode>("Solid"),
    [grid, setGrid] = useState(true),
    [ortho, setOrtho] = useState(false);
  const [left, setLeft] = useState(true),
    [right, setRight] = useState(true),
    [glError, setGlError] = useState("");
  useEffect(() => {
    try {
      viewer.current = viewport(stage.current!, select);
    } catch (e) {
      setGlError(String(e));
    }
    void load();
    const timer = setInterval(async () => {
      const state = store.getState();
      if (
        !state.busy &&
        state.watch &&
        last &&
        JSON.stringify(await invoke("versions")) !== last
      )
        void load();
    }, 1000);
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") select("");
      if (e.key === "f")
        viewer.current?.frame(undefined, store.getState().selected);
      if (e.ctrlKey && ["o", "r"].includes(e.key)) {
        e.preventDefault();
        void load(e.key === "o");
      }
    };
    window.addEventListener("keydown", keys);
    return () => {
      viewer.current?.destroy();
      clearInterval(timer);
      window.removeEventListener("keydown", keys);
    };
  }, []);
  useEffect(() => {
    if (model) viewer.current?.update(model, hidden, selected, mode, grid);
  }, [model, hidden, selected, mode, grid]);
  const item = model?.items.find((i) => i.id === selected);
  const robots = Array.from(new Set(model?.items.map((i) => i.robot)));
  const warnings = [glError, error, ...(model?.warnings ?? [])].filter(Boolean);
  return (
    <main>
      <header className="flex items-center gap-2">
        <div className="brand">
          <Box />
          SCN <span>Viewer</span>
        </div>
        <button
          className="open"
          disabled={busy}
          onClick={() => load(true)}
          title="Open scenario (Ctrl+O)"
        >
          <FolderOpen />
          Open
        </button>
        <button title="Reload (Ctrl+R)" onClick={() => load()} disabled={busy}>
          <RefreshCw />
          Reload
        </button>
        <div className="grow" />
        <button
          className={watch ? "on" : ""}
          title="Watch SCN and OBJ files for edits"
          onClick={() => store.setState({ watch: !watch })}
        >
          <span className="switch" />
          Auto-reload
        </button>
        <button
          title="Scene panel"
          className={left ? "on" : ""}
          onClick={() => setLeft(!left)}
        >
          <PanelLeft />
        </button>
        <button
          title="Inspector panel"
          className={right ? "on" : ""}
          onClick={() => setRight(!right)}
        >
          <PanelRight />
        </button>
      </header>
      <div className="workspace">
        {left && (
          <aside>
            <h2>
              <Layers3 />
              Scene
            </h2>
            <div className="scroll">
              {robots.map((r) => (
                <div key={r}>
                  <button className="robot" onClick={() => select("")}>
                    <Boxes />
                    {r}
                  </button>
                  {(Object.keys(colors) as Layer[]).map((layer) => {
                    const items = model!.items.filter(
                      (i) => i.layer === layer && i.robot === r,
                    );
                    return items.length ? (
                      <Branch key={layer} items={items} layer={layer} />
                    ) : null;
                  })}
                </div>
              ))}
            </div>
          </aside>
        )}
        <div ref={stage} className="stage">
          <canvas width="180" height="180" className="compass" />
          <div className="toolbar">
            <div>
              {(Object.keys(views) as View[]).map((v) => (
                <button key={v} onClick={() => viewer.current?.frame(v)}>
                  {v}
                </button>
              ))}
            </div>
            <div>
              <button
                title={
                  ortho ? "Switch to perspective" : "Switch to orthographic"
                }
                className={ortho ? "on" : ""}
                onClick={() => setOrtho(viewer.current?.projection() ?? false)}
              >
                {ortho ? <Axis3d /> : <Rotate3d />}
              </button>
              <button
                title="Toggle grid"
                className={grid ? "on" : ""}
                onClick={() => setGrid(!grid)}
              >
                <Grid3X3 />
              </button>
              <button title="Fit scene" onClick={() => viewer.current?.frame()}>
                <Scan />
              </button>
            </div>
          </div>
          <div className="modes">
            {modes.map((m) => (
              <button
                key={m}
                className={m === mode ? "on" : ""}
                onClick={() => setMode(m)}
              >
                {m === mode && <Check />}
                {m}
              </button>
            ))}
          </div>
          {busy && (
            <div className="notice">
              <LoaderCircle className="animate-spin" />
              Loading scene…
            </div>
          )}
          {!busy && !model && !glError && (
            <button className="notice" onClick={() => load(true)}>
              <FolderOpen />
              Open a Stonefish scenario
            </button>
          )}
          {!!warnings.length && (
            <div className="warn">
              <TriangleAlert />
              {warnings.join(" · ")}
            </div>
          )}
        </div>
        {right && (
          <aside className="inspector">
            <h2>
              <Settings2 />
              Inspector
            </h2>
            <div className="scroll">
              {model && (
                <Inspector
                  model={model}
                  item={item}
                  focus={() => viewer.current?.frame(undefined, selected)}
                />
              )}
            </div>
          </aside>
        )}
      </div>
      <footer>
        <i style={{ background: warnings.length ? "#ffb35c" : "#53dbb8" }} />
        {busy
          ? "Loading"
          : error
            ? "Load failed"
            : (model?.source.path.split("/").pop() ?? "Ready")}
        <span>{ortho ? "Orthographic" : "Perspective"}</span>
        <span>NED · m</span>
        <div className="grow" />
        <Orbit />
        Drag to orbit <Mouse />
        Right-drag to pan · Scroll to zoom <kbd>F</kbd>Frame
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
