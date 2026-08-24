import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';

export interface McpClientOptions {
  workspaceRoot?: string;
  allowRead?: boolean;
  allowWrite?: boolean;
  allowExecute?: boolean;
  serverScriptPath?: string;
}

export interface DiscoveredToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT' | 'object';
    properties: Record<string, any>;
    required: string[];
  };
}

export class AgentMcpClient {
  private client: Client;
  private transport?: StdioClientTransport;
  private discoveredTools: DiscoveredToolDeclaration[] = [];
  private isConnected = false;

  constructor() {
    this.client = new Client(
      {
        name: 'DevOps-Code-Remediation-Agent-Client',
        version: '1.0.0'
      },
      {
        capabilities: {}
      }
    );
  }

  /**
   * Establishes connection to the decoupled MCP Server process, passes scope/permissions via environment,
   * and runs the initialization & tool discovery handshake.
   */
  public async connectAndVerify(options: McpClientOptions = {}): Promise<DiscoveredToolDeclaration[]> {
    const workspaceRoot = path.resolve(options.workspaceRoot || process.cwd());
    const serverScript = options.serverScriptPath || path.join(process.cwd(), 'src/mcp/server.ts');

    console.log(`[MCP Client] Spawning decoupled MCP Server process: npx tsx ${serverScript}`);
    console.log(`[MCP Client Scope] Configured Permissions -> READ: ${options.allowRead !== false}, WRITE: ${options.allowWrite !== false}, EXECUTE: ${options.allowExecute !== false}`);

    this.transport = new StdioClientTransport({
      command: 'npx',
      args: ['tsx', serverScript],
      env: {
        ...process.env,
        MCP_WORKSPACE_ROOT: workspaceRoot,
        MCP_ALLOW_READ: String(options.allowRead !== false),
        MCP_ALLOW_WRITE: String(options.allowWrite !== false),
        MCP_ALLOW_EXECUTE: String(options.allowExecute !== false)
      }
    });

    // 1. Establish Connection Handshake
    await this.client.connect(this.transport);
    this.isConnected = true;
    console.log(`[MCP Client] Connected to MCP Server over Stdio transport.`);

    // 2. Perform Handshake Request to List Tools & Validate Schema
    console.log(`[MCP Client Handshake] Executing tools/list discovery request...`);
    const toolsResult = await this.client.listTools();

    if (!toolsResult || !Array.isArray(toolsResult.tools)) {
      throw new Error(`[MCP Client Handshake Failure] Invalid tools response received from MCP server.`);
    }

    // 3. Validate and Convert Output Schemas for Gemini Function Calling
    this.discoveredTools = toolsResult.tools.map(t => {
      if (!t.name || !t.description) {
        throw new Error(`[MCP Schema Validation Error] Tool missing name or description: ${JSON.stringify(t)}`);
      }

      const inputSchema = t.inputSchema as any || {};
      return {
        name: t.name,
        description: t.description,
        parameters: {
          type: 'OBJECT',
          properties: inputSchema.properties || {},
          required: inputSchema.required || []
        }
      };
    });

    console.log(`[MCP Client Handshake Verified] Successfully validated ${this.discoveredTools.length} tools from server: [${this.discoveredTools.map(t => t.name).join(', ')}]`);
    return [...this.discoveredTools];
  }

  public getDiscoveredTools(): DiscoveredToolDeclaration[] {
    return [...this.discoveredTools];
  }

  /**
   * Executes a tool via JSON-RPC 2.0 tools/call request over Stdio transport.
   */
  public async callTool(name: string, args: Record<string, any>): Promise<string> {
    if (!this.isConnected) {
      throw new Error(`[MCP Client Error] Cannot call tool '${name}'. MCP Client is not connected to server.`);
    }

    try {
      const res = await this.client.callTool({
        name,
        arguments: args
      });

      if (!res || !Array.isArray(res.content)) {
        return `[MCP Result Error] Unexpected empty or non-array content returned for tool '${name}'.`;
      }

      const textParts = res.content
        .filter((c: any) => c.type === 'text')
        .map((c: any) => c.text);

      return textParts.join('\n\n') || `[MCP Result] Tool '${name}' completed with no text output.`;
    } catch (err: any) {
      return `[MCP JSON-RPC Execution Error] Tool '${name}' failed: ${err.message}`;
    }
  }

  public async close(): Promise<void> {
    if (this.isConnected && this.transport) {
      console.log(`[MCP Client] Closing connection to MCP Server...`);
      await this.transport.close();
      this.isConnected = false;
    }
  }
}
