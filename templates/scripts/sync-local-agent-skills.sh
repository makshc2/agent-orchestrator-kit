#!/usr/bin/env sh
# sync-local-agent-skills.sh
# Syncs .agents/ (committed) to local IDE directories (not committed)
# Run after: init, update, adding new skills
# Works with: Cursor, Claude Code, Amp Code (via VS Code settings)

set -eu
ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RESET='\033[0m'

ok()   { printf "${GREEN}  ✓${RESET} %s\n" "$1"; }
info() { printf "${CYAN}  →${RESET} %s\n" "$1"; }
warn() { printf "${YELLOW}  !${RESET} %s\n" "$1"; }

write_explicit_policy() {
  mkdir -p "$1/agents"
  printf '%s\n' 'policy:' '  allow_implicit_invocation: false' > "$1/agents/openai.yaml"
}

if [ "${1:-}" = "--owned" ]; then
  for bin in agentik-factory agent-orchestrator-kit; do
    if [ -x "$ROOT/node_modules/.bin/$bin" ]; then
      exec "$ROOT/node_modules/.bin/$bin" sync --owned
    fi
  done
  if [ -f "$ROOT/bin/agent-orchestrator.js" ]; then
    exec node "$ROOT/bin/agent-orchestrator.js" sync --owned
  fi
  echo "local agentik-factory CLI not found" >&2
  exit 1
fi

echo ""
echo "sync-local-agent-skills"
echo "-----------------------"

# ── Amp subagent skill wrappers ────────────────────────────────────────
# Amp has no file-based subagents; it loads skills from .agents/skills/.
# Generate a skill wrapper per subagent so they work in Amp too.
if [ -d .agents/subagents ]; then
  echo ""
  info "Generating Amp skill wrappers from .agents/subagents/"

  for old in .agents/skills/subagent-*; do
    [ -d "$old" ] && rm -rf "$old"
  done

  for sub in .agents/subagents/*.md; do
    [ -f "$sub" ] || continue
    NAME="$(awk '/^---$/{c++; next} c==1 && /^name:/{sub(/^name:[ \t]*/,""); print; exit}' "$sub")"
    DESC="$(awk '/^---$/{c++; next} c==1 && /^description:/{sub(/^description:[ \t]*/,""); print; exit}' "$sub")"
    if [ -z "$NAME" ] || [ -z "$DESC" ]; then
      warn "skip (no name/description): $sub"
      continue
    fi
    DIR=".agents/skills/subagent-${NAME}"
    mkdir -p "$DIR"
    {
      echo "---"
      echo "name: subagent-${NAME}"
      echo "description: ${DESC}"
      echo "---"
      echo ""
      echo "<!-- AUTO-GENERATED from ${sub} — edit the source file, then re-run this script -->"
      echo ""
      echo "CRITICAL (Amp / Cursor / Claude): Parent MUST spawn this skill as an isolated subagent with fresh context. Do not execute it in the main thread. If spawn is unavailable, STOP and report blocked — do not perform this specialist's work in the parent. Return only the structured subagent report."
      echo ""
      awk '/^---$/{c++; next} c>=2{print}' "$sub"
    } > "$DIR/SKILL.md"
    write_explicit_policy "$DIR"
    ok "$DIR/SKILL.md"
  done
fi

# ── Opsx command skills ────────────────────────────────────────────────
echo ""
info "Generating opsx skills from .agents/commands/"
for old in .agents/skills/opsx-*; do
  [ -d "$old" ] && rm -rf "$old"
done
if [ -d .agents/commands ]; then
  for cmd in .agents/commands/opsx-*.md; do
    [ -f "$cmd" ] || continue
    BASE="$(basename "$cmd" .md)"
    DESC="$(awk '
      /^---$/ { c++; next }
      c == 1 && /^description:/ {
        sub(/^description:[ \t]*/, "")
        sub(/[ \t]+$/, "")
        print
        exit
      }
    ' "$cmd")"
    if [ -z "$DESC" ]; then
      warn "skip (no description): $cmd"
      continue
    fi
    DIR=".agents/skills/${BASE}"
    mkdir -p "$DIR"
    {
      printf '%s\n' '---' "name: ${BASE}" "description: ${DESC}" '---' ''
      awk '
        /^---$/ && c < 2 { c++; next }
        c < 2 { next }
        { lines[++n] = $0 }
        END {
          start = 1
          end = n
          while (start <= end && lines[start] ~ /^[[:space:]]*$/) start++
          while (end >= start && lines[end] ~ /^[[:space:]]*$/) end--
          for (i = start; i <= end; i++) print lines[i]
        }
      ' "$cmd"
    } > "$DIR/SKILL.md"
    write_explicit_policy "$DIR"
    ok "$DIR/SKILL.md"
  done
fi

# ── Codex agents ───────────────────────────────────────────────────────
if [ -d .agents/subagents ]; then
  echo ""
  info "Generating Codex agents from .agents/subagents/"
  mkdir -p .codex/agents
  expected=""
  for sub in .agents/subagents/*.md; do
    [ -f "$sub" ] || continue
    if ! name=$(awk -v outdir=".codex/agents" -v sq="'" '
      function strip_quotes(s,    n, a, b) {
        gsub(/^[ \t]+|[ \t]+$/, "", s)
        n = length(s)
        if (n < 2) return s
        a = substr(s, 1, 1)
        b = substr(s, n, 1)
        if ((a == "\"" && b == "\"") || (a == sq && b == sq)) return substr(s, 2, n - 2)
        return s
      }
      function escape_basic(s,    i, n, c, out) {
        out = ""
        n = length(s)
        for (i = 1; i <= n; i++) {
          c = substr(s, i, 1)
          if (c == "\\") out = out "\\\\"
          else if (c == "\"") out = out "\\\""
          else if (c == "\b") out = out "\\b"
          else if (c == "\f") out = out "\\f"
          else if (c == "\r") out = out "\\r"
          else if (c == "\t") out = out "\\t"
          else out = out c
        }
        return out
      }
      function escape_line(s,    i, n, c, out) {
        out = ""
        n = length(s)
        for (i = 1; i <= n; i++) {
          c = substr(s, i, 1)
          if (c == "\\") out = out "\\\\"
          else if (c == "\"") out = out "\\\""
          else if (c == "\b") out = out "\\b"
          else if (c == "\f") out = out "\\f"
          else if (c == "\r") out = out "\\r"
          else out = out c
        }
        return out
      }
      function is_shout(line,    t) {
        t = line
        gsub(/^[ \t]+|[ \t]+$/, "", t)
        if (t == "") return 0
        while (substr(t, 1, 1) == ">") {
          t = substr(t, 2)
          sub(/^[ \t]+/, "", t)
        }
        if (t ~ /^[-*+][ \t]/) sub(/^[-*+][ \t]+/, "", t)
        else if (t ~ /^[0-9]+[.)][ \t]/) sub(/^[0-9]+[.)][ \t]+/, "", t)
        gsub(/^[ \t]+|[ \t]+$/, "", t)
        sub(/^[*_`]+/, "", t)
        sub(/[*_`]+$/, "", t)
        gsub(/^[ \t]+|[ \t]+$/, "", t)
        if (t ~ /^CRITICAL[^A-Za-z0-9]*$/) return 1
        if (t ~ /^MUST NOT[^A-Za-z0-9]*$/) return 1
        return 0
      }
      BEGIN { c = 0; name = ""; desc = ""; effort = ""; has_effort = 0; n = 0 }
      {
        line = $0
        sub(/\r$/, "", line)
        if (line == "---" && c < 2) { c++; next }
        if (c == 1) {
          if (line ~ /^name:[ \t]*/) {
            name = line
            sub(/^name:[ \t]*/, "", name)
            gsub(/^[ \t]+|[ \t]+$/, "", name)
          } else if (line ~ /^description:[ \t]*/) {
            desc = line
            sub(/^description:[ \t]*/, "", desc)
            gsub(/^[ \t]+|[ \t]+$/, "", desc)
          } else if (line ~ /^model_reasoning_effort:[ \t]*/) {
            effort = line
            sub(/^model_reasoning_effort:[ \t]*/, "", effort)
            gsub(/^[ \t]+|[ \t]+$/, "", effort)
            if (effort != "") has_effort = 1
          }
          next
        }
        if (c >= 2) {
          if (is_shout(line)) next
          n++
          lines[n] = line
        }
      }
      END {
        if (name == "" || desc == "") exit 2
        name = strip_quotes(name)
        desc = strip_quotes(desc)
        start = 1
        end = n
        while (start <= end && lines[start] ~ /^[ \t]*$/) start++
        while (end >= start && lines[end] ~ /^[ \t]*$/) end--
        if (start <= end) {
          sub(/^[ \t]+/, "", lines[start])
          sub(/[ \t]+$/, "", lines[end])
        }
        path = outdir "/" name ".toml"
        print "name = \"" escape_basic(name) "\"" > path
        print "description = \"" escape_basic(desc) "\"" > path
        print "developer_instructions = \"\"\"" > path
        if (start > end) print "" > path
        for (i = start; i <= end; i++) print escape_line(lines[i]) > path
        print "\"\"\"" > path
        if (has_effort) print "model_reasoning_effort = \"" escape_basic(strip_quotes(effort)) "\"" > path
        close(path)
        print name
      }
    ' "$sub"); then
      warn "skip (no name/description): $sub"
      continue
    fi
    [ -n "$name" ] || continue
    expected="${expected}${name}
"
    ok ".codex/agents/${name}.toml"
  done
  for old in .codex/agents/*.toml; do
    [ -f "$old" ] || continue
    base=$(basename "$old" .toml)
    if printf '%s\n' "$expected" | grep -Fxq -- "$base"; then
      continue
    fi
    rm -f "$old"
    warn "removed stale Codex agent: $old"
  done
  rmdir .codex/agents 2>/dev/null || true
fi

# ── Cursor ─────────────────────────────────────────────────────────────
echo ""
info "Syncing → .cursor/ (Cursor)"
mkdir -p .cursor/skills .cursor/rules .cursor/agents

rsync -a --delete --exclude 'subagent-*' --exclude 'opsx-*' .agents/skills/ .cursor/skills/
rm -rf .cursor/skills/subagent-* .cursor/skills/opsx-*
ok ".cursor/skills/"

for rule in .agents/rules/*.mdc; do
  [ -f "$rule" ] && cp "$rule" .cursor/rules/ && ok ".cursor/rules/$(basename "$rule")"
done

if [ -d .agents/subagents ]; then
  rsync -a --delete .agents/subagents/ .cursor/agents/
  ok ".cursor/agents/"
fi

# Cursor reads .cursor/commands/<file>.md as /<file> — flat copy.
if [ -d .agents/commands ]; then
  mkdir -p .cursor/commands
  rsync -a --delete .agents/commands/ .cursor/commands/
  ok ".cursor/commands/"
fi

if [ ! -f .mcp.json ] && [ -f .agents/mcp.json.example ]; then
  cp .agents/mcp.json.example .mcp.json
  ok ".mcp.json created from example"
elif [ ! -f .mcp.json ]; then
  warn ".mcp.json missing — create it manually (see README)"
fi

# ── Claude Code ────────────────────────────────────────────────────────
echo ""
info "Syncing → .claude/ (Claude Code)"
mkdir -p .claude/skills .claude/agents

rsync -a --delete --exclude 'subagent-*' --exclude 'opsx-*' .agents/skills/ .claude/skills/
rm -rf .claude/skills/subagent-* .claude/skills/opsx-*
ok ".claude/skills/"

if [ -d .agents/subagents ]; then
  rsync -a --delete .agents/subagents/ .claude/agents/
  ok ".claude/agents/"
fi

# Claude Code namespaces commands by subdirectory: .claude/commands/opsx/apply.md
# is what makes the documented /opsx:apply exist.
if [ -d .agents/commands ]; then
  rm -rf .claude/commands
  mkdir -p .claude/commands
  for cmd in .agents/commands/*.md; do
    [ -f "$cmd" ] || continue
    BASE="$(basename "$cmd" .md)"
    NS="${BASE%%-*}"
    REST="${BASE#*-}"
    if [ "$NS" != "$BASE" ] && [ -n "$REST" ]; then
      mkdir -p ".claude/commands/$NS"
      cp "$cmd" ".claude/commands/$NS/$REST.md"
    else
      cp "$cmd" ".claude/commands/$BASE.md"
    fi
  done
  ok ".claude/commands/"
fi

if [ -f CLAUDE.md ]; then
  cp CLAUDE.md .claude/CLAUDE.md
  ok ".claude/CLAUDE.md"
fi

# ── Amp Code ───────────────────────────────────────────────────────────
echo ""
info "Amp Code reads .agents/ directly — subagents exposed via skill wrappers"
mkdir -p .amp
if [ ! -f .amp/settings.json ] && [ -f .agents/amp.settings.json.example ]; then
  cp .agents/amp.settings.json.example .amp/settings.json
  ok ".amp/settings.json created from example"
elif [ ! -f .amp/settings.json ]; then
  warn ".amp/settings.json missing — copy from .agents/amp.settings.json.example"
fi

# ── .gitignore check ───────────────────────────────────────────────────
echo ""
info "Checking .gitignore"
GITIGNORE=".gitignore"
CHANGED=0

for line in ".cursor" ".cursor/memory.json" ".amp/settings.json" ".claude"; do
  if ! grep -qxF "$line" "$GITIGNORE" 2>/dev/null; then
    echo "$line" >> "$GITIGNORE"
    ok "Added '$line' to .gitignore"
    CHANGED=1
  fi
done

[ "$CHANGED" -eq 0 ] && ok ".gitignore OK"

echo ""
ok "Sync complete"
echo ""
printf "  Committed to git: ${CYAN}.agents/${RESET} — skills, rules, commands\n"
printf "  Local only:       ${YELLOW}.cursor/ .claude/ .amp/${RESET} — IDE runtime\n"
echo ""
