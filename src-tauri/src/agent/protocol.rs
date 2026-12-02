//! Messages exchanged with the Claude CLI over its bidirectional stream.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Deserialize, PartialEq)]
pub struct PermissionRequest {
    pub tool_name: String,
    pub input: Value,
    pub tool_use_id: Option<String>,
    pub permission_suggestions: Option<Vec<Value>>,
}

#[derive(Debug, PartialEq)]
pub struct PendingPermission {
    pub request_id: String,
    pub request: PermissionRequest,
}

pub fn parse_permission(value: &Value) -> Result<Option<PendingPermission>, String> {
    if value["type"] != "control_request" || value["request"]["subtype"] != "can_use_tool" {
        return Ok(None);
    }
    let request_id = value["request_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or("Solicitud de permiso sin identificador")?;
    let request = serde_json::from_value(value["request"].clone()).map_err(|e| e.to_string())?;
    Ok(Some(PendingPermission {
        request_id: request_id.to_owned(),
        request,
    }))
}

pub fn initialize(request_id: &str) -> Value {
    json!({"type":"control_request","request_id":request_id,"request":{"subtype":"initialize"}})
}

pub fn user_message(prompt: &str) -> Value {
    json!({"type":"user","session_id":"default","parent_tool_use_id":null,"message":{"role":"user","content":prompt}})
}

#[derive(Debug, Serialize)]
#[serde(tag = "behavior", rename_all = "lowercase")]
pub enum Decision {
    Allow {
        #[serde(rename = "updatedInput")]
        updated_input: Value,
    },
    Deny {
        message: String,
    },
}

pub fn respond(request_id: &str, decision: Decision) -> Value {
    json!({"type":"control_response","response":{"subtype":"success","request_id":request_id,"response":decision}})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_request_and_responses_preserve_input_and_id() {
        let request = json!({"type":"control_request","request_id":"req-1","request":{"subtype":"can_use_tool","tool_name":"Write","input":{"file_path":"x","content":"hello"},"tool_use_id":"tool-1"}});
        let pending = parse_permission(&request).unwrap().unwrap();
        assert_eq!(pending.request.tool_name, "Write");
        assert_eq!(pending.request.tool_use_id.as_deref(), Some("tool-1"));
        let allowed = respond(
            &pending.request_id,
            Decision::Allow {
                updated_input: pending.request.input.clone(),
            },
        );
        assert_eq!(allowed["response"]["request_id"], "req-1");
        assert_eq!(
            allowed["response"]["response"]["updatedInput"],
            pending.request.input
        );
        let denied = respond(
            "req-1",
            Decision::Deny {
                message: "No".into(),
            },
        );
        assert_eq!(denied["response"]["response"]["behavior"], "deny");
        assert_eq!(denied["response"]["response"]["message"], "No");
    }

    #[test]
    fn validates_permission_frames_and_encodes_session_messages() {
        assert!(
            parse_permission(&json!({"type":"result"}))
                .unwrap()
                .is_none()
        );
        assert!(
            parse_permission(
                &json!({"type":"control_request","request":{"subtype":"can_use_tool"}})
            )
            .is_err()
        );
        assert_eq!(initialize("init")["request"]["subtype"], "initialize");
        assert_eq!(user_message("hola")["message"]["content"], "hola");
    }
}
