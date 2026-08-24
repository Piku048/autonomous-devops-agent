import { AgentMcpClient } from './mcp/client.js';

async function testMcpPipeline() {
  console.log(`================================================================`);
  console.log(`🧪 Testing Decoupled MCP Server & Client Pipeline`);
  console.log(`================================================================\n`);

  const mcpClient = new AgentMcpClient();

  try {
    // 1. Handshake & Connection Verification
    const tools = await mcpClient.connectAndVerify({
      allowRead: true,
      allowWrite: true,
      allowExecute: true
    });

    console.log(`\n✅ Handshake verified. Registered tool count: ${tools.length}`);

    // 2. Call read_file tool over JSON-RPC 2.0 Stdio
    console.log(`\n--- Calling Tool: read_file ---`);
    const readRes = await mcpClient.callTool('read_file', { path: 'test-workspace/math.ts' });
    console.log(`Response:\n${readRes}\n`);

    // 3. Call run_tests tool over JSON-RPC 2.0 Stdio
    console.log(`--- Calling Tool: run_tests ---`);
    const testRes = await mcpClient.callTool('run_tests', { command: 'npx vitest run test-workspace' });
    console.log(`Response:\n${testRes}\n`);

    // 4. Close MCP Connection
    await mcpClient.close();
    console.log(`\n================================================================`);
    console.log(`🎉 MCP Pipeline Verification Passed Successfully!`);
    console.log(`================================================================\n`);
    process.exit(0);
  } catch (err: any) {
    console.error(`\n❌ MCP Pipeline Verification Failed:`, err);
    await mcpClient.close().catch(() => {});
    process.exit(1);
  }
}

testMcpPipeline();
