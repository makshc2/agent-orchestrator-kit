#!/usr/bin/env python3
"""Standalone Linux probe. No accounts, model calls or network beyond loopback."""
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import tomllib
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

LAUNCHER = "scripts/browser-mcp-launcher.cjs"
CODEX_ENV = ["PLAYWRIGHT_MCP_HEADLESS", "PLAYWRIGHT_MCP_ISOLATED", "PLAYWRIGHT_MCP_SANDBOX"]
CONFIGS = {
    "claude": (".mcp.json", "mcpServers"),
    "cursor-agent": (".cursor/mcp.json", "mcpServers"),
    "codex": (".codex/config.toml", "mcp_servers"),
    "amp": (".amp/settings.json", "amp.mcpServers"),
}
TOOLS = {"browser_navigate", "browser_snapshot", "browser_close"}
WORK = Path("/work")


class Blocked(Exception):
    """Only fixed, non-private diagnostic labels may leave the probe."""


def require(condition, label):
    if not condition:
        raise Blocked(label)


def read(path):
    return (tomllib if path.suffix == ".toml" else json).loads(path.read_text())


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def verify(project, template):
    require((project / LAUNCHER).read_bytes() == template, "launcher mismatch")
    for name, (file, key) in CONFIGS.items():
        arg = str(project / LAUNCHER) if name == "amp" else LAUNCHER
        record = read(project / file).get(key, {}).get("browser")
        expected = {"command": "node", "args": [arg]}
        if name == "codex":
            expected["env_vars"] = CODEX_ENV
        require(record == expected, name + " record mismatch")


def verify_profile(path, key, entry):
    require(read(path) == {key: {"browser": entry}}, "client record changed")


def command(*args, timeout=20):
    p = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    if p.returncode:
        code = re.search(r"\b(?:E[A-Z]{3,24})\b", p.stderr)
        raise Blocked(f"{Path(args[0]).name} {args[1].split('/')[-1]} exit {p.returncode}" +
                      (f" ({code[0]})" if code else ""))
    return p.stdout


def setup(report):
    os.chdir("/source")
    tgz = Path("/tmp") / command("npm", "pack", "--ignore-scripts", "--pack-destination", "/tmp").strip()
    report["sha256"] = hashlib.sha256(tgz.read_bytes()).hexdigest()
    with tarfile.open(tgz) as bundle:
        template = bundle.extractfile("package/templates/" + LAUNCHER).read()
    command("npm", "install", "--prefix", "/kit", "--ignore-scripts", "--offline", "--no-fund",
            "--no-audit", str(tgz), "/deps/commander", "/deps/picocolors")
    cli = "/kit/node_modules/.bin/agent-orchestrator-kit"
    project = WORK / "generated"
    project.mkdir()
    os.chdir(project)
    command("git", "init", "-q")
    write(project / "package.json", '{"name":"probe","version":"1.0.0","private":true}')
    command(cli, "init", "--profile", "generic", "--ci", "none")
    command(cli, "mcp-setup")
    verify(project, template)
    report["launcherSha256"] = hashlib.sha256(template).hexdigest()
    report["records"] = list(CONFIGS)
    return project


def profile(name, project):
    home = WORK / name / "home"
    cwd = WORK / name / "project"
    home.mkdir(parents=True)
    cwd.mkdir()
    os.environ.update(HOME=str(home), XDG_CONFIG_HOME=str(home / ".config"))
    os.chdir(cwd)
    command("git", "init", "-q")
    (cwd / "scripts").mkdir()
    shutil.copyfile(project / LAUNCHER, cwd / LAUNCHER)
    require((cwd / LAUNCHER).read_bytes() == (project / LAUNCHER).read_bytes(), "launcher copy mismatch")
    (cwd / "node_modules").symlink_to("/deps/node_modules")
    if name in CONFIGS:
        file, key = CONFIGS[name]
        entry = read(project / file)[key]["browser"]
        if name == "codex":
            fields = [f"{field} = {json.dumps(value)}" for field, value in entry.items()]
            write(cwd / file, "\n".join(["[mcp_servers.browser]", *fields, ""]))
        else:
            write(cwd / file, json.dumps({key: {"browser": entry}}))
        verify_profile(cwd / file, key, entry)
    return home, cwd


def package_dir():
    # Resolve one local installation, never give the container an npm cache or a user profile.
    modules = Path(__file__).resolve().parents[1] / "node_modules"
    caches = (Path.home() / ".npm/_npx").glob("*/node_modules")
    for base in [modules, *sorted(caches)]:
        manifest = base / "@playwright/mcp/package.json"
        if manifest.is_file() and read(manifest)["version"] == "0.0.87":
            return base
    raise Blocked("local @playwright/mcp 0.0.87 missing")


def node_runtime(mount):
    node = Path(shutil.which("node") or "").resolve()
    npm = Path(shutil.which("npm") or "").resolve()
    require(node.is_file(), "node missing")
    require(npm.is_file() and npm.parts[-3:] == ("npm", "bin", "npm-cli.js")
            and read(npm.parents[1] / "package.json").get("name") == "npm", "unknown npm installation")
    mount(node, "/tools/node/bin/node")
    mount(npm.parents[1], "/tools/node/lib/node_modules/npm")


def cursor_runtime(exe, mount):
    folder = exe.parent
    require(folder.parts[-3:-1] == ("cursor-agent", "versions")
            and re.fullmatch(r"\d{4}\.\d{2}\.\d{2}-[a-f0-9]+", folder.name)
            and read(folder / "package.json").get("name") == "@anysphere/agent-cli-runtime",
            "unknown cursor-agent installation")
    # Exclude .npmrc, runtime state and arbitrary sibling files.
    for path in folder.iterdir():
        if path.name in {"cursor-agent", "node", "rg", "package.json", "node_modules", "index.js"} or (
                path.is_file() and re.fullmatch(r"\d+\.index\.js|[\w.-]+\.node", path.name)):
            mount(path, "/tools/cursor/" + path.name)


def box(root, source):
    modules = package_dir()
    require(shutil.which("bwrap"), "bwrap missing")
    args = ["bwrap", "--unshare-net", "--unshare-pid", "--die-with-parent", "--new-session", "--clearenv",
            "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/run", "--tmpfs", "/work",
            "--dir", "/kit", "--dir", "/work/home", "--symlink", "usr/bin", "/bin",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64"]
    def mount(path, dest):
        require(Path(path).exists() and Path(path).resolve() == Path(path), "unsafe or missing dependency: " + dest)
        args.extend(["--ro-bind", str(path), dest])

    for directory in ["/usr", "/etc/fonts", "/etc/ld.so.cache", "/opt/google/chrome"]:
        mount(directory, directory)
    node_runtime(mount)
    for name in ["npm", "npx"]:
        args.extend(["--symlink", f"../lib/node_modules/npm/bin/{name}-cli.js", "/tools/node/bin/" + name])
    mount(Path(__file__).resolve(), "/probe.py")
    mount(source, "/source")
    for dep in ["commander", "picocolors"]:
        mount(root / "node_modules" / dep, "/deps/" + dep)
    for dep in ["@playwright/mcp", "playwright", "playwright-core"]:
        mount(modules / dep, "/deps/node_modules/" + dep)
    args.extend(["--symlink", "../@playwright/mcp/cli.js", "/deps/node_modules/.bin/playwright-mcp"])
    for name in ["claude", "cursor-agent", "codex"]:
        exe = shutil.which(name)
        if exe:
            real = Path(exe).resolve()
            if name == "cursor-agent":
                cursor_runtime(real, mount)
            else:
                mount(real, "/tools/bin/" + name)
    env = {
        "HOME": "/work/home", "PATH": "/tools/bin:/tools/node/bin:/tools/cursor:/usr/bin:/bin",
        "NO_COLOR": "1", "npm_config_offline": "true", "npm_config_update_notifier": "false",
        "OPENSPEC_TELEMETRY": "0", "DO_NOT_TRACK": "1", "GIT_ALLOW_PROTOCOL": "file",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_AUTOUPDATER": "1",
        "PLAYWRIGHT_MCP_HEADLESS": "true", "PLAYWRIGHT_MCP_ISOLATED": "true",
    }
    for key, value in env.items():
        args.extend(["--setenv", key, value])
    return args + ["--chdir", "/work", "/usr/bin/python3", "-IB", "-c",
                   "import runpy; runpy.run_path('/probe.py')['probe']()"]


def isolated():
    root = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix="browser-parity-") as tmp:
        source = Path(tmp)
        # npm pack only sees project files from its allowlist, never local settings.
        files = subprocess.check_output(["git", "ls-files", "-z", "--", "bin", "scripts", "templates",
                                         "profiles", "docs", "README.md", "LICENSE", "CHANGELOG.md",
                                         "package.json"], cwd=root).decode().split("\0")
        for file in filter(None, files):
            src = root / file
            require(not src.is_symlink(), "unexpected symlink in package sources")
            (source / file).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(src, source / file)
        result = subprocess.run(box(root, source), capture_output=True, timeout=180, env={"PATH": "/usr/bin:/bin"})
        require(result.returncode == 0, "bwrap or isolated Python failed")
        return json.loads(result.stdout)


def reason(error):
    if isinstance(error, (subprocess.TimeoutExpired, TimeoutError)):
        return "timeout"
    return str(error) if isinstance(error, Blocked) else type(error).__name__


def result_for(message, request_id):
    require(type(message.get("id")) is int and message["id"] == request_id, "wrong response id")
    require("error" not in message and isinstance(message.get("result"), dict), "RPC error")
    return message["result"]


@contextmanager
def rpc(*argv):
    process = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, text=True, start_new_session=True)
    counter = 0

    def request(method, params, notify=False):
        nonlocal counter
        counter += 1
        frame = {"method": method, "params": params}
        if argv[0] == "node":
            frame["jsonrpc"] = "2.0"
        if not notify:
            frame["id"] = counter
        print(json.dumps(frame), file=process.stdin, flush=True)
        if notify:
            return
        for line in process.stdout:
            message = json.loads(line)
            if "id" in message:
                return result_for(message, counter)
        raise Blocked("stdio closed at " + method)

    def expired(*_):
        raise TimeoutError()

    previous = signal.signal(signal.SIGALRM, expired)
    signal.alarm(50)
    try:
        yield request
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, previous)
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        except ProcessLookupError:
            process.wait()


@contextmanager
def page():
    path = "/" + secrets.token_hex(12)
    marker = "probe-" + secrets.token_hex(12)

    class Local(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != path:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(f"<p>{marker}</p>".encode())

        def log_message(self, *_):
            pass

    with HTTPServer(("127.0.0.1", 0), Local) as server:
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}{path}", marker
        finally:
            server.shutdown()
            thread.join()


def tool_text(reply):
    text = "\n".join(item["text"] for item in reply["content"] if item.get("type") == "text")
    if reply.get("isError", False) is not False:
        if re.search(r"SUID sandbox|No usable sandbox|Chromium sandboxing failed", text, re.I):
            raise Blocked("browser sandbox")
        raise Blocked("tool error")
    return text


def read_page(call, result):
    with page() as (url, marker):
        try:
            tool_text(call("browser_navigate", {"url": url}))
            result["navigation"] = True
            snapshot = tool_text(call("browser_snapshot", {}))
            require(re.search(r"(?<![\w-])" + re.escape(marker) + r"(?![\w-])", snapshot),
                    "marker missing from snapshot")
            result["read"] = True
        except TimeoutError:
            # The deadline has already fired. Do not wait for another RPC on a stalled pipe.
            result["close"] = "timeout"
            raise
        finally:
            if "close" not in result:
                try:
                    tool_text(call("browser_close", {}))
                    result["close"] = True
                except Exception as error:
                    result["close"] = reason(error)


def check_tools(names, result):
    require(TOOLS.issubset(names), "missing Browser tools")
    result.update(connected=True, tools=len(names))


def direct(result):
    with rpc("node", LAUNCHER) as send:
        init = send("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                   "clientInfo": {"name": "parity", "version": "1"}})
        result["protocol"] = init["protocolVersion"]
        send("notifications/initialized", {}, True)
        check_tools({item["name"] for item in send("tools/list", {})["tools"]}, result)
        read_page(lambda tool, args: send("tools/call", {"name": tool, "arguments": args}), result)


def attempt(run, result):
    try:
        run(result)
    except Exception as error:
        result["blocked"] = reason(error)
    return result


def browser_checks(run):
    results = [attempt(run, {"sandbox": "default"})]
    if results[0].get("blocked") == "browser sandbox":
        require([name for _, name in socket.if_nameindex()] == ["lo"], "loopback isolation unavailable")
        os.environ["PLAYWRIGHT_MCP_SANDBOX"] = "false"
        try:
            results.append(attempt(run, {"sandbox": "off requested in offline bwrap"}))
        finally:
            del os.environ["PLAYWRIGHT_MCP_SANDBOX"]
    return results


def codex_channel(result):
    # Keep the generated server record intact even if Codex filters the retry environment.
    with rpc("codex", "app-server") as send:
        send("initialize", {"clientInfo": {"name": "parity", "version": "1"},
                            "capabilities": {"experimentalApi": True}})
        send("initialized", {}, True)
        thread = send("thread/start", {"ephemeral": True, "cwd": str(Path.cwd())})["thread"]["id"]
        servers = send("mcpServerStatus/list", {"threadId": thread})["data"]
        browser = next((s for s in servers if s["name"] == "browser"), None)
        require(browser, "Browser missing from app-server")
        check_tools(browser["tools"], result)
        read_page(lambda tool, args: send("mcpServer/tool/call",
                  {"threadId": thread, "server": "browser", "tool": tool, "arguments": args}), result)


def client(name, project, result):
    require(shutil.which(name), "CLI not installed")
    home, cwd = profile(name, project)
    result["version"] = command(name, "--version").splitlines()[0]
    cmd = [name, "--trust", "mcp"] if name == "cursor-agent" else [name, "mcp"]
    before = command(*cmd, "list")
    result["before"] = "visible" if re.search(r"(?m)^browser[:\s]", before) else "not listed"
    if name == "claude":
        if "Pending approval" in before:
            result["before"] = "pending approval"
        write(home / ".claude/settings.json", '{"enabledMcpjsonServers":["browser"]}')
        after = command(*cmd, "list")
        require(re.search(r"(?m)^browser: .*\bConnected\b", after), "Browser not connected")
        result.update(approved=True, connected=True, tools=None, read=None, limit="connection only")
    elif name == "cursor-agent":
        if "needs approval" in before:
            result["before"] = "pending approval"
        command(*cmd, "enable", "browser")
        result["approved"] = True
        listed = command(*cmd, "list-tools", "browser")
        check_tools(set(re.findall(r"(?m)^- (browser_\w+)\s", listed)), result)
        result.update(read=None, limit="tools only")
    else:
        write(home / ".codex/config.toml", f'[projects."{cwd}"]\ntrust_level="trusted"\n')
        after = command(*cmd, "list")
        require(re.search(r"(?m)^browser\s+node\s+scripts/browser-mcp-launcher\.cjs\s+.*\benabled\b", after),
                "Browser not enabled")
        result["trusted"] = True
        result["appServer"] = browser_checks(codex_channel)


def versions():
    modules = Path("/deps/node_modules")
    packages = {name: read(modules / name / "package.json")["version"]
                for name in ("playwright", "@playwright/mcp")}
    return {**packages, "node": command("node", "--version").strip(),
            "npm": command("npm", "--version").strip(),
            "chrome": command("/opt/google/chrome/chrome", "--version").strip(),
            "kit": read(Path("/kit/node_modules/agent-orchestrator-kit/package.json"))["version"]}


def local_success(report):
    def read_and_closed(attempts):
        return bool(attempts and attempts[-1].get("read") is True and attempts[-1].get("close") is True)

    return (report.get("setup") == "verified" and read_and_closed(report.get("direct"))
            and report.get("claude", {}).get("connected") is True
            and report.get("cursor-agent", {}).get("connected") is True
            and read_and_closed(report.get("codex", {}).get("appServer")))


def probe():
    report = {}
    try:
        require([name for _, name in socket.if_nameindex()] == ["lo"], "loopback isolation unavailable")
        project = setup(report)
        report["setup"] = "verified"
        report["versions"] = versions()
        profile("direct", project)
        report["direct"] = browser_checks(direct)
        for name in CONFIGS:
            if name != "amp":
                report[name] = attempt(lambda result: client(name, project, result), {})
        report["amp"] = {"limit": "configuration only"}
    except Exception as error:
        report["blocked"] = reason(error)
    print(json.dumps(report))


if __name__ == "__main__":
    try:
        data = isolated()
    except Exception as error:
        data = {"blocked": reason(error)}
    data["localChecks"] = "passed" if local_success(data) else "incomplete"
    data["fourClientParity"] = "unverified"
    print(json.dumps(data, indent=2))
    sys.exit(int(data["localChecks"] != "passed"))
