import type { BusinessCalendarSet } from '../schema/time/businessDays';
import type { RecordReader } from '../schema/memberVisibility';
import type {
  DocumentTemplateDataset,
  DocumentTemplateSpec,
  ResolvedDocumentTemplate,
} from '../schema/document/documentTemplate';
import type { ResolvedDatasetCondition } from '../schema/document/datasetConditions';

/**
 * A que registro a lista pertence. `conditions` ausente é o dataset de sempre — os filhos cujo `via`
 * aponta para `recordId`, pela leitura de antes. Presente (#134), são as condições inteiras, com os
 * valores já tirados do registro, e a lista é lida por elas.
 */
export interface DatasetLink {
  recordId: string;
  conditions?: ResolvedDatasetCondition[];
}

/** Os modelos que VALEM no escritório: os do pacote, sobrepostos pelos dele. */
export interface IDocumentTemplateSource {
  resolve(tenantId: string): Promise<ResolvedDocumentTemplate[]>;
  /**
   * Um modelo AINDA NÃO GRAVADO — o rascunho do editor —, resolvido pela mesma regra dos gravados:
   * tela pelo `sourceId`, chave para coleção física. `null` quando a tela dele não está no escritório.
   */
  resolveDraft(tenantId: string, draft: DocumentTemplateSpec): Promise<ResolvedDocumentTemplate | null>;
}

export type RecordReadOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; errorParams?: Record<string, string> };

/**
 * Ler o registro de um documento e os filhos dele, com os vínculos navegados até onde os CAMINHOS
 * pedem — e só até ali. É a mesma hidratação das automações; esta porta existe para que a geração não
 * precise fingir ser uma execução para usá-la.
 */
/**
 * `reader` é a pessoa a quem o documento é entregue. Presente, a visibilidade por registro
 * (`memberVisibility`) vale: o registro que ela não vê responde como ausente, e o filho que ela não vê
 * não entra na lista. Ausente — a automação —, quem lê é o escritório.
 */
export interface IDocumentRecordReader {
  /** `null` quando o registro não existe — ou quando `reader` não o vê. */
  record(
    tenantId: string,
    collection: string,
    recordId: string,
    paths: readonly string[],
    timeZone: string,
    businessCalendars?: BusinessCalendarSet | null,
    reader?: RecordReader | null,
  ): Promise<RecordReadOutcome<Record<string, unknown> | null>>;
  children(
    tenantId: string,
    dataset: DocumentTemplateDataset,
    link: DatasetLink,
    paths: readonly string[],
    timeZone: string,
    businessCalendars?: BusinessCalendarSet | null,
    reader?: RecordReader | null,
    /** Quantos itens a lista pode ter (`datasetRowCeiling`); acima do teto de uma consulta, lê em páginas. */
    ceiling?: number,
  ): Promise<RecordReadOutcome<Record<string, unknown>[]>>;
}
