use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc::Response, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Files {
    scene: Option<PathBuf>,
    meshes: BTreeMap<String, PathBuf>,
}
type Session = Mutex<Files>;
type Versions = BTreeMap<String, String>;

fn stamp(path: &Path) -> String {
    fs::metadata(path)
        .and_then(|m| Ok(format!("{:?}-{}", m.modified()?, m.len())))
        .unwrap_or_default()
}

impl Files {
    fn versions(&self) -> Versions {
        let mut v: Versions = self
            .meshes
            .iter()
            .map(|(k, p)| (k.clone(), stamp(p)))
            .collect();
        if let Some(p) = &self.scene {
            v.insert(String::new(), stamp(p));
        }
        v
    }
    fn load(&mut self) -> Result<Option<Scenario>, String> {
        let Some(path) = &self.scene else {
            return Ok(None);
        };
        let xml = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let doc = roxmltree::Document::parse(&xml).map_err(|e| e.to_string())?;
        if !doc.root_element().has_tag_name("scenario") {
            return Err("Expected a Stonefish <scenario>".into());
        }
        self.meshes = doc
            .descendants()
            .filter(|n| n.has_tag_name("mesh"))
            .filter_map(|n| n.attribute("filename"))
            .filter(|s| s.to_lowercase().ends_with(".obj"))
            .map(|s| (s.to_owned(), path.parent().unwrap().join(s)))
            .collect();
        Ok(Some(Scenario {
            xml,
            path: path.display().to_string(),
            versions: self.versions(),
        }))
    }
}
#[derive(Serialize)]
struct Scenario {
    xml: String,
    path: String,
    versions: Versions,
}

#[tauri::command]
async fn scenario(
    app: tauri::AppHandle,
    session: State<'_, Session>,
    choose: bool,
) -> Result<Option<Scenario>, String> {
    if choose {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("Stonefish scenario", &["scn", "xml"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        *session.lock().unwrap() = Files {
            scene: Some(path),
            ..Default::default()
        };
    }
    session.lock().unwrap().load()
}
#[tauri::command]
fn versions(session: State<Session>) -> Versions {
    session.lock().unwrap().versions()
}

// Expand separate OBJ vertex/normal indices into a single flat GPU buffer.
fn decode(path: &Path) -> Result<Vec<u8>, String> {
    let (models, _) = tobj::load_obj_buf(
        &mut std::io::BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?),
        &tobj::LoadOptions {
            triangulate: true,
            ignore_points: true,
            ignore_lines: true,
            ..Default::default()
        },
        |_| Ok(Default::default()),
    )
    .map_err(|e| e.to_string())?;
    let count: usize = models.iter().map(|m| m.mesh.indices.len()).sum();
    if count == 0 {
        return Err("No triangles".into());
    }
    let normals = models
        .iter()
        .all(|m| m.mesh.normal_indices.len() == m.mesh.indices.len());
    let mut out = Vec::with_capacity(4 + count * if normals { 24 } else { 12 });
    out.extend((normals as u32).to_le_bytes());
    for normal in [false, true] {
        if normal && !normals {
            break;
        }
        for model in &models {
            let m = &model.mesh;
            let (idx, values) = if normal {
                (&m.normal_indices, &m.normals)
            } else {
                (&m.indices, &m.positions)
            };
            for &i in idx {
                let start = i as usize * 3;
                let triple = values.get(start..start + 3).ok_or("Invalid OBJ index")?;
                if !triple.iter().all(|v| v.is_finite()) {
                    return Err("Non-finite OBJ value".into());
                }
                out.extend_from_slice(bytemuck::cast_slice(triple));
            }
        }
    }
    Ok(out)
}
#[tauri::command]
async fn mesh(session: State<'_, Session>, name: String) -> Result<Response, String> {
    let path = session
        .lock()
        .unwrap()
        .meshes
        .get(&name)
        .cloned()
        .ok_or("Expected a referenced OBJ")?;
    tauri::async_runtime::spawn_blocking(move || decode(&path))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let scene = std::env::args_os()
                .nth(1)
                .map(|p| std::env::current_dir().unwrap().join(p))
                .or_else(|| {
                    std::env::var_os("HOME")
                        .map(|p| PathBuf::from(p).join("Projects/rovc/rovc.scn"))
                        .filter(|p| p.is_file())
                });
            app.manage(Session::new(Files {
                scene,
                ..Default::default()
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![scenario, versions, mesh])
        .run(tauri::generate_context!())
        .expect("Unable to start SCN Viewer");
}

#[test]
fn rovc_geometry() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../rovc/rovc.scn");
    if !path.exists() {
        return;
    }
    let mut files = Files {
        scene: Some(path),
        ..Default::default()
    };
    assert_eq!(files.load().unwrap().unwrap().versions.len(), 4);
    for (name, path) in files.meshes {
        let data = decode(&path).unwrap();
        let faces = (data.len() - 4) / if data[0] == 1 { 72 } else { 36 };
        println!("{name}: {faces} triangles");
        if name.ends_with("_vis.obj") {
            assert_eq!(faces, 565282)
        }
        assert!(faces > 0);
    }
}
