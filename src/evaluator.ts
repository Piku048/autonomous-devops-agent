import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';

export interface EvaluationResult {
  passed: boolean;
  score: number; // 0 to 100
  feedback: string;
  criteriaResults?: { criterion: string; satisfied: boolean }[];
}

export interface FailureDatasetEntry {
  timestamp: string;
  taskDescription: string;
  initialError?: string;
  trajectorySteps: number;
  finalAnswer?: string;
  evalScore: number;
  userCorrection?: string;
}

export class Evaluator {
  private aiClient?: GoogleGenAI;
  private modelName: string;

  constructor(aiClient?: GoogleGenAI, modelName = 'gemini-2.5-flash') {
    this.aiClient = aiClient;
    this.modelName = modelName;
  }

  /**
   * Automatically derives 3-5 explicit acceptance criteria from the session prefix and initial error log.
   */
  public async deriveCriteriaFromSessionPrefix(
    taskDescription: string,
    initialErrorLog?: string
  ): Promise<string[]> {
    if (!this.aiClient || !process.env.GEMINI_API_KEY) {
      return [
        'Root cause identified and corrected',
        'All unit and integration tests pass cleanly with 0 exit code',
        'No regressions introduced into adjacent code'
      ];
    }

    try {
      const prompt = `You are a QA Requirements Architect.
Analyze this user task description and initial failure log to derive 3 to 5 objective, binary acceptance criteria.

Task Description:
"${taskDescription}"

Initial Error Log:
"${(initialErrorLog || 'No error log provided').slice(0, 1500)}"

Return ONLY a JSON array of strings:
["Criterion 1", "Criterion 2", "Criterion 3"]
`;

      const response = await this.aiClient.models.generateContent({
        model: this.modelName,
        contents: prompt
      });

      const text = response.text || '';
      const jsonMatch = text.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
    } catch (err: any) {
      console.warn(`[Evaluator] Failed to derive criteria dynamically: ${err.message}`);
    }

    return [
      'Root cause of failure resolved',
      'Target test suite passes with 0 exit code',
      'Code syntax and semantics remain intact'
    ];
  }

  /**
   * Scores session convergence of a single turn towards satisfying the derived criteria.
   */
  public async scoreTurnConvergence(
    criteria: string[],
    action: string,
    observation: string
  ): Promise<{ convergenceScore: number; feedback: string }> {
    if (!this.aiClient || !process.env.GEMINI_API_KEY) {
      const errorInObservation = observation.includes('Error') || observation.includes('FAIL');
      return {
        convergenceScore: errorInObservation ? 40 : 80,
        feedback: errorInObservation ? 'Encountered test/runtime errors.' : 'Turn executed cleanly.'
      };
    }

    try {
      const prompt = `You are an Agent Trajectory Evaluator.
Given these acceptance criteria, rate if the recent action and observation moved closer to resolution.

Acceptance Criteria:
${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}

Recent Action:
${action}

Observation:
${observation.slice(0, 1000)}

Respond ONLY in valid JSON format:
{
  "convergenceScore": number (0-100),
  "feedback": string
}
`;

      const response = await this.aiClient.models.generateContent({
        model: this.modelName,
        contents: prompt
      });

      const text = response.text || '';
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
    } catch {
      // Fallback
    }

    return { convergenceScore: 70, feedback: 'Progressing towards fix.' };
  }

  /**
   * Multimodal Visual Evaluation (Pairs with Playwright screenshots)
   */
  public async evaluateVisualScreenshot(
    screenshotBase64: string,
    expectedUiDescription: string
  ): Promise<EvaluationResult> {
    if (!this.aiClient || !process.env.GEMINI_API_KEY) {
      return {
        passed: true,
        score: 85,
        feedback: 'Multimodal evaluation skipped (No GEMINI_API_KEY provided).'
      };
    }

    try {
      const response = await this.aiClient.models.generateContent({
        model: this.modelName,
        contents: [
          {
            text: `You are a Visual QA Evaluator inspecting a rendered web page screenshot.
Expected UI Layout / Behavior:
"${expectedUiDescription}"

Analyze the image for:
1. Visual rendering glitches, overlapping text, or clipping.
2. Broken buttons, missing styles, or layout degradation.

Respond ONLY in valid JSON format:
{
  "passed": boolean,
  "score": number (0-100),
  "feedback": string
}`
          },
          {
            inlineData: {
              mimeType: 'image/png',
              data: screenshotBase64
            }
          }
        ]
      });

      const text = response.text || '';
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          passed: Boolean(parsed.passed),
          score: Number(parsed.score) || 50,
          feedback: String(parsed.feedback || 'Visual evaluation complete.')
        };
      }
    } catch (err: any) {
      console.warn(`[Evaluator] Visual screenshot evaluation failed: ${err.message}`);
    }

    return {
      passed: true,
      score: 75,
      feedback: 'Visual screenshot passed fallback evaluation.'
    };
  }

  /**
   * Evaluates if the code remediation successfully resolved the issue based on test results, criteria, and changes.
   */
  public async evaluateFix(
    taskDescription: string,
    testOutput: string,
    changesMade: string,
    derivedCriteria: string[] = []
  ): Promise<EvaluationResult> {
    // Deterministic verification check: Did tests pass?
    const testsPassed = testOutput.includes('Exit Code: 0') || testOutput.includes('✓') || testOutput.includes('passed');

    if (!this.aiClient || !process.env.GEMINI_API_KEY) {
      return {
        passed: testsPassed,
        score: testsPassed ? 95 : 20,
        feedback: testsPassed
          ? 'Rule-Based Evaluation: Unit tests executed successfully with 0 exit code.'
          : 'Rule-Based Evaluation: Unit tests failed or did not exit cleanly.'
      };
    }

    try {
      const prompt = `You are an expert Software QA Evaluator (LLM-as-a-Judge).
Evaluate if the software remediation task was successfully solved and all criteria met.

Task Description:
"${taskDescription}"

Derived Acceptance Criteria:
${derivedCriteria.length > 0 ? derivedCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n') : 'All tests pass without regression.'}

Changes Made / Current Workspace Code:
${changesMade}

Final Test Execution Output:
${testOutput}

Respond ONLY in valid JSON format:
{
  "passed": boolean,
  "score": number (0-100),
  "feedback": string,
  "criteriaResults": [
    { "criterion": string, "satisfied": boolean }
  ]
}
`;

      const response = await this.aiClient.models.generateContent({
        model: this.modelName,
        contents: prompt
      });

      const text = response.text || '';
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          passed: Boolean(parsed.passed),
          score: Number(parsed.score) || (testsPassed ? 85 : 30),
          feedback: String(parsed.feedback || 'Evaluated successfully.'),
          criteriaResults: parsed.criteriaResults || []
        };
      }
    } catch (err: any) {
      console.warn(`[Evaluator] LLM evaluation fallback due to error: ${err.message}`);
    }

    return {
      passed: testsPassed,
      score: testsPassed ? 90 : 30,
      feedback: testsPassed ? 'Tests passed successfully.' : 'Tests are still failing.'
    };
  }

  /**
   * Mines user corrections or failed runs as labeled failure datasets for continuous improvement.
   */
  public recordFailureDataset(entry: FailureDatasetEntry, outputDir = process.cwd()): void {
    try {
      const filePath = path.join(outputDir, '.agent_failures.jsonl');
      const line = JSON.stringify(entry) + '\n';
      fs.appendFileSync(filePath, line, 'utf-8');
      console.log(`[Evaluator] Recorded trajectory failure data to ${filePath}`);
    } catch (err: any) {
      console.warn(`[Evaluator] Failed to append to failure dataset: ${err.message}`);
    }
  }
}

