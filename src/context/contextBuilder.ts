import { SYSTEM_PERSONA } from './instructions.js';
import { LongTermMemory } from './memory.js';
import { SkillLoader } from './skillLoader.js';
import { ShortTermMemory, ConversationTurn } from './shortTermMemory.js';
import { ToolsRegistry } from './toolsRegistry.js';
import { Guardrails } from './guardrails.js';

export class ContextBuilder {
  private memory: LongTermMemory;
  private skillLoader: SkillLoader;
  private shortTermMemory: ShortTermMemory;
  private toolsRegistry: ToolsRegistry;
  private guardrails: Guardrails;

  constructor(
    memory: LongTermMemory,
    skillLoader: SkillLoader,
    shortTermMemory: ShortTermMemory,
    toolsRegistry: ToolsRegistry,
    guardrails: Guardrails
  ) {
    this.memory = memory;
    this.skillLoader = skillLoader;
    this.shortTermMemory = shortTermMemory;
    this.toolsRegistry = toolsRegistry;
    this.guardrails = guardrails;
  }

  public buildSystemContext(): string {
    const memorySummary = this.memory.getSummary();
    const availableSkills = this.skillLoader.listAvailableSkills();
    const skillsListStr = availableSkills.length > 0
      ? availableSkills.map(s => `- ${s.name}: ${s.description}`).join('\n')
      : 'None available';
    const activeSkillsStr = this.skillLoader.getActiveSkillsContent();

    return `${SYSTEM_PERSONA}

--- LONG-TERM KNOWLEDGE MEMORY ---
${memorySummary}

--- AVAILABLE SKILLS (Use load_skill to expand) ---
${skillsListStr}

--- CURRENTLY ACTIVE LOADED SKILLS ---
${activeSkillsStr}

--- AVAILABLE TOOLS REGISTRY ---
${this.toolsRegistry.getFormattedForPrompt()}
`;
  }

  public sanitizePrompt(input: string): string {
    const res = this.guardrails.validateAndSanitize(input);
    if (!res.safe) {
      console.warn(`[Guardrails Warning] Sanitization issues: ${res.violations.join('; ')}`);
    }
    return res.sanitizedInput;
  }

  public getHistory(): ConversationTurn[] {
    return this.shortTermMemory.getHistory();
  }
}
