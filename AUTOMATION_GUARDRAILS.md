# Automation Guardrails

This project uses strict safety guardrails before automated topic-layer development.

## Strict Command Blacklist

Never generate, call, or execute commands containing destructive deletion, disk formatting, broad permission changes, credential exposure, or path overflow.

Blocked examples:

- `rm -rf`
- `rm -f`
- `sudo rm`
- `shred`
- `del /f`
- `del /f /s /q`
- `format`
- `Format-Volume`
- `mkfs`
- `chmod 777`
- `chown`
- `dd if=`
- `> /dev/sda`

## Access And Credentials

- Do not modify system hosts files or registry.
- Do not hardcode API keys, passwords, or tokens.
- Code must read secrets from environment variables.
- Do not write outside this project unless the user explicitly asks and the target is safe.

## Zero-Hallucination Protocol

- Before introducing a third-party dependency, verify that it exists in the local environment or official package metadata.
- If command syntax or framework API usage is uncertain, check official help or local documentation first.
- Do not invent package names, API names, function parameters, or command flags.

## Pre-Execution Double Check

Before running a command or writing a file, verify:

- the target path stays inside the current project unless explicitly approved by the user;
- the command does not contain blacklisted patterns;
- the operation cannot cause obvious infinite recursion or uncontrolled loops;
- the change is incremental and keeps the project buildable.

## Non-Blocking Refactor Rule

- Prefer precise, local patches.
- Do not fully rewrite large files unless unavoidable.
- If a complex block would exceed about 40 lines of heavy logic, add a compiling TODO stub and move on to integration skeletons.
- Keep the project compiling first; deepen algorithms after the skeleton is stable.
