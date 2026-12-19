"""Run database integration tests against an isolated temporary PostgreSQL cluster."""
from pathlib import Path
import os
import secrets
import socket
import subprocess
import sys
import tempfile

pg = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(prefix="frank-pg-") as tmp:
    work = Path(tmp)
    data = work / "data"
    secret = secrets.token_hex(16)
    password = work / "password"
    password.write_text(secret, encoding="ascii")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    subprocess.run([pg / "initdb.exe", "-D", data, "-U", "qa", "-A", "scram-sha-256",
                    "--pwfile", password, "--locale=C", "-E", "UTF8"], check=True)
    ctl = [pg / "pg_ctl.exe", "-D", data, "-w"]
    subprocess.run(ctl + ["-l", work / "server.log", "-o", f"-h 127.0.0.1 -p {port}", "start"], check=True)
    try:
        env = dict(os.environ, FRANK_QA_DATABASE_URL=f"postgresql://qa:{secret}@127.0.0.1:{port}/postgres")
        subprocess.run(["cargo", "test", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
                        "--lib", "--", "--include-ignored", "--skip", "live_lcu_history_contract", "--test-threads=1", "--nocapture"],
                       env=env, check=True)
    finally:
        subprocess.run(ctl + ["stop", "-m", "fast"], check=True)
