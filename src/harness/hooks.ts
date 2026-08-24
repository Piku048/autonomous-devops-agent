/**
 * Lifecycle Hooks for Tool Execution
 */

export interface PreToolCallContext {
  toolName: string;
  args: Record<string, any>;
}

export interface PostToolCallContext {
  toolName: string;
  args: Record<string, any>;
  result: any;
}

export interface OnErrorContext {
  toolName: string;
  args: Record<string, any>;
  error: Error;
  attempt: number;
}

export class LifecycleHooks {
  private dangerousPatterns: RegExp[] = [
    /\brm\s+-rf\b/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bgit\s+push\s+--force\b/i,
    /\bdrop\s+database\b/i,
    />\s*\/dev\/null/i
  ];

  /**
   * Pre-Tool Call Safety Check & HITL Gate
   */
  public async preToolCall(ctx: PreToolCallContext): Promise<{ allowed: boolean; reason?: string }> {
    if (ctx.toolName === 'run_tests' && ctx.args.command) {
      const cmd = ctx.args.command;
      for (const pattern of this.dangerousPatterns) {
        if (pattern.test(cmd)) {
          return {
            allowed: false,
            reason: `Pre-Tool Hook Blocked Destructive Operation matching: ${pattern}`
          };
        }
      }
    }

    return { allowed: true };
  }

  /**
   * Post-Tool Call Output Truncation & Normalization
   */
  public async postToolCall(ctx: PostToolCallContext): Promise<any> {
    if (typeof ctx.result === 'string') {
      const maxLen = 4000;
      if (ctx.result.length > maxLen) {
        const head = ctx.result.slice(0, 1500);
        const tail = ctx.result.slice(-2000);
        return `${head}\n\n... [postToolCall Hook: Truncated ${ctx.result.length - 3500} characters of output] ...\n\n${tail}`;
      }
    }
    return ctx.result;
  }

  /**
   * On-Error Fallback & Retry Strategy
   */
  public async onError(ctx: OnErrorContext): Promise<{ shouldRetry: boolean; fallbackMessage: string }> {
    console.error(`[LifecycleHooks:onError] Tool '${ctx.toolName}' threw error on attempt ${ctx.attempt}:`, ctx.error.message);
    
    if (ctx.attempt < 3) {
      return {
        shouldRetry: true,
        fallbackMessage: `Error executing ${ctx.toolName}: ${ctx.error.message}. Retrying...`
      };
    }

    return {
      shouldRetry: false,
      fallbackMessage: `Persistent failure in tool '${ctx.toolName}': ${ctx.error.message}. Fallback applied.`
    };
  }
}
