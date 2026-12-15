"""Synthetic evidence tests. No CLI, network, browser or model needed."""
import importlib.util
import json
import os
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import Mock, patch

module = Path(__file__).resolve().parents[1] / "scripts/verify-browser-parity.py"
spec = importlib.util.spec_from_file_location("probe", module)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


def content(text, **extra):
    return {"content": [{"type": "text", "text": text}], **extra}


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

    def test_only_the_installed_launcher_and_verified_records_are_accepted(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            probe.write(project / probe.LAUNCHER, "real")
            for name, (file, key) in probe.CONFIGS.items():
                arg = str(project / probe.LAUNCHER) if name == "amp" else probe.LAUNCHER
                record = {"command": "node", "args": [arg]}
                text = json.dumps({key: {"browser": record}})
                if name == "codex":
                    text = f'[mcp_servers.browser]\ncommand = "node"\nargs = ["{arg}"]'
                probe.write(project / file, text)
            probe.verify(project, b"real")
            with self.assertRaisesRegex(probe.Blocked, "launcher mismatch"):
                probe.verify(project, b"substitute")
            file, key = probe.CONFIGS["amp"]
            probe.write(project / file, json.dumps({key: {"browser": {"command": "node", "args": [probe.LAUNCHER]}}}))
            with self.assertRaisesRegex(probe.Blocked, "amp record"):
                probe.verify(project, b"real")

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
