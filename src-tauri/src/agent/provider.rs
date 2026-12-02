use super::AgentRequest;
use std::process::Command;

/// Builds the process for an agent provider; execution remains in the shared runner.
pub trait AgentProvider {
    fn command(&self, request: &AgentRequest) -> Command;
}

pub struct ClaudeCode;

impl AgentProvider for ClaudeCode {
    fn command(&self, request: &AgentRequest) -> Command {
        let mut command = Command::new("claude");
        command.args([
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--input-format",
            "stream-json",
            "--permission-prompt-tool",
            "stdio",
        ]);
        if matches!(request.mode.as_deref(), Some("edit" | "edit_commands")) {
            command.args(["--permission-mode", "acceptEdits"]);
            if request.mode.as_deref() == Some("edit_commands") {
                command.args([
                    "--setting-sources",
                    "",
                    "--settings",
                    "{\"permissions\":{\"ask\":[\"Bash\"]}}",
                    "--strict-mcp-config",
                    "--mcp-config",
                    "{\"mcpServers\":{}}",
                ]);
            }
        } else {
            command.args([
                "--permission-mode",
                "manual",
                "--tools",
                "Read,Grep,Glob",
                "--strict-mcp-config",
                "--mcp-config",
                "{\"mcpServers\":{}}",
                "--allowed-tools",
                "Read",
                "Grep",
                "Glob",
            ]);
        }
        if let Some(model) = request.model.as_deref().filter(|model| {
            [
                "claude-fable-5-1",
                "claude-opus-5-5",
                "claude-sonnet-5-5",
                "claude-haiku-5-5",
            ]
            .contains(model)
        }) {
            command.args(["--model", model]);
        }
        if let Some(effort) = request
            .effort
            .as_deref()
            .filter(|effort| ["low", "medium", "high", "xhigh", "max"].contains(effort))
        {
            command.args(["--effort", effort]);
        }
        if let Some(session) = &request.session_id {
            command.args(["--resume", session]);
        }
        command
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(mode: &str) -> AgentRequest {
        AgentRequest {
            id: "run-123".into(),
            prompt: "hello".into(),
            session_id: None,
            mode: Some(mode.into()),
            model: None,
            effort: None,
            allowed_commands: None,
        }
    }
    fn args(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn read_mode_restricts_tools_and_edit_mode_allows_edits() {
        let read = args(&ClaudeCode.command(&request("read")));
        assert!(read.windows(2).any(|w| w == ["--tools", "Read,Grep,Glob"]));
        assert!(read.contains(&"--strict-mcp-config".into()));
        let edit = args(&ClaudeCode.command(&request("edit")));
        assert!(
            edit.windows(2)
                .any(|w| w == ["--permission-mode", "acceptEdits"])
        );
        assert!(!edit.contains(&"--tools".into()));
        let commands = args(&ClaudeCode.command(&request("edit_commands")));
        assert!(
            commands
                .windows(2)
                .any(|w| w == ["--permission-mode", "acceptEdits"])
        );
        assert!(commands.contains(&"--strict-mcp-config".into()));
        assert!(
            commands
                .windows(2)
                .any(|w| w[0] == "--settings" && w[1].contains("\"ask\":[\"Bash\"]"))
        );
    }

    #[test]
    fn invalid_model_and_effort_cannot_inject_cli_flags() {
        let mut req = request("read");
        req.model = Some("--dangerously-skip-permissions".into());
        req.effort = Some("--dangerously-skip-permissions".into());
        let args = args(&ClaudeCode.command(&req));
        assert!(!args.contains(&"--dangerously-skip-permissions".into()));
        assert!(!args.contains(&"--model".into()));
        assert!(!args.contains(&"--effort".into()));
    }
}
