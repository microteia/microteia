import { useCallback, useMemo } from 'react';
import { useLabel, useLocaleFormat } from '../i18n/useT';
import { useReportSchema } from './useReportSchema';
import { useReportGroupLabels } from './useReportGroupLabels';
import { fieldAtPath } from './reportFilterFields';
import type { SchemaContext, SchemaScreen } from '../../../domain/schema/pathResolver';
import { resolveRecordTitle } from '../../../domain/services/customFieldValues';
import { bucketDateValue } from '../../../domain/schema/report/reportBuckets';
import { reportDimensionValue } from '../../../domain/schema/report/reportComputedDimension';
import { isComputedDimension, reportGranularityOf } from '../../../domain/schema/report/reportSpec';
import type { ReportDimension, ReportSpec, ReportValueFormat } from '../../../domain/schema/report/reportSpec';
import { reportColumnFormat } from '../../../domain/schema/report/reportTable';
import { formatMeasureValue } from './reportFormatting';

/**
 * A tela que descreve a coleção APONTADA.
 *
 * A chave do mapa é a coleção, e há declaração antiga que guardou em `refEntity` a chave da tela —
 * a mesma tolerância que a lista de referências já tem. Sem ela, o registro apontado ficaria sem
 * nome justamente onde o autor não tem como perceber.
 */
const referencedScreen = (ctx: SchemaContext, refEntity: string): SchemaScreen | undefined =>
  ctx.screens.get(refEntity) ?? [...ctx.screens.values()].find((screen) => screen.id === refEntity);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * O texto de uma célula de REGISTRO — a da lista simples, a do detalhe e a do CSV da tela.
 *
 * O registro chega HIDRATADO: onde o documento guarda o id de uma referência, a linha traz o
 * registro apontado inteiro, e uma referência de vários traz a lista deles. Passar isso por
 * `String` escrevia `[object Object]` na coluna — e, na de vários, um `[object Object]` por
 * apontado, que é o dado inteiro perdido sem uma palavra dizendo que se perdeu.
 *
 * Quem sabe nomear um registro é o campo-TÍTULO da tela dele, o mesmo que a listagem, a busca e uma
 * menção mostram. É dele que sai o nome aqui, lido do que já veio hidratado — sem uma segunda
 * consulta, e sem depender de a coleção apontada estar carregada nesta tela.
 *
 * A DATA passa pelo mesmo corte que o agrupamento faria e, sem corte, pelo formato do idioma em
 * vigor. Uma lista simples é a única dobra em que a célula vem do registro e não do agregador: sem
 * isto, a autoria escolhia "Por mês" e a coluna mostrava o instante cru — a pergunta feita na tela
 * de desenho não tinha resposta nenhuma na tela do relatório.
 *
 * O que o campo guarda como CHAVE — a opção de uma lista, o id de uma referência que a varredura não
 * hidratou (o caminho que para na própria referência não ganha salto) — sai pelo MESMO rótulo do
 * grupo. Sem isto, o detalhe de "Gato" listava `cat`, e o dono aparecia como o id cru (#114): a tela
 * dizia uma palavra no grupo e outra na linha sobre o mesmo dado.
 *
 * O NÚMERO sai pelo formato da coluna (`reportColumnFormat`) em `display` e cru em `raw` (#135). O
 * modo cru é o da planilha: o XLSX só grava como número o texto que parece número, e `R$ 1.234,56`
 * na célula tiraria a coluna do `SOMA` — a mesma razão pela qual o total já sai cru no arquivo.
 */
export const useReportCellText = (
  spec: ReportSpec,
  mode: 'display' | 'raw' = 'display',
): ((record: Record<string, unknown>, dimension: ReportDimension) => string) => {
  const { ctx, table } = useReportSchema(spec);
  const label = useLabel();
  const formatters = useLocaleFormat();
  const { formatDate } = formatters;
  const groupLabel = useReportGroupLabels(spec);

  const titleFieldByDimension = useMemo(() => {
    const byDimension = new Map<string, string>();
    for (const dimension of spec.dataset.dimensions ?? []) {
      const field = fieldAtPath(ctx, table, dimension.path);
      if (!field?.refEntity) continue;
      byDimension.set(dimension.key, referencedScreen(ctx, field.refEntity)?.titleFieldKey ?? '');
    }
    return byDimension;
  }, [ctx, spec, table]);

  const dateDimensions = useMemo(() => {
    const keys = new Set<string>();
    for (const dimension of spec.dataset.dimensions ?? []) {
      if (fieldAtPath(ctx, table, dimension.path)?.type === 'date') keys.add(dimension.key);
    }
    return keys;
  }, [ctx, spec, table]);

  const keyedDimensions = useMemo(() => {
    const keys = new Set<string>();
    for (const dimension of spec.dataset.dimensions ?? []) {
      const type = fieldAtPath(ctx, table, dimension.path)?.type;
      if (type === 'select' || type === 'reference') keys.add(dimension.key);
    }
    return keys;
  }, [ctx, spec, table]);

  const numberFormats = useMemo(() => {
    const byDimension = new Map<string, ReportValueFormat>();
    if (mode === 'raw') return byDimension;
    for (const dimension of spec.dataset.dimensions ?? []) {
      const type = isComputedDimension(dimension) ? undefined : fieldAtPath(ctx, table, dimension.path)?.type;
      const format = reportColumnFormat(spec, dimension, type);
      if (format) byDimension.set(dimension.key, format);
    }
    return byDimension;
  }, [ctx, spec, table, mode]);

  return useCallback((record, dimension) => {
    const raw = reportDimensionValue(record, dimension);
    if (raw === null || raw === undefined) return '';

    // O balde vem do MESMO corte do agregador, e a chave dele já é o texto: "2026-03" é o que a
    // dobra agrupada mostra para o mesmo dado, e duas telas não podem discordar sobre um mês.
    const granularity = reportGranularityOf(dimension.granularity);
    if (granularity) {
      const bucket = bucketDateValue(raw, granularity, dimension.timeZone);
      if (bucket !== null) return bucket;
    }

    const titleFieldKey = titleFieldByDimension.get(dimension.key);
    const isDate = dateDimensions.has(dimension.key);
    const isKeyed = keyedDimensions.has(dimension.key);
    const numberFormat = numberFormats.get(dimension.key);
    const textOf = (value: unknown): string => {
      if (value === null || value === undefined || value === '') return '';
      if (numberFormat && typeof value === 'number') return formatMeasureValue(value, numberFormat, formatters);
      if (titleFieldKey !== undefined && isRecord(value)) return label(resolveRecordTitle(value, titleFieldKey));
      if (isDate) return formatDate(value);
      if (isKeyed && !isRecord(value)) return groupLabel({ dimension: dimension.key, key: String(value) });
      return String(value);
    };

    if (!Array.isArray(raw)) return textOf(raw);
    return raw.map(textOf).filter((text) => text !== '').join(', ');
  }, [titleFieldByDimension, dateDimensions, keyedDimensions, numberFormats, label, formatters, formatDate, groupLabel]);
};
