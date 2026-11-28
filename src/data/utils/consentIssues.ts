import type { LocalizedIssue } from '../../domain/usecases/plugins/pluginReferences';

/**
 * As recusas que aceitam consentimento chegam como `details.issues` da callable — a da publicação e,
 * desde a #59, a da instalação. Viram a MESMA `DependencyRangeRefusal`, e por isso a tela de Extensões
 * as mostra no mesmo diálogo, sem um segundo caminho de consentimento.
 */
export const consentIssuesOf = (error: unknown): LocalizedIssue[] | null => {
  const details = (error as { details?: unknown } | null)?.details;
  const issues = (details as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return null;
  return issues.flatMap((issue): LocalizedIssue[] => {
    const entry = issue as { message?: unknown; messageParams?: unknown };
    if (typeof entry.message !== 'string') return [];
    const params = entry.messageParams;
    return [typeof params === 'object' && params !== null
      ? { message: entry.message, messageParams: params as Record<string, string> }
      : { message: entry.message }];
  });
};
