# Apply notes

- Write the Ukrainian report in `docs/factory-client-parity.md`. Keep probes temporary and leave product files and personal profiles untouched.
- Verify the pilot tgz SHA-256 `4c1206248b8e1ea59d8372ce0becb35787bac861498527d578cbc026e839db4c`. Invoke the installed binary from each project root.
- Run default `mcp-setup` with Browser enabled. Record examples separately from active configs before substitution.
- For 2.1 check every active command and argument in probe copies, especially absolute Amp paths. Only local stubs may run.
- Use clean HOME, XDG and client profiles, bounded client commands and no secrets, model requests or external MCP calls.
- Keep Cursor Agent inputs identical except for the single active config path. Use fresh state and a distinct start marker per run. Report Desktop separately.
- Capture commands, versions, results and reproducible stub setup. Separate listing, stub start and real launcher readiness. Document trust or auth blocks.
- Keep evidence for independent review and Factory. Run `npm test`, `npx openspec validate verify-factory-client-parity --strict` and `git diff --check`.
