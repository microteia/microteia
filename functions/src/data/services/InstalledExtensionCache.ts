import { extensionStepsOf } from '../../domain/schema/workflowStepContribution';
import type { ExtensionStep } from '../../domain/schema/workflowStepContribution';
import type { Firestore } from 'firebase-admin/firestore';
import type { Contribution, QualifiedContribution } from '../../domain/schema/plugin/contribution';
import { sortContributions } from '../../domain/schema/plugin/contribution';
import { DOCUMENT_TEMPLATE_POINT } from '../../domain/schema/document/documentTemplate';
import type { MessageBundle } from '../../domain/schema/i18n/messages';
import { messageBundlesOf } from '../../domain/schema/i18n/extensionPoints';
import { businessCalendarCollectionsOf } from '../../domain/schema/time/extensionPoints';
import { createHash } from 'node:crypto';
import { extensionCodeOf, isCodeTrusted } from '../../domain/schema/plugin/codeTrust';
import {
  portalPageSpecsOf,
  portalViewsOf,
  portalWidgetSpecsOf,
  type PortalPageSpecDescriptor,
  type PortalViewDescriptor,
  type PortalWidgetSpecDescriptor,
} from '../../domain/schema/portalExtensionPoints';
import { THEME_DEFINITION_POINT, THEME_TOKENS_POINT } from '../../domain/schema/theme/themePoints';
import {
  DATA_EXTERNAL_LOOKUP_POINT,
  DATA_FIELD_RULE_PRESET_POINT,
  fieldRulePresetOf,
  lookupProviderOf,
} from '../../domain/schema/dataExtensionPoints';
import type { FieldRulePreset } from '../../domain/schema/fieldRulePresets';
import type { LookupProviderSpec } from '../../domain/schema/lookupProviderSpec';
import type { SkillModuleTemplate } from '../../domain/schema/plugin/skill';
import { skillIssues } from '../../domain/schema/plugin/skill';
import type { FirestoreIndexSpec } from '../../domain/schema/plugin/backendRequirement';
import { RevisionedTenantCache, SCHEMA_CACHE_TTL_MS, SCHEMA_REVISION_CHECK_MS } from './schemaRevision';

const THEME_POINTS = new Set([THEME_DEFINITION_POINT, THEME_TOKENS_POINT]);

interface CacheEntry {
  /** Os nomes de Cloud Function que as extensões LIGADAS deste escritório reivindicam. */
  claimedFunctions: Set<string>;
  /** As extensões instaladas e DESLIGADAS — as que o interruptor manda parar. */
  deactivatedPluginIds: Set<string>;
  messageBundles: MessageBundle[];
  /** As contribuições `document.template`, qualificadas e na ordem do registro. */
  documentTemplates: QualifiedContribution[];
  /** As coleções em que as extensões ligadas dizem guardar calendários de dias úteis. */
  businessCalendarCollections: string[];
  /** As views de portal das extensões ligadas cujo CÓDIGO o escritório confia. */
  portalViews: PortalViewDescriptor[];
  /** Os textos das extensões que trazem view de portal — o portal não lê o catálogo do escritório. */
  portalBundles: MessageBundle[];
  /** As traduções do vocabulário dos componentes (`PORTAL_KERNEL_MESSAGE_NAMESPACES`), de toda extensão ligada. */
  portalKernelBundles: MessageBundle[];
  /** Os cartões da home DECLARADOS das extensões ligadas — não são código, e não pedem confiança. */
  portalWidgetSpecs: PortalWidgetSpecDescriptor[];
  /** As páginas do menu DECLARADAS das extensões ligadas — pela mesma régua dos cartões declarados. */
  portalPageSpecs: PortalPageSpecDescriptor[];
  /** As contribuições de tema das extensões ligadas, qualificadas e na ordem do registro. */
  themes: QualifiedContribution[];
  /** As máscaras, formatações e validações prontas que as extensões ligadas declaram. */
  fieldRulePresets: FieldRulePreset[];
  /** Os provedores de busca externa que as extensões ligadas declaram. */
  lookupProviders: LookupProviderSpec[];
  /** Os passos de automação que as extensões ligadas declaram — o "conector". */
  extensionSteps: ExtensionStep[];
  /** TODAS as instaladas, ligadas ou não: é o que separa "extensão desligada" de "extensão ausente". */
  installedPluginIds: Set<string>;
  /** Os índices compostos que as extensões ligadas declaram em `backend.indexes`. */
  declaredIndexes: FirestoreIndexSpec[];
  /** As skills que as extensões ligadas trazem para os agentes de IA, com a extensão dona. */
  skills: { owner: string; skill: SkillModuleTemplate }[];
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * Os namespaces do KERNEL que o portal desenha, e cuja tradução ele recebe de qualquer extensão ligada
 * (#57). O convidado não lê as extensões instaladas, e o pacote de idioma que traduz o núcleo não tem
 * view de portal: o `SearchSelect`, o `DateInput` e os outros componentes falavam inglês num portal em
 * português — o "Select…" ao lado do "Escolha…" de um texto que viaja com o próprio plugin. Só o
 * vocabulário dos componentes atravessa: o resto do catálogo é texto do escritório, que o portal não
 * mostra e que não precisa sair dele.
 */
export const PORTAL_KERNEL_MESSAGE_NAMESPACES: ReadonlySet<string> = new Set(['core.ui']);

/**
 * O que as extensões instaladas declaram e o KERNEL precisa saber em execução.
 *
 * Duas perguntas, e as duas são respondidas pela mesma leitura de `installed_extensions` — que é o
 * motivo de elas morarem juntas, como em `ScreenDefinitionCache`.
 *
 * A primeira é a INVERSA da que `@microteia/office` responde, e a distinção é a razão de ser deste
 * arquivo. Uma function de extensão pergunta "a MINHA extensão está instalada?" e passa o próprio id
 * — é `isExtensionInstalled`. Uma function do KERNEL reivindicada por uma extensão não pode fazer
 * essa pergunta sem escrever o id do reivindicante dentro do núcleo, e um id de extensão escrito no
 * kernel é exatamente o defeito que este projeto existe para não ter.
 *
 * Então ela pergunta pelo NOME DELA MESMA: *alguma* extensão instalada e ativa reivindica esta
 * function? O kernel nomeia só o que é dele, a resposta continua sendo dado do escritório, e quem
 * bifurcar a extensão para um pacote próprio continua sendo atendido sem alterar o núcleo.
 */
export class InstalledExtensionCache {
  /**
   * Conferido contra o carimbo de revisão, que sobe também a cada gravação de `installed_extensions`
   * (#59, fase 3). Só pelo TTL, a extensão recém-instalada levava até cinco minutos para existir aqui:
   * o pacote de idioma que acabara de entrar não traduzia a semente da extensão seguinte, e o agente
   * recusava o acesso da extensão de agente instalada um minuto antes.
   */
  private readonly cache: RevisionedTenantCache<CacheEntry>;

  constructor(
    private readonly db: Firestore,
    ttlMs = SCHEMA_CACHE_TTL_MS,
    checkMs = SCHEMA_REVISION_CHECK_MS,
  ) {
    this.cache = new RevisionedTenantCache(db, (tenantId) => this.read(tenantId), ttlMs, checkMs);
  }

  /**
   * O interruptor, e ele é imediato: desativar a extensão na aplicação faz a function deixar de
   * atender em segundos (o carimbo de revisão), sem depender de ninguém rodar o Console para retirá-la do projeto.
   */
  async claimsFunction(tenantId: string, functionName: string): Promise<boolean> {
    return (await this.load(tenantId)).claimedFunctions.has(functionName);
  }

  /**
   * Os catálogos que as extensões contribuem, para o backend poder RESOLVER uma referência.
   *
   * O backend nunca formatou frase — devolve a referência e deixa a resolução para a tela, que tem o
   * catálogo de quem lê. Quem consome pelo gateway de agente não é uma tela, e é por isso que a
   * leitura passou a ser necessária deste lado.
   */
  async messageBundles(tenantId: string): Promise<MessageBundle[]> {
    return (await this.load(tenantId)).messageBundles;
  }

  /**
   * As extensões que o escritório desligou. É a pergunta do motor de automações: uma automação de
   * extensão materializada continua no escritório depois da desativação, e só a execução pode pará-la.
   */
  async deactivatedPluginIds(tenantId: string): Promise<ReadonlySet<string>> {
    return (await this.load(tenantId)).deactivatedPluginIds;
  }

  /**
   * Os modelos de documento que as extensões ligadas trazem, já na ordem do registro — prioridade,
   * depois `pluginId` —, que é a ordem em que `resolveDocumentTemplates` decide uma chave disputada. É
   * a mesma ordem que o host do front usa, e por isso o modelo que a tela oferece é o modelo gerado.
   */
  async documentTemplates(tenantId: string): Promise<QualifiedContribution[]> {
    return (await this.load(tenantId)).documentTemplates;
  }

  /**
   * Onde moram os calendários de dias úteis deste escritório (`time.business.calendar`). Vazio é
   * "nenhuma extensão ligada declara" — e a conta recusa, em vez de contar sem os dias não úteis.
   */
  async businessCalendarCollections(tenantId: string): Promise<string[]> {
    return (await this.load(tenantId)).businessCalendarCollections;
  }

  /**
   * As views de portal que o convidado pode receber, e os textos delas. Só de extensão LIGADA e com o
   * código confiável pela mesma régua da tela de Extensões (`isCodeTrusted`): a view roda no navegador
   * de quem é de fora, e o escritório não confiar no código é motivo de sobra para não mandá-lo.
   *
   * Os cartões e as páginas DECLARADOS (`widgets`, `pages`) vêm de toda extensão ligada: não rodam código,
   * e o texto deles é resolvido pelo servidor — não precisam dos `bundles`.
   */
  async portalViews(tenantId: string): Promise<{
    views: PortalViewDescriptor[];
    bundles: MessageBundle[];
    kernelBundles: MessageBundle[];
    widgets: PortalWidgetSpecDescriptor[];
    pages: PortalPageSpecDescriptor[];
  }> {
    const entry = await this.load(tenantId);
    return {
      views: entry.portalViews,
      bundles: entry.portalBundles,
      kernelBundles: entry.portalKernelBundles,
      widgets: entry.portalWidgetSpecs,
      pages: entry.portalPageSpecs,
    };
  }

  /**
   * Os temas instalados — definições e pacotes de tokens —, para o portal. O convidado não lê as
   * extensões instaladas, e sem isto o portal só oferecia os temas embutidos no bundle. Tema é
   * declaração de cor, não código: vale para toda extensão ligada, sem a régua de confiança das views.
   */
  async themes(tenantId: string): Promise<QualifiedContribution[]> {
    return (await this.load(tenantId)).themes;
  }

  /**
   * As máscaras e as buscas externas declaradas, para o formulário do portal. O convidado não lê as
   * extensões instaladas, e todas as máscaras e todos os provedores vêm de extensão: sem isto o portal
   * desenhava o CPF como texto comum e o CEP não preenchia nada. É declaração, não código — vale para
   * toda extensão ligada, como o tema.
   */
  async fieldInputCatalogs(tenantId: string): Promise<{ fieldRulePresets: FieldRulePreset[]; lookupProviders: LookupProviderSpec[] }> {
    const entry = await this.load(tenantId);
    return { fieldRulePresets: entry.fieldRulePresets, lookupProviders: entry.lookupProviders };
  }

  /**
   * Os passos de automação declarados pelas extensões LIGADAS, e o que é preciso para dizer por que um
   * passo de extensão não existe: a extensão foi desligada, ou nem está instalada.
   */
  async extensionSteps(tenantId: string): Promise<{
    steps: ExtensionStep[];
    installed: ReadonlySet<string>;
    deactivated: ReadonlySet<string>;
  }> {
    const entry = await this.load(tenantId);
    return { steps: entry.extensionSteps, installed: entry.installedPluginIds, deactivated: entry.deactivatedPluginIds };
  }

  /**
   * Os índices compostos declarados pelas extensões LIGADAS (#147), para a leitura de um documento levar ao
   * banco a faixa de datas ao lado das igualdades. Declarado não é o mesmo que existir: o backend da
   * extensão pode não ter sido aplicado ainda no projeto, e quem usa a lista sabe repetir a leitura sem ele.
   */
  async declaredIndexes(tenantId: string): Promise<FirestoreIndexSpec[]> {
    return (await this.load(tenantId)).declaredIndexes;
  }

  /**
   * As skills das extensões LIGADAS (#174). A malformada fica de fora: a porta da instalação já a recusa, e
   * uma que tenha entrado por outro caminho faria o cliente do MCP descartar a lista inteira.
   */
  async skills(tenantId: string): Promise<readonly { owner: string; skill: SkillModuleTemplate }[]> {
    return (await this.load(tenantId)).skills;
  }

  invalidate(tenantId: string): void {
    this.cache.invalidate(tenantId);
  }

  private load(tenantId: string): Promise<CacheEntry> {
    return this.cache.get(tenantId);
  }

  private async read(tenantId: string): Promise<CacheEntry> {
    const snapshot = await this.db.collection(`tenants/${tenantId}/installed_extensions`).get();

    const claimedFunctions = new Set<string>();
    const deactivatedPluginIds = new Set<string>();
    const installedPluginIds = new Set<string>();
    const extensionSteps: ExtensionStep[] = [];
    const contributions: Contribution[] = [];
    const documentTemplates: QualifiedContribution[] = [];
    const portalViews: PortalViewDescriptor[] = [];
    const portalBundleContributions: Contribution[] = [];
    const portalWidgetSpecs: PortalWidgetSpecDescriptor[] = [];
    const portalPageSpecs: PortalPageSpecDescriptor[] = [];
    const themes: QualifiedContribution[] = [];
    const declaredIndexes: FirestoreIndexSpec[] = [];
    const skills: CacheEntry['skills'] = [];

    for (const doc of snapshot.docs) {
      const data = doc.data();
      // Extensão desativada conta como não instalada — a mesma frase que `isExtensionInstalled` diz,
      // e é ela que faz o interruptor ser um interruptor.
      installedPluginIds.add(doc.id);
      if (data.active === false) {
        deactivatedPluginIds.add(doc.id);
        continue;
      }

      const indexes = data.package?.manifest?.backend?.indexes;
      if (Array.isArray(indexes)) {
        for (const index of indexes as FirestoreIndexSpec[]) {
          if (typeof index?.collectionGroup === 'string' && Array.isArray(index.fields)) declaredIndexes.push(index);
        }
      }

      const packaged: unknown = data.package?.skills;
      if (Array.isArray(packaged)) {
        for (const skill of packaged) {
          if (skillIssues(skill).length === 0) skills.push({ owner: doc.id, skill: skill as SkillModuleTemplate });
        }
      }

      const claimed = data.package?.manifest?.backend?.functions;
      if (Array.isArray(claimed)) {
        for (const name of claimed) if (typeof name === 'string') claimedFunctions.add(name);
      }

      const contributes = data.package?.manifest?.contributes;
      if (Array.isArray(contributes)) {
        contributions.push(...(contributes as Contribution[]));
        for (const contribution of contributes as Contribution[]) {
          if (contribution?.point === DOCUMENT_TEMPLATE_POINT) documentTemplates.push({ ...contribution, pluginId: doc.id });
          if (THEME_POINTS.has(contribution?.point)) themes.push({ ...contribution, pluginId: doc.id });
        }

        extensionSteps.push(...extensionStepsOf(doc.id, contributes as Contribution[]));
        portalWidgetSpecs.push(...portalWidgetSpecsOf(doc.id, contributes as Contribution[]));
        portalPageSpecs.push(...portalPageSpecsOf(doc.id, contributes as Contribution[]));

        const pkg = (data.package ?? {}) as { views?: Array<{ key: string; source: string }>; startup?: string };
        const code = extensionCodeOf(pkg);
        if (isCodeTrusted(data, code !== null, code === null ? null : sha256(code))) {
          const views = portalViewsOf(doc.id, contributes as Contribution[], Array.isArray(pkg.views) ? pkg.views : []);
          if (views.length > 0) {
            portalViews.push(...views);
            portalBundleContributions.push(...(contributes as Contribution[]));
          }
        }
      }
    }

    const messageBundles = messageBundlesOf(contributions);
    const entry: CacheEntry = {
      claimedFunctions,
      deactivatedPluginIds,
      messageBundles,
      documentTemplates: sortContributions(documentTemplates),
      businessCalendarCollections: businessCalendarCollectionsOf(contributions),
      portalViews,
      portalBundles: messageBundlesOf(portalBundleContributions),
      portalKernelBundles: messageBundles.filter((bundle) => PORTAL_KERNEL_MESSAGE_NAMESPACES.has(bundle.namespace)),
      portalWidgetSpecs,
      portalPageSpecs,
      themes: sortContributions(themes),
      fieldRulePresets: contributions
        .filter((contribution) => contribution?.point === DATA_FIELD_RULE_PRESET_POINT)
        .map(fieldRulePresetOf)
        .filter((preset): preset is FieldRulePreset => preset !== undefined),
      lookupProviders: contributions
        .filter((contribution) => contribution?.point === DATA_EXTERNAL_LOOKUP_POINT)
        .map(lookupProviderOf)
        .filter((provider): provider is LookupProviderSpec => provider !== undefined),
      extensionSteps,
      installedPluginIds,
      declaredIndexes,
      skills,
    };
    return entry;
  }
}
