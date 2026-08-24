import 'dotenv/config';
import { ReActOrchestrator } from './orchestrator.js';

async function main() {
  const userGoal = process.argv[2] || 'Fix the failing tests in test-workspace';

  console.log(`================================================================`);
  console.log(`🚀 Starting Autonomous DevOps & Code Remediation Agent`);
  console.log(`Goal: "${userGoal}"`);
  console.log(`================================================================\n`);

  const orchestrator = new ReActOrchestrator({
    modelName: process.env.GEMINI_MODEL || 'gemini-3.5-flash',
    maxIterations: 10
  });

  try {
    const result = await orchestrator.runTask(userGoal);
    
    console.log(`\n================================================================`);
    console.log(`🏁 AGENT EXECUTION COMPLETE`);
    console.log(`Success: ${result.success}`);
    console.log(`Final Answer:\n${result.finalAnswer}`);
    console.log(`================================================================\n`);

    process.exit(result.success ? 0 : 1);
  } catch (error: any) {
    console.error(`\n❌ Agent Execution Error:`, error);
    process.exit(1);
  }
}

main();
