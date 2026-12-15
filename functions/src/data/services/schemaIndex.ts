import type { Firestore } from 'firebase-admin/firestore';
import type { SchemaLookup } from '../../domain/schema/screenEntity';
import type { FieldRulePreset } from '../../domain/schema/fieldRulePresets';
import type { SchemaStamp } from './schemaRevision';
import { SCHEMA_INDEX_FIELD, SCHEMA_REVISION_FIELD, revisionOf, schemaRevisionPath } from './schemaRevision';

/**
 * O que o servidor deriva das listas e das extensões instaladas, gravado pronto ao lado do carimbo (#150).
 *
 * Toda instância que parte a frio carrega a declaração, e cada gatilho por registro tem as instâncias dele.
 * Para saber o NOME de cada lista e as poucas máscaras que as extensões declaram, cada carga lia
 * `lookupDefinitions` e `installed_extensions` por inteiro: numa instalação de produção, quatro quintos das
 * leituras da carga e cerca de um terço de todas as leituras do dia.
 *
 * Quem o grava é a própria carga que acabou de ler as coleções — nenhuma leitura a mais, nenhum gatilho a
 * mais. O que o mantém certo é ele dizer PARA QUAL carimbo vale: as coleções são lidas depois do carimbo,
 * então o índice do carimbo N traz toda gravação que o levou até N; a que vier depois move o carimbo, e o
 * índice deixa de servir no mesmo instante. Na falta dele, a carga é a de sempre.
 */
export interface SchemaIndex {
  lookups: SchemaLookup[];
  fieldRulePresets: FieldRulePreset[];
}

/**
 * Suba quando mudar o que o índice guarda ou como é derivado. O índice sobrevive à troca de kernel, e o
 * novo leria o que o anterior derivou.
 */
export const SCHEMA_INDEX_FORMAT = 1;

/**
 * O índice vence mesmo com o carimbo parado. É o que cura a gravação que não moveu o carimbo — o gatilho
 * que falhou até o teto, a lista gravada durante um deploy, antes de o gatilho dela existir — ao preço de
 * uma carga completa por dia.
 */
export const SCHEMA_INDEX_MAX_AGE_MS = 24 * 60 * 60_000;

/**
 * O teto do índice. O documento do carimbo é lido a cada poucos segundos por instância ativa, e não pode
 * engordar com o pacote de ninguém nem chegar perto do 1 MiB do Firestore. Acima dele, não há índice.
 */
export const SCHEMA_INDEX_MAX_BYTES = 200 * 1024;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const parse = (content: string): SchemaIndex | null => {
  try {
    const parsed = asRecord(JSON.parse(content));
    if (!parsed || !Array.isArray(parsed.lookups) || !Array.isArray(parsed.fieldRulePresets)) return null;
    return { lookups: parsed.lookups as SchemaLookup[], fieldRulePresets: parsed.fieldRulePresets as FieldRulePreset[] };
  } catch {
    return null;
  }
};

/** O índice, se ele vale para ESTE carimbo, neste formato e nesta hora; senão `null`. */
export const usableSchemaIndex = ({ revision, index }: Pick<SchemaStamp, 'revision' | 'index'>, now: number): SchemaIndex | null => {
  const stored = asRecord(index);
  if (revision === null || !stored) return null;
  if (stored.revision !== revision || stored.format !== SCHEMA_INDEX_FORMAT) return null;
  if (typeof stored.builtAt !== 'number' || now - stored.builtAt >= SCHEMA_INDEX_MAX_AGE_MS) return null;
  return typeof stored.content === 'string' ? parse(stored.content) : null;
};

/**
 * Guarda o que a carga acabou de derivar, se o carimbo ainda é o que ela leu ANTES das coleções e ninguém
 * guardou primeiro. Nunca derruba a carga: sem o índice, a próxima lê as coleções, como sempre.
 *
 * Sem carimbo não grava. O documento não existe num escritório que nunca gravou a declaração — e também no
 * que acabou de ser excluído, onde criá-lo o traria de volta.
 *
 * O conteúdo vai como TEXTO: em mapa, o Firestore indexaria cada rótulo e cada máscara de um documento que
 * ninguém consulta.
 */
export const saveSchemaIndex = async (
  db: Firestore,
  tenantId: string,
  revision: number | null,
  index: SchemaIndex,
): Promise<void> => {
  if (revision === null) return;
  const content = JSON.stringify({ lookups: index.lookups, fieldRulePresets: index.fieldRulePresets });
  if (Buffer.byteLength(content, 'utf8') > SCHEMA_INDEX_MAX_BYTES) return;

  try {
    const ref = db.doc(schemaRevisionPath(tenantId));
    // Uma tentativa só: perder a disputa quer dizer que o carimbo andou ou que outra instância já guardou.
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      const stamp = {
        revision: current.exists ? revisionOf(current.get(SCHEMA_REVISION_FIELD)) : null,
        index: current.exists ? current.get(SCHEMA_INDEX_FIELD) : undefined,
      };
      if (stamp.revision !== revision || usableSchemaIndex(stamp, Date.now()) !== null) return;
      transaction.update(ref, {
        [SCHEMA_INDEX_FIELD]: { revision, format: SCHEMA_INDEX_FORMAT, builtAt: Date.now(), content },
      });
    }, { maxAttempts: 1 });
  } catch (error) {
    console.warn(`[schema] Índice da declaração de ${tenantId} não guardado; a próxima carga lê as coleções:`, error);
  }
};
