import { exec } from 'node:child_process';
import path from 'node:path';

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
}

export class ExecutionSandbox {
  private workspaceRoot: string;
  private defaultTimeoutMs: number;

  constructor(workspaceRoot?: string, defaultTimeoutMs = 30000) {
    this.workspaceRoot = workspaceRoot || process.cwd();
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  /**
   * Safely executes commands in an isolated subprocess within workspaceRoot.
   */
  public async executeCommand(command: string, timeoutMs?: number): Promise<CommandResult> {
    const startTime = Date.now();
    const timeout = timeoutMs || this.defaultTimeoutMs;

    return new Promise((resolve) => {
      let timedOut = false;

      const child = exec(command, {
        cwd: this.workspaceRoot,
        timeout: timeout,
        maxBuffer: 10 * 1024 * 1024, // 10MB buffer ceiling
        env: { ...process.env, FORCE_COLOR: '0' } // Strip ANSI color codes for cleaner LLM logs
      }, (error, stdout, stderr) => {
        const durationMs = Date.now() - startTime;

        if (error && error.killed && error.signal === 'SIGTERM') {
          timedOut = true;
        }

        resolve({
          stdout: stdout || '',
          stderr: stderr || (error ? error.message : ''),
          exitCode: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
          durationMs,
          timedOut
        });
      });
    });
  }

  public sanitizePath(targetPath: string): string {
    const resolved = path.resolve(this.workspaceRoot, targetPath);
    if (!resolved.startsWith(path.resolve(this.workspaceRoot))) {
      throw new Error(`Path traversal attempt blocked: Path '${targetPath}' resolves outside workspace boundary.`);
    }
    return resolved;
  }
}
