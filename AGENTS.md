# AGENTS.md — Autonomous DevOps & Code Remediation Agent Guidelines

## System Architecture & Stack Overview
This repository houses an Autonomous DevOps & Code Remediation Agent built on **Node.js (ESM)** and **TypeScript**, powered by the **Google Gen AI SDK (`@google/genai`)**.

The agent is structured around two fundamental pillars:
1. **Context Engineering Subsystem (`src/context/`)**: Controls what information enters the LLM's context window through dynamic skill loading, short-term conversational compaction, long-term file-backed memory, input sanitization, and Gemini function schemas.
2. **Harness Engineering Subsystem (`src/harness/`)**: Constrains and safeguards agent execution through an isolated subprocess sandbox, pre- and post-tool execution lifecycle hooks, cycle-detection tracing, and deterministic tool dispatching.

---

## Operating Directives & Safety Contracts

### 1. ReAct Execution Standard
- All agent reasoning MUST adhere strictly to the ReAct loop:
  - `Thought`: Rationale behind the next step.
  - `Action`: Single tool invocation with validated parameters.
  - `Observation`: Result produced by the Harness Dispatcher.
- No direct code modifications or command execution outside the defined tool contracts are allowed.

### 2. Strict Schema & Input Validation
- Tools MUST validate all input arguments prior to execution.
- Tool declarations for Gemini Function Calling MUST be explicitly typed and mapped deterministically to harness functions.

### 3. Execution Sandboxing & Subprocess Isolation
- Commands executed via `run_tests` or process wrappers MUST run inside an isolated subprocess sandbox (`src/harness/sandbox.ts`).
- Workspace root boundaries MUST be enforced. Path traversal attempts outside the targeted workspace directory are strictly forbidden.
- Execution timeouts (default: 30,000 ms) MUST be enforced to prevent hanging execution loops.

### 4. Safety Hooks & Human-In-The-Loop (HITL) Controls
- Destructive commands (e.g. `rm -rf`, `git reset --hard`, `git push --force`) trigger `preToolCall` security checks and require explicit clearance.
- High-volume tool outputs (large stack traces, test run logs) MUST be truncated by `postToolCall` hooks before re-injection into context to preserve token budget.

### 5. Progressive Disclosure of Skills
- Agent context MUST NOT be bloated with full skill manuals at startup.
- Skills in `skills/<skill_name>/SKILL.md` are listed as available tools; full instructions are injected into short-term memory only when the agent explicitly invokes `load_skill(skill_name)`.

### 6. Memory Persistence & Cycle Detection
- Failure patterns, environment quirks, and repository conventions discovered during runs MUST be stored using `remember(key, value)` to persist in `.agent_memory.json`.
- The Harness Tracer MUST monitor repeating tool signature hashes across iterations. If a repetitive failing loop is detected, execution must break or adjust strategy.
