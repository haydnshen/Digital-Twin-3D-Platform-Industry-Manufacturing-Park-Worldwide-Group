from __future__ import annotations

from pathlib import Path


BLACKLIST = (
    "rm -rf",
    "rm -f",
    "sudo rm",
    "shred",
    "del /f",
    "format ",
    "format-volume",
    "mkfs",
    "chmod 777",
    "chown",
    "> /dev/sda",
    "dd if=",
)


def verify_security_command(command: str) -> bool:
    """Block dangerous shell commands before an automation wrapper executes them."""
    cmd_lower = command.lower()
    if any(word in cmd_lower for word in BLACKLIST):
        return False
    if "../" in command or "..\\" in command:
        return False
    if command.strip() in {"/", "\\"}:
        return False
    return True


def verify_project_path(file_path: str, project_root: str | Path) -> bool:
    """Ensure generated writes stay inside the current project tree."""
    root = Path(project_root).resolve()
    target = (root / file_path).resolve() if not Path(file_path).is_absolute() else Path(file_path).resolve()
    return root == target or root in target.parents


def guard_action(action: dict, project_root: str | Path) -> tuple[bool, str]:
    """Validate an automation JSON action before execution."""
    action_type = action.get("action")
    if action_type == "execute_command":
        command = str(action.get("command", ""))
        if not verify_security_command(command):
            return False, "blocked unsafe command"
    if action_type == "write_file":
        file_path = str(action.get("file_path", ""))
        if not verify_project_path(file_path, project_root):
            return False, "blocked write outside project"
    return True, "ok"
