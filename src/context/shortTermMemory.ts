export interface ConversationTurn {
  role: 'user' | 'model' | 'tool';
  content: string;
  toolCalls?: any[];
  toolResponse?: any;
  timestamp: string;
}

export class ShortTermMemory {
  private history: ConversationTurn[] = [];
  private maxTurns: number;
  private maxToolOutputChars: number;

  constructor(maxTurns = 15, maxToolOutputChars = 2500) {
    this.maxTurns = maxTurns;
    this.maxToolOutputChars = maxToolOutputChars;
  }

  public addTurn(turn: ConversationTurn): void {
    // Compact tool outputs if necessary
    if (turn.role === 'tool' && turn.content.length > this.maxToolOutputChars) {
      const originalLen = turn.content.length;
      const head = turn.content.slice(0, 1000);
      const tail = turn.content.slice(-1000);
      turn.content = `${head}\n\n... [ShortTermMemory Compaction: Truncated ${originalLen - 2000} chars] ...\n\n${tail}`;
    }

    this.history.push(turn);
    this.compact();
  }

  public getHistory(): ConversationTurn[] {
    return [...this.history];
  }

  /**
   * Sliding window compaction: retains initial user goal + last N turns.
   */
  public compact(): void {
    if (this.history.length <= this.maxTurns) return;

    // Preserve first turn (initial prompt)
    const initialPrompt = this.history[0];
    const recentTurns = this.history.slice(-(this.maxTurns - 1));

    this.history = [initialPrompt, ...recentTurns];
  }

  public clear(): void {
    this.history = [];
  }
}
