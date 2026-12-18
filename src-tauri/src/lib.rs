/*
 * NEBULA STATION — Desktop Shell (Tauri 2)
 * Copyright (c) 2026 NEBULA STATION
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use tauri::{Manager, State};

/// In-memory handle to the embedded Node.js sidecar process.
struct SidecarState {
    handle: Mutex<Option<std::process::Child>>,
    sidecar_path: PathBuf,
}

/// Resolve the sidecar path: in development it's at the project root,
/// in production it's in the Tauri resource directory.
fn resolve_sidecar_path(app: &tauri::AppHandle) -> PathBuf {
    // Try resource directory first (production)
    if let Ok(resource_dir) = app.path().resource_dir() {
        let prod_path = resource_dir.join("sidecar").join("index.js");
        if prod_path.exists() {
            return prod_path;
        }
    }
    // Fallback: development mode - relative to project root
    // The working directory during dev is typically src-tauri/
    let dev_path = PathBuf::from("../../sidecar/index.js");
    if dev_path.exists() {
        return dev_path;
    }
    // Last resort: current directory
    PathBuf::from("sidecar/index.js")
}

/// Start the embedded Node sidecar (`node sidecar/index.js`).
#[tauri::command]
fn start_sidecar(state: State<'_, SidecarState>) -> Result<String, String> {
    let mut guard = state.handle.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok("sidecar already running".to_string());
    }
    let child = Command::new("node")
        .arg(&state.sidecar_path)
        .spawn()
        .map_err(|e| format!("failed to start sidecar: {}", e))?;
    *guard = Some(child);
    Ok("sidecar started".to_string())
}

/// Stop the embedded Node sidecar process.
#[tauri::command]
fn stop_sidecar(state: State<'_, SidecarState>) -> Result<String, String> {
    let mut guard = state.handle.lock().map_err(|e| e.to_string())?;
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
        Ok("sidecar stopped".to_string())
    } else {
        Ok("sidecar not running".to_string())
    }
}

/// Check sidecar health by opening a TCP connection to the sidecar HTTP port (:8787).
#[tauri::command]
async fn sidecar_health() -> Result<String, String> {
    match std::net::TcpStream::connect("127.0.0.1:8787") {
        Ok(_) => Ok("healthy".to_string()),
        Err(e) => Err(format!("sidecar unreachable: {}", e)),
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_keychain::init())
        .plugin(tauri_plugin_updater::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let sidecar_path = resolve_sidecar_path(app.handle());
            eprintln!("[NEBULA STATION] sidecar path resolved to: {}", sidecar_path.display());

            app.manage(SidecarState {
                handle: Mutex::new(None),
                sidecar_path,
            });

            let app_handle = app.handle().clone();
            let state = app_handle.state::<SidecarState>();

            // Spawn the embedded Node sidecar during setup.
            {
                let mut guard = state.handle.lock().expect("sidecar state lock poisoned");
                if guard.is_none() {
                    match Command::new("node").arg(&state.sidecar_path).spawn() {
                        Ok(child) => {
                            *guard = Some(child);
                            eprintln!("[NEBULA STATION] embedded sidecar spawned");
                        }
                        Err(e) => eprintln!("[NEBULA STATION] failed to spawn sidecar: {}", e),
                    }
                }
            }

            // Graceful shutdown: stop the sidecar when the last window closes.
            let ah = app_handle.clone();
            app_handle.on_window_event(move |_window, event| {
                if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                    if let Ok(st) = ah.try_state::<SidecarState>() {
                        if let Ok(mut g) = st.handle.lock() {
                            if let Some(mut child) = g.take() {
                                let _ = child.kill();
                                let _ = child.wait();
                            }
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_sidecar,
            stop_sidecar,
            sidecar_health
        ])
        .run(tauri::generate_context!());
}
