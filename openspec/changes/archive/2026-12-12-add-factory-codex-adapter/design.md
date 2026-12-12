## Context
The local conductor owns role order, independent plan approval, retries and verification handoff. Each adapter call receives one request on stdin.

## Goals / Non-Goals
Provide a trusted, opt-in Codex implementation of that contract. Keep policy and budgets in the conductor.

## Decisions
- Run a fresh ephemeral codex exec in the checkout per role. Use fixed argv, noninteractive permissions and a role-specific output schema. Only the final structured answer and usage metadata cross the adapter boundary.
- Give Codex explicit workspace-relative instructions to read the plan and inspect actual work. Use the existing registry for bounded advisory knowledge. Treat ticket and prior output as untrusted data.
- Use the Codex thread identifier as agent identity. Count input and output once, including cached input within input. No price inference.
- Apply a deadline shorter than the conductor's and bound subprocess output. Fail closed with generic diagnostics so the conductor handles ambiguous work.

## Risks / Trade-offs
Review isolation depends on CLI sandbox support and trusted checkout, local configuration and tools. A call may exceed its remaining token allowance. A cost cap stops further dispatch on unknown cost. Keep all real-provider pilot data synthetic.
