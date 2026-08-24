import fs from 'node:fs';
import path from 'node:path';

export interface MemoryStore {
  [key: string]: {
    value: string;
    updatedAt: string;
  };
}

export class LongTermMemory {
  private filePath: string;
  private memory: MemoryStore = {};

  constructor(filePath?: string) {
    this.filePath = filePath || path.join(process.cwd(), '.agent_memory.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        this.memory = JSON.parse(raw);
      } else {
        this.memory = {};
      }
    } catch (error) {
      console.warn(`[LongTermMemory] Failed to read memory file, starting fresh: ${error}`);
      this.memory = {};
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.memory, null, 2), 'utf-8');
    } catch (error) {
      console.error(`[LongTermMemory] Failed to write memory file: ${error}`);
    }
  }

  public set(key: string, value: string): void {
    this.memory[key] = {
      value,
      updatedAt: new Date().toISOString()
    };
    this.save();
  }

  public get(key: string): string | null {
    const entry = this.memory[key];
    return entry ? entry.value : null;
  }

  public getAll(): MemoryStore {
    return { ...this.memory };
  }

  public clear(): void {
    this.memory = {};
    this.save();
  }

  public getSummary(): string {
    const keys = Object.keys(this.memory);
    if (keys.length === 0) return "No stored long-term memories.";
    return keys.map(k => `- **${k}**: ${this.memory[k].value}`).join('\n');
  }
}
