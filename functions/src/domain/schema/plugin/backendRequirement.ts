// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/plugin/backendRequirement.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { PluginDiagnostic } from './diagnostics';
import { error } from './diagnostics';

/**
 * O que uma extensão exige do PROJETO FIREBASE, e que nenhuma declaração de dados alcança: Cloud
 * Function, índice composto, parâmetro de backend e passo manual no painel do Google.
 *
 * Por que isto existe: empacotar não é deployar. O pacote leva o código de todas as extensões, mas
 * instalar a Microteia não pode instalar as cinco functions do Gmail em um escritório que nunca vai
 * receber intimação por e-mail. O que é de uma extensão é declarado por ela e aplicado quando ela é
 * instalada.
 *
 * Por que NÃO há campo de rules: o `firestore.rules` já autoriza coleção de extensão pelo curinga
 * `match /{screenCollection}/{recordId}`, que exige a permissão derivada da própria coleção. Um
 * fragmento de texto mais frouxo que um bloco nomeado alargaria acesso em silêncio, porque o Firestore
 * UNE todas as regras que casam. Extensão que venha a precisar de regra nomeada é de primeira parte, e
 * a regra fica na baseline do kernel até a necessidade ser real.
 *
 * O nome é `backend`, e não `provisioning`, porque `provision` já é vocabulário de
 * `CapabilityProvision` — dois conceitos com o mesmo nome custam mais que um nome menos bonito.
 */
export interface FirestoreIndexField {
  fieldPath: string;
  order?: 'ASCENDING' | 'DESCENDING';
  arrayConfig?: 'CONTAINS';
}

export interface FirestoreIndexSpec {
  collectionGroup: string;
  queryScope: 'COLLECTION' | 'COLLECTION_GROUP';
  fields: FirestoreIndexField[];
}

/** Passo que só existe no painel do Google — nenhum comando o executa. */
export interface BackendPrerequisite {
  id: string;
  title: string;
  detail: string;
}

export interface PluginBackendRequirement {
  functions?: string[];
  indexes?: FirestoreIndexSpec[];
  parameters?: string[];
  prerequisites?: BackendPrerequisite[];
}

/**
 * O índice declarado serve a consulta de igualdades mais UMA faixa, lida em ordem crescente da faixa e
 * depois do id (#147)? É a única forma que a leitura em páginas usa com faixa: as igualdades em qualquer
 * ordem, a faixa por último e crescente, e no máximo o `__name__` crescente depois dela.
 *
 * O conjunto de igualdades tem de ser o MESMO da consulta. Um índice com uma igualdade a mais não serve, e
 * com uma a menos só serviria pela fusão de índices, que o Firestore decide sozinho — prometer o que ele
 * pode recusar faria a leitura falhar onde a de sempre responderia.
 */
export const indexServesRange = (
  index: FirestoreIndexSpec,
  collection: string,
  equalityPaths: readonly string[],
  rangePath: string,
): boolean => {
  if (index?.collectionGroup !== collection || index.queryScope !== 'COLLECTION' || !Array.isArray(index.fields)) return false;
  const fields = [...index.fields];
  const name = fields[fields.length - 1];
  if (name?.fieldPath === '__name__') {
    if ((name.order ?? 'ASCENDING') !== 'ASCENDING') return false;
    fields.pop();
  }
  const range = fields.pop();
  if (!range || range.fieldPath !== rangePath || range.order !== 'ASCENDING') return false;
  if (fields.some((field) => field.arrayConfig !== undefined || field.fieldPath === '__name__')) return false;
  const wanted = new Set(equalityPaths);
  const declared = new Set(fields.map((field) => field.fieldPath));
  return !wanted.has(rangePath)
    && declared.size === fields.length
    && declared.size === wanted.size
    && [...wanted].every((path) => declared.has(path));
};

export const hasBackendRequirement = (backend?: PluginBackendRequirement): boolean =>
  (backend?.functions?.length ?? 0) > 0
  || (backend?.indexes?.length ?? 0) > 0
  || (backend?.parameters?.length ?? 0) > 0;

const canonicalIndex = (index: FirestoreIndexSpec): string => JSON.stringify([
  index.collectionGroup,
  index.queryScope,
  index.fields.map((field) => [field.fieldPath, field.order ?? '', field.arrayConfig ?? '']),
]);

/**
 * Identidade do que a extensão exige, para comparar o DECLARADO com o APLICADO.
 *
 * É JSON canônico e não um hash: síncrono nos dois lados (o gate do boot não pode esperar
 * `crypto.subtle`), e legível quando não bate — ver por que uma extensão voltou a ficar pendente vale
 * mais que economizar bytes num campo que ninguém consulta em volume.
 *
 * `prerequisites` fica FORA de propósito: é prosa para quem instala, não muda um artefato do projeto,
 * e incluí-la faria uma correção de texto re-pendurar uma instalação que funciona.
 *
 * O vínculo é por CONTEÚDO, não por versão — mesma razão do `codeTrust`: uma extensão que passe a
 * exigir uma function nova volta a ficar pendente sozinha, sem código de migração.
 */
export const backendFingerprint = (backend?: PluginBackendRequirement, sourceHash?: string): string => JSON.stringify({
  functions: [...(backend?.functions ?? [])].sort(),
  indexes: [...(backend?.indexes ?? [])].map(canonicalIndex).sort(),
  parameters: [...(backend?.parameters ?? [])].sort(),
  // O hash da fonte empacotada (`PackagedBackendSource`) entra só quando ela existe: sem fonte, a string
  // é a de sempre, e nenhuma instalação já carimbada volta a ficar pendente por causa deste campo. Com
  // fonte, código novo com a mesma exigência é outro fingerprint — e pede aprovação de novo.
  ...(sourceHash !== undefined ? { code: sourceHash } : {}),
});

/** O que o projeto roda para uma extensão — a entrada de `backend_state/applied` que a régua lê. */
export interface AppliedBackendFingerprint {
  pluginId: string;
  fingerprint: string;
}

/** O que a régua lê de um pacote. Estrutural, para valer igual no navegador e no servidor. */
export interface BackendDeclaringPackage {
  manifest: { id: string; backend?: PluginBackendRequirement };
  backendSource?: { hash: string } | null;
}

/**
 * O backend que a cópia exige AGORA já está no ar? Duas fontes respondem, e basta uma: o carimbo da
 * própria cópia (`copyFingerprint`) e o que o PROJETO tem aplicado — a function é do projeto, então a
 * cópia que chegou depois do último `provision` exigindo exatamente o que ele pôs no ar não está
 * pendente de nada.
 *
 * Mora no módulo compartilhado porque são dois os que perguntam: a tela de Extensões, para manter a
 * extensão fora do boot, e a publicação no catálogo, para recusar o que quem instala receberia
 * pendente. Uma régua em cada lado divergiria justamente no caso que ninguém testa à mão.
 */
export const isBackendRequirementApplied = (
  pkg: BackendDeclaringPackage,
  copyFingerprint: unknown,
  projectApplied: readonly AppliedBackendFingerprint[],
): boolean => {
  if (!hasBackendRequirement(pkg.manifest.backend)) return true;
  const declared = backendFingerprint(pkg.manifest.backend, pkg.backendSource?.hash);
  if (copyFingerprint === declared) return true;
  return projectApplied.some((entry) => entry.pluginId === pkg.manifest.id && entry.fingerprint === declared);
};

/**
 * POR QUE a extensão ficou pendente na última execução do Console — gravado por ele no documento da
 * instalação, ao lado do carimbo.
 *
 * Existe porque "pendente" sozinho mandava rodar `microteia provision`, inclusive para quem já tinha
 * rodado: o comando recusava a extensão, explicava no terminal, e a tela continuava pedindo o mesmo
 * comando. A explicação ficava com quem tinha o terminal, e a tela era lida por outra pessoa.
 *
 * O Console redeclara esta lista (`cli/src/kernel/backendShape.ts`) porque é publicado sem o `src/`;
 * `backendShape.test.ts` confere que as duas são a mesma.
 */
export const BACKEND_PENDING_REASONS = [
  /** A function declarada não está no pacote do kernel nem em `extensions/<pasta>/functions/`. */
  'function-source-missing',
  /** O nome é da plataforma ou de uma function comum, ou o gatilho guarda o id de outra extensão. */
  'function-claim-refused',
  /** A fonte existe, mas age sem conferir que a extensão está instalada no escritório. */
  'gate-missing',
  /** Tudo conferiu e o deploy falhou. */
  'deploy-failed',
  /** A fonte veio no pacote e ainda não foi aprovada, por hash, por quem opera o projeto. */
  'awaiting-approval',
  /** A fonte veio no pacote e não confere: hash diferente do conteúdo, ou caminho que sai do diretório. */
  'source-invalid',
  /**
   * A instalação tem a fonte da extensão, mas de OUTRA versão: exporta parte do que a versão instalada
   * declara, e não o resto. A cópia do pacote também não serve — as duas exportariam o mesmo nome (#141).
   */
  'source-version-mismatch',
] as const;

export type BackendPendingReason = typeof BACKEND_PENDING_REASONS[number];

export const isBackendPendingReason = (value: unknown): value is BackendPendingReason =>
  typeof value === 'string' && (BACKEND_PENDING_REASONS as readonly string[]).includes(value);

const FUNCTION_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const PARAMETER_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const invalid = (pluginId: string, path: string, message: string): PluginDiagnostic =>
  error({ code: 'manifest.invalid', message, pluginId, path });

const validateIndex = (
  index: FirestoreIndexSpec,
  pluginId: string,
  position: number,
): PluginDiagnostic[] => {
  const path = `backend.indexes[${position}]`;
  if (typeof index?.collectionGroup !== 'string' || index.collectionGroup.trim() === '') {
    return [invalid(pluginId, path, '@core.marketplace/diagnostic.backend.index.collection-missing')];
  }
  if (index.queryScope !== 'COLLECTION' && index.queryScope !== 'COLLECTION_GROUP') {
    return [invalid(pluginId, path, '@core.marketplace/diagnostic.backend.index.scope-invalid')];
  }
  if (!Array.isArray(index.fields) || index.fields.length < 2) {
    return [invalid(pluginId, path, '@core.marketplace/diagnostic.backend.index.fields-missing')];
  }
  return index.fields.some((field) => typeof field?.fieldPath !== 'string' || field.fieldPath === '')
    ? [invalid(pluginId, path, '@core.marketplace/diagnostic.backend.index.field-invalid')]
    : [];
};

/**
 * Nunca lança: exigência malformada vira diagnóstico e descarta a extensão, como todo o resto da
 * validação de manifest. A conferência de que uma function EXISTE não é feita aqui — ela é do lado de
 * quem aplica, contra a lista do pacote, porque o kernel do navegador não sabe o que foi empacotado.
 */
export const validateBackendRequirement = (
  backend: PluginBackendRequirement | undefined,
  pluginId: string,
): PluginDiagnostic[] => {
  if (backend === undefined) return [];
  if (typeof backend !== 'object' || backend === null || Array.isArray(backend)) {
    return [invalid(pluginId, 'backend', '@core.marketplace/diagnostic.backend.not-object')];
  }

  const diagnostics: PluginDiagnostic[] = [];

  if (backend.functions !== undefined && !isStringArray(backend.functions)) {
    diagnostics.push(invalid(pluginId, 'backend.functions', '@core.marketplace/diagnostic.backend.functions-invalid'));
  } else if (backend.functions?.some((name) => !FUNCTION_NAME_PATTERN.test(name))) {
    diagnostics.push(invalid(pluginId, 'backend.functions', '@core.marketplace/diagnostic.backend.function-name-invalid'));
  }

  if (backend.parameters !== undefined && !isStringArray(backend.parameters)) {
    diagnostics.push(invalid(pluginId, 'backend.parameters', '@core.marketplace/diagnostic.backend.parameters-invalid'));
  } else if (backend.parameters?.some((name) => !PARAMETER_NAME_PATTERN.test(name))) {
    diagnostics.push(invalid(pluginId, 'backend.parameters', '@core.marketplace/diagnostic.backend.parameter-name-invalid'));
  }

  if (backend.indexes !== undefined && !Array.isArray(backend.indexes)) {
    diagnostics.push(invalid(pluginId, 'backend.indexes', '@core.marketplace/diagnostic.backend.indexes-invalid'));
  } else {
    (backend.indexes ?? []).forEach((index, position) => {
      diagnostics.push(...validateIndex(index, pluginId, position));
    });
  }

  return diagnostics;
};
