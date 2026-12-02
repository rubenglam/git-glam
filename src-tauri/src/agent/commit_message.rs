use super::runner;
use crate::history::git;
use runner::Run;
use std::{
    path::Path,
    process::Command,
    sync::{Arc, atomic::Ordering},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
#[derive(Default)]
pub struct MessageRuns(runner::Runs);
const SYSTEM: &str = "Eres un generador de mensajes de commit. Recibes un diff de git por la entrada estándar. Responde SOLO con el mensaje de commit en formato Conventional Commits (tipo(ámbito opcional): resumen en imperativo, máximo 72 caracteres), opcionalmente seguido de una línea en blanco y un cuerpo breve. Sin comillas, sin bloques de código, sin explicaciones. Escribe el mensaje en inglés.";
fn changes(dir: &Path, limit: usize) -> Result<String, String> {
    let run = |args: &[&str]| git(dir, args, Duration::from_secs(60), 16 * 1024 * 1024);
    let staged = !run(&["diff", "--cached", "--name-only", "-z"])?.is_empty();
    let mut args = vec!["-c", "core.quotepath=false", "diff"];
    args.push(if staged { "--cached" } else { "HEAD" });
    args.extend([
        "--no-ext-diff",
        "--no-textconv",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--stat",
        "--patch",
    ]);
    let diff = run(&args).unwrap_or_default();
    let untracked = if staged {
        String::new()
    } else {
        run(&["ls-files", "--others", "--exclude-standard"])?
            .lines()
            .map(|s| format!("Nuevo archivo: {s}"))
            .collect::<Vec<_>>()
            .join("\n")
    };
    let text = [diff, untracked]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if text.trim().is_empty() {
        return Err("No hay cambios para describir".into());
    }
    let mut result: String = text.chars().take(limit).collect();
    if text.chars().count() > limit {
        result.push_str("\n[…recortado]");
    }
    Ok(result)
}
fn generate(
    dir: &str,
    model: &str,
    limit: usize,
    run: Arc<Run>,
    program: &Path,
) -> Result<String, String> {
    let input = changes(Path::new(dir), limit)?;
    if run.cancelled.load(Ordering::SeqCst) {
        return Err("Generación cancelada".into());
    }
    let mut command = Command::new(program);
    command.args([
        "-p",
        "--model",
        model,
        "--tools",
        "",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--strict-mcp-config",
        "--mcp-config",
        "{\"mcpServers\":{}}",
        "--effort",
        "low",
        "--system-prompt",
        SYSTEM,
    ]);
    runner::configure(&mut command, dir);
    let (stdout, stderr) = runner::spawn(&mut command, &run, input)?;
    let out = runner::read_bounded(stdout);
    let err = runner::read_bounded(stderr);
    let start = Instant::now();
    let status = loop {
        let mut guard = run.child.lock().map_err(|e| e.to_string())?;
        let child = guard.as_mut().ok_or("Proceso no disponible")?;
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if run.cancelled.load(Ordering::SeqCst) || start.elapsed() > Duration::from_secs(60) {
            let _ = runner::terminate(child);
            let _ = child.wait();
            drop(guard);
            let _ = out.join();
            let _ = err.join();
            return Err(if run.cancelled.load(Ordering::SeqCst) {
                "Generación cancelada"
            } else {
                "La generación ha tardado demasiado"
            }
            .into());
        }
        drop(guard);
        thread::sleep(Duration::from_millis(50));
    };
    let text = out.join().unwrap_or_default();
    let error = err.join().unwrap_or_default();
    if run.cancelled.load(Ordering::SeqCst) {
        return Err("Generación cancelada".into());
    }
    if !status.success() {
        return Err(if error.trim().is_empty() {
            format!("claude terminó con {status}")
        } else {
            error.trim().into()
        });
    }
    let text = text.trim();
    let text = if let Some(after) = text.strip_prefix("```") {
        after
            .split_once('\n')
            .map(|(_, v)| v)
            .unwrap_or(after)
            .trim_end_matches("```")
            .trim()
    } else {
        text
    };
    if text.is_empty() {
        Err("La IA no devolvió ningún mensaje".into())
    } else {
        Ok(text.into())
    }
}
#[tauri::command]
pub async fn generate_message(app: AppHandle, dir: String, id: String) -> Result<String, String> {
    if !runner::valid_id(&id, 6) {
        return Err("Identificador no válido".into());
    }
    let model = crate::settings::commit_model(&app)?;
    let limit = crate::settings::commit_diff_limit(&app)?;
    let run = Arc::new(Run::default());
    app.state::<MessageRuns>().0.insert(&id, run.clone())?;
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = generate(&dir, &model, limit, run, Path::new("claude"));
        app_clone.state::<MessageRuns>().0.remove(&id);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn cancel_message(runs: State<'_, MessageRuns>, id: String) -> Result<(), String> {
    runs.0.cancel(&id)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn collects_untracked_changes_and_rejects_empty() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        assert!(
            Command::new("git")
                .args(["init", "-q"])
                .current_dir(d)
                .status()
                .unwrap()
                .success()
        );
        assert!(changes(d, 12000).is_err());
        fs::write(d.join("new.txt"), "hello").unwrap();
        assert!(
            changes(d, 12000)
                .unwrap()
                .contains("Nuevo archivo: new.txt")
        );
        assert!(changes(d, 5).unwrap().ends_with("[…recortado]"));
    }
}
#[cfg(test)]
mod process_tests {
    use super::*;
    use std::fs;
    #[test]
    fn executes_mock_generator_and_returns_message() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        assert!(
            Command::new("git")
                .args(["init", "-q"])
                .current_dir(&repo)
                .status()
                .unwrap()
                .success()
        );
        fs::write(repo.join("new.txt"), "hello").unwrap();
        let source = temp.path().join("mock.rs");
        let binary = temp
            .path()
            .join(if cfg!(windows) { "mock.exe" } else { "mock" });
        fs::write(&source,r#"use std::io::Read; fn main() { let mut s=String::new(); std::io::stdin().read_to_string(&mut s).unwrap(); assert!(s.contains("Nuevo archivo: new.txt")); print!("```text\nfeat: add sample\n```"); }"#).unwrap();
        assert!(
            Command::new("rustc")
                .arg(&source)
                .arg("-o")
                .arg(&binary)
                .status()
                .unwrap()
                .success()
        );
        let run = Arc::new(Run::default());
        let message = generate(repo.to_str().unwrap(), "test-model", 4000, run, &binary).unwrap();
        assert_eq!(message, "feat: add sample");
    }
}
