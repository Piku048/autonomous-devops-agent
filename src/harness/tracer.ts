import crypto from 'node:crypto';

export interface OTelSpan {
  name: 'agent.session' | 'agent.think' | 'agent.tool';
  spanId: string;
  parentSpanId?: string;
  traceId: string;
  startTime: string;
  endTime?: string;
  durationMs?: number;
  attributes: Record<string, any>;
  status: 'UNSET' | 'OK' | 'ERROR';
}

export interface ExecutionTraceStep {
  stepIndex: number;
  thought?: string;
  toolName?: string;
  toolArgs?: Record<string, any>;
  outputSummary?: string;
  latencyMs: number;
  tokenEstimate: {
    promptTokens: number;
    completionTokens: number;
  };
  timestamp: string;
  spanId?: string;
}

export interface TraceSummary {
  traceId: string;
  totalSteps: number;
  totalLatencyMs: number;
  estimatedPromptTokens: number;
  estimatedCompletionTokens: number;
  estimatedCostUsd: number;
  cycleDetectedCount: number;
  retainedBySampling: boolean;
  samplingReason?: string;
  steps: ExecutionTraceStep[];
  spans: OTelSpan[];
}

export class HarnessTracer {
  private traceId: string;
  private rootSpan: OTelSpan;
  private steps: ExecutionTraceStep[] = [];
  private spans: OTelSpan[] = [];
  private toolCallHashes: Map<string, number> = new Map();
  private maxCycleThreshold: number;
  private cycleCount = 0;

  // Gemini 2.5 Flash estimated pricing per 1M tokens ($0.075 input, $0.30 output)
  private readonly PRICE_PER_1M_PROMPT = 0.075;
  private readonly PRICE_PER_1M_COMPLETION = 0.30;

  constructor(maxCycleThreshold = 3) {
    this.maxCycleThreshold = maxCycleThreshold;
    this.traceId = crypto.randomUUID().replace(/-/g, '');
    this.rootSpan = {
      name: 'agent.session',
      spanId: crypto.randomBytes(8).toString('hex'),
      traceId: this.traceId,
      startTime: new Date().toISOString(),
      attributes: {
        'agent.system': 'autonomous-devops-agent',
        'agent.model': process.env.GEMINI_MODEL || 'gemini-3.5-flash',
        'agent.framework': 'react-mcp'
      },
      status: 'UNSET'
    };
    this.spans.push(this.rootSpan);
  }

  public recordStep(step: Omit<ExecutionTraceStep, 'stepIndex' | 'timestamp'>): ExecutionTraceStep {
    const thinkSpanId = crypto.randomBytes(8).toString('hex');
    const toolSpanId = crypto.randomBytes(8).toString('hex');
    const now = new Date().toISOString();

    // 1. Record agent.think span
    if (step.thought) {
      this.spans.push({
        name: 'agent.think',
        spanId: thinkSpanId,
        parentSpanId: this.rootSpan.spanId,
        traceId: this.traceId,
        startTime: now,
        durationMs: Math.round(step.latencyMs * 0.4),
        attributes: {
          'agent.thought': step.thought.slice(0, 500),
          'llm.prompt_tokens': step.tokenEstimate.promptTokens,
          'llm.completion_tokens': step.tokenEstimate.completionTokens
        },
        status: 'OK'
      });
    }

    // 2. Record agent.tool span
    if (step.toolName) {
      this.spans.push({
        name: 'agent.tool',
        spanId: toolSpanId,
        parentSpanId: this.rootSpan.spanId,
        traceId: this.traceId,
        startTime: now,
        durationMs: Math.round(step.latencyMs * 0.6),
        attributes: {
          'tool.name': step.toolName,
          'tool.args': JSON.stringify(step.toolArgs || {}),
          'tool.output_summary': (step.outputSummary || '').slice(0, 500)
        },
        status: step.outputSummary?.includes('Error') || step.outputSummary?.includes('FAIL') ? 'ERROR' : 'OK'
      });
    }

    const fullStep: ExecutionTraceStep = {
      stepIndex: this.steps.length + 1,
      timestamp: now,
      spanId: toolSpanId,
      ...step
    };

    this.steps.push(fullStep);
    this.detectCycles(step.toolName, step.toolArgs, step.outputSummary);
    return fullStep;
  }

  /**
   * Cycle Detection Engine: Detects if the agent is stuck in an infinite loop.
   */
  private detectCycles(toolName?: string, toolArgs?: any, outputSummary?: string): void {
    if (!toolName) return;

    const signature = `${toolName}:${JSON.stringify(toolArgs)}:${(outputSummary || '').slice(0, 100)}`;
    const hash = crypto.createHash('md5').update(signature).digest('hex');

    const currentCount = (this.toolCallHashes.get(hash) || 0) + 1;
    this.toolCallHashes.set(hash, currentCount);

    if (currentCount >= this.maxCycleThreshold) {
      this.cycleCount++;
      console.warn(`\n⚠️  [HarnessTracer] CYCLIC LOOP DETECTED! Tool '${toolName}' executed with identical parameters ${currentCount} times.\n`);
    }
  }

  public isStuckInCycle(toolName: string, toolArgs: any, outputSummary?: string): boolean {
    const signature = `${toolName}:${JSON.stringify(toolArgs)}:${(outputSummary || '').slice(0, 100)}`;
    const hash = crypto.createHash('md5').update(signature).digest('hex');
    return (this.toolCallHashes.get(hash) || 0) >= this.maxCycleThreshold;
  }

  /**
   * Dynamic Tail-Based Sampling:
   * Evaluates the completed trace. Retains full detailed traces if an error occurred,
   * a cycle was detected, or score < 80; otherwise marks as routine clean run.
   */
  public evaluateSampling(evaluationScore: number, hasErrors: boolean): { retain: boolean; reason: string } {
    if (hasErrors) {
      return { retain: true, reason: 'Retained: Execution contained errors or test failures.' };
    }
    if (this.cycleCount > 0) {
      return { retain: true, reason: `Retained: ${this.cycleCount} cyclic loops detected during execution.` };
    }
    if (evaluationScore < 80) {
      return { retain: true, reason: `Retained: Evaluation score (${evaluationScore}/100) fell below high-confidence threshold.` };
    }
    if (this.steps.length > 5) {
      return { retain: true, reason: `Retained: Long trajectory (${this.steps.length} steps) warrants audit.` };
    }

    return { retain: false, reason: 'Sampled Out: Routine high-confidence success (dropped full spans to save telemetry budget).' };
  }

  public getTraceSummary(evaluationScore = 100, hasErrors = false): TraceSummary {
    let totalLatencyMs = 0;
    let estimatedPromptTokens = 0;
    let estimatedCompletionTokens = 0;

    for (const s of this.steps) {
      totalLatencyMs += s.latencyMs;
      estimatedPromptTokens += s.tokenEstimate.promptTokens;
      estimatedCompletionTokens += s.tokenEstimate.completionTokens;
    }

    const estimatedCostUsd = (
      (estimatedPromptTokens / 1_000_000) * this.PRICE_PER_1M_PROMPT +
      (estimatedCompletionTokens / 1_000_000) * this.PRICE_PER_1M_COMPLETION
    );

    const sampling = this.evaluateSampling(evaluationScore, hasErrors);

    // Finalize root span
    this.rootSpan.endTime = new Date().toISOString();
    this.rootSpan.durationMs = totalLatencyMs;
    this.rootSpan.status = hasErrors ? 'ERROR' : 'OK';
    this.rootSpan.attributes['agent.total_steps'] = this.steps.length;
    this.rootSpan.attributes['agent.cost_usd'] = estimatedCostUsd;
    this.rootSpan.attributes['agent.eval_score'] = evaluationScore;

    return {
      traceId: this.traceId,
      totalSteps: this.steps.length,
      totalLatencyMs,
      estimatedPromptTokens,
      estimatedCompletionTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      cycleDetectedCount: this.cycleCount,
      retainedBySampling: sampling.retain,
      samplingReason: sampling.reason,
      steps: sampling.retain ? [...this.steps] : this.steps.slice(0, 2),
      spans: sampling.retain ? [...this.spans] : [this.rootSpan]
    };
  }

  public printTraceLog(evaluationScore = 100, hasErrors = false): void {
    const summary = this.getTraceSummary(evaluationScore, hasErrors);

    console.log('\n=================== OPENTELEMETRY TRACE SUMMARY ===================');
    console.log(`Trace ID: ${summary.traceId} | Retained: ${summary.retainedBySampling ? 'YES' : 'NO'}`);
    console.log(`Sampling Decision: ${summary.samplingReason}`);
    console.log('-------------------------------------------------------------------');
    
    for (const s of this.steps) {
      console.log(`[Step ${s.stepIndex}] Latency: ${s.latencyMs}ms | Tokens (P/C): ${s.tokenEstimate.promptTokens}/${s.tokenEstimate.completionTokens}`);
      if (s.thought) console.log(`  💭 agent.think: ${s.thought.slice(0, 100)}...`);
      if (s.toolName) console.log(`  🔧 agent.tool: ${s.toolName}(${JSON.stringify(s.toolArgs || {})})`);
      if (s.outputSummary) console.log(`  📄 Output: ${s.outputSummary.slice(0, 100)}...`);
    }

    console.log('-------------------------------------------------------------------');
    console.log(`Total Steps: ${summary.totalSteps} | Latency: ${summary.totalLatencyMs}ms`);
    console.log(`Total Tokens: ${summary.estimatedPromptTokens + summary.estimatedCompletionTokens} (Prompt: ${summary.estimatedPromptTokens}, Completion: ${summary.estimatedCompletionTokens})`);
    console.log(`Estimated Cost: $${summary.estimatedCostUsd.toFixed(6)} USD`);
    console.log('===================================================================\n');
  }
}
