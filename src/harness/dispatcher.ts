import { LifecycleHooks } from './hooks.js';
import { AgentMcpClient } from '../mcp/client.js';

export interface DispatcherOptions {
  mcpClient: AgentMcpClient;
  hooks: LifecycleHooks;
}

export class ToolDispatcher {
  private mcpClient: AgentMcpClient;
  private hooks: LifecycleHooks;

  constructor(options: DispatcherOptions) {
    this.mcpClient = options.mcpClient;
    this.hooks = options.hooks;
  }

  public async dispatch(toolName: string, args: Record<string, any>): Promise<string> {
    // 1. Pre-Tool Call Safety Gate Hook (HITL & Destructive Operation Security Checks)
    const preCheck = await this.hooks.preToolCall({ toolName, args });
    if (!preCheck.allowed) {
      return `[PRE-TOOL HOOK REJECTION] ${preCheck.reason}`;
    }

    let rawResult: string;
    let attempt = 1;

    // 2. Dispatch Tool Execution to Decoupled MCP Server via Agent MCP Client over Stdio (JSON-RPC 2.0)
    while (true) {
      try {
        rawResult = await this.mcpClient.callTool(toolName, args);
        break;
      } catch (err: any) {
        const errorRes = await this.hooks.onError({
          toolName,
          args,
          error: err instanceof Error ? err : new Error(String(err)),
          attempt
        });

        if (errorRes.shouldRetry) {
          attempt++;
          continue;
        } else {
          rawResult = errorRes.fallbackMessage;
          break;
        }
      }
    }

    // 3. Post-Tool Call Hook (Truncation & Formatting)
    const processedResult = await this.hooks.postToolCall({
      toolName,
      args,
      result: rawResult
    });

    return processedResult;
  }
}
