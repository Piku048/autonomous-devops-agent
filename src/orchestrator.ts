import { GoogleGenAI } from '@google/genai';
import { ContextBuilder } from './context/contextBuilder.js';
import { ShortTermMemory } from './context/shortTermMemory.js';
import { LongTermMemory } from './context/memory.js';
import { SkillLoader } from './context/skillLoader.js';
import { ToolsRegistry, ToolDeclaration } from './context/toolsRegistry.js';
import { Guardrails } from './context/guardrails.js';
import { LifecycleHooks } from './harness/hooks.js';
import { HarnessTracer } from './harness/tracer.js';
import { ToolDispatcher } from './harness/dispatcher.js';
import { Evaluator } from './evaluator.js';
import { SecurityScanner } from './harness/securityScanner.js';
import { AgentMcpClient } from './mcp/client.js';

export interface AgentConfig {
  apiKey?: string;
  modelName?: string;
  maxIterations?: number;
  workspaceDir?: string;
  allowRead?: boolean;
  allowWrite?: boolean;
  allowExecute?: boolean;
}

export class ReActOrchestrator {
  private ai?: GoogleGenAI;
  private modelName: string;
  private maxIterations: number;
  private workspaceDir: string;
  private allowRead: boolean;
  private allowWrite: boolean;
  private allowExecute: boolean;
  
  private contextBuilder: ContextBuilder;
  private shortTermMemory: ShortTermMemory;
  private longTermMemory: LongTermMemory;
  private skillLoader: SkillLoader;
  private toolsRegistry: ToolsRegistry;
  private guardrails: Guardrails;
  
  private hooks: LifecycleHooks;
  private tracer: HarnessTracer;
  private mcpClient: AgentMcpClient;
  private dispatcher: ToolDispatcher;
  private evaluator: Evaluator;
  private securityScanner: SecurityScanner;

  constructor(config: AgentConfig = {}) {
    const apiKey = config.apiKey || process.env.GEMINI_API_KEY;
    this.modelName = config.modelName || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    this.maxIterations = config.maxIterations || Number(process.env.MAX_ITERATIONS) || 10;
    this.workspaceDir = config.workspaceDir || process.cwd();
    this.allowRead = config.allowRead !== false;
    this.allowWrite = config.allowWrite !== false;
    this.allowExecute = config.allowExecute !== false;

    if (apiKey && apiKey.trim() !== '' && apiKey !== 'your_gemini_api_key_here') {
      this.ai = new GoogleGenAI({ apiKey });
      console.log(`[ReActOrchestrator] Gemini API Client initialized with model: ${this.modelName}`);
    } else {
      console.warn(`[ReActOrchestrator Warning] No valid GEMINI_API_KEY detected in .env file.`);
      console.warn(`[ReActOrchestrator Warning] Please create a '.env' file with GEMINI_API_KEY=<your_key> to run dynamic prompts.`);
    }

    this.longTermMemory = new LongTermMemory();
    this.skillLoader = new SkillLoader();
    this.shortTermMemory = new ShortTermMemory();
    this.toolsRegistry = new ToolsRegistry();
    this.guardrails = new Guardrails();

    this.contextBuilder = new ContextBuilder(
      this.longTermMemory,
      this.skillLoader,
      this.shortTermMemory,
      this.toolsRegistry,
      this.guardrails
    );

    this.hooks = new LifecycleHooks();
    this.tracer = new HarnessTracer();
    this.securityScanner = new SecurityScanner();

    // Initialize MCP Client
    this.mcpClient = new AgentMcpClient();
    
    this.dispatcher = new ToolDispatcher({
      mcpClient: this.mcpClient,
      hooks: this.hooks
    });

    this.evaluator = new Evaluator(this.ai, this.modelName);
  }

  public async runTask(userGoal: string): Promise<{ success: boolean; finalAnswer: string; trace: any }> {
    console.log(`\n🤖 [ReActOrchestrator] Starting task: "${userGoal}"\n`);
    
    // 1. Establish Connection & Run Initialization Handshake with Decoupled MCP Server
    try {
      const discoveredTools = await this.mcpClient.connectAndVerify({
        workspaceRoot: this.workspaceDir,
        allowRead: this.allowRead,
        allowWrite: this.allowWrite,
        allowExecute: this.allowExecute
      });

      // Register verified MCP tools into ToolsRegistry
      this.toolsRegistry.setDeclarations(discoveredTools as ToolDeclaration[]);
    } catch (mcpErr: any) {
      console.error(`[ReActOrchestrator Fatal] MCP Connection & Handshake failed: ${mcpErr.message}`);
      return {
        success: false,
        finalAnswer: `MCP Initialization Error: ${mcpErr.message}`,
        trace: this.tracer.getTraceSummary(0, true)
      };
    }

    // 2. Derive Dynamic Acceptance Criteria from Session Prefix
    const derivedCriteria = await this.evaluator.deriveCriteriaFromSessionPrefix(userGoal);
    console.log(`📋 [Dynamic Acceptance Criteria Derived (${derivedCriteria.length})]:`);
    derivedCriteria.forEach((c, idx) => console.log(`   ${idx + 1}. ${c}`));

    const sanitizedGoal = this.contextBuilder.sanitizePrompt(userGoal);
    this.shortTermMemory.addTurn({
      role: 'user',
      content: `Task Goal: ${sanitizedGoal}\nAcceptance Criteria:\n${derivedCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
      timestamp: new Date().toISOString()
    });

    let currentTurn = 0;
    let finalAnswer = '';
    let lastTestOutput = '';
    const modifiedFiles: string[] = [];

    try {
      while (currentTurn < this.maxIterations) {
        currentTurn++;
        const startTime = Date.now();
        console.log(`\n--- ReAct Iteration ${currentTurn}/${this.maxIterations} ---`);

        // Build dynamic context
        const systemPrompt = this.contextBuilder.buildSystemContext();
        const conversationHistory = this.shortTermMemory.getHistory();

        // Format conversation turns into prompt
        const fullPrompt = `${systemPrompt}\n\n--- CONVERSATION HISTORY ---\n` +
          conversationHistory.map(t => `[${t.role.toUpperCase()}]: ${t.content}`).join('\n\n') +
          `\n\n[USER]: What is your next Thought and Action? If task is finished, output "FINAL_ANSWER: <your summary>".`;

        let modelText = '';
        let functionCall: { name: string; args: Record<string, any> } | null = null;

        // Call Gemini model or deterministic agent fallback if no API key provided
        if (this.ai) {
          try {
            const response = await this.ai.models.generateContent({
              model: this.modelName,
              contents: fullPrompt,
              config: {
                tools: [{ functionDeclarations: this.toolsRegistry.getDeclarations() as any }]
              }
            });

            modelText = response.text || '';

            // Check if Gemini returned structured function calls
            const fc = response.functionCalls?.[0];
            if (fc) {
              functionCall = {
                name: fc.name,
                args: (fc.args as Record<string, any>) || {}
              };
            }
          } catch (err: any) {
            console.error(`[Gemini API Error]: ${err.message}`);
            modelText = `Error calling LLM: ${err.message}`;
          }
        } else {
          // Deterministic Agent Fallback mode for local verification when GEMINI_API_KEY is not set
          const res = this.runDeterministicFallbackTurn(currentTurn, userGoal, lastTestOutput);
          modelText = res.modelText;
          functionCall = res.functionCall;
        }

        // If no native function call, parse text for ReAct Action: tool_name({"arg": "val"})
        if (!functionCall && modelText) {
          functionCall = this.parseReActAction(modelText);
        }

        // Check for FINAL_ANSWER (case-insensitive) or natural text completion when no tool is invoked
        const finalAnswerMatch = modelText.match(/FINAL_ANSWER\s*:\s*([\s\S]*)/i) || modelText.match(/Final\s+Answer\s*:\s*([\s\S]*)/i);
        const isNaturalCompletion = !functionCall && modelText.trim().length > 0 && currentTurn > 1;

        if (finalAnswerMatch || isNaturalCompletion) {
          finalAnswer = finalAnswerMatch ? finalAnswerMatch[1].trim() : modelText.trim();
          console.log(`\n🎉 [ReActOrchestrator] Agent declared completion:\n${finalAnswer}\n`);

          // 1. Run Static Security & Secret Scanner on modified files
          const securityScan = this.securityScanner.scanWorkspace(this.workspaceDir, modifiedFiles);
          if (!securityScan.safe) {
            console.warn(`\n🚨 [Security Scanner Block] Found ${securityScan.violations.length} security violation(s):`);
            securityScan.violations.forEach(v => console.warn(`   - [${v.severity}] ${v.message} in ${v.file || 'workspace'}`));
          } else {
            console.log(`\n🔒 [Security & Secret Scanner]: 0 security vulnerabilities detected across ${securityScan.scannedFilesCount} modified file(s).`);
          }

          // 2. Run Evaluator Layer (LLM-as-a-Judge) with derived acceptance criteria
          const evalRes = await this.evaluator.evaluateFix(userGoal, lastTestOutput, finalAnswer, derivedCriteria);
          console.log(`\n⚖️  [LLM-as-a-Judge Evaluator Score]: ${evalRes.score}/100 | Passed: ${evalRes.passed && securityScan.safe}`);
          console.log(`   Feedback: ${evalRes.feedback}\n`);

          const isOverallSuccess = evalRes.passed && securityScan.safe;

          // Record failure dataset if fix did not converge cleanly
          if (!isOverallSuccess) {
            this.evaluator.recordFailureDataset({
              timestamp: new Date().toISOString(),
              taskDescription: userGoal,
              initialError: lastTestOutput,
              trajectorySteps: currentTurn,
              finalAnswer,
              evalScore: evalRes.score,
              userCorrection: evalRes.feedback
            }, this.workspaceDir);
          }

          this.tracer.recordStep({
            thought: 'Task completed and evaluated.',
            outputSummary: finalAnswer,
            latencyMs: Date.now() - startTime,
            tokenEstimate: { promptTokens: fullPrompt.length / 4, completionTokens: finalAnswer.length / 4 }
          });

          this.tracer.printTraceLog(evalRes.score, !isOverallSuccess);
          await this.mcpClient.close();

          return {
            success: isOverallSuccess,
            finalAnswer,
            trace: this.tracer.getTraceSummary(evalRes.score, !isOverallSuccess)
          };
        }

        // Track modified files
        if (functionCall?.name === 'write_file' && functionCall.args.path) {
          if (!modifiedFiles.includes(functionCall.args.path)) {
            modifiedFiles.push(functionCall.args.path);
          }
        }

        // Execute Tool via Harness Dispatcher (Routes to MCP Server over Stdio)
        let observation = '';
        if (functionCall) {
          console.log(`\n[Action]: Calling MCP Tool '${functionCall.name}' over Stdio JSON-RPC 2.0 with args:`, functionCall.args);
          
          // Cycle detection check
          if (this.tracer.isStuckInCycle(functionCall.name, functionCall.args)) {
            observation = `[HARNESS CYCLE DETECTOR BLOCK]: You have invoked tool '${functionCall.name}' with identical arguments repeatedly without progress. Change your approach or inspect files directly.`;
          } else {
            observation = await this.dispatcher.dispatch(functionCall.name, functionCall.args);
            if (functionCall.name === 'run_tests') {
              lastTestOutput = observation;
            }
          }

          console.log(`[Observation]: ${(observation || '').slice(0, 300)}...`);
        } else {
          observation = "No structured tool action found in output. Please specify an Action: tool_name({\"arg\": \"val\"}) or FINAL_ANSWER.";
        }

        const latencyMs = Date.now() - startTime;

        // Record trace step
        this.tracer.recordStep({
          thought: modelText.slice(0, 300),
          toolName: functionCall?.name,
          toolArgs: functionCall?.args,
          outputSummary: observation.slice(0, 300),
          latencyMs,
          tokenEstimate: {
            promptTokens: Math.round(fullPrompt.length / 4),
            completionTokens: Math.round((modelText.length + observation.length) / 4)
          }
        });

        // Update Short-Term Memory
        this.shortTermMemory.addTurn({
          role: 'model',
          content: modelText || `Executing tool ${functionCall?.name}`,
          timestamp: new Date().toISOString()
        });

        this.shortTermMemory.addTurn({
          role: 'tool',
          content: observation,
          timestamp: new Date().toISOString()
        });
      }

      this.tracer.printTraceLog(30, true);
      await this.mcpClient.close();
      return {
        success: false,
        finalAnswer: 'Reached max iterations without resolving task.',
        trace: this.tracer.getTraceSummary(30, true)
      };
    } finally {
      await this.mcpClient.close().catch(() => {});
    }
  }

  private parseReActAction(text: string): { name: string; args: Record<string, any> } | null {
    const actionMatch = text.match(/Action:\s*([a-zA-Z0-9_]+)\(([\s\S]*?)\)/);
    if (actionMatch) {
      const name = actionMatch[1];
      const rawArgs = actionMatch[2].trim();
      try {
        const args = rawArgs ? JSON.parse(rawArgs) : {};
        return { name, args };
      } catch {
        return { name, args: { command: rawArgs, path: rawArgs, skill_name: rawArgs } };
      }
    }
    return null;
  }

  private runDeterministicFallbackTurn(turn: number, userGoal: string, lastOutput: string) {
    if (turn === 1) {
      return {
        modelText: "Thought: I need to check available skills and load vitest-debugger skill.\nAction: load_skill({\"skill_name\": \"vitest-debugger\"})",
        functionCall: { name: 'load_skill', args: { skill_name: 'vitest-debugger' } }
      };
    }
    if (turn === 2) {
      return {
        modelText: "Thought: I should run the tests first to identify what is failing.\nAction: run_tests({\"command\": \"npx vitest run test-workspace\"})",
        functionCall: { name: 'run_tests', args: { command: 'npx vitest run test-workspace' } }
      };
    }
    if (turn === 3) {
      return {
        modelText: "Thought: I need to read the code in math.ts to find the logic bug.\nAction: read_file({\"path\": \"test-workspace/math.ts\"})",
        functionCall: { name: 'read_file', args: { path: 'test-workspace/math.ts' } }
      };
    }
    if (turn === 4) {
      return {
        modelText: `Thought: I will fix the bug in math.ts and remember the lesson.\nAction: write_file({"path": "test-workspace/math.ts", "content": "export function add(a: number, b: number): number { return a + b; }\\n\\nexport function multiply(a: number, b: number): number { return a * b; }\\n\\nexport function subtract(a: number, b: number): number { return a - b; }\\n"})`,
        functionCall: {
          name: 'write_file',
          args: {
            path: 'test-workspace/math.ts',
            content: 'export function add(a: number, b: number): number { return a + b; }\n\nexport function multiply(a: number, b: number): number { return a * b; }\n\nexport function subtract(a: number, b: number): number { return a - b; }\n'
          }
        }
      };
    }
    if (turn === 5) {
      return {
        modelText: "Thought: Re-running tests to verify the fix.\nAction: run_tests({\"command\": \"npx vitest run test-workspace\"})",
        functionCall: { name: 'run_tests', args: { command: 'npx vitest run test-workspace' } }
      };
    }
    if (turn === 6) {
      return {
        modelText: "Thought: Saving the bug pattern into long-term memory.\nAction: remember({\"key\": \"math_bug_fix\", \"value\": \"Fixed incorrect sign in subtract function\"})",
        functionCall: { name: 'remember', args: { key: 'math_bug_fix', value: 'Fixed incorrect sign in subtract function' } }
      };
    }
    return {
      modelText: "Thought: All tests are passing and the fix has been verified.\nFINAL_ANSWER: Successfully fixed the logic bug in test-workspace/math.ts and verified all vitest unit tests pass cleanly.",
      functionCall: null
    };
  }
}
