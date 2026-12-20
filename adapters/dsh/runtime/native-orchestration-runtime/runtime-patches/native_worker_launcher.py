"""Launch one existing native engine with its configured environment.
No model keys are returned over the control protocol.
"""
from pathlib import Path
import os
import json
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeygeen_workbench.native import environment

HOME = Path.home()
KEEYGEEN_HOME = Path(os.environ.get("KEEYGEEN_HOME", HOME / "keeygcn"))
PYTHONS = {
    "keeygeen": os.environ.get("KEEYGEEN_PYTHON", str(KEEYGEEN_HOME / ".venv/bin/python")),
    "pentestgpt": os.environ.get("PENTESTGPT_PYTHON", str(HOME / "PentestGPT/pentestgpt_agent/.venv/bin/python")),
    "pentestagent": os.environ.get("PENTESTAGENT_PYTHON", str(HOME / "pentestagent/venv/bin/python")),
}
def main():
    if sys.argv[1:] == ["--export-settings"]:
        env = environment()
        print(json.dumps({"baseUrl": env.get("OPENAI_BASE_URL", ""), "apiKey": env.get("OPENAI_API_KEY", ""), "model": env.get("OPENAI_MODEL", ""), "effort": env.get("KEEYGEEN_REASONING_EFFORT", "max"), "contextWindow": int(env.get("KEEYGEEN_CONTEXT_WINDOW", "1048576")), "maxOutputTokens": int(env.get("KEEYGEEN_MAX_OUTPUT_TOKENS", "32768"))}))
        return
    backend, state_file, workspace = sys.argv[1:4]
    if backend not in PYTHONS:
        raise ValueError("Unknown native backend")
    work = Path(workspace).resolve(strict=True)
    state = Path(state_file).resolve()
    state.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    env = environment()
    if os.environ.get("KEEYGEEN_NATIVE_SETTINGS"):
        from keeygeen_workbench.native_settings import apply_settings
        config = json.loads(Path(os.environ["KEEYGEEN_NATIVE_SETTINGS"]).read_text())
        env = apply_settings(env, backend, config)
    # Distinct SDK state/cache per instance; model credentials remain in environment.
    if backend == "pentestgpt":
        config = state.parent / "claude"
        config.mkdir(exist_ok=True, mode=0o700)
        env["CLAUDE_CONFIG_DIR"] = str(config)
    env["KEEYGEEN_PROTOCOL_STATE"] = str(state.parent / "protocol-history.json")
    env["PYTHONUNBUFFERED"] = "1"
    os.chdir(work)
    os.execve(PYTHONS[backend], [PYTHONS[backend], "-m",
        "keeygeen_workbench.workbench_worker", backend, str(state), str(work)], env)
if __name__ == "__main__":
    main()
