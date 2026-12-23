#!/usr/bin/env python3
"""PreToolUse hook: keep tests and dev runs away from the live data/ folder,
and pip installs out of the system Python. See "Hard rules" in CLAUDE.md.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shellparse import SHELLS, parse  # noqa: E402

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
LIVE_DATA = os.path.join(REPO, "data")
# Everything that imports main.py, which writes to data/ on import.
IMPORTS_MAIN = re.compile(r"dev_web\.py|test_main|test_api|unittest(\s+discover)?\s*$|unittest\s+-|"
                          r"unittest\s+discover|\bpytest\b(?!.*test_(voice_stats|rules))")

DATA_MESSAGE = ("Blocked: this would run against the live data/ folder. Mount a scratch directory: "
                "add -v /some/scratch/dir:/app/data (for dev_web.py: a copy of data/).")
PIP_MESSAGE = ("Blocked: install Python packages only inside a virtual environment "
               "(.venv/bin/pip install ..., or source .venv/bin/activate first).")


def is_live(path):
    path = os.path.realpath(path)
    return path == LIVE_DATA or path.startswith(LIVE_DATA + os.sep)


def mounts(cmd):
    """(source, target, read_only) of every bind mount in a docker run command."""
    args, result, i = cmd.argv, [], 0
    while i < len(args):
        arg, value, kind = args[i], None, None
        if arg in ("-v", "--volume", "--mount"):
            kind, value = arg, args[i + 1] if i + 1 < len(args) else ""
            i += 1
        elif arg.startswith(("--volume=", "--mount=")):
            kind, value = arg.split("=", 1)
        elif re.match(r"^-v.", arg):
            kind, value = "-v", arg[2:].lstrip("=")
        if kind and kind.startswith("--mount"):
            fields = dict(p.split("=", 1) if "=" in p else (p, "true") for p in value.split(","))
            source = fields.get("source", fields.get("src", ""))
            target = fields.get("target", fields.get("destination", fields.get("dst", "")))
            result.append((source, target, "readonly" in fields or "ro" in fields))
        elif kind:
            parts = value.split(":")
            if len(parts) >= 2:
                result.append((parts[0], parts[1], "ro" in ":".join(parts[2:]).split(",")))
        i += 1
    return [(cmd.path(s) if s.startswith(("/", ".", "~", "@@")) else s, os.path.normpath(t or "/"), ro)
            for s, t, ro in result]


def docker_touches_live_data(cmd):
    args = cmd.argv[1:]
    line = " ".join(args)
    if args[:1] == ["run"] or args[:2] == ["container", "run"]:
        found = mounts(cmd)
        data = [m for m in found if m[1] == "/app/data"]
        if data:
            return any(is_live(source) and not ro for source, _, ro in data)
        # The repo mounted without a data mount on top brings the live data along.
        return any(os.path.isabs(source) and not ro and is_live(os.path.join(source, "data"))
                   for source, _, ro in found)
    if "exec" in args or ("compose" in args and "run" in args):
        # These containers have the live data/ mounted.
        return bool(IMPORTS_MAIN.search(line))
    return False


def check(command, cwd):
    commands = parse(command, cwd)
    venv_active = False
    for cmd in commands:
        if cmd.name in ("source", ".") and any(a.endswith("bin/activate") for a in cmd.argv[1:]):
            venv_active = True
        if cmd.name == "docker" and docker_touches_live_data(cmd):
            return DATA_MESSAGE
        if re.match(r"^(python[\d.]*|pytest)$", cmd.name):
            line = " ".join(cmd.argv)
            inside_repo = os.path.realpath(cmd.cwd).startswith(REPO)
            if (inside_repo or REPO in line) and "-c" not in cmd.argv[1:2] and IMPORTS_MAIN.search(line):
                return DATA_MESSAGE + " These need Python 3.10+, so run them in the container."
        if is_system_pip(cmd) and not venv_active:
            return PIP_MESSAGE
    return None


def is_system_pip(cmd):
    if re.match(r"^pip[\d.]*$", cmd.name):
        installs = "install" in cmd.argv[1:3]
    elif re.match(r"^python[\d.]*$", cmd.name):
        installs = cmd.argv[1:4] == ["-m", "pip", "install"]
    else:
        return False
    if not installs:
        return False
    if "/" in cmd.argv[0]:
        prefix = os.path.dirname(os.path.dirname(cmd.path(cmd.argv[0])))
        return not (os.path.basename(prefix) == ".venv" or os.path.exists(os.path.join(prefix, "pyvenv.cfg")))
    return True


if __name__ == "__main__":
    event = json.load(sys.stdin)
    reason = check(event.get("tool_input", {}).get("command", ""), event.get("cwd") or REPO)
    if reason:
        print(reason, file=sys.stderr)
        sys.exit(2)
