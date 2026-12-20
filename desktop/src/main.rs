#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State, ipc::Channel};

#[derive(Default)]
struct Session {
    input: Mutex<Option<ChildStdin>>,
    workspace: Mutex<Option<PathBuf>>,
}

fn fail(e: impl ToString) -> String {
    e.to_string()
}

#[tauri::command]
async fn workspace(app: AppHandle, local: bool) -> Result<(), String> {
    let dir = if local {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("Select a trusted MapLibre Benchmarks checkout")
            .pick_folder()
            .await
        else {
            return Ok(());
        };
        let path = folder.path();
        if !path.join("src/cli.ts").is_file() || !path.join("harnesses").is_dir() {
            return Err("Choose the root of a MapLibre Benchmarks checkout".into());
        }
        Some(path.to_owned())
    } else {
        None
    };
    *app.state::<Session>().workspace.lock().map_err(fail)? = dir;
    Ok(())
}

#[tauri::command]
async fn save_report(html: bool, content: String) -> Result<(), String> {
    let ext = if html { "html" } else { "json" };
    if let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("report.{ext}"))
        .add_filter("Benchmark report", &[ext])
        .save_file()
        .await
    {
        file.write(content.as_bytes()).await.map_err(fail)?;
    }
    Ok(())
}

#[tauri::command]
fn cancel(session: State<'_, Session>) {
    if let Ok(mut guard) = session.input.lock()
        && let Some(input) = guard.as_mut()
    {
        let _ = writeln!(input, "stop");
    }
}

#[tauri::command]
async fn dispatch(
    app: AppHandle,
    request: serde_json::Value,
    progress: Channel<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let session = app.state::<Session>();
        let mut guard = session.input.lock().map_err(fail)?;
        if guard.is_some() {
            return Err("A desktop operation is already running".to_owned());
        }
        let mut runtime = std::env::current_exe()
            .map_err(fail)?
            .with_file_name("runtime");
        if !runtime.join("sidecar.mjs").exists() {
            runtime = app.path().resource_dir().map_err(fail)?.join("runtime");
        }
        let cache = app.path().app_local_data_dir().map_err(fail)?;
        fs::create_dir_all(&cache).map_err(fail)?;
        let workspace = session.workspace.lock().map_err(fail)?.clone();
        let mut cmd = Command::new(runtime.join(if cfg!(windows) { "node.exe" } else { "node" }));
        cmd.arg(runtime.join("sidecar.mjs"))
            .env("BENCH_HOME", cache)
            .env("BENCH_LOCAL", if workspace.is_some() { "1" } else { "0" })
            .current_dir(workspace.as_ref().unwrap_or(&runtime))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd.spawn().map_err(fail)?;
        let mut input = child.stdin.take().unwrap();
        writeln!(input, "{request}").map_err(fail)?;
        *guard = Some(input);
        drop(guard);
        let mut answer = None;
        for line in BufReader::new(child.stdout.take().unwrap()).lines() {
            let Ok(line) = line else { break };
            if let Some(data) = line.strip_prefix("event ") {
                let _ = progress.send(data.to_owned());
            } else if let Some(data) = line.strip_prefix("result ") {
                answer = Some(Ok(data.to_owned()));
            } else if let Some(error) = line.strip_prefix("error ") {
                answer = Some(Err(error.to_owned()));
            }
        }
        let status = child.wait();
        session.input.lock().map_err(fail)?.take();
        answer.unwrap_or_else(|| Err(format!("Controller stopped unexpectedly ({status:?})")))
    })
    .await
    .map_err(fail)?
}

#[tauri::command]
fn smoke_ready(app: AppHandle, count: usize) {
    if std::env::args().any(|a| a == "--smoke-test") {
        app.exit(if count > 0 { 0 } else { 1 });
    }
}

fn main() {
    tauri::Builder::default()
        .manage(Session::default())
        .invoke_handler(tauri::generate_handler![
            dispatch,
            cancel,
            workspace,
            save_report,
            smoke_ready
        ])
        .on_window_event(|window, event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                cancel(window.state::<Session>());
            }
        })
        .run(tauri::generate_context!())
        .expect("Cannot start MapLibre Benchmarks");
}
