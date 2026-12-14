import type { DocumentData, Firestore, Query } from 'firebase-admin/firestore';
import { AggregateField, FieldPath } from 'firebase-admin/firestore';
import type {
  IWorkflowQueryRepository,
  WorkflowAggregateMeasure,
  WorkflowAggregateResult,
  WorkflowEqualityFilter,
  WorkflowQueryPage,
  WorkflowQueryRow,
} from '../../domain/repositories/IWorkflowQueryRepository';
import { normalizeFirestoreValue } from '../../domain/services/normalizeFirestoreValue';
import { settleDecimal } from '../../domain/schema/decimalPrecision';

const settleNullable = (value: number | null): number | null => (value === null ? null : settleDecimal(value));

const toFieldPath = (path: string): string | FieldPath => {
  const segments = path.split('.').filter(Boolean);
  return segments.length > 1 ? new FieldPath(...segments) : path;
};

export class FirestoreWorkflowQueryRepository implements IWorkflowQueryRepository {
  constructor(private readonly db: Firestore) {}

  async queryByEquality(
    tenantId: string,
    collection: string,
    equalityFilters: WorkflowEqualityFilter[],
    limit: number,
    page?: WorkflowQueryPage,
    fields?: readonly string[],
  ): Promise<WorkflowQueryRow[]> {
    let query: Query<DocumentData> = this.db.collection(`tenants/${tenantId}/${collection}`);

    for (const filter of equalityFilters) {
      query = query.where(toFieldPath(filter.path), filter.op ?? '==', filter.value);
    }

    if (page) {
      if (page.orderField) query = query.orderBy(toFieldPath(page.orderField));
      query = query.orderBy(FieldPath.documentId());
      if (page.after !== undefined) {
        // Com a faixa, o cursor precisa do valor do campo além do id: o próprio documento o carrega. Um
        // documento apagado entre as páginas faz a consulta falhar, e quem lê com índice volta à leitura
        // de sempre — nunca recomeça do início em silêncio.
        query = page.orderField
          ? query.startAfter(await this.db.doc(`tenants/${tenantId}/${collection}/${page.after}`).get())
          : query.startAfter(page.after);
      }
    }

    // Cada chave entra como UM segmento: a chave de um campo de tela não é um caminho com pontos.
    if (fields) query = query.select(...fields.map((key) => new FieldPath(key)));

    const snapshot = await query.limit(limit).get();

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      data: normalizeFirestoreValue(doc.data() as Record<string, unknown>),
    }));
  }

  async aggregateByEquality(
    tenantId: string,
    collection: string,
    equalityFilters: WorkflowEqualityFilter[],
    measures: WorkflowAggregateMeasure[],
  ): Promise<WorkflowAggregateResult> {
    let query: Query<DocumentData> = this.db.collection(`tenants/${tenantId}/${collection}`);
    for (const filter of equalityFilters) {
      query = query.where(toFieldPath(filter.path), filter.op ?? '==', filter.value);
    }
    // Apelidos posicionais: a chave de uma medida é do autor, e o apelido de uma agregação tem regras
    // de nome que ela não precisa conhecer.
    const fields = Object.fromEntries([
      ['records', AggregateField.count()],
      ...measures.flatMap((measure, index) => {
        if (measure.op === 'count' || !measure.path) return [];
        const field = toFieldPath(measure.path);
        return [[`m${index}`, measure.op === 'sum' ? AggregateField.sum(field) : AggregateField.average(field)]];
      }),
    ]);
    const data = (await query.aggregate(fields).get()).data() as Record<string, number | null>;
    const count = Number(data.records ?? 0);
    return {
      count,
      values: Object.fromEntries(measures.map((measure, index) => [
        measure.key,
        // O Firestore soma em binário, como o `reduce` fazia: o total do relatório assenta no decimal
        // pela mesma regra do total calculado em memória (#48), ou os dois caminhos discordariam.
        measure.op === 'count' ? count : settleNullable(data[`m${index}`] ?? null),
      ])),
    };
  }
}
