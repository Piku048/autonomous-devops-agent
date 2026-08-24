---
name: vitest-debugger
description: Guide for analyzing Vitest unit test outputs, stack traces, and failure assertions.
---

# Vitest Debugger Skill Guide

When diagnosing test failures with Vitest, follow this systematic procedure:

## 1. Analyze the Test Failure Output
- **Expected vs Actual**: Identify the exact line in `--- STDOUT ---` or `--- STDERR ---` where assertion failed (e.g. `AssertionError: expected -1 to be 5`).
- **File and Line Number**: Note the file path and line number of the failed expectation.

## 2. Inspect Target Source Code
- Call `read_file(path)` on the target file referenced in the test.
- Cross-reference function parameters, return values, and mathematical/logical operators.

## 3. Formulate a Minimal Patch
- Fix only the broken function logic.
- Do not modify test assertions to force tests to pass unless the test specification itself is demonstrably invalid.

## 4. Re-Verify
- Re-run `run_tests(command)` to confirm exit code 0 and all tests passing.
- Store the bug pattern in memory via `remember(key, value)`.
