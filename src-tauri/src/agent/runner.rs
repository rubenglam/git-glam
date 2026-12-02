use std::{
    collections::HashMap,
    io::{Read, Write},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
};

#[derive(Default)]
pub struct Run {
    pub child: Mutex<Option<Child>>,
    pub cancelled: AtomicBool,
    pub active: AtomicBool,
    pub stdin: Mutex<Option<ChildStdin>>,
    pub permissions: Mutex<HashMap<String, (String, serde_json::Value)>>,
    pub remembered_permissions: Mutex<Vec<(String, serde_json::Value)>>,
    pub allowed_commands: Mutex<Vec<String>>,
}

#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Arc<Run>>>);

impl Runs {
    pub fn get(&self, id: &str) -> Result<Option<Arc<Run>>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.get(id).cloned())
    }
    pub fn insert(&self, id: &str, run: Arc<Run>) -> Result<(), String> {
        let mut runs = self.0.lock().map_err(|e| e.to_string())?;
        if runs.contains_key(id) {
            return Err("Generación ya iniciada".into());
        }
        runs.insert(id.to_owned(), run);
        Ok(())
    }
    pub fn remove(&self, id: &str) {
        if let Ok(mut runs) = self.0.lock() {
            runs.remove(id);
        }
    }
    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let run = self.0.lock().map_err(|e| e.to_string())?.get(id).cloned();
        if let Some(run) = run {
            run.cancelled.store(true, Ordering::SeqCst);
            if let Some(child) = run.child.lock().map_err(|e| e.to_string())?.as_mut() {
                terminate(child).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}

/// Configure a CLI process consistently for both agent requests and commit messages.
pub fn configure(command: &mut Command, dir: &str) {
    command
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
}

/// Start and register a piped process atomically with respect to cancellation.
pub fn spawn(
    command: &mut Command,
    run: &Run,
    input: String,
) -> Result<(ChildStdout, ChildStderr), String> {
    let (mut stdin, stdout, stderr) = spawn_piped(command, run)?;
    thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    Ok((stdout, stderr))
}

pub fn spawn_piped(
    command: &mut Command,
    run: &Run,
) -> Result<(ChildStdin, ChildStdout, ChildStderr), String> {
    let mut child = command
        .spawn()
        .map_err(|e| format!("No se pudo iniciar la CLI «claude»: {e}"))?;
    let pipes = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let (Some(stdin), Some(stdout), Some(stderr)) = pipes else {
        let _ = terminate(&mut child);
        let _ = child.wait();
        return Err("No se pudieron abrir los canales del agente".into());
    };
    let mut guard = match run.child.lock() {
        Ok(guard) => guard,
        Err(error) => {
            let _ = terminate(&mut child);
            let _ = child.wait();
            return Err(error.to_string());
        }
    };
    if run.cancelled.load(Ordering::SeqCst) {
        let _ = terminate(&mut child);
        let _ = child.wait();
        return Err("Generación cancelada".into());
    }
    *guard = Some(child);
    drop(guard);
    Ok((stdin, stdout, stderr))
}

/// Drain the entire stream to prevent blocking, retaining at most one MiB.
pub fn read_bounded(mut source: impl Read + Send + 'static) -> JoinHandle<String> {
    thread::spawn(move || {
        let mut buffer = [0; 8192];
        let mut output = Vec::new();
        while let Ok(n) = source.read(&mut buffer) {
            if n == 0 {
                break;
            }
            let remaining = (1024usize * 1024).saturating_sub(output.len());
            output.extend_from_slice(&buffer[..n.min(remaining)]);
        }
        String::from_utf8_lossy(&output).into_owned()
    })
}

pub fn valid_id(id: &str, min: usize) -> bool {
    (min..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Terminate descendants as well as the CLI on Windows, with a direct-kill fallback.
pub fn terminate(child: &mut Child) -> std::io::Result<()> {
    if child.try_wait()?.is_some() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let result = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if result.is_ok_and(|status| status.success()) {
            return Ok(());
        }
    }
    match child.kill() {
        Ok(()) => Ok(()),
        Err(error) => {
            if child.try_wait()?.is_some() {
                Ok(())
            } else {
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    use std::{
        thread,
        time::{Duration, Instant},
    };

    #[test]
    fn registry_rejects_duplicate_and_cancels_before_start() {
        let runs = Runs::default();
        let run = Arc::new(Run::default());
        runs.insert("run-1", run.clone()).unwrap();
        assert!(runs.insert("run-1", Arc::new(Run::default())).is_err());
        runs.cancel("run-1").unwrap();
        assert!(run.cancelled.load(Ordering::SeqCst));
        runs.remove("run-1");
        runs.insert("run-1", Arc::new(Run::default())).unwrap();
    }

    #[test]
    fn bounded_reader_limits_retained_output() {
        let bytes = vec![b'x'; 1024 * 1024 + 100];
        assert_eq!(
            read_bounded(std::io::Cursor::new(bytes))
                .join()
                .unwrap()
                .len(),
            1024 * 1024
        );
    }

    #[cfg(windows)]
    #[test]
    fn cancellation_terminates_process_tree() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("child.pid");
        let mut parent = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", "$p = Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 60' -PassThru -WindowStyle Hidden; [IO.File]::WriteAllText($env:AGENT_TEST_PID_FILE, $p.Id); Start-Sleep -Seconds 60"])
            .env("AGENT_TEST_PID_FILE", &pid_file)
            .creation_flags(0x08000000)
            .spawn().unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        while !pid_file.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(50));
        }
        let pid = std::fs::read_to_string(&pid_file).expect("child process did not start");
        terminate(&mut parent).unwrap();
        parent.wait().unwrap();
        let output = Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .creation_flags(0x08000000)
            .output()
            .unwrap();
        assert!(
            !String::from_utf8_lossy(&output.stdout).contains(&format!("\"{pid}\"")),
            "child process survived cancellation"
        );
    }
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;
}
