import { describe, expect, it } from 'vitest';
import { onePerLine, splitLeftoverIndexes } from './provision.js';
import { indexKey } from '../kernel/backendShape.js';
import type { FirestoreIndexSpec } from '../kernel/backendShape.js';

const index = (collectionGroup: string, ...fields: string[]): FirestoreIndexSpec => ({
  collectionGroup,
  queryScope: 'COLLECTION',
  fields: fields.map((fieldPath) => ({ fieldPath, order: 'ASCENDING' })),
});

/**
 * A extensão instalada cuja declaração não resolveu — fonte local de outra versão, function ausente —
 * continua instalada. O índice dela era contado como órfão e o `--prune` o apagava com a extensão em uso
 * (#141).
 */
describe('o índice de uma extensão ainda instalada não é órfão', () => {
  const inbox = index('pushes', 'emailId', 'processNumber');
  const gone = index('legacy', 'status');
  const cases = index('cases', 'status');

  it('separa o que a declaração recusada ainda pede do que ninguém pede mais', () => {
    const result = splitLeftoverIndexes([inbox, gone, cases], new Set([indexKey(cases)]), [inbox]);
    expect(result.kept).toEqual([inbox]);
    expect(result.orphans).toEqual([gone]);
  });

  it('sem declaração recusada, a sobra é órfã como antes', () => {
    expect(splitLeftoverIndexes([inbox, gone], new Set(), [])).toEqual({ kept: [], orphans: [inbox, gone] });
  });
});

describe('cada problema uma vez, com quantos escritórios o repetiram (#141)', () => {
  it('junta as linhas iguais e diz quantas eram', () => {
    expect(onePerLine([
      'com.x claims function "f1", which is not available to deploy',
      'com.x claims function "f1", which is not available to deploy',
      'com.x claims function "f2", which is not available to deploy',
    ])).toEqual([
      'com.x claims function "f1", which is not available to deploy (in 2 organizations)',
      'com.x claims function "f2", which is not available to deploy',
    ]);
  });
});
