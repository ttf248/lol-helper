"""Windows release startup benchmark. Requires a built dist, Cargo and PostgreSQL with pg_trgm."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import statistics
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests/fixtures"
CARGO = ROOT / "src-tauri"
ENC = {"encoding": "utf-8"}
CREATE_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def replace_once(source, marker, replacement):
    if source.count(marker) != 1:
        raise ValueError(f"Benchmark injection point changed: {marker}")
    return source.replace(marker, replacement)


def build_host(work):
    src = work / "src-tauri"
    src.mkdir()
    for directory in ("src", "icons", "capabilities"):
        shutil.copytree(CARGO / directory, src / directory)
    for name in ("Cargo.toml", "Cargo.lock"):
        shutil.copyfile(CARGO / name, src / name)
    # Keep League and the installed app's singleton, database and WebView profiles isolated.
    (src / "build.rs").write_text("fn main() { tauri_build::build(); }", **ENC)
    manifest = src / "Cargo.toml"
    toml = manifest.read_text(**ENC)
    if toml.count('name = "local-test-lab"') != 2:
        raise ValueError("Cargo package or binary name changed")
    toml = toml.replace('name = "local-test-lab"', 'name = "frank-desktop-qa"')
    manifest.write_text(
        replace_once(
            toml, 'name = "local_test_lab_lib"', 'name = "frank_desktop_qa_lib"'
        ),
        **ENC,
    )
    config = json.loads((CARGO / "tauri.conf.json").read_text(**ENC))
    config["identifier"] = "cn.frankqa.isolateddesktop"
    main = next(w for w in config["app"]["windows"] if w["label"] == "mainWindow")
    main.update(visible=False, focus=False, skipTaskbar=True)
    (src / "tauri.conf.json").write_text(json.dumps(config), **ENC)
    # Production Windows main uses the GUI subsystem and discards stdout.
    (src / "src/main.rs").write_text(
        "fn main() { frank_desktop_qa_lib::run(); }", **ENC
    )
    lcu = src / "src/lcu.rs"
    source = lcu.read_text(**ENC)
    start_supervisor = "manager.ensure_supervisor_running(app);"
    if source.count(start_supervisor) != 2:
        raise ValueError("LCU startup entry points changed")
    source = source.replace(start_supervisor, "let _ = (manager, app);")
    marker = "pub fn listen_for_client_start(app: AppHandle, manager: LcuState<'_>) {"
    lcu.write_text(
        replace_once(
            source, marker, marker + "\n    crate::qa::background_ready(app.clone());"
        ),
        **ENC,
    )
    lib = src / "src/lib.rs"
    source = replace_once(lib.read_text(**ENC), "mod startup;", "mod startup;\nmod qa;")
    source = replace_once(
        source,
        "    startup::begin();",
        """    if std::env::var_os("FRANK_QA_SCHEMA_ONLY").is_some() {
        DatabaseState::configured().ensure_schema().await.unwrap();
        return;
    }
    startup::begin();""",
    )
    marker = "            startup::startup_milestone,"
    lib.write_text(
        replace_once(
            source,
            marker,
            marker
            + "\n            qa::qa_script, qa::qa_profile, qa::qa_ready, qa::qa_report,",
        ),
        **ENC,
    )
    shutil.copyfile(FIXTURES / "startup-probe.rs", src / "src/qa.rs")
    shutil.copytree(ROOT / "dist", work / "dist")
    html = work / "dist/src/main/index.html"
    probe = (FIXTURES / "startup-probe.js").read_text(**ENC)
    html.write_text(
        replace_once(
            html.read_text(**ENC), "<head>", f"<head><script>{probe}</script>"
        ),
        **ENC,
    )
    target = CARGO / "target"
    subprocess.run(
        [
            "cargo",
            "build",
            "--release",
            "--manifest-path",
            str(manifest),
            "--features",
            "tauri/custom-protocol",
            "--bin",
            "frank-desktop-qa",
        ],
        env={**os.environ, "CARGO_TARGET_DIR": str(target)},
        check=True,
    )
    exe = work / "frank-desktop-qa.exe"
    shutil.copyfile(target / "release" / exe.name, exe)
    return exe


def quiet(args, env=None):
    # PostgreSQL and WebView2 spawn descendants; an inherited pipe can outlive the command.
    with tempfile.TemporaryFile() as output:
        result = subprocess.run(
            list(map(str, args)),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            timeout=90,
            creationflags=CREATE_HIDDEN,
        )
        output.seek(0)
        text = output.read().decode("utf-8", errors="replace")
    if result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} failed: {text[-800:]}")
    return text


def measure(work, pg, exe, samples):
    data, log = work / "cluster", work / "postgres.log"
    secret = secrets.token_hex(24)
    pw = work / "cluster-password"
    pw.write_text(secret, **ENC)
    try:
        quiet(
            [
                pg / "initdb.exe",
                "-D",
                data,
                "-U",
                "qa",
                "-E",
                "UTF8",
                "--locale=C",
                "--auth=scram-sha-256",
                "--pwfile",
                pw,
            ]
        )
    finally:
        pw.unlink(missing_ok=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    ctl = [pg / "pg_ctl.exe", "-D", data, "-w"]
    quiet(
        [*ctl, "-l", log, "-o", f"-h 127.0.0.1 -p {port} -c log_statement=all", "start"]
    )
    try:
        psql = [
            pg / "psql.exe",
            "-X",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            "127.0.0.1",
            "-p",
            str(port),
            "-U",
            "qa",
            "-d",
            "postgres",
        ]
        seed_env = {**os.environ, "PGPASSWORD": secret}
        env = {
            **os.environ,
            "FRANK_DATABASE_URL": f"postgresql://qa:{secret}@127.0.0.1:{port}/postgres",
            "LOCALAPPDATA": str(work / "local"),
            "APPDATA": str(work / "roaming"),
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": "--disable-background-networking --disable-renderer-backgrounding --disable-background-timer-throttling",
        }
        for directory in ("local", "roaming"):
            (work / directory).mkdir()
        env["FRANK_QA_START_MS"] = str(time.time_ns() // 1_000_000)
        schema_env = {**env, "FRANK_QA_SCHEMA_ONLY": "1"}
        quiet([exe], schema_env)
        # Emulate a v5 deployment, then use the normal Rust migration entry point again.
        quiet(
            [
                *psql,
                "-c",
                "DROP INDEX idx_summoners_recent, idx_match_players_recent; DELETE FROM schema_migrations WHERE version=6",
            ],
            seed_env,
        )
        quiet([exe], schema_env)
        check = quiet(
            [
                *psql,
                "-Atc",
                "SELECT count(*) FROM schema_migrations WHERE version=6 AND to_regclass('idx_summoners_recent') IS NOT NULL AND to_regclass('idx_match_players_recent') IS NOT NULL",
            ],
            seed_env,
        )
        if check.strip() != "1":
            raise RuntimeError("v5 migration failed")
        quiet([*psql, "-f", FIXTURES / "startup-seed.sql"], seed_env)
        subprocess.run(
            [
                "cargo",
                "test",
                "--manifest-path",
                str(CARGO / "Cargo.toml"),
                "failed_auth_keeps_active_pool",
                "--",
                "--ignored",
            ],
            env={**os.environ, "FRANK_QA_DATABASE_URL": env["FRANK_DATABASE_URL"]},
            check=True,
        )
        print("Fresh database and v5 upgrade verified", flush=True)
        early_env = {
            **env,
            "WEBVIEW2_USER_DATA_FOLDER": str(work / "early-close"),
            "FRANK_QA_EARLY_CLOSE": "1",
        }
        if "EARLY_CLOSE_OK" not in quiet([exe], early_env):
            raise RuntimeError(
                "Early main close did not leave a working background window"
            )
        print("Immediate close and tray background verified", flush=True)
        for mode in ("fresh", "existing"):
            timings = []
            for i in range(samples):
                profile = work / f"webview-{i if mode == 'fresh' else samples - 1}"
                env["WEBVIEW2_USER_DATA_FOLDER"] = str(profile)
                offset = log.stat().st_size
                env["FRANK_QA_START_MS"] = str(time.time_ns() // 1_000_000)
                output = quiet([exe], env)
                with log.open("rb") as f:
                    f.seek(offset)
                    sql = len(
                        re.findall(rb"LOG:\s+(?:statement:|execute [^:]+:)", f.read())
                    )
                row = json.loads(
                    next(x for x in output.splitlines() if x.startswith("{"))
                )
                if not row["passed"]:
                    raise RuntimeError(row)
                timings.append(row["readyMs"])
                print(json.dumps(dict(row, mode=mode, run=i + 1, sql=sql)), flush=True)
            ordered = sorted(timings)
            p95 = ordered[(95 * samples + 99) // 100 - 1]
            print(
                f"{mode} ready_ms median={statistics.median(ordered)} p95={p95} worst={max(ordered)}",
                flush=True,
            )
    finally:
        quiet([*ctl, "-m", "fast", "stop"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--pg-bin", type=Path, default=Path(shutil.which("pg_ctl.exe") or ".").parent
    )
    parser.add_argument("--samples", type=int, default=10)
    args = parser.parse_args()
    if os.name != "nt" or args.samples < 1 or not (args.pg_bin / "pg_ctl.exe").exists():
        parser.error(
            "use Windows, a positive sample count and --pg-bin pointing to PostgreSQL bin"
        )
    with tempfile.TemporaryDirectory(
        prefix="frank-startup-", ignore_cleanup_errors=True
    ) as name:
        work = Path(name)
        measure(work, args.pg_bin, build_host(work), args.samples)
