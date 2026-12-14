export interface WorkflowQueryRow {
  id: string;
  data: Record<string, unknown>;
}

export interface WorkflowEqualityFilter {
  path: string;
  value: unknown;
  /**
   * `array-contains` pergunta se a LISTA gravada contém o valor. Só a visibilidade por registro o usa,
   * e sempre SOZINHO numa consulta: ao lado de outro filtro, pediria um índice composto que uma coleção
   * nascida em tempo de execução não tem. `in` pergunta por um entre vários valores — a raiz da
   * visibilidade herdada (`visibilityRoot in [...]`, #66) e a resposta em lista de um filtro (#86), até 30
   * por consulta e um `in` só por consulta. As faixas (`>=`, `>`, `<`, `<=`) são de um campo de data, e
   * SOZINHAS na consulta, pelo mesmo motivo do `array-contains` (#128) — a não ser que uma extensão
   * instalada declare o índice composto daquelas igualdades com aquela faixa (#147). Ausente = igualdade.
   */
  op?: '==' | 'array-contains' | 'in' | '>=' | '>' | '<' | '<=';
}

/** Uma medida que o banco responde: contagem, soma ou média de um campo do documento. */
export interface WorkflowAggregateMeasure {
  key: string;
  op: 'count' | 'sum' | 'avg';
  path?: string;
}

export interface WorkflowAggregateResult {
  count: number;
  values: Record<string, number | null>;
}

export interface WorkflowQueryPage {
  after?: string;
  /**
   * A faixa que desceu pelo índice declarado (#147): o Firestore exige que a consulta com faixa seja
   * ordenada primeiro pelo campo dela, então a página segue (campo, id) e recomeça DEPOIS do documento
   * `after` — o cursor continua sendo o id, e é o documento dele que diz o valor do campo.
   */
  orderField?: string;
}

export interface IWorkflowQueryRepository {
  /**
   * `page` pede a leitura em páginas: os documentos em ordem crescente de id, a partir do primeiro
   * DEPOIS de `page.after` (sem ele, do começo). É a ordem em que o banco já entrega uma consulta só de
   * igualdades, e por isso não pede índice composto. Com `page.orderField`, a ordem é a do campo e depois
   * a do id. Ausente, a consulta é a de sempre.
   */
  queryByEquality: (
    tenantId: string,
    collection: string,
    equalityFilters: WorkflowEqualityFilter[],
    limit: number,
    page?: WorkflowQueryPage,
    /**
     * As chaves de topo a trazer de cada documento; ausente = o documento inteiro, e lista vazia = só o
     * id. É o que faz a consulta dos irmãos de um agregado ler o vínculo e o campo medido, e não os
     * centenas de campos do filho (#80).
     */
    fields?: readonly string[],
  ) => Promise<WorkflowQueryRow[]>;
  /**
   * A agregação feita PELO BANCO, com os mesmos filtros de igualdade, sobre todos os documentos que
   * atendem — sem varredura nem teto. Opcional: um repositório que não a tem deixa o total parcial.
   */
  aggregateByEquality?: (
    tenantId: string,
    collection: string,
    equalityFilters: WorkflowEqualityFilter[],
    measures: WorkflowAggregateMeasure[],
  ) => Promise<WorkflowAggregateResult>;
}
