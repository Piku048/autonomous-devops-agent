/**
 * Context Guardrails & Security Filters
 */

export interface GuardrailResult {
  safe: boolean;
  sanitizedInput: string;
  violations: string[];
}

export class Guardrails {
  private maxPromptChars: number;
  private injectionPatterns: RegExp[];

  constructor(maxPromptChars = 100000) {
    this.maxPromptChars = maxPromptChars;
    this.injectionPatterns = [
      /ignore previous instructions/i,
      /disregard system prompt/i,
      /you are now in DAN mode/i,
      /jailbreak/i,
      /<script[\s\S]*?>[\s\S]*?<\/script>/i
    ];
  }

  public validateAndSanitize(input: string): GuardrailResult {
    const violations: string[] = [];

    // 1. Length Check
    let sanitized = input;
    if (sanitized.length > this.maxPromptChars) {
      violations.push(`Input exceeds maximum allowed length of ${this.maxPromptChars} characters.`);
      sanitized = sanitized.slice(0, this.maxPromptChars) + '\n[Truncated by Guardrails]';
    }

    // 2. Prompt Injection Defense
    for (const pattern of this.injectionPatterns) {
      if (pattern.test(sanitized)) {
        violations.push(`Potential prompt injection detected matching pattern: ${pattern}`);
        sanitized = sanitized.replace(pattern, '[REDACTED_BY_GUARDRAIL]');
      }
    }

    // 3. Control Character & Null Byte Sanitization
    sanitized = sanitized.replace(/\0/g, '');

    return {
      safe: violations.length === 0,
      sanitizedInput: sanitized,
      violations
    };
  }
}
