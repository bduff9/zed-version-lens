use zed_extension_api::{self as zed, Result};

struct VersionLensExtension;

impl zed::Extension for VersionLensExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        language_server_id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        match language_server_id.as_ref() {
            "version-lens" => {
                // Check if Node.js is available in PATH
                if let Some(node_path) = worktree.which("node") {
                    // Pass the script directly to Node.js using -e flag
                    // This avoids filesystem write issues in Zed's sandbox
                    Ok(zed::Command {
                        command: node_path,
                        args: vec![
                            "-e".to_string(),
                            include_str!("../language-server.js").to_string()
                        ],
                        env: worktree.shell_env(),
                    })
                } else {
                    Err("Version Lens requires Node.js to be installed and available in PATH".to_string())
                }
            }
            _ => Err(format!("Unknown language server: {}", language_server_id.as_ref()))
        }
    }
}

zed::register_extension!(VersionLensExtension);
