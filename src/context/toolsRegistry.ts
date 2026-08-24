/**
 * Tools Registry & Gemini Function Declarations Schema
 */

export interface ToolParameterSchema {
  type: string;
  description: string;
  enum?: string[];
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT' | 'object';
    properties: Record<string, ToolParameterSchema>;
    required: string[];
  };
}

export const TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: 'read_file',
    description: 'Reads and returns the text contents of a file within the workspace target directory.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Relative path of the file to read (e.g. "test-workspace/math.ts").'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'write_file',
    description: 'Writes or updates text content in a file at the specified path.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Relative path of the file to write.'
        },
        content: {
          type: 'STRING',
          description: 'Complete new text content to write into the file.'
        }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'run_tests',
    description: 'Executes vitest unit tests or command line test scripts safely within the isolated sandbox harness.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: {
          type: 'STRING',
          description: 'Test command to run (e.g. "npx vitest run test-workspace/math.test.ts").'
        }
      },
      required: ['command']
    }
  },
  {
    name: 'load_skill',
    description: 'Dynamically loads specialized skill instructions into short-term memory (Progressive Disclosure).',
    parameters: {
      type: 'OBJECT',
      properties: {
        skill_name: {
          type: 'STRING',
          description: 'Name of the skill to load (e.g. "vitest-debugger").'
        }
      },
      required: ['skill_name']
    }
  },
  {
    name: 'remember',
    description: 'Persists key-value lessons, failure patterns, or repo conventions into long-term file memory.',
    parameters: {
      type: 'OBJECT',
      properties: {
        key: {
          type: 'STRING',
          description: 'Unique memory identifier key (e.g. "math_test_convention").'
        },
        value: {
          type: 'STRING',
          description: 'Lesson, pattern, or convention description to store.'
        }
      },
      required: ['key', 'value']
    }
  },
  {
    name: 'recall',
    description: 'Retrieves a stored lesson or pattern from long-term file memory by key.',
    parameters: {
      type: 'OBJECT',
      properties: {
        key: {
          type: 'STRING',
          description: 'Key of the memory to recall.'
        }
      },
      required: ['key']
    }
  }
];

export class ToolsRegistry {
  private declarations: ToolDeclaration[] = TOOL_DECLARATIONS;

  public setDeclarations(newDeclarations: ToolDeclaration[]): void {
    this.declarations = newDeclarations;
  }

  public getDeclarations(): ToolDeclaration[] {
    return this.declarations;
  }

  public getFormattedForPrompt(): string {
    return this.declarations.map(t => {
      const params = Object.entries(t.parameters.properties || {})
        .map(([k, v]) => `  - ${k} (${v.type}): ${v.description}`)
        .join('\n');
      return `Tool: ${t.name}\nDescription: ${t.description}\nParameters:\n${params}`;
    }).join('\n\n');
  }
}
