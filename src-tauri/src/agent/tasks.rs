use crate::history::git;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskWorktree {
    id: String,
    title: String,
    branch: String,
    base_branch: String,
    base_commit: String,
    worktree: String,
    repo_key: String,
}

#[derive(Default)]
pub struct TasksLock(Mutex<()>);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskIssue {
    number: u64,
    title: String,
    url: String,
}

/// The saved routine a task was launched from; such tasks are listed as that routine's runs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRoutine {
    id: String,
    title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRecord {
    #[serde(flatten)]
    worktree: TaskWorktree,
    prompt: String,
    status: String,
    created_at: u64,
    error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    issue: Option<TaskIssue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    routine: Option<TaskRoutine>,
}

fn git_run(dir: &Path, args: &[&str]) -> Result<String, String> {
    git(dir, args, Duration::from_secs(60), 1024 * 1024)
}

fn task_slug(title: &str) -> String {
    let mut slug = String::new();
    let mut separator = false;
    for ch in title.chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_alphanumeric() {
            if separator && !slug.is_empty() && slug.len() < 40 {
                slug.push('-');
            }
            separator = false;
            if slug.len() < 40 {
                slug.push(ch);
            }
        } else {
            separator = true;
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() {
        "tarea".into()
    } else {
        slug.into()
    }
}

fn valid_task_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if [8, 13, 18, 23].contains(&index) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn repo_key(repo: &Path) -> Result<String, String> {
    let common_dir = git_run(repo, &["rev-parse", "--git-common-dir"])?;
    let common_dir = repo
        .join(common_dir.trim())
        .canonicalize()
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "{:x}",
        Sha256::digest(common_dir.to_string_lossy().as_bytes())
    ))
}

fn prepare_worktree(
    repo: &Path,
    managed_root: &Path,
    id: &str,
    title: &str,
) -> Result<TaskWorktree, String> {
    if !valid_task_id(id) {
        return Err("Identificador de tarea no válido".into());
    }
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 120 || title.chars().any(char::is_control) {
        return Err("Introduce un título de tarea válido".into());
    }
    let base_branch = git_run(repo, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map_err(|_| "Abre una rama antes de crear una tarea".to_string())?;
    let base_branch = base_branch.trim().to_string();
    let base_commit = git_run(repo, &["rev-parse", "--verify", "HEAD^{commit}"])?;
    let base_commit = base_commit.trim().to_string();
    let repo_key = repo_key(repo)?;
    let parent = managed_root.join(&repo_key);
    let worktree = parent.join(id.to_ascii_lowercase());
    if worktree.exists() {
        return Err("Ya existe una carpeta para esta tarea".into());
    }
    let branch = format!("agent/{}-{}", task_slug(title), id.to_ascii_lowercase());
    if git_run(
        repo,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    )
    .is_ok()
    {
        return Err("Ya existe una rama para esta tarea".into());
    }
    let worktree_string = worktree.to_str().ok_or("Ruta de worktree no válida")?;
    Ok(TaskWorktree {
        id: id.to_ascii_lowercase(),
        title: title.to_string(),
        branch,
        base_branch,
        base_commit,
        worktree: worktree_string.to_owned(),
        repo_key,
    })
}

fn execute_worktree(repo: &Path, task: &TaskWorktree) -> Result<(), String> {
    let path = Path::new(&task.worktree);
    let parent = path.parent().ok_or("Ruta de worktree no válida")?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("No se pudo preparar la carpeta de tareas: {e}"))?;
    git_run(
        repo,
        &[
            "worktree",
            "add",
            "-b",
            &task.branch,
            "--",
            &task.worktree,
            &task.base_commit,
        ],
    )?;
    Ok(())
}

fn load_registry(file: &Path) -> Result<Vec<TaskRecord>, String> {
    match fs::read(file) {
        Ok(data) => serde_json::from_slice(&data)
            .map_err(|e| format!("No se pudo leer el historial de tareas: {e}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(format!("No se pudo leer el historial de tareas: {error}")),
    }
}

fn save_registry(file: &Path, tasks: &[TaskRecord]) -> Result<(), String> {
    let value: Value = json!(tasks);
    crate::settings::write(file, &value)
}

fn create_recorded(
    repo: &Path,
    app_dir: &Path,
    id: &str,
    title: &str,
    prompt: &str,
    issue: Option<TaskIssue>,
    routine: Option<TaskRoutine>,
) -> Result<TaskRecord, String> {
    if prompt.trim().is_empty() || prompt.chars().count() > 20000 {
        return Err("Introduce una descripción de tarea válida".into());
    }
    let registry = app_dir.join("agent-tasks.json");
    let mut tasks = load_registry(&registry)?;
    if tasks
        .iter()
        .any(|task| task.worktree.id.eq_ignore_ascii_case(id))
    {
        return Err("Ya existe una tarea con ese identificador".into());
    }
    let worktree = prepare_worktree(repo, &app_dir.join("agent-worktrees"), id, title)?;
    let mut task = TaskRecord {
        worktree,
        prompt: prompt.to_string(),
        status: "creating".into(),
        created_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        error: None,
        issue,
        routine: routine.map(|r| TaskRoutine {
            id: r.id.chars().take(64).collect(),
            title: r.title.chars().take(120).collect(),
        }),
    };
    tasks.push(task.clone());
    // The entry is durable before Git can create either the branch or the worktree.
    save_registry(&registry, &tasks)?;
    let result = execute_worktree(repo, &task.worktree);
    match &result {
        Ok(()) => task.status = "created".into(),
        Err(error) => {
            task.status = "failed".into();
            task.error = Some(error.clone());
        }
    }
    *tasks.last_mut().unwrap() = task.clone();
    save_registry(&registry, &tasks).map_err(|error| {
        format!(
            "No se pudo actualizar el historial de la tarea; revisa {} y la rama {}: {error}",
            task.worktree.worktree, task.worktree.branch
        )
    })?;
    result.map(|_| task)
}

#[tauri::command]
pub async fn task_create_worktree(
    app: AppHandle,
    dir: String,
    id: String,
    title: String,
    prompt: String,
    issue: Option<TaskIssue>,
    routine: Option<TaskRoutine>,
) -> Result<TaskRecord, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let lock = app.state::<TasksLock>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        create_recorded(Path::new(&dir), &root, &id, &title, &prompt, issue, routine)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn task_list(app: AppHandle, dir: String) -> Result<Vec<TaskRecord>, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let lock = app.state::<TasksLock>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        let key = repo_key(Path::new(&dir))?;
        Ok(load_registry(&root.join("agent-tasks.json"))?
            .into_iter()
            .filter(|task| task.worktree.repo_key == key)
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn delete_recorded(app_dir: &Path, repo: &Path, id: &str) -> Result<(), String> {
    let key = repo_key(repo)?;
    let file = app_dir.join("agent-tasks.json");
    let mut tasks = load_registry(&file)?;
    let before = tasks.len();
    tasks.retain(|task| !(task.worktree.repo_key == key && task.worktree.id == id));
    if tasks.len() == before { return Err("No se encontró la tarea en este repositorio".into()); }
    save_registry(&file, &tasks)
}

#[tauri::command]
pub async fn task_delete(app: AppHandle, dir: String, id: String) -> Result<(), String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let lock = app.state::<TasksLock>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        delete_recorded(&root, Path::new(&dir), &id)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn g(dir: &Path, args: &[&str]) {
        let output = Command::new("git")
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn create_worktree(
        repo: &Path,
        root: &Path,
        id: &str,
        title: &str,
    ) -> Result<TaskWorktree, String> {
        let task = prepare_worktree(repo, root, id, title)?;
        execute_worktree(repo, &task)?;
        Ok(task)
    }

    #[test]
    fn creates_isolated_worktree_from_head_without_touching_changes() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        g(&repo, &["init", "-q", "-b", "main"]);
        g(&repo, &["config", "user.name", "Test"]);
        g(&repo, &["config", "user.email", "test@example.com"]);
        fs::write(repo.join("tracked.txt"), "original").unwrap();
        g(&repo, &["add", "tracked.txt"]);
        g(&repo, &["commit", "-qm", "initial"]);
        fs::write(repo.join("tracked.txt"), "local changes").unwrap();
        let id = "12345678-1234-4234-9234-123456789abc";
        let task =
            create_worktree(&repo, &temp.path().join("managed"), id, "Corregir problema").unwrap();
        assert_eq!(task.base_branch, "main");
        assert_eq!(task.branch, format!("agent/corregir-problema-{id}"));
        assert_eq!(
            fs::read_to_string(Path::new(&task.worktree).join("tracked.txt")).unwrap(),
            "original"
        );
        assert_eq!(
            fs::read_to_string(repo.join("tracked.txt")).unwrap(),
            "local changes"
        );
        assert_eq!(
            git_run(Path::new(&task.worktree), &["branch", "--show-current"])
                .unwrap()
                .trim(),
            task.branch
        );
        let loaded = crate::repo::load_inner(&repo, true, None).unwrap();
        let task_path = Path::new(&task.worktree).canonicalize().unwrap();
        assert!(loaded["worktrees"].as_array().unwrap().iter().any(|entry| {
            entry["path"]
                .as_str()
                .and_then(|path| Path::new(path).canonicalize().ok())
                .as_ref()
                == Some(&task_path)
        }));
        let app_dir = temp.path().join("app-data");
        let recorded = create_recorded(
            &repo,
            &app_dir,
            "cccccccc-cccc-4ccc-accc-cccccccccccc",
            "Nueva tarea",
            "Revisa el proyecto",
            Some(TaskIssue {
                number: 42,
                title: "Problema de ejemplo".into(),
                url: "https://github.com/example/repo/issues/42".into(),
            }),
            Some(TaskRoutine {
                id: "routine-1".into(),
                title: "Rutina".into(),
            }),
        )
        .unwrap();
        assert_eq!(recorded.status, "created");
        let records = load_registry(&app_dir.join("agent-tasks.json")).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].prompt, "Revisa el proyecto");
        assert_eq!(records[0].issue.as_ref().unwrap().number, 42);
        assert_eq!(records[0].routine.as_ref().unwrap().id, "routine-1");
        assert_eq!(records[0].worktree.worktree, recorded.worktree.worktree);
        assert!(
            create_recorded(
                &repo,
                &app_dir,
                "cccccccc-cccc-4ccc-accc-cccccccccccc",
                "Otra",
                "Descripción",
                None,
                None,
            )
            .is_err()
        );
        delete_recorded(&app_dir, &repo, &recorded.worktree.id).unwrap();
        assert!(load_registry(&app_dir.join("agent-tasks.json")).unwrap().is_empty());
        assert!(Path::new(&recorded.worktree.worktree).exists());
        assert!(delete_recorded(&app_dir, &repo, &recorded.worktree.id).is_err());
        let fail_app = temp.path().join("app-fail");
        fs::create_dir_all(fail_app.join("agent-worktrees")).unwrap();
        fs::write(
            fail_app
                .join("agent-worktrees")
                .join(repo_key(&repo).unwrap()),
            "not a directory",
        )
        .unwrap();
        assert!(
            create_recorded(
                &repo,
                &fail_app,
                "dddddddd-dddd-4ddd-addd-dddddddddddd",
                "Falla",
                "Descripción",
                None,
                None,
            )
            .is_err()
        );
        let failed = load_registry(&fail_app.join("agent-tasks.json")).unwrap();
        assert_eq!(failed[0].status, "failed");
        assert!(failed[0].error.is_some());
        assert!(failed[0].issue.is_none());
        assert!(
            create_worktree(&repo, &temp.path().join("managed"), id, "Corregir problema").is_err()
        );
        assert!(create_worktree(&repo, &temp.path().join("managed"), "../escape", "Test").is_err());
        assert!(
            create_worktree(
                &repo,
                &temp.path().join("managed"),
                "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
                " "
            )
            .is_err()
        );
        g(&repo, &["checkout", "--detach", "-q"]);
        assert!(
            create_worktree(
                &repo,
                &temp.path().join("managed"),
                "bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb",
                "Tarea"
            )
            .is_err()
        );
    }
}
