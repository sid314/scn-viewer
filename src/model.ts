import * as T from "three";
import { invoke } from "@tauri-apps/api/core";

export type Source = {
  path: string;
  xml: string;
  versions: Record<string, string>;
};
export const colors = {
  Visual: "#a8bccd",
  Physical: "#bc93ff",
  Internals: "#4cbeff",
  Thrusters: "#ffb35c",
  Sensors: "#48e2c2",
  Centers: "#f68fa4",
};
export type Layer = keyof typeof colors;
export type Item = {
  id: string;
  robot: string;
  name: string;
  kind: string;
  layer: Layer;
  object: T.Group;
  pose: T.Group;
  details: Record<string, string>;
  color: string;
};
type Cache = Map<string, T.BufferGeometry>;
export type Model = {
  root: T.Group;
  items: Item[];
  warnings: string[];
  cache: Cache;
  source: Source;
};
const child = (e: Element, key: string) =>
  Array.from(e.children).find((c) => c.tagName === key);
const attr = (e: Element | undefined, key: string, fallback = "") =>
  e?.getAttribute(key) ?? fallback;
function numbers(text: string, count: number) {
  const a = text.trim().split(/\s+/).map(Number);
  if (a.length !== count || !a.every(Number.isFinite))
    throw Error(`Invalid numeric value: ${text}`);
  return a;
}
function pose(e?: Element) {
  const g = new T.Group();
  g.position.fromArray(numbers(attr(e, "xyz", "0 0 0"), 3));
  const [r, p, y] = numbers(attr(e, "rpy", "0 0 0"), 3);
  g.rotation.set(r, p, y, "ZYX");
  return g;
}
function primitive(e: Element) {
  const d = child(e, "dimensions"),
    r = +attr(d, "radius"),
    h = +attr(d, "height");
  switch (attr(e, "type")) {
    case "box": {
      const [x, y, z] = numbers(attr(d, "xyz"), 3);
      return { geo: new T.BoxGeometry(x, y, z), volume: x * y * z };
    }
    case "sphere":
      return {
        geo: new T.SphereGeometry(r, 32, 20),
        volume: (4 * Math.PI * r ** 3) / 3,
      };
    case "cylinder":
      return {
        geo: new T.CylinderGeometry(r, r, h, 48).rotateX(Math.PI / 2),
        volume: Math.PI * r * r * h,
      };
  }
}
async function geometry(name: string) {
  const bytes = await invoke<ArrayBuffer>("mesh", { name });
  const normals = new Uint32Array(bytes, 0, 1)[0];
  const size = (bytes.byteLength - 4) / (normals ? 8 : 4);
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    "position",
    new T.BufferAttribute(new Float32Array(bytes, 4, size), 3),
  );
  if (normals)
    geo.setAttribute(
      "normal",
      new T.BufferAttribute(new Float32Array(bytes, 4 + size * 4, size), 3),
    );
  else geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}
function surface(geo: T.BufferGeometry, color: string, opacity = 1) {
  const mat = new T.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0.18,
    side: T.DoubleSide,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity === 1,
  });
  mat.userData = { color, opacity };
  return new T.Mesh(geo, mat);
}
function lines(group: T.Group, color: string, points: number[], alpha = 0.8) {
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  group.add(
    new T.LineSegments(
      geo,
      new T.LineBasicMaterial({
        color,
        transparent: true,
        opacity: alpha,
        depthWrite: false,
      }),
    ),
  );
}
function marker(group: T.Group, color: string, r = 0.009) {
  const dot = new T.Mesh(
    new T.SphereGeometry(r, 16, 12),
    new T.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
  );
  dot.renderOrder = 4;
  group.add(dot);
}
function sensor(g: T.Group, e: Element, color: string) {
  marker(g, color);
  const s = child(e, "specs"),
    type = attr(e, "type");
  const points: number[] = [];
  if (type === "camera") {
    const z = 0.17,
      x = z * Math.tan((+attr(s, "horizontal_fov", "70") * Math.PI) / 360),
      y = x * (+attr(s, "resolution_y", "3") / +attr(s, "resolution_x", "4"));
    const corners = [
      [x, y, z],
      [x, -y, z],
      [-x, -y, z],
      [-x, y, z],
    ];
    corners.forEach((p, i) =>
      points.push(0, 0, 0, ...p, ...p, ...corners[(i + 1) % 4]),
    );
  } else if (type === "dvl") {
    const z = attr(s, "beam_positive_z") === "true" ? 0.22 : -0.22;
    const a = 0.22 * Math.tan((+attr(s, "beam_angle", "30") * Math.PI) / 180);
    for (const [x, y] of [
      [a, 0],
      [-a, 0],
      [0, a],
      [0, -a],
    ])
      points.push(0, 0, 0, x, y, z);
  } else
    points.push(
      0,
      0,
      0,
      0.035,
      0,
      0,
      0,
      0,
      0,
      0,
      0.035,
      0,
      0,
      0,
      0,
      0,
      0,
      0.035,
    );
  lines(g, color, points);
}
export async function assemble(
  source: Source,
  previous?: Model,
): Promise<Model> {
  const doc = new DOMParser().parseFromString(source.xml, "application/xml");
  const root = new T.Group(),
    items: Item[] = [],
    warnings: string[] = [],
    cache: Cache = new Map();
  // Rotate NED into Three's Y-up display frame. All object transforms stay in NED.
  root.rotation.x = Math.PI / 2;
  const looks = new Map(
    Array.from(doc.querySelectorAll("looks > look"), (l) => {
      const [r, g, b] = numbers(attr(l, "rgb", "0.45 0.53 0.63"), 3);
      return [
        attr(l, "name"),
        "#" + new T.Color(r, g, b).getHexString(),
      ] as const;
    }),
  );
  const density = new Map(
    Array.from(doc.querySelectorAll("materials > material"), (m) => [
      attr(m, "name"),
      +attr(m, "density"),
    ]),
  );
  const pending = new Map<string, Promise<T.BufferGeometry | undefined>>();
  const jobs: Promise<void>[] = [];
  function addMesh(
    item: Item,
    parent: T.Group,
    mesh: Element,
    color: string,
    opacity: number,
  ) {
    const name = attr(mesh, "filename"),
      key = JSON.stringify([source.path, name, source.versions[name]]);
    item.details.mesh = name;
    const scale = numbers(attr(mesh, "scale", "1"), 1)[0];
    item.details.scale = String(scale);
    if (!pending.has(key))
      pending.set(
        key,
        Promise.resolve(previous?.cache.get(key) ?? geometry(name)).catch(
          (err) => {
            warnings.push(`${name}: ${err}`);
            return undefined;
          },
        ),
      );
    jobs.push(
      pending.get(key)!.then((geo) => {
        if (!geo) return;
        cache.set(key, geo);
        const obj = surface(geo, color, opacity);
        obj.scale.setScalar(scale);
        parent.add(obj);
        item.details.triangles = (
          geo.attributes.position.count / 3
        ).toLocaleString();
      }),
    );
  }
  if (doc.querySelector("include, joint, static, dynamic"))
    warnings.push(
      "Includes, joints and standalone scene objects are not rendered.",
    );
  for (const robot of doc.querySelectorAll("robot")) {
    const base = child(robot, "base_link"),
      name = attr(robot, "name", "Robot");
    if (!base) {
      warnings.push(`${name}: no base link`);
      continue;
    }
    const world = pose(child(robot, "world_transform"));
    root.add(world);
    function entry(
      e: Element,
      layer: Layer,
      transform: T.Group,
      color: string = colors[layer],
      title = attr(e, "name"),
    ) {
      const id = `${name}/${layer}/${title}`;
      const details: Record<string, string> = {};
      for (const node of e.children)
        if (
          [
            "dimensions",
            "specs",
            "material",
            "propeller",
            "link",
            "look",
          ].includes(node.tagName)
        )
          for (const a of node.attributes)
            details[a.name === "name" ? node.tagName : a.name] = a.value;
      for (const key of ["rate", "buoyant", "physics"])
        if (e.hasAttribute(key)) details[key] = attr(e, key);
      const object = new T.Group();
      transform.add(object);
      world.add(transform);
      const item = {
        id,
        robot: name,
        name: title,
        kind: attr(e, "type"),
        layer,
        object,
        pose: transform,
        details,
        color,
      };
      items.push(item);
      object.userData.id = id;
      return item;
    }
    const mass = new T.Vector3(),
      buoy = new T.Vector3();
    let total = 0,
      volume = 0,
      massKnown = true,
      buoyKnown = true;
    const parts =
      attr(base, "type") === "compound"
        ? Array.from(base.children).filter((p) => p.tagName.endsWith("_part"))
        : [base];
    for (const part of parts) {
      const internal = part.tagName === "internal_part",
        origin = child(part, "compound_transform");
      const shade =
        looks.get(attr(child(part, "look"), "name")) ?? colors.Visual;
      const prim = primitive(part);
      const physical = child(part, "physical"),
        visual = child(part, "visual");
      const displaced = attr(part, "buoyant", "true") !== "false";
      if (prim) {
        const color = internal
          ? /ballast/i.test(attr(part, "name"))
            ? "#ff8681"
            : colors.Internals
          : shade;
        const item = entry(
          part,
          internal ? "Internals" : "Visual",
          pose(origin),
          color,
        );
        const offset = pose(child(part, "origin"));
        item.object.add(offset);
        offset.add(surface(prim.geo, color, internal ? 0.35 : 1));
        if (internal)
          offset.add(
            new T.LineSegments(
              new T.EdgesGeometry(prim.geo),
              new T.LineBasicMaterial({ color }),
            ),
          );
        const center = offset.position
          .clone()
          .applyQuaternion(item.pose.quaternion)
          .add(item.pose.position);
        const weight =
          prim.volume *
          (density.get(attr(child(part, "material"), "name")) ?? NaN);
        if (
          !Number.isFinite(weight) ||
          child(part, "mass") ||
          child(part, "cg") ||
          child(part, "thickness")
        )
          massKnown = false;
        mass.addScaledVector(center, weight);
        total += weight;
        if (displaced) {
          buoy.addScaledVector(center, prim.volume);
          volume += prim.volume;
        }
      } else {
        massKnown = false;
        if (displaced) buoyKnown = false;
        const reps: [Layer, Element | undefined][] = internal
          ? [["Internals", physical ?? visual ?? part]]
          : [
              ["Visual", visual ?? physical ?? part],
              ["Physical", physical],
            ];
        for (const [layer, rep] of reps) {
          if (!rep) continue;
          const mesh = child(rep, "mesh");
          if (!mesh) {
            warnings.push(`Unsupported geometry: ${attr(part, "name")}`);
            continue;
          }
          const color = layer === "Visual" ? shade : colors[layer];
          const item = entry(part, layer, pose(origin), color);
          const offset = pose(child(rep, "origin"));
          item.object.add(offset);
          addMesh(item, offset, mesh, color, layer === "Visual" ? 1 : 0.36);
        }
      }
    }
    function center(label: string, v: T.Vector3, n: number, color: string) {
      const t = new T.Group();
      t.position.copy(v).divideScalar(n);
      const item = entry(robot, "Centers", t, color, label);
      item.kind = "Estimated";
      marker(item.object, color, 0.014);
    }
    if (massKnown && total > 0)
      center("Center of mass", mass, total, colors.Centers);
    if (buoyKnown && volume > 0)
      center("Center of buoyancy", buoy, volume, "#79bfff");
    for (const e of robot.children) {
      if (!["sensor", "actuator"].includes(e.tagName)) continue;
      const link = attr(child(e, "link"), "name");
      if (link && link !== attr(base, "name")) {
        warnings.push(`${attr(e, "name")}: unsupported link ${link}`);
        continue;
      }
      const t = pose(child(e, "origin"));
      if (e.tagName === "sensor") {
        const item = entry(e, "Sensors", t);
        sensor(item.object, e, item.color);
      } else if (attr(e, "type") === "thruster") {
        const item = entry(e, "Thrusters", t),
          prop = child(e, "propeller");
        const mesh = prop && child(prop, "mesh");
        if (mesh) addMesh(item, item.object, mesh, "#4d596a", 1);
        const arrow = new T.ArrowHelper(
          new T.Vector3(1, 0, 0),
          new T.Vector3(),
          0.14,
          item.color,
          0.032,
          0.017,
        );
        // ArrowHelper shares its geometry globally; clone before disposing scene resources.
        arrow.line.geometry = arrow.line.geometry.clone();
        arrow.cone.geometry = arrow.cone.geometry.clone();
        item.object.add(arrow);
        marker(item.object, item.color, 0.006);
      } else warnings.push(`Unsupported actuator: ${attr(e, "name")}`);
    }
  }
  await Promise.all(jobs);
  if (!items.length) warnings.push("No supported robot parts found.");
  return { root, items, cache, warnings, source };
}
