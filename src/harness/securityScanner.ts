import fs from 'node:fs';
import path from 'node:path';

export interface SecurityViolation {
  category: 'SECRET_LEAK' | 'DANGEROUS_PATTERN' | 'WORKSPACE_ESCAPE';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  message: string;
  matchedPattern: string;
  file?: string;
}

export interface SecurityScanResult {
  safe: boolean;
  violations: SecurityViolation[];
  scannedFilesCount: number;
}

export class SecurityScanner {
  private secretPatterns: { name: string; pattern: RegExp; severity: 'CRITICAL' | 'HIGH' }[] = [
    { name: 'Generic API Key', pattern: /(?:api_key|apikey|secret_key|auth_token)\s*=\s*['"][a-zA-Z0-9_\-]{16,}['"]/i, severity: 'CRITICAL' },
    { name: 'AWS Access Key ID', pattern: /AKIA[0-9A-Z]{16}/, severity: 'CRITICAL' },
    { name: 'GitHub Personal Access Token', pattern: /ghp_[a-zA-Z0-9]{36}/, severity: 'CRITICAL' },
    { name: 'Private Key Block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, severity: 'CRITICAL' },
    { name: 'Hardcoded Bearer Token', pattern: /Bearer\s+[a-zA-Z0-9\-_]{24,}\.[a-zA-Z0-9\-_]{24,}/i, severity: 'HIGH' }
  ];

  private dangerousPatterns: { name: string; pattern: RegExp; severity: 'HIGH' | 'MEDIUM' }[] = [
    { name: 'Raw Eval Execution', pattern: /\beval\s*\(/i, severity: 'HIGH' },
    { name: 'Unsafe Subprocess Command Interpolation', pattern: /child_process\.(?:exec|spawn)\s*\(\s*`[^`]*\$\{/i, severity: 'HIGH' },
    { name: 'Unrestricted File Permissions', pattern: /fs\.chmod[Sync]*\s*\([^,]+,\s*(?:0777|511)\)/i, severity: 'MEDIUM' }
  ];

  /**
   * Scans text content / git diffs for security violations.
   */
  public scanContent(content: string, filePath?: string): SecurityViolation[] {
    const violations: SecurityViolation[] = [];

    // 1. Scan for hardcoded secrets
    for (const rule of this.secretPatterns) {
      if (rule.pattern.test(content)) {
        violations.push({
          category: 'SECRET_LEAK',
          severity: rule.severity,
          message: `Potential credential/secret detected: ${rule.name}`,
          matchedPattern: rule.pattern.toString(),
          file: filePath
        });
      }
    }

    // 2. Scan for dangerous code constructs
    for (const rule of this.dangerousPatterns) {
      if (rule.pattern.test(content)) {
        violations.push({
          category: 'DANGEROUS_PATTERN',
          severity: rule.severity,
          message: `Dangerous code pattern identified: ${rule.name}`,
          matchedPattern: rule.pattern.toString(),
          file: filePath
        });
      }
    }

    return violations;
  }

  /**
   * Scans entire workspace or specific modified files before final confirmation.
   */
  public scanWorkspace(workspaceDir: string, relativeFilePaths: string[]): SecurityScanResult {
    const allViolations: SecurityViolation[] = [];
    let scannedCount = 0;

    for (const relPath of relativeFilePaths) {
      const fullPath = path.resolve(workspaceDir, relPath);
      
      // Boundary check
      if (!fullPath.startsWith(path.resolve(workspaceDir))) {
        allViolations.push({
          category: 'WORKSPACE_ESCAPE',
          severity: 'CRITICAL',
          message: `File path '${relPath}' escapes workspace root.`,
          matchedPattern: fullPath,
          file: relPath
        });
        continue;
      }

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const violations = this.scanContent(content, relPath);
        allViolations.push(...violations);
        scannedCount++;
      }
    }

    return {
      safe: allViolations.length === 0,
      violations: allViolations,
      scannedFilesCount: scannedCount
    };
  }
}
