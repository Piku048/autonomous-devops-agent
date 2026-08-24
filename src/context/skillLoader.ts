import fs from 'node:fs';
import path from 'node:path';

export interface SkillMeta {
  name: string;
  description: string;
  path: string;
}

export class SkillLoader {
  private skillsDir: string;
  private loadedSkills: Map<string, string> = new Map();

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir || path.join(process.cwd(), 'skills');
  }

  /**
   * Discover available skills without reading full file contents into context.
   */
  public listAvailableSkills(): SkillMeta[] {
    if (!fs.existsSync(this.skillsDir)) {
      return [];
    }

    const entries = fs.readdirSync(this.skillsDir, { withFileTypes: true });
    const skills: SkillMeta[] = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const skillFile = path.join(this.skillsDir, entry.name, 'SKILL.md');
        if (fs.existsSync(skillFile)) {
          const content = fs.readFileSync(skillFile, 'utf-8');
          const description = this.extractDescription(content);
          skills.push({
            name: entry.name,
            description,
            path: skillFile
          });
        }
      }
    }

    return skills;
  }

  /**
   * Loads full content of a specific skill into context (Progressive Disclosure).
   */
  public loadSkill(skillName: string): { success: boolean; content: string } {
    const skillFile = path.join(this.skillsDir, skillName, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
      return {
        success: false,
        content: `Skill '${skillName}' not found. Available skills: ${this.listAvailableSkills().map(s => s.name).join(', ')}`
      };
    }

    const content = fs.readFileSync(skillFile, 'utf-8');
    this.loadedSkills.set(skillName, content);

    return {
      success: true,
      content: `Loaded skill '${skillName}':\n\n${content}`
    };
  }

  public getActiveSkillsContent(): string {
    if (this.loadedSkills.size === 0) {
      return "No active skills currently loaded.";
    }

    const parts: string[] = [];
    for (const [name, content] of this.loadedSkills.entries()) {
      parts.push(`--- ACTIVE SKILL: ${name} ---\n${content}`);
    }
    return parts.join('\n\n');
  }

  private extractDescription(content: string): string {
    // Look for YAML frontmatter description or first heading/paragraph
    const descMatch = content.match(/description:\s*(.+)/i);
    if (descMatch) {
      return descMatch[1].trim().replace(/^['"]|['"]$/g, '');
    }

    const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0 && !l.startsWith('#'));
    return lines[0] || 'No description provided.';
  }
}
