pub mod commit_message;
pub mod quota;
mod protocol;
mod provider;
mod runner;
pub mod tasks;

use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    sync::{Arc, atomic::Ordering},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
#[derive(Default)]
pub struct AgentRuns(runner::Runs);
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequest {
    id: String,
    prompt: String,
    session_id: Option<String>,
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    allowed_commands: Option<Vec<String>>,
}
use provider::AgentProvider;
use runner::valid_id;
fn parse(line: &str) -> Option<Value> {
    let data: Value = serde_json::from_str(line).ok()?;
    match data["type"].as_str()? {
        "system" if data["subtype"] == "init" && data["session_id"].is_string() => {
            Some(json!({"type":"session","sessionId":data["session_id"]}))
        }
        "stream_event"
            if data["event"]["type"] == "content_block_delta"
                && data["event"]["delta"]["type"] == "text_delta" =>
        {
            Some(json!({"type":"delta","text":data["event"]["delta"]["text"]}))
        }
        "assistant" => {
            let tools:Vec<_>=data["message"]["content"].as_array().map(|v|v.iter().filter(|p|p["type"]=="tool_use").map(|p|{let input=&p["input"];json!({"id":p["id"],"input":input,"name":p["name"],"detail":input["file_path"].as_str().or_else(||input["pattern"].as_str()).or_else(||input["command"].as_str()).or_else(||input["path"].as_str()).unwrap_or("")})}).collect()).unwrap_or_default();
            let usage = &data["message"]["usage"];
            let tokens = [
                "input_tokens",
                "cache_read_input_tokens",
                "cache_creation_input_tokens",
            ]
            .iter()
            .map(|k| usage[*k].as_u64().unwrap_or(0))
            .sum::<u64>();
            if tools.is_empty() && tokens == 0 {
                None
            } else {
                let mut v = json!({"type":"tools","tools":tools});
                if tokens > 0 {
                    v["tokens"] = json!(tokens)
                }
                Some(v)
            }
        }
        "user" => {
            let results: Vec<_> = data["message"]["content"].as_array()?.iter()
                .filter(|p| p["type"] == "tool_result")
                .map(|p| json!({"toolUseId":p["tool_use_id"],"content":p["content"],"isError":p["is_error"] == true}))
                .collect();
            if results.is_empty() {
                None
            } else {
                Some(json!({"type":"toolResults","results":results}))
            }
        }
        "rate_limit_event" if data["rate_limit_info"].is_object() => {
            Some(json!({"type":"rateLimit","info":data["rate_limit_info"]}))
        }
        "result" => {
            let window = data["modelUsage"]
                .as_object()
                .and_then(|o| o.values().next())
                .and_then(|m| m["contextWindow"].as_u64());
            let mut v = json!({"type":"done","text":data["result"].as_str().unwrap_or(""),"error":data["is_error"]==true,"sessionId":data["session_id"]});
            if let Some(w) = window {
                v["contextWindow"] = json!(w)
            }
            if data["total_cost_usd"].is_number() {
                v["costUsd"] = data["total_cost_usd"].clone();
            }
            if data["usage"].is_object() {
                v["usage"] = data["usage"].clone();
            }
            if v["text"].as_str() == Some("") && data["errors"].is_array() {
                v["text"] = json!(
                    data["errors"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join("\n")
                );
            }
            Some(v)
        }
        _ => None,
    }
}
#[tauri::command]
pub fn agent_send(
    app: AppHandle,
    runs: State<'_, AgentRuns>,
    dir: String,
    request: AgentRequest,
) -> Result<String, String> {
    if dir.is_empty() || !Path::new(&dir).is_dir() {
        return Err("Repositorio no válido".into());
    }
    if !valid_id(&request.id, 6) {
        return Err("Identificador no válido".into());
    }
    if request.prompt.trim().is_empty() || request.prompt.chars().count() > 20000 {
        return Err("Escribe un prompt válido".into());
    }
    if request.session_id.as_ref().is_some_and(|s| !valid_id(s, 8)) {
        return Err("Sesión no válida".into());
    }
    let allowed_commands = if request.mode.as_deref() == Some("edit_commands") {
        let commands = request.allowed_commands.clone().unwrap_or_default();
        if commands.len() > 20
            || commands.iter().any(|c| {
                c.trim().is_empty() || c.chars().count() > 300 || c.chars().any(char::is_control)
            })
        {
            return Err("La lista de comandos no es válida".into());
        }
        commands
    } else {
        Vec::new()
    };
    let run = Arc::new(runner::Run::default());
    *run.allowed_commands.lock().map_err(|e| e.to_string())? = allowed_commands;
    run.active.store(true, Ordering::SeqCst);
    runs.0.insert(&request.id, run.clone())?;
    let mut command = provider::ClaudeCode.command(&request);
    runner::configure(&mut command, &dir);
    let (stdin, stdout, stderr) = match runner::spawn_piped(&mut command, &run) {
        Ok(pipes) => pipes,
        Err(e) => {
            runs.0.remove(&request.id);
            return Err(e);
        }
    };
    *run.stdin.lock().map_err(|e| e.to_string())? = Some(stdin);
    if let Err(error) = send_control(&run, &protocol::initialize("init")) {
        let _ = runs.0.cancel(&request.id);
        runs.0.remove(&request.id);
        return Err(error);
    }
    let id = request.id.clone();
    let prompt = request.prompt;
    let worker_app = app.clone();
    let worker_id = id.clone();
    thread::spawn(move || {
        let err = runner::read_bounded(stderr);
        let mut fatal = false;
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) => {
                    if let Ok(data) = serde_json::from_str::<Value>(&line) {
                        if data["type"] == "control_response"
                            && data["response"]["request_id"] == "init"
                        {
                            if data["response"]["subtype"] != "success"
                                || send_control(&run, &protocol::user_message(&prompt)).is_err()
                            {
                                let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"done","error":true,"text":"No se pudo inicializar el agente"}]));
                                fatal = true;
                                if let Ok(mut child) = run.child.lock() {
                                    if let Some(child) = child.as_mut() {
                                        let _ = runner::terminate(child);
                                    }
                                }
                            }
                            continue;
                        }
                        match protocol::parse_permission(&data) {
                            Ok(Some(permission)) => {
                                let remembered = permission_remembered(
                                    &run,
                                    &permission.request.tool_name,
                                    &permission.request.input,
                                );
                                let project_allowed = project_command_allowed(
                                    &run,
                                    &permission.request.tool_name,
                                    &permission.request.input,
                                );
                                if remembered || project_allowed {
                                    let decision = protocol::Decision::Allow {
                                        updated_input: permission.request.input.clone(),
                                    };
                                    if send_control(
                                        &run,
                                        &protocol::respond(&permission.request_id, decision),
                                    )
                                    .is_ok()
                                    {
                                        let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"permissionAutoAllowed","tool":permission.request.tool_name,"input":permission.request.input,"source":if project_allowed {"project"} else {"session"}}]));
                                        continue;
                                    }
                                    let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"done","error":true,"text":"No se pudo enviar la aprobación recordada"}]));
                                    fatal = true;
                                } else {
                                    let registered = run
                                        .permissions
                                        .lock()
                                        .map(|mut pending| {
                                            if pending.contains_key(&permission.request_id) {
                                                return false;
                                            }
                                            pending.insert(
                                                permission.request_id.clone(),
                                                (
                                                    permission.request.tool_name.clone(),
                                                    permission.request.input.clone(),
                                                ),
                                            );
                                            true
                                        })
                                        .unwrap_or(false);
                                    if registered {
                                        let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"permission","requestId":permission.request_id,"tool":permission.request.tool_name,"input":permission.request.input}]));
                                        continue;
                                    }
                                    let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"done","error":true,"text":"No se pudo registrar la solicitud de permiso"}]));
                                    fatal = true;
                                }
                            }
                            Err(_) => {
                                let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"done","error":true,"text":"El agente envió una solicitud de permiso inválida"}]));
                                fatal = true;
                            }
                            Ok(None) => {}
                        }
                        if fatal {
                            if let Ok(mut child) = run.child.lock() {
                                if let Some(child) = child.as_mut() {
                                    let _ = runner::terminate(child);
                                }
                            }
                            break;
                        }
                    }
                    if let Some(event) = parse(&line) {
                        if event["type"] == "done" {
                            run.active.store(false, Ordering::SeqCst);
                        }
                        let _ = worker_app.emit("agent:event", json!([worker_id, event]));
                    }
                }
                Err(_) => break,
            }
        }
        let status = loop {
            let result = run
                .child
                .lock()
                .ok()
                .and_then(|mut c| c.as_mut().and_then(|c| c.try_wait().ok()))
                .flatten();
            if let Some(status) = result {
                break status;
            }
            thread::sleep(Duration::from_millis(50));
        };
        let error = err.join().unwrap_or_default().trim().to_owned();
        if !fatal && run.active.swap(false, Ordering::SeqCst) {
            let event = if run.cancelled.load(Ordering::SeqCst) {
                json!({"type":"done","cancelled":true,"text":""})
            } else if status.success() {
                json!({"type":"done","text":""})
            } else {
                json!({"type":"done","error":true,"text":if error.is_empty(){format!("claude terminó con {status}")}else{error}})
            };
            let _ = worker_app.emit("agent:event", json!([worker_id, event]));
        }
        tauri::Manager::state::<AgentRuns>(&worker_app)
            .0
            .remove(&worker_id);
        let _ = worker_app.emit("agent:event", json!([worker_id, {"type":"closed"}]));
    });
    Ok(id)
}

#[tauri::command]
pub fn agent_continue(
    runs: State<'_, AgentRuns>,
    id: String,
    prompt: String,
) -> Result<(), String> {
    let run = runs.0.get(&id)?.ok_or("La sesión del agente ya terminó")?;
    continue_run(&run, &prompt)
}

fn continue_run(run: &runner::Run, prompt: &str) -> Result<(), String> {
    if prompt.trim().is_empty() || prompt.chars().count() > 20000 {
        return Err("Escribe un prompt válido".into());
    }
    if run.cancelled.load(Ordering::SeqCst) {
        return Err("La sesión del agente ya terminó".into());
    }
    run.active
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "El agente ya está trabajando")?;
    if let Err(error) = send_control(run, &protocol::user_message(prompt)) {
        run.active.store(false, Ordering::SeqCst);
        return Err(error);
    }
    Ok(())
}

fn send_control(run: &runner::Run, value: &Value) -> Result<(), String> {
    let mut guard = run.stdin.lock().map_err(|e| e.to_string())?;
    let stdin = guard.as_mut().ok_or("El agente ya no acepta respuestas")?;
    writeln!(stdin, "{value}")
        .and_then(|_| stdin.flush())
        .map_err(|e| e.to_string())
}

fn permission_remembered(run: &runner::Run, tool: &str, input: &Value) -> bool {
    run.remembered_permissions
        .lock()
        .map(|items| {
            items
                .iter()
                .any(|(saved_tool, saved_input)| saved_tool == tool && saved_input == input)
        })
        .unwrap_or(false)
}

fn project_command_allowed(run: &runner::Run, tool: &str, input: &Value) -> bool {
    if tool != "Bash" {
        return false;
    }
    let Some(object) = input.as_object() else {
        return false;
    };
    if object
        .keys()
        .any(|key| key != "command" && key != "description")
    {
        return false;
    }
    let Some(command) = object.get("command").and_then(Value::as_str) else {
        return false;
    };
    run.allowed_commands
        .lock()
        .map(|commands| commands.iter().any(|allowed| allowed == command))
        .unwrap_or(false)
}

#[tauri::command]
pub fn agent_permission(
    runs: State<'_, AgentRuns>,
    id: String,
    request_id: String,
    allow: bool,
    remember: bool,
) -> Result<(), String> {
    let run = runs.0.get(&id)?.ok_or("Ejecución no disponible")?;
    respond_permission(&run, &request_id, allow, remember)
}

fn respond_permission(
    run: &runner::Run,
    request_id: &str,
    allow: bool,
    remember: bool,
) -> Result<(), String> {
    let mut pending = run.permissions.lock().map_err(|e| e.to_string())?;
    let (tool, input) = pending
        .get(request_id)
        .ok_or("Solicitud de permiso no disponible")?
        .clone();
    if remember
        && (!allow
            || tool != "Bash"
            || input["command"]
                .as_str()
                .is_none_or(|command| command.trim().is_empty()))
    {
        return Err("Solo se pueden recordar comandos Bash autorizados".into());
    }
    let mut remembered = if remember {
        Some(
            run.remembered_permissions
                .lock()
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };
    let decision = if allow {
        protocol::Decision::Allow {
            updated_input: input.clone(),
        }
    } else {
        protocol::Decision::Deny {
            message: "El usuario denegó la solicitud".into(),
        }
    };
    send_control(run, &protocol::respond(request_id, decision))?;
    if let Some(items) = remembered.as_mut() {
        if !items
            .iter()
            .any(|item| item == &(tool.clone(), input.clone()))
        {
            items.push((tool, input));
        }
    }
    pending.remove(request_id);
    Ok(())
}
#[tauri::command]
pub fn agent_cancel(runs: State<'_, AgentRuns>, id: String) -> Result<(), String> {
    runs.0.cancel(&id)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    #[test]
    fn parses_stream_events_and_rejects_invalid_ids() {
        assert_eq!(parse(r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}}"#).unwrap()["text"],"hi");
        assert_eq!(
            parse(r#"{"type":"result","result":"ok","is_error":false}"#).unwrap()["type"],
            "done"
        );
        assert!(!valid_id("../../bad", 6));
    }
    #[test]
    fn remembered_permission_matches_only_exact_tool_and_input() {
        let run = runner::Run::default();
        let input = json!({"command":"pnpm test","description":"Run tests"});
        run.remembered_permissions
            .lock()
            .unwrap()
            .push(("Bash".into(), input.clone()));
        assert!(permission_remembered(&run, "Bash", &input));
        assert!(!permission_remembered(
            &run,
            "Bash",
            &json!({"command":"pnpm test --watch","description":"Run tests"})
        ));
        assert!(!permission_remembered(
            &run,
            "Bash",
            &json!({"command":"pnpm test","description":"Changed"})
        ));
        assert!(!permission_remembered(&run, "Write", &input));
        assert!(!permission_remembered(
            &runner::Run::default(),
            "Bash",
            &input
        ));
        run.permissions.lock().unwrap().insert(
            "write".into(),
            ("Write".into(), json!({"command":"pnpm test"})),
        );
        assert!(respond_permission(&run, "write", true, true).is_err());
        run.permissions
            .lock()
            .unwrap()
            .insert("deny".into(), ("Bash".into(), input));
        assert!(respond_permission(&run, "deny", false, true).is_err());
    }

    #[test]
    fn project_commands_match_exactly_without_extra_options() {
        let run = runner::Run::default();
        run.allowed_commands
            .lock()
            .unwrap()
            .push("pnpm test".into());
        assert!(project_command_allowed(
            &run,
            "Bash",
            &json!({"command":"pnpm test","description":"tests"})
        ));
        assert!(!project_command_allowed(
            &run,
            "Bash",
            &json!({"command":"pnpm test --watch"})
        ));
        assert!(!project_command_allowed(
            &run,
            "Bash",
            &json!({"command":"pnpm test","dangerouslyDisableSandbox":true})
        ));
        assert!(!project_command_allowed(
            &run,
            "Bash",
            &json!({"command":"pnpm test","run_in_background":true})
        ));
        assert!(!project_command_allowed(
            &run,
            "Write",
            &json!({"command":"pnpm test"})
        ));
    }
    #[cfg(windows)]
    #[test]
    fn permission_reply_goes_to_process_once() {
        let run = runner::Run::default();
        let mut command = Command::new("powershell.exe");
        command.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$line = [Console]::ReadLine(); [Console]::WriteLine($line)",
        ]);
        runner::configure(&mut command, ".");
        let (stdin, stdout, _stderr) = runner::spawn_piped(&mut command, &run).unwrap();
        *run.stdin.lock().unwrap() = Some(stdin);
        run.permissions.lock().unwrap().insert(
            "req-1".into(),
            ("Bash".into(), json!({"command":"pnpm test"})),
        );
        respond_permission(&run, "req-1", true, true).unwrap();
        assert!(respond_permission(&run, "req-1", true, true).is_err());
        assert_eq!(run.remembered_permissions.lock().unwrap().len(), 1);
        let mut line = String::new();
        BufReader::new(stdout).read_line(&mut line).unwrap();
        let sent: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(sent["response"]["request_id"], "req-1");
        assert_eq!(sent["response"]["response"]["behavior"], "allow");
        assert_eq!(
            sent["response"]["response"]["updatedInput"]["command"],
            "pnpm test"
        );
        run.child.lock().unwrap().as_mut().unwrap().wait().unwrap();
    }

    #[test]
    #[ignore = "invoca Claude y requiere autenticación y acceso a la red"]
    fn real_cli_denied_write_uses_rust_control_channel() {
        real_cli_permission(false);
    }

    #[test]
    #[ignore = "invoca Claude y requiere autenticación y acceso a la red"]
    fn real_cli_allowed_write_uses_rust_control_channel() {
        real_cli_permission(true);
    }

    #[test]
    #[ignore = "invoca Claude y requiere autenticación y acceso a la red"]
    fn real_cli_project_commands_request_permission() {
        use std::sync::mpsc;
        let dir = tempfile::tempdir().unwrap();
        let run = runner::Run::default();
        let approved_command = "python -c \"print(12345)\"";
        run.allowed_commands
            .lock()
            .unwrap()
            .push(approved_command.into());
        let request = AgentRequest {
            id: "run-test".into(),
            prompt: "test".into(),
            session_id: None,
            mode: Some("edit_commands".into()),
            model: None,
            effort: None,
            allowed_commands: None,
        };
        let mut command = provider::ClaudeCode.command(&request);
        command
            .args(["--model", "haiku", "--no-session-persistence"])
            .env_remove("CLAUDECODE");
        runner::configure(&mut command, dir.path().to_str().unwrap());
        let (stdin, stdout, stderr) = runner::spawn_piped(&mut command, &run).unwrap();
        *run.stdin.lock().unwrap() = Some(stdin);
        let stderr = runner::read_bounded(stderr);
        let (sender, receiver) = mpsc::channel();
        let reader = thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        send_control(&run, &protocol::initialize("init")).unwrap();
        let mut calls = Vec::new();
        let mut turns = 0;
        let mut completed = false;
        let deadline = std::time::Instant::now() + Duration::from_secs(60);
        while let Ok(line) =
            receiver.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
        {
            let Ok(data) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if data["type"] == "control_response"
                && data["response"]["request_id"] == "init"
                && data["response"]["subtype"] == "success"
            {
                send_control(&run, &protocol::user_message("Use Bash to run exactly python -c \"print(12345)\". Do not use other tools. Reply briefly.")).unwrap();
            } else if let Ok(Some(permission)) = protocol::parse_permission(&data) {
                let allow = project_command_allowed(
                    &run,
                    &permission.request.tool_name,
                    &permission.request.input,
                );
                calls.push(allow);
                let decision = if allow {
                    protocol::Decision::Allow {
                        updated_input: permission.request.input,
                    }
                } else {
                    protocol::Decision::Deny {
                        message: "Not on the list".into(),
                    }
                };
                send_control(&run, &protocol::respond(&permission.request_id, decision)).unwrap();
            } else if data["type"] == "result" {
                if data["is_error"] == true {
                    break;
                }
                turns += 1;
                if turns == 1 {
                    send_control(&run, &protocol::user_message("Use Bash to run exactly python -c \"print(54321)\". Do not use other tools. Reply briefly.")).unwrap();
                } else {
                    completed = true;
                    break;
                }
            }
        }
        run.stdin.lock().unwrap().take();
        if !completed {
            let _ = runner::terminate(run.child.lock().unwrap().as_mut().unwrap());
        }
        let status = run.child.lock().unwrap().as_mut().unwrap().wait().unwrap();
        reader.join().unwrap();
        let stderr = stderr.join().unwrap();
        assert!(
            completed && status.success() && calls.contains(&true) && calls.contains(&false),
            "CLI did not request both listed and unlisted commands: calls={calls:?}, status={status}: {stderr}"
        );
    }

    #[test]
    #[ignore = "invoca Claude y requiere autenticación y acceso a la red"]
    fn real_cli_accepts_two_turns_on_one_process() {
        use std::sync::mpsc;
        let dir = tempfile::tempdir().unwrap();
        let run = runner::Run::default();
        let mut command = Command::new("claude");
        command
            .args([
                "-p",
                "--output-format",
                "stream-json",
                "--input-format",
                "stream-json",
                "--verbose",
                "--tools",
                "",
                "--model",
                "haiku",
                "--setting-sources",
                "",
                "--strict-mcp-config",
                "--no-session-persistence",
            ])
            .env_remove("CLAUDECODE");
        runner::configure(&mut command, dir.path().to_str().unwrap());
        let (stdin, stdout, stderr) = runner::spawn_piped(&mut command, &run).unwrap();
        *run.stdin.lock().unwrap() = Some(stdin);
        let stderr = runner::read_bounded(stderr);
        let (sender, receiver) = mpsc::channel();
        let reader = thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        send_control(&run, &protocol::initialize("init")).unwrap();
        run.active.store(true, Ordering::SeqCst);
        let mut results = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(60);
        while let Ok(line) =
            receiver.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
        {
            let Ok(data) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if data["type"] == "control_response"
                && data["response"]["request_id"] == "init"
                && data["response"]["subtype"] == "success"
            {
                send_control(
                    &run,
                    &protocol::user_message("Respond only with the word HELLO."),
                )
                .unwrap();
            } else if data["type"] == "result" {
                if data["is_error"] == true {
                    break;
                }
                results.push(data["result"].as_str().unwrap_or("").to_owned());
                run.active.store(false, Ordering::SeqCst);
                if results.len() == 2 {
                    break;
                }
                assert!(
                    run.child
                        .lock()
                        .unwrap()
                        .as_mut()
                        .unwrap()
                        .try_wait()
                        .unwrap()
                        .is_none(),
                    "process exited after first turn"
                );
                continue_run(&run, "Respond only with the word WORLD.").unwrap();
            }
        }
        run.stdin.lock().unwrap().take();
        if results.len() != 2 {
            let _ = runner::terminate(run.child.lock().unwrap().as_mut().unwrap());
        }
        let status = run.child.lock().unwrap().as_mut().unwrap().wait().unwrap();
        reader.join().unwrap();
        let stderr = stderr.join().unwrap();
        assert!(
            status.success()
                && results.len() == 2
                && results[0].contains("HELLO")
                && results[1].contains("WORLD"),
            "Two-turn CLI test failed: {results:?} / {status}: {stderr}"
        );
    }

    fn real_cli_permission(allow: bool) {
        use std::sync::mpsc;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("probe.txt");
        let run = runner::Run::default();
        let mut command = Command::new("claude");
        command
            .args([
                "-p",
                "--output-format",
                "stream-json",
                "--input-format",
                "stream-json",
                "--verbose",
                "--permission-mode",
                "manual",
                "--permission-prompt-tool",
                "stdio",
                "--tools",
                "Write",
                "--setting-sources",
                "",
                "--strict-mcp-config",
                "--no-session-persistence",
            ])
            .env_remove("CLAUDECODE");
        runner::configure(&mut command, dir.path().to_str().unwrap());
        let (stdin, stdout, stderr) = runner::spawn_piped(&mut command, &run).unwrap();
        *run.stdin.lock().unwrap() = Some(stdin);
        let stderr = runner::read_bounded(stderr);
        let (sender, receiver) = mpsc::channel();
        let reader = thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        send_control(&run, &protocol::initialize("init")).unwrap();
        let mut asked = false;
        let mut approved = false;
        let mut completed = false;
        let deadline = std::time::Instant::now() + Duration::from_secs(60);
        while let Ok(line) =
            receiver.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
        {
            let Ok(data) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if data["type"] == "control_response"
                && data["response"]["request_id"] == "init"
                && data["response"]["subtype"] == "success"
            {
                send_control(&run, &protocol::user_message(&format!("Use the Write tool to create {} containing exactly probe. Do not use any other tool.", target.display()))).unwrap();
            } else if let Ok(Some(permission)) = protocol::parse_permission(&data) {
                asked = permission.request.tool_name == "Write";
                approved = allow
                    && asked
                    && permission.request.input["file_path"].as_str() == target.to_str()
                    && permission.request.input["content"] == "probe";
                run.permissions.lock().unwrap().insert(
                    permission.request_id.clone(),
                    (permission.request.tool_name, permission.request.input),
                );
                respond_permission(&run, &permission.request_id, approved, false).unwrap();
            } else if data["type"] == "result" {
                completed = data["is_error"] != true;
                break;
            }
        }
        run.stdin.lock().unwrap().take();
        if !completed {
            let _ = runner::terminate(run.child.lock().unwrap().as_mut().unwrap());
        }
        let status = run.child.lock().unwrap().as_mut().unwrap().wait().unwrap();
        reader.join().unwrap();
        let stderr = stderr.join().unwrap();
        let file_ok = if allow {
            approved && std::fs::read_to_string(&target).ok().as_deref() == Some("probe")
        } else {
            !target.exists()
        };
        assert!(
            asked && completed && status.success() && file_ok,
            "CLI permission test failed (asked={asked}, completed={completed}, status={status}): {stderr}"
        );
    }
}
#[cfg(test)]
mod stream_tests {
    use super::*;
    #[test]
    fn translates_sessions_tools_usage_and_results() {
        let quota = parse(r#"{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.4,"resetsAt":123}}}}"#).unwrap();
        assert_eq!(quota["type"], "rateLimit");
        assert_eq!(quota["info"]["unifiedWindows"]["five_hour"]["utilization"], 0.4);
        let init = parse(r#"{"type":"system","subtype":"init","session_id":"session-1"}"#).unwrap();
        assert_eq!(init["sessionId"], "session-1");
        let tool=parse(r#"{"type":"assistant","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":2},"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/a.rs"}}]}}"#).unwrap();
        assert_eq!(tool["tokens"], 7);
        assert_eq!(tool["tools"][0]["detail"], "src/a.rs");
        let done=parse(r#"{"type":"result","result":"done","is_error":false,"session_id":"session-1","modelUsage":{"model":{"contextWindow":200000}}}"#).unwrap();
        assert_eq!(done["text"], "done");
        assert_eq!(done["contextWindow"], 200000);
        assert!(parse("not json").is_none());
    }
    #[test]
    fn retains_tool_input_result_and_turn_usage() {
        let tool = parse(r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tool-1","name":"Bash","input":{"command":"pnpm test","timeout":5000}}]}}"#).unwrap();
        assert_eq!(tool["tools"][0]["id"], "tool-1");
        assert_eq!(tool["tools"][0]["input"]["timeout"], 5000);
        let result = parse(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool-1","content":"failed","is_error":true}]}}"#).unwrap();
        assert_eq!(result["results"][0]["toolUseId"], "tool-1");
        assert_eq!(result["results"][0]["isError"], true);
        let done = parse(r#"{"type":"result","is_error":true,"errors":["limit reached"],"total_cost_usd":0.012,"usage":{"input_tokens":100,"output_tokens":20}}"#).unwrap();
        assert_eq!(done["text"], "limit reached");
        assert_eq!(done["costUsd"], 0.012);
        assert_eq!(done["usage"]["output_tokens"], 20);
    }
}
