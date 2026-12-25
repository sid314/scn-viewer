import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Model } from "./model";

export const views = {
  Iso: [1.2, 0.84, 1.45],
  Front: [1, 0, 0],
  Side: [0, 0, 1],
  Top: [0, 1, 0.00001],
};
export type View = keyof typeof views;
export const modes = ["Solid", "Wireframe", "X-ray"] as const;
export type Mode = (typeof modes)[number];
export function viewport(el: HTMLDivElement, pick: (id: string) => void) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  el.prepend(canvas);
  const scene = new T.Scene();
  const key = new T.DirectionalLight(0xfff4e6, 2.1),
    rim = new T.DirectionalLight(0xb9dfff, 2.3);
  key.position.set(3, 5, 2);
  rim.position.set(-3, 2, -4);
  scene.add(new T.HemisphereLight(0xe1f2ff, 0x6c819b, 1.5), key, rim);
  const grid = new T.GridHelper(10, 100, 0x40546a, 0x293744);
  grid.material.transparent = true;
  grid.material.opacity = 0.54;
  grid.material.depthWrite = false;
  scene.add(grid);
  const perspective = new T.PerspectiveCamera(39, 1, 0.001, 1000);
  const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.001, 1000);
  let camera: T.PerspectiveCamera | T.OrthographicCamera = perspective;
  camera.position.set(...(views.Iso as [number, number, number]));
  const controls = new OrbitControls<
    T.PerspectiveCamera | T.OrthographicCamera
  >(camera, canvas);
  controls.zoomToCursor = true;
  controls.minDistance = 0.01;
  let model: Model | undefined;
  const compass = el.querySelector("canvas.compass") as HTMLCanvasElement;
  const pen = compass.getContext("2d")!;
  function draw() {
    renderer.render(scene, camera);
    pen.clearRect(0, 0, 180, 180);
    const inverse = camera.quaternion.clone().invert();
    const axes = [
      new T.Vector3(1, 0, 0),
      new T.Vector3(0, 0, 1),
      new T.Vector3(0, -1, 0),
    ];
    axes.forEach((v, i) => {
      v.applyQuaternion(inverse);
      const x = 90 + v.x * 58,
        y = 90 - v.y * 58;
      pen.strokeStyle = pen.fillStyle = ["#ff8c83", "#79e4ad", "#7eb3ff"][i];
      pen.lineWidth = 3;
      pen.beginPath();
      pen.moveTo(90, 90);
      pen.lineTo(x, y);
      pen.stroke();
      pen.beginPath();
      pen.arc(x, y, 14, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = "#101822";
      pen.font = "bold 19px sans-serif";
      pen.textAlign = "center";
      pen.fillText("XYZ"[i], x, y + 7);
    });
  }
  controls.addEventListener("change", draw);
  const half = Math.tan(T.MathUtils.degToRad(perspective.fov / 2));
  function resize() {
    const w = el.clientWidth,
      h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    perspective.aspect = w / h;
    perspective.updateProjectionMatrix();
    ortho.left = -w / h;
    ortho.right = w / h;
    ortho.updateProjectionMatrix();
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  resize();
  function frame(view?: View, id?: string) {
    const dir = view
      ? new T.Vector3(...views[view])
      : camera.position.clone().sub(controls.target);
    const box = new T.Box3();
    model?.root.updateMatrixWorld(true);
    for (const item of model?.items ?? [])
      if (id ? item.id === id : item.object.visible)
        box.expandByObject(item.object);
    if (box.isEmpty())
      box.setFromCenterAndSize(new T.Vector3(), new T.Vector3(0.6, 0.5, 0.6));
    const radius = Math.max(
      0.075,
      box.getBoundingSphere(new T.Sphere()).radius,
    );
    const extent = (radius * 1.19) / Math.min(1, perspective.aspect);
    box.getCenter(controls.target);
    camera.position
      .copy(controls.target)
      .addScaledVector(dir.normalize(), extent / half);
    ortho.zoom = 1 / extent;
    ortho.updateProjectionMatrix();
    controls.update();
    draw();
  }
  function projection() {
    const old = camera;
    camera = old === perspective ? ortho : perspective;
    const v = old.position.clone().sub(controls.target);
    if (camera === ortho) ortho.zoom = 1 / (v.length() * half);
    else v.setLength(1 / (ortho.zoom * half));
    camera.position.copy(controls.target).add(v);
    camera.updateProjectionMatrix();
    controls.object = camera;
    controls.update();
    draw();
    return camera === ortho;
  }
  let startX = 0,
    startY = 0;
  canvas.onpointerdown = (e) => {
    startX = e.clientX;
    startY = e.clientY;
  };
  canvas.onpointerup = (e) => {
    if (
      !model ||
      e.button !== 0 ||
      Math.hypot(e.clientX - startX, e.clientY - startY) > 4
    )
      return;
    const r = canvas.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.params.Line.threshold = 0.004;
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        1 - ((e.clientY - r.top) / r.height) * 2,
      ),
      camera,
    );
    const hits = ray.intersectObjects(
      model.items.filter((i) => i.object.visible).map((i) => i.object),
    );
    let obj: T.Object3D | null = (
      hits.find((h) => h.object.renderOrder === 4) ?? hits[0]
    )?.object;
    while (obj && !obj.userData.id) obj = obj.parent;
    pick(obj?.userData.id ?? "");
  };
  const axes = new T.AxesHelper(0.08);
  axes.setColors(0xff7364, 0x63e998, 0x599aff);
  Object.assign(axes.material, { depthTest: false, transparent: true });
  axes.renderOrder = 6;
  scene.add(axes);
  function dispose(old: Model, next?: Model) {
    const kept = new Set(next?.cache.values());
    old.root.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line) {
        if (!kept.has(o.geometry)) o.geometry.dispose();
        o.material.dispose();
      }
    });
    scene.remove(old.root);
  }
  return {
    frame,
    projection,
    draw,
    update(
      next: Model,
      hidden: Set<string>,
      selected: string,
      mode: Mode,
      showGrid: boolean,
    ) {
      const reset = model?.source.path !== next.source.path;
      if (model !== next) {
        if (model) dispose(model, next);
        model = next;
        scene.add(model.root);
        const bounds = new T.Box3().setFromObject(model.root);
        if (!bounds.isEmpty()) {
          bounds.getCenter(grid.position);
          grid.position.y = bounds.min.y - 0.04;
        }
      }
      grid.visible = showGrid;
      axes.visible = false;
      for (const item of model.items) {
        const active = item.id === selected;
        item.object.visible = !hidden.has(item.id) && !hidden.has(item.layer);
        if (active && item.object.visible) {
          axes.visible = true;
          item.object.getWorldPosition(axes.position);
          item.object.getWorldQuaternion(axes.quaternion);
        }
        item.object.traverse((o) => {
          if (!(o instanceof T.Mesh)) return;
          const m = o.material;
          if (m instanceof T.MeshStandardMaterial) {
            m.wireframe = mode === "Wireframe";
            m.opacity =
              mode === "X-ray"
                ? Math.min(m.userData.opacity, 0.2)
                : m.userData.opacity;
            m.transparent = m.opacity < 1;
            m.depthWrite = !m.transparent;
            m.color.set(active ? "#52ddcf" : m.userData.color);
          } else if (o.renderOrder === 4) {
            o.scale.setScalar(active ? 1.6 : 1);
            m.color.set(active ? "white" : item.color);
          }
        });
      }
      if (reset) frame("Iso");
      draw();
    },
    destroy() {
      observer.disconnect();
      controls.dispose();
      if (model) dispose(model);
      grid.dispose();
      axes.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
