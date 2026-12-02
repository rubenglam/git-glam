use serde_json::{json, Value};
use std::{io::{BufRead, BufReader, Write}, process::{Command, Stdio}, sync::mpsc, time::Duration};

// Read-only account queries: neither starts a model turn nor consumes tokens.
fn claude() -> Option<Value> {
    let home = std::env::var_os("CLAUDE_CONFIG_DIR").map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|p| std::path::PathBuf::from(p).join(".claude")))?;
    let credentials: Value = serde_json::from_slice(&std::fs::read(home.join(".credentials.json")).ok()?).ok()?;
    let token = credentials["claudeAiOauth"]["accessToken"].as_str()?;
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(8)).build().ok()?;
    let response: Value = client.get("https://api.anthropic.com/api/oauth/usage")
        .bearer_auth(token).header("anthropic-beta", "oauth-2025-04-20")
        .send().ok()?.error_for_status().ok()?.json().ok()?;
    let mut windows = serde_json::Map::new();
    for key in ["five_hour", "seven_day"] {
        if let Some(percent) = response[key]["utilization"].as_f64() {
            windows.insert(key.into(), json!({"utilization": percent / 100.0, "resetsAt": response[key]["resets_at"]}));
        }
    }
    (!windows.is_empty()).then_some(Value::Object(windows))
}

fn codex() -> Option<Value> {
    let mut command = Command::new("codex");
    command.arg("app-server").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                Command::new("codex.cmd").arg("app-server").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).creation_flags(0x08000000).spawn().ok()?
            }
            #[cfg(not(windows))]
            { return None; }
        }
    };
    let mut input = child.stdin.take()?;
    let output = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Ok(value) = serde_json::from_str::<Value>(&line) { if tx.send(value).is_err() { break; } }
        }
    });
    let result = (|| {
        writeln!(input, "{}", json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"git_glam","version":"0.1.0"},"capabilities":{}}})).ok()?;
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            let value = rx.recv_timeout(deadline.checked_duration_since(std::time::Instant::now())?).ok()?;
            if value["id"] == 1 {
                if value.get("error").is_some() { return None; }
                writeln!(input, "{}", json!({"method":"initialized"})).ok()?;
                writeln!(input, "{}", json!({"id":2,"method":"account/rateLimits/read"})).ok()?;
            } else if value["id"] == 2 { return value.get("result").cloned(); }
        }
    })();
    let _ = child.kill(); let _ = child.wait();
    let limits = result?["rateLimits"].clone();
    let mut windows = serde_json::Map::new();
    for (source, target) in [("primary", "five_hour"), ("secondary", "seven_day")] {
        if let Some(percent) = limits[source]["usedPercent"].as_f64() {
            windows.insert(target.into(), json!({"utilization": percent / 100.0, "resetsAt": limits[source]["resetsAt"]}));
        }
    }
    (!windows.is_empty()).then_some(Value::Object(windows))
}

#[tauri::command]
pub async fn agent_quotas() -> Value {
    tauri::async_runtime::spawn_blocking(|| {
        let a = std::thread::spawn(claude);
        let b = std::thread::spawn(codex);
        json!({"claude": a.join().ok().flatten(), "codex": b.join().ok().flatten()})
    }).await.unwrap_or_else(|_| json!({}))
}
