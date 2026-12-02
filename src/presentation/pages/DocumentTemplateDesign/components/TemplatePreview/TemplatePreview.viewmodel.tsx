import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDocumentTemplates } from '../../../../../stores/useDocumentTemplates';
import { useRecordDemand } from '../../../../../stores/useRecordDemand';
import { useRecords } from '../../../../../stores/useRecords';
import { useScreenDefinitions } from '../../../../../stores/useScreenDefinitions';
import type { DocumentTemplateSpec } from '../../../../../domain/schema/document/documentTemplate';
import { isPayloadTemplate } from '../../../../../domain/schema/document/documentTemplate';
import { screenDataCollection } from '../../../../../domain/services/screenDataCollection';
import { useReferenceOptions } from '../../../../hooks/useReferenceOptions';
import { useReferenceSearch } from '../../../../shared/useReferenceSearch';
import { useEnsureOptionTitles } from '../../../../shared/useEnsureReferencedRecords';
import { useLabel } from '../../../../shared/i18n/useT';
import type { SearchSelectOption } from '../../../../components/ui/SearchSelect';

export interface TemplatePreviewProps {
  /**
   * O modelo como estava no editor quando a pessoa pediu a prévia — o rascunho, gravado ou não. Um
   * objeto novo é um pedido novo; digitar não dispara mesclagem nenhuma.
   */
  template: DocumentTemplateSpec;
}

export interface TemplatePreviewViewModel {
  isPayload: boolean;
  /** O modelo de dados não tem exemplo: não há o que mesclar. */
  missingSample: boolean;
  recordOptions: SearchSelectOption[];
  recordId: string;
  setRecordId: (recordId: string) => void;
  /** O texto digitado no seletor, para buscar no servidor o registro fora da janela carregada. */
  onRecordQuery: (text: string) => void;
  /** Os registros que o servidor achou para o texto atual — valem mesmo sem o título conter o texto. */
  recordMatches: ReadonlySet<string>;
  /** A coleção já respondeu e não tem registro nenhum — só então "não há registros" é verdade. */
  noRecords: boolean;
  isLoading: boolean;
  /** O texto mesclado, ou `null` antes da resposta e quando ela é uma recusa. */
  text: string | null;
  /** O texto é de um Word: sai como texto corrido, sem o leiaute do documento. */
  isWord: boolean;
  /** O arquivo é de LEIAUTE FIXO: sai em fonte monoespaçada e sem quebra, para as colunas alinharem. */
  isLayoutText: boolean;
  fileName: string;
  error: string | null;
  emptyFields: string[];
}

/**
 * Quantos registros recentes a prévia mantém carregados para escolher. Ela só precisa de UM: a janela
 * é o atalho dos mais recentes, e o resto se acha pela busca no servidor.
 */
const PREVIEW_RECORD_WINDOW = 50;

/** A busca da prévia: um seletor só, e por isso uma chave só no `useReferenceSearch`. */
const PREVIEW_SEARCH_SLOT = 'preview-record';

interface PreviewState {
  /** O pedido a que esta resposta corresponde — uma resposta velha não pinta o pedido novo. */
  key: string;
  text: string | null;
  fileName: string;
  error: string | null;
  emptyFields: string[];
}

/**
 * A pré-visualização da autoria de modelos: o RASCUNHO mesclado no servidor, pelo mesmo caso de uso que
 * gera — contra um registro escolhido aqui (modelo de tela) ou contra o exemplo do modelo (de dados).
 * Cada escolha de registro dispara uma nova mesclagem; nada é gravado.
 */
export const useTemplatePreviewViewModel = (props: TemplatePreviewProps): TemplatePreviewViewModel => {
  const { template } = props;
  const { previewDocument } = useDocumentTemplates();
  const { getDefinition } = useScreenDefinitions();
  const referenceOptions = useReferenceOptions();
  const label = useLabel();

  const isPayload = isPayloadTemplate(template);
  const definition = isPayload ? undefined : getDefinition(template.collection);
  const collection = definition ? screenDataCollection(definition) : template.collection;

  // A prévia PEDE a coleção, em vez de depender de outra tela tê-la carregado (#17): sem isso, quem
  // chegava direto aos modelos ouvia que a tela não tinha registros, e ela tinha.
  const pickedCollections = useMemo(() => (isPayload ? [] : [collection]), [isPayload, collection]);
  useRecordDemand(pickedCollections, PREVIEW_RECORD_WINDOW);
  useEnsureOptionTitles(pickedCollections);
  const { loadedCollections } = useRecords();
  const search = useReferenceSearch();
  const onRecordQuery = useCallback(
    (text: string) => search.onQuery(PREVIEW_SEARCH_SLOT, isPayload ? null : collection, text),
    [search, isPayload, collection],
  );

  const recordOptions = useMemo(
    () => (isPayload ? [] : referenceOptions[collection] ?? []),
    [isPayload, referenceOptions, collection],
  );

  const [chosenRecordId, setRecordId] = useState<string | null>(null);
  const recordId = chosenRecordId ?? recordOptions[0]?.value ?? '';
  const missingSample = isPayload && !template.sample;

  const requestKey = isPayload ? 'sample' : recordId;
  const canAsk = isPayload ? !missingSample : recordId !== '';

  const [state, setState] = useState<PreviewState | null>(null);

  useEffect(() => {
    if (!canAsk) return undefined;
    let current = true;
    previewDocument({ template, ...(isPayload ? {} : { recordId }) })
      .then((result) => {
        if (!current) return;
        setState({
          key: requestKey,
          text: result.preview?.text ?? null,
          fileName: result.preview ? `${result.preview.fileName}.${result.preview.output}` : '',
          error: result.error ? label(result.error, result.errorParams) : null,
          emptyFields: result.empty.map((one) =>
            label('@core.documents/render.field-empty', { expression: one.expression, detail: label(one.detail) })),
        });
      })
      .catch(() => {
        if (!current) return;
        setState({ key: requestKey, text: null, fileName: '', error: label('@core.documents/preview.failed'), emptyFields: [] });
      });
    return () => { current = false; };
  }, [canAsk, previewDocument, template, isPayload, recordId, requestKey, label]);

  const shown = state && state.key === requestKey ? state : null;

  return {
    isPayload,
    missingSample,
    recordOptions,
    recordId,
    setRecordId,
    onRecordQuery,
    recordMatches: search.matchesFor(PREVIEW_SEARCH_SLOT),
    noRecords: !isPayload && collection !== '' && loadedCollections.has(collection) && recordOptions.length === 0,
    isLoading: canAsk && shown === null,
    text: shown?.text ?? null,
    isWord: template.format === 'docx',
    isLayoutText: template.format === 'text',
    fileName: shown?.fileName ?? '',
    error: shown?.error ?? null,
    emptyFields: shown?.emptyFields ?? [],
  };
};
