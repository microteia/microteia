// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginMemberVisibility.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { MemberVisibilityIssueCode } from '../../schema/memberVisibility';
import {
  isInheritedVisibility,
  MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL,
  MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL,
  MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL,
  MEMBER_VISIBILITY_MAX_FIELDS,
  MEMBER_VISIBILITY_SINCE_KERNEL,
  memberVisibilityIssues,
  ROOT_SCOPE_SINCE_KERNEL,
  readMemberVisibility,
  resolveVisibilityChains,
} from '../../schema/memberVisibility';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import type { LocalizedIssue } from './pluginReferences';

const ISSUE_MESSAGE: Record<MemberVisibilityIssueCode, string> = {
  shape: '@core.marketplace/issue.member-visibility.shape',
  'fields-empty': '@core.marketplace/issue.member-visibility.fields-empty',
  'fields-too-many': '@core.marketplace/issue.member-visibility.fields-too-many',
  'field-duplicate': '@core.marketplace/issue.member-visibility.field-duplicate',
  'field-unknown': '@core.marketplace/issue.member-visibility.field-unknown',
  'field-not-member': '@core.marketplace/issue.member-visibility.field-not-member',
  'bypass-invalid': '@core.marketplace/issue.member-visibility.bypass-invalid',
  'inherit-shape': '@core.marketplace/issue.member-visibility.inherit-shape',
  'inherit-with-fields': '@core.marketplace/issue.member-visibility.inherit-with-fields',
  'inherit-field-unknown': '@core.marketplace/issue.member-visibility.inherit-field-unknown',
  'inherit-field-not-reference': '@core.marketplace/issue.member-visibility.inherit-field-not-reference',
  'inherit-field-multi': '@core.marketplace/issue.member-visibility.inherit-field-multi',
  'inherit-parent-missing': '@core.marketplace/issue.member-visibility.inherit-parent-missing',
  'inherit-target': '@core.marketplace/issue.member-visibility.inherit-target',
  'inherit-chain': '@core.marketplace/issue.member-visibility.inherit-chain',
  'container-inherits': '@core.marketplace/issue.member-visibility.container-inherits',
};

/**
 * A `memberVisibility` das telas do pacote: a forma, os campos e o `kernel`.
 *
 * Os campos são conferidos contra os da PRÓPRIA tela, e têm de ser referência a membro: é o uid que a
 * regra compara, e um campo de texto com o nome de alguém nunca casaria — a tela ficaria fechada para
 * todos menos a supervisão, sem nada acusar. A forma é recusada aqui pelo mesmo motivo de `editWindow`:
 * na regra a declaração malformada FECHA, e o autor só veria o defeito quando ninguém lesse nada.
 *
 * O `kernel` é de GARANTIA: um kernel anterior descarta a chave ao materializar a tela, e os registros
 * que a extensão promete restringir seriam lidos por todo membro com a coleção, sem aviso.
 */
export const packageMemberVisibilityIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const declared = (pkg.screens ?? [])
    .filter((screen) => screen.memberVisibility !== undefined && screen.memberVisibility !== null);

  const shape = declared.flatMap((screen) =>
    memberVisibilityIssues(screen.memberVisibility, screen.fields, screen).map((issue): LocalizedIssue => ({
      message: ISSUE_MESSAGE[issue.code],
      messageParams: {
        screen: screen.key,
        subject: issue.subject ?? '',
        max: String(MEMBER_VISIBILITY_MAX_FIELDS),
      },
    })));

  // A cadeia dentro do PRÓPRIO pacote é seguida até a raiz última (#71): ela tem de nomear os próprios
  // membros — herdar de uma tela sem restrição não restringe nada —, e a cadeia não pode dar volta nem
  // passar de três saltos. Na regra, as duas coisas fechariam ou abririam caladas. A raiz de fora do
  // pacote é conferida em tempo de leitura, e a herança que não resolve FECHA.
  const byKey = new Map((pkg.screens ?? []).map((screen) => [screen.key, screen]));
  const chainScreens = (pkg.screens ?? []).map((screen) => ({
    collection: screen.key,
    spec: readMemberVisibility(screen.memberVisibility),
    fields: screen.fields,
    parentEntity: screen.parentEntity ?? null,
    parentFieldKey: screen.parentFieldKey ?? null,
  }));
  const chains = resolveVisibilityChains(chainScreens);
  const targets = declared.flatMap((screen): LocalizedIssue[] => {
    if (!chains.has(screen.key)) return [];
    const resolved = chains.get(screen.key);
    if (resolved === null) {
      // Só acusa a cadeia quando o salto imediato existe — o campo errado já foi acusado acima.
      const firstOk = memberVisibilityIssues(screen.memberVisibility, screen.fields, screen).length === 0;
      return firstOk ? [{ message: ISSUE_MESSAGE['inherit-chain'], messageParams: { screen: screen.key, subject: '', max: '3' } }] : [];
    }
    const root = resolved ? byKey.get(resolved.rootCollection) : undefined;
    if (!root) return [];
    const rootSpec = readMemberVisibility(root.memberVisibility);
    return rootSpec === null || isInheritedVisibility(rootSpec)
      ? [{ message: ISSUE_MESSAGE['inherit-target'], messageParams: { screen: screen.key, subject: root.key, max: '' } }]
      : [];
  });

  const kernel = declared.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', MEMBER_VISIBILITY_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.member-visibility.kernel',
      messageParams: { screen: declared[0].key, minimum: MEMBER_VISIBILITY_SINCE_KERNEL },
    }]
    : [];
  const inheriting = declared.find((screen) => isInheritedVisibility(readMemberVisibility(screen.memberVisibility)));
  const inheritKernel = inheriting && kernel.length === 0
    && !rangeExcludesBelow(pkg.manifest.kernel ?? '', MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.member-visibility.inherit-kernel',
      messageParams: { screen: inheriting.key, minimum: MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL },
    }]
    : [];

  const chaining = declared.find((screen) => chains.get(screen.key)?.viaCollection !== undefined);
  const chainKernel = chaining && kernel.length === 0 && inheritKernel.length === 0
    && !rangeExcludesBelow(pkg.manifest.kernel ?? '', MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.member-visibility.chain-kernel',
      messageParams: { screen: chaining.key, minimum: MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL },
    }]
    : [];

  // O escopo por raiz (#72) também é de garantia: num kernel anterior a chave valeria no escritório.
  const rootScoped = (pkg.screens ?? []).find((screen) =>
    (screen.keys ?? []).some((key) => key.scope === 'root')
    || screen.fields.some((field) => (field.autoValue as { sequence?: { scope?: unknown } } | null | undefined)?.sequence?.scope === 'root'));
  const rootScopeKernel = rootScoped && !rangeExcludesBelow(pkg.manifest.kernel ?? '', ROOT_SCOPE_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.member-visibility.root-scope-kernel',
      messageParams: { screen: rootScoped.key, minimum: ROOT_SCOPE_SINCE_KERNEL },
    }]
    : [];

  // Um container por escritório (#74): duas telas de container no mesmo pacote dariam dois seletores.
  const containers = declared.filter((screen) => readMemberVisibility(screen.memberVisibility)?.container === true);
  const containerDuplicate = containers.length > 1
    ? [{ message: '@core.marketplace/issue.member-visibility.container-duplicate', messageParams: { screen: containers[1].key, subject: containers[0].key } }]
    : [];
  const containerKernel = containers.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL)
    ? [{ message: '@core.marketplace/issue.member-visibility.container-kernel', messageParams: { screen: containers[0].key, minimum: MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL } }]
    : [];

  return [...shape, ...targets, ...kernel, ...inheritKernel, ...chainKernel, ...rootScopeKernel, ...containerDuplicate, ...containerKernel];
};
