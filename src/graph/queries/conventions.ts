import { runQuery } from '../client.js';

export interface ConventionNode {
  rule: string;
  projectId: string;
  category: 'style' | 'architecture' | 'security' | 'performance';
  severity: 'warn' | 'error';
  pattern?: string;
}

export async function upsertConvention(convention: ConventionNode): Promise<void> {
  await runQuery(
    `MERGE (c:Convention {rule: $rule, projectId: $projectId})
     SET c.category = $category, c.severity = $severity, c.pattern = $pattern`,
    convention as unknown as Record<string, unknown>
  );
}

const CONV_FIELDS = `c.rule AS rule, c.projectId AS projectId, c.category AS category,
            c.severity AS severity, c.pattern AS pattern`;

export async function getConventions(projectId: string, severity?: 'warn' | 'error'): Promise<ConventionNode[]> {
  const cypher = severity
    ? `MATCH (c:Convention {projectId: $projectId, severity: $severity}) RETURN ${CONV_FIELDS}`
    : `MATCH (c:Convention {projectId: $projectId}) RETURN ${CONV_FIELDS}`;
  return runQuery<ConventionNode>(cypher, severity ? { projectId, severity } : { projectId });
}

export async function deleteConvention(rule: string, projectId: string): Promise<void> {
  await runQuery(
    `MATCH (c:Convention {rule: $rule, projectId: $projectId}) DETACH DELETE c`,
    { rule, projectId }
  );
}

export async function checkViolations(code: string, projectId: string): Promise<ConventionNode[]> {
  const conventions = await getConventions(projectId);
  return conventions.filter((c) => {
    if (!c.pattern) return false;
    try { return new RegExp(c.pattern, 'gm').test(code); } catch { return false; }
  });
}

export const DEFAULT_CONVENTIONS: Omit<ConventionNode, 'projectId'>[] = [
  { rule: 'No var declarations',       category: 'style',    severity: 'error', pattern: '\\bvar\\s+' },
  { rule: 'No console.log',            category: 'style',    severity: 'warn',  pattern: 'console\\.log\\(' },
  { rule: 'No hardcoded secrets',      category: 'security', severity: 'error', pattern: '(?:password|secret|api_key)\\s*=\\s*["\'][^"\']{6,}["\']' },
  { rule: 'No any type',               category: 'style',    severity: 'warn',  pattern: ':\\s*any[\\s;,)]' },
];
