"""Synthetic evidence tests. No CLI, network, browser or model needed."""
import importlib.util
import json
import os
import tempfile
import unittest
from contextlib import chdir, nullcontext
from pathlib import Path
from unittest.mock import Mock, call, patch

module = Path(__file__).resolve().parents[1] / "scripts/verify-browser-parity.py"
spec = importlib.util.spec_from_file_location("probe", module)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


def content(text, **extra):
    return {"content": [{"type": "text", "text": text}], **extra}


PLAYWRIGHT_NAMES = ["PLAYWRIGHT_MCP_HEADLESS", "PLAYWRIGHT_MCP_ISOLATED", "PLAYWRIGHT_MCP_SANDBOX"]
LAUNCHER = "scripts/browser-mcp-launcher.cjs"


def codex_table(record):
    fields = [f"{key} = {json.dumps(value)}" for key, value in record.items()]
    return "\n".join(["[mcp_servers.browser]", *fields, ""])


class BrowserProfiles(unittest.TestCase):
    def setUp(self):
        work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(chdir(work))
        self.enterContext(patch.dict(os.environ))
        self.enterContext(patch.object(probe, "WORK", work))
        self.command = self.enterContext(patch.object(probe, "command"))
        self.project = work / "generated"
        probe.write(self.project / LAUNCHER, "real")
        self.entries = {}
        for name, (file, key) in probe.CONFIGS.items():
            arg = str(self.project / LAUNCHER) if name == "amp" else LAUNCHER
            record = {"command": "node", "args": [arg]}
            if name == "codex":
                record["env_vars"] = PLAYWRIGHT_NAMES
                text = codex_table(record) + '[mcp_servers.memory]\ncommand = "memory"\n'
            else:
                text = json.dumps({key: {"browser": record, "memory": {"command": "memory"}}})
            self.entries[name] = record
            probe.write(self.project / file, text)

    def test_only_the_installed_launcher_and_verified_records_are_accepted(self):
        probe.verify(self.project, b"real")
        with self.assertRaisesRegex(probe.Blocked, "launcher mismatch"):
            probe.verify(self.project, b"substitute")
        for name in ("amp", "claude", "cursor-agent"):
            file, key = probe.CONFIGS[name]
            path = self.project / file
            original = path.read_text()
            wrong = LAUNCHER if name == "amp" else str(self.project / LAUNCHER)
            for change in ({"args": [wrong]}, {"env_vars": PLAYWRIGHT_NAMES}, {"env": {"EXTRA": "value"}}):
                with self.subTest(name=name, change=change):
                    probe.write(path, json.dumps({key: {"browser": self.entries[name] | change}}))
                    with self.assertRaisesRegex(probe.Blocked, name + " record"):
                        probe.verify(self.project, b"real")
            probe.write(path, original)

    def test_codex_requires_the_exact_record(self):
        file, key = probe.CONFIGS["codex"]
        entry = self.entries["codex"]
        names = PLAYWRIGHT_NAMES
        invalid = [
            {"command": "node", "args": [LAUNCHER]},
            entry | {"env_vars": names[:-1]},
            entry | {"env_vars": names + ["EXTRA"]},
            entry | {"env_vars": names[:-1] + ["PLAYWRIGHT_MCP_OTHER"]},
            entry | {"env_vars": names[::-1]},
            entry | {"env.PLAYWRIGHT_MCP_HEADLESS": "true"},
            entry | {"command": "other"},
            entry | {"args": ["other.cjs"]},
            entry | {"args": [LAUNCHER, "--extra"]},
        ]
        for record in invalid:
            with self.subTest(record=record):
                path = self.project / file
                probe.write(path, codex_table(record))
                with self.assertRaisesRegex(probe.Blocked, "codex record"):
                    probe.verify(self.project, b"real")
                with self.assertRaises(probe.Blocked):
                    probe.verify_profile(path, key, entry)

    def test_profiles_preserve_only_the_complete_browser_entry_and_launcher(self):
        for name, (file, key) in probe.CONFIGS.items():
            with self.subTest(name=name):
                _, cwd = probe.profile(name, self.project)
                self.assertEqual((cwd / LAUNCHER).read_bytes(), b"real")
                self.assertEqual(probe.read(cwd / file)[key], {"browser": self.entries[name]})

    def test_profile_rejects_an_extra_server_even_with_an_intact_browser(self):
        for name, (file, key) in probe.CONFIGS.items():
            with self.subTest(name=name):
                path = probe.WORK / name / "project" / file
                probe.write(path, (self.project / file).read_text())
                with self.assertRaises(probe.Blocked):
                    probe.verify_profile(path, key, self.entries[name])

    def test_tampering_during_copy_blocks_the_client_before_launch(self):
        write = probe.write

        def add_server(path, text):
            write(path, text + '\n[mcp_servers.extra]\ncommand = "extra"\n')

        with patch.object(probe.shutil, "which", return_value="/tools/codex"), \
                patch.object(probe, "write", side_effect=add_server):
            with self.assertRaises(probe.Blocked):
                probe.client("codex", self.project, {})
        self.command.assert_called_once_with("git", "init", "-q")

    def test_cursor_enables_browser_before_listing_tools_in_its_trusted_git_project(self):
        result = {}
        tools = "- browser_navigate URL\n- browser_snapshot page\n- browser_close tab\n"
        responses = iter(["", "version", "browser needs approval", "", tools])

        def command(*args):
            self.assertEqual(Path.cwd(), probe.WORK / "cursor-agent/project")
            return next(responses)

        self.command.side_effect = command
        with patch.object(probe.shutil, "which", return_value="/tools/cursor-agent"):
            probe.client("cursor-agent", self.project, result)
        self.assertEqual(self.command.call_args_list, [
            call("git", "init", "-q"),
            call("cursor-agent", "--version"),
            call("cursor-agent", "--trust", "mcp", "list"),
            call("cursor-agent", "--trust", "mcp", "enable", "browser"),
            call("cursor-agent", "--trust", "mcp", "list-tools", "browser"),
        ])
        self.assertTrue(result["approved"])
        self.assertTrue(result["connected"])
        self.assertEqual(result["tools"], 3)


class BrowserEvidence(unittest.TestCase):
    def test_runtime_mounts_exclude_private_parent_directories(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            npm = home / ".local/lib/node_modules/npm"
            probe.write(npm / "bin/npm-cli.js", "")
            probe.write(npm / "package.json", '{"name":"npm"}')
            for prefix in [home, home / ".local"]:
                node = prefix / "bin/node"
                probe.write(node, "")
                tools = {"node": node, "npm": npm / "bin/npm-cli.js"}
                mounts = {}
                with patch.object(probe.shutil, "which", side_effect=tools.get):
                    probe.node_runtime(mounts.__setitem__)
                self.assertEqual(set(mounts), {node, npm})
                with self.assertRaisesRegex(probe.Blocked, "cursor-agent installation"):
                    probe.cursor_runtime(prefix / "bin/cursor-agent", mounts.__setitem__)
            folder = home / "cursor-agent/versions/2026.12.10-abc"
            probe.write(folder / "package.json", '{"name":"@anysphere/agent-cli-runtime"}')
            for item in ["cursor-agent", "index.js", ".npmrc", ".running/pid", "private.txt"]:
                probe.write(folder / item, "")
            mounts = {}
            probe.cursor_runtime(folder / "cursor-agent", mounts.__setitem__)
            self.assertEqual(set(mounts), {folder / f for f in ["cursor-agent", "index.js", "package.json"]})

    def test_codex_retry_cannot_override_the_generated_record(self):
        connected = {"connected": True}
        good = {"read": True, "close": True}
        with patch.dict(os.environ, {}, clear=True), patch.object(probe.socket, "if_nameindex", return_value=[(1, "lo")]), \
                patch.object(probe, "rpc", side_effect=probe.Blocked("browser sandbox")) as rpc:
            attempts = probe.browser_checks(probe.codex_channel)
        self.assertEqual([call.args for call in rpc.call_args_list], [("codex", "app-server")] * 2)
        report = {"setup": "verified", "direct": [good], "claude": connected, "cursor-agent": connected,
                  "codex": {"appServer": attempts, "diagnostic": good}}
        self.assertFalse(probe.local_success(report))

    def test_rpc_identity_and_errors(self):
        ok = {"id": 2, "result": content("ok")}
        self.assertEqual(probe.result_for(ok, 2), ok["result"])
        for event in [ok | {"id": 1}, ok | {"error": {}}, {"id": 2, "error": {}}]:
            with self.assertRaises(probe.Blocked):
                probe.result_for(event, 2)

    def read(self, snapshot, close=content("closed")):
        call = Mock(side_effect=[content("probe-secret"), snapshot, close])
        with patch.object(probe, "page", return_value=nullcontext(("http://127.0.0.1/path", "probe-secret"))):
            row = probe.attempt(lambda r: probe.read_page(call, r), {})
        self.assertEqual([a.args[0] for a in call.call_args_list],
                         ["browser_navigate", "browser_snapshot", "browser_close"])
        return row

    def test_only_the_snapshot_counts(self):
        self.assertEqual(self.read(content("text: probe-secret")), {"navigation": True, "read": True, "close": True})
        for wrong in [content("probe-secret-other"), content("unrelated"), content("probe-secret", isError=True)]:
            row = self.read(wrong)
            self.assertNotIn("read", row)
            self.assertTrue(row["close"])
        self.assertEqual(self.read(content("probe-secret"), content("failed", isError=True))["close"], "tool error")

    def test_discovery_cannot_prove_reading(self):
        row = {}
        probe.check_tools(probe.TOOLS, row)
        self.assertNotIn("read", row)
        with self.assertRaises(probe.Blocked):
            probe.check_tools({"parity_ping"}, {})
        good = {"read": True, "close": True}
        report = {"setup": "verified", "direct": [good], "cursor-agent": row, "claude": row,
                  "codex": {"appServer": [row]}}
        self.assertFalse(probe.local_success(report))
        report["codex"]["appServer"].append(good)
        self.assertTrue(probe.local_success(report))

    def test_stalled_pipe_is_not_called_again(self):
        call = Mock(side_effect=TimeoutError())
        with patch.object(probe, "page", return_value=nullcontext(("http://127.0.0.1/path", "probe-secret"))):
            result = probe.attempt(lambda row: probe.read_page(call, row), {})
        self.assertEqual(call.call_count, 1)
        self.assertEqual(result, {"blocked": "timeout", "close": "timeout"})

    def test_retry_only_for_explicit_sandbox_failure_in_isolation(self):
        for error in [TimeoutError(), probe.Blocked("tool error"), probe.Blocked("RPC error")]:
            run = Mock(side_effect=error)
            result = probe.browser_checks(run)
            self.assertEqual(run.call_count, 1)
            self.assertIn("blocked", result[0])
        run = Mock(side_effect=probe.Blocked("browser sandbox"))
        with patch.object(probe.socket, "if_nameindex", return_value=[(1, "lo"), (2, "eth0")]):
            with self.assertRaises(probe.Blocked):
                probe.browser_checks(run)
        self.assertEqual(run.call_count, 1)
        with patch.dict(os.environ, {}, clear=True), patch.object(probe.socket, "if_nameindex", return_value=[(1, "lo")]):
            self.assertEqual(len(probe.browser_checks(run)), 2)
            self.assertNotIn("PLAYWRIGHT_MCP_SANDBOX", os.environ)
        with self.assertRaisesRegex(probe.Blocked, "browser sandbox"):
            probe.tool_text(content("The SUID sandbox helper binary failed", isError=True))


if __name__ == "__main__":
    unittest.main()
