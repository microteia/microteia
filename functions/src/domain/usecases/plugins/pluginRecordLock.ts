// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginRecordLock.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin, ScreenModuleTemplate } from '../../entities/MarketplacePlugin';
import {
  RECORD_LOCK_ENTERED_BY_SINCE_KERNEL,
  RECORD_LOCK_FROM_PARENT_SINCE_KERNEL,
  RECORD_LOCK_SINCE_KERNEL,
  RECORD_LOCK_STATUS_SINCE_KERNEL,
  isParentLockDeclaration,
  readRecordLock,
  recordLockIssue,
} from '../../schema/recordLock';
import type { ParentRecordLockSpec, RecordLockSpec } from '../../schema/recordLock';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import { extractFieldExpressionPaths } from '../../schema/fieldExpression';
import type { ActionModuleTemplate } from '../../entities/MarketplacePlugin';
import type { LocalizedIssue } from './pluginReferences';

const SHAPE_MESSAGE = {
  shape: '@core.marketplace/issue.record-lock.shape',
  field: '@core.marketplace/issue.record-lock.field',
  in: '@core.marketplace/issue.record-lock.in',
  fields: '@core.marketplace/issue.record-lock.fields',
  delete: '@core.marketplace/issue.record-lock.boolean',
  clone: '@core.marketplace/issue.record-lock.boolean',
  'unlocked-by': '@core.marketplace/issue.record-lock.unlocked-by',
  'entered-by': '@core.marketplace/issue.record-lock.entered-by',
  message: '@core.marketplace/issue.record-lock.message',
  'from-parent': '@core.marketplace/issue.record-lock.from-parent',
} as const;

const PROPERTY_OF_ISSUE: Partial<Record<keyof typeof SHAPE_MESSAGE, string>> = { delete: 'delete', clone: 'clone' };

/**
 * Os campos que a tela declara. Numa tela que descreve OUTRA coleção (`dataCollection`), a coleção tem
 * campos que o pacote não lista, e a conferência de nome não teria contra o que comparar.
 */
const declaredFieldKeys = (screen: ScreenModuleTemplate): Set<string> | null =>
  screen.dataCollection && screen.dataCollection !== screen.key
    ? null
    : new Set(screen.fields.map((field) => field.key));

const referenceIssues = (pkg: MarketplacePlugin, screen: ScreenModuleTemplate, lock: RecordLockSpec): LocalizedIssue[] => {
  const known = declaredFieldKeys(screen);
  const unknownFields = known === null
    ? []
    : [lock.field, ...(lock.fields ?? [])].filter((field) => !known.has(field));
  const workflows = new Set((pkg.workflows ?? []).map((workflow) => workflow.templateId));
  // A entrada qualificada é de OUTRA extensão; quem confere que ela existe é a instalação.
  const unknownWorkflows = (['unlockedBy', 'enteredBy'] as const).flatMap((property) =>
    (lock[property] ?? [])
      .filter((entry) => !entry.includes('/') && !workflows.has(entry))
      .map((workflow) => ({ property, workflow })));
  return [
    ...unknownFields.map((field) => ({
      message: '@core.marketplace/issue.record-lock.unknown-field',
      messageParams: { screen: screen.key, field },
    })),
    ...unknownWorkflows.map(({ property, workflow }) => ({
      message: '@core.marketplace/issue.record-lock.unknown-workflow',
      messageParams: { screen: screen.key, workflow, property },
    })),
  ];
};

/**
 * A trava que vem do pai: a tela precisa de pai declarado, e o pai — quando o pacote o traz — de trava
 * por ESTADO. Sem uma ou outra, a declaração não trava nada, e o autor acharia a linha protegida.
 * O pai de outra extensão, ou do escritório, é conferido por quem instala.
 */
const parentLockIssues = (pkg: MarketplacePlugin, screen: ScreenModuleTemplate, lock: ParentRecordLockSpec): LocalizedIssue[] => {
  if (!screen.parentEntity || !screen.parentFieldKey) {
    return [{ message: '@core.marketplace/issue.record-lock.from-parent-no-parent', messageParams: { screen: screen.key } }];
  }
  const parent = (pkg.screens ?? []).find((candidate) => candidate.key === screen.parentEntity);
  const known = declaredFieldKeys(screen);
  return [
    ...(parent && !readRecordLock(parent.lock)
      ? [{
        message: '@core.marketplace/issue.record-lock.from-parent-unlocked-parent',
        messageParams: { screen: screen.key, parent: parent.key },
      }]
      : []),
    ...(known === null ? [] : (lock.fields ?? []).filter((field) => !known.has(field))).map((field) => ({
      message: '@core.marketplace/issue.record-lock.unknown-field',
      messageParams: { screen: screen.key, field },
    })),
  ];
};

/**
 * O `lock` das telas do pacote (#124): a forma, os campos e as automações que ele nomeia, e o `kernel`.
 *
 * A forma é recusada aqui porque na regra do Firestore a declaração malformada TRAVA todo registro da
 * tela desde o primeiro instante — falha segura para o escritório, e um defeito que o autor só veria
 * quando ninguém mais conseguisse gravar. Um campo que não existe nunca trava nada; uma automação que
 * não existe deixa a trava sem saída.
 *
 * O `kernel` é de GARANTIA, como o de `editWindow`: um kernel anterior descarta a chave ao materializar
 * a tela, e o registro que a extensão promete travar seguiria editável, sem aviso.
 */
const ACTION_EXPRESSION_KEYS = ['hiddenWhen', 'disabledWhen', 'activeWhen'] as const;

/** A ação lê `lock` em alguma das expressões dela — as três condições ou um `parameterDefaults`. */
const actionReadsLock = (action: ActionModuleTemplate): boolean => [
  ...ACTION_EXPRESSION_KEYS.map((key) => action[key]),
  ...Object.values(action.parameterDefaults ?? {}),
].some((expression) => typeof expression === 'string'
  && extractFieldExpressionPaths(expression).some((path) => path.split('.')[0] === 'lock'));

/**
 * A ação que lê `lock` (#130) exige o kernel que o põe no escopo. Num anterior, `lock` é procurado como
 * CAMPO, vale `null`, e a ação escondida no registro travado aparece nele — a recusa é de garantia.
 */
const lockStatusKernelIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const reading = (pkg.actions ?? []).find(actionReadsLock);
  return reading && !rangeExcludesBelow(pkg.manifest.kernel ?? '', RECORD_LOCK_STATUS_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.record-lock.status-kernel',
      messageParams: { action: reading.templateId, minimum: RECORD_LOCK_STATUS_SINCE_KERNEL },
    }]
    : [];
};

export const packageRecordLockIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const declared = (pkg.screens ?? []).filter((screen) => screen.lock !== undefined && screen.lock !== null);

  const perScreen = declared.flatMap((screen): LocalizedIssue[] => {
    const issue = recordLockIssue(screen.lock);
    if (issue) {
      const property = PROPERTY_OF_ISSUE[issue];
      return [{ message: SHAPE_MESSAGE[issue], messageParams: { screen: screen.key, ...(property ? { property } : {}) } }];
    }
    return isParentLockDeclaration(screen.lock)
      ? parentLockIssues(pkg, screen, screen.lock as ParentRecordLockSpec)
      : referenceIssues(pkg, screen, screen.lock as RecordLockSpec);
  });

  const kernel = declared.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', RECORD_LOCK_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.record-lock.kernel',
      messageParams: { screen: declared[0].key, minimum: RECORD_LOCK_SINCE_KERNEL },
    }]
    : [];

  // `enteredBy` tem kernel próprio: um kernel que lê a trava mas não a entrada deixaria qualquer um lançar.
  const entering = declared.find((screen) => (screen.lock as { enteredBy?: unknown }).enteredBy !== undefined);
  const entryKernel = entering && kernel.length === 0
    && !rangeExcludesBelow(pkg.manifest.kernel ?? '', RECORD_LOCK_ENTERED_BY_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.record-lock.entered-by-kernel',
      messageParams: { screen: entering.key, minimum: RECORD_LOCK_ENTERED_BY_SINCE_KERNEL },
    }]
    : [];

  // `fromParent`, também: um kernel anterior a lê como trava malformada, e travaria a tela inteira.
  const following = declared.find((screen) => isParentLockDeclaration(screen.lock));
  const parentKernel = following && kernel.length === 0
    && !rangeExcludesBelow(pkg.manifest.kernel ?? '', RECORD_LOCK_FROM_PARENT_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.record-lock.from-parent-kernel',
      messageParams: { screen: following.key, minimum: RECORD_LOCK_FROM_PARENT_SINCE_KERNEL },
    }]
    : [];

  return [...perScreen, ...kernel, ...entryKernel, ...parentKernel, ...lockStatusKernelIssues(pkg)];
};
