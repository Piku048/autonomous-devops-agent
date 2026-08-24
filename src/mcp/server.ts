import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { ExecutionSandbox } from '../harness/sandbox.js';
import { LongTermMemory } from '../context/memory.js';
import { SkillLoader } from '../context/skillLoader.js';

// Scope & Permission Configuration from Environment Variables
const WORKSPACE_ROOT = path.resolve(process.env.MCP_WORKSPACE_ROOT || process.cwd());
const ALLOW_READ = process.env.MCP_ALLOW_READ !== 'false';
const ALLOW_WRITE = process.env.MCP_ALLOW_WRITE !== 'false';
const ALLOW_EXECUTE = process.env.MCP_ALLOW_EXECUTE !== 'false';

// Log diagnostics exclusively to stderr so stdout is reserved for JSON-RPC 2.0 IPC
console.error(`[MCP Server] Starting process...`);
console.error(`[MCP Server Scope] WORKSPACE_ROOT=${WORKSPACE_ROOT}`);
console.error(`[MCP Server Scope] Permissions: READ=${ALLOW_READ}, WRITE=${ALLOW_WRITE}, EXECUTE=${ALLOW_EXECUTE}`);

const sandbox = new ExecutionSandbox(WORKSPACE_ROOT);
const memory = new LongTermMemory(path.join(WORKSPACE_ROOT, '.agent_memory.json'));
const skillLoader = new SkillLoader(path.join(WORKSPACE_ROOT, 'skills'));

const server = new McpServer({
  name: 'DevOps-Code-Remediation-MCP-Server',
  version: '1.0.0'
});

// Tool 1: read_file
server.tool(
  'read_file',
  'Reads and returns the text contents of a file within the workspace target directory.',
  { path: z.string().describe('Relative path of the file to read (e.g. "test-workspace/math.ts").') },
  async ({ path: relPath }) => {
    if (!ALLOW_READ) {
      return { content: [{ type: 'text', text: '[MCP PERMISSION ERROR] Read operations are disabled (MCP_ALLOW_READ=false).' }] };
    }
    try {
      const targetPath = sandbox.sanitizePath(relPath);
      if (!fs.existsSync(targetPath)) {
        return { content: [{ type: 'text', text: `Error: File not found at path '${relPath}'` }] };
      }
      const content = fs.readFileSync(targetPath, 'utf-8');
      return { content: [{ type: 'text', text: `File content of '${relPath}':\n\n${content}` }] };
    } catch (err: any) {
      return { content: [{ type: 'text', text: `[MCP ERROR] ${err.message}` }] };
    }
  }
);

// Tool 2: write_file
server.tool(
  'write_file',
  'Writes or updates text content in a file at the specified path.',
  {
    path: z.string().describe('Relative path of the file to write.'),
    content: z.string().describe('Complete new text content to write into the file.')
  },
  async ({ path: relPath, content }) => {
    if (!ALLOW_WRITE) {
      return { content: [{ type: 'text', text: '[MCP PERMISSION ERROR] Write operations are disabled (MCP_ALLOW_WRITE=false).' }] };
    }
    try {
      const targetPath = sandbox.sanitizePath(relPath);
      const parentDir = path.dirname(targetPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
      fs.writeFileSync(targetPath, content, 'utf-8');
      return { content: [{ type: 'text', text: `Successfully wrote ${content.length} characters to '${relPath}'` }] };
    } catch (err: any) {
      return { content: [{ type: 'text', text: `[MCP ERROR] ${err.message}` }] };
    }
  }
);

// Tool 3: run_tests
server.tool(
  'run_tests',
  'Executes vitest unit tests or command line test scripts safely within the isolated sandbox harness.',
  { command: z.string().describe('Test command to run (e.g. "npx vitest run test-workspace/math.test.ts").') },
  async ({ command }) => {
    if (!ALLOW_EXECUTE) {
      return { content: [{ type: 'text', text: '[MCP PERMISSION ERROR] Execution operations are disabled (MCP_ALLOW_EXECUTE=false).' }] };
    }
    try {
      const res = await sandbox.executeCommand(command);
      if (res.timedOut) {
        return { content: [{ type: 'text', text: `Test Execution Timed Out after ${res.durationMs}ms.\nStdout:\n${res.stdout}\nStderr:\n${res.stderr}` }] };
      }
      return { content: [{ type: 'text', text: `Test Execution Result (Exit Code: ${res.exitCode}):\n\n--- STDOUT ---\n${res.stdout}\n\n--- STDERR ---\n${res.stderr}` }] };
    } catch (err: any) {
      return { content: [{ type: 'text', text: `[MCP ERROR] ${err.message}` }] };
    }
  }
);

// Tool 4: load_skill
server.tool(
  'load_skill',
  'Dynamically loads specialized skill instructions into short-term memory (Progressive Disclosure).',
  { skill_name: z.string().describe('Name of the skill to load (e.g. "vitest-debugger").') },
  async ({ skill_name }) => {
    if (!ALLOW_READ) {
      return { content: [{ type: 'text', text: '[MCP PERMISSION ERROR] Read operations are disabled (MCP_ALLOW_READ=false).' }] };
    }
    const res = skillLoader.loadSkill(skill_name);
    return { content: [{ type: 'text', text: res.content }] };
  }
);

// Tool 5: remember
server.tool(
  'remember',
  'Persists key-value lessons, failure patterns, or repo conventions into long-term file memory.',
  {
    key: z.string().describe('Unique memory identifier key (e.g. "math_test_convention").'),
    value: z.string().describe('Lesson, pattern, or convention description to store.')
  },
  async ({ key, value }) => {
    memory.set(key, value);
    return { content: [{ type: 'text', text: `Successfully remembered in long-term memory: [${key}] -> "${value}"` }] };
  }
);

// Tool 6: recall
server.tool(
  'recall',
  'Retrieves a stored lesson or pattern from long-term file memory by key.',
  { key: z.string().describe('Key of the memory to recall.') },
  async ({ key }) => {
    const val = memory.get(key);
    if (val === null) {
      return { content: [{ type: 'text', text: `No long-term memory found for key '${key}'.` }] };
    }
    return { content: [{ type: 'text', text: `Recalled long-term memory for [${key}]: "${val}"` }] };
  }
);

async function start() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[MCP Server] Connected to Stdio transport. Listening for JSON-RPC 2.0 messages...`);
}

start().catch(err => {
  console.error(`[MCP Server Error] Fatal startup failure:`, err);
  process.exit(1);
});
