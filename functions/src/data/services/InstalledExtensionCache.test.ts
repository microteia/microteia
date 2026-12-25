import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { InstalledExtensionCache } from './InstalledExtensionCache';
import { messageBundleContribution } from '../../domain/schema/i18n/extensionPoints';

const installed = (docs: Record<string, Record<string, unknown>>): Firestore => ({
  collection: () => ({
    get: async () => ({ docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data })) }),
  }),
  doc: () => ({ get: async () => ({ exists: false, get: () => undefined }) }),
}) as unknown as Firestore;

const withBundles = (...bundles: Array<{ namespace: string; messages: Record<string, string> }>) => ({
  package: { manifest: { contributes: bundles.map((bundle) => messageBundleContribution({ locale: 'pt-BR', ...bundle })) } },
});

describe('InstalledExtensionCache — a tradução que o portal recebe (#57)', () => {
  it('o vocabulário dos componentes vai ao portal de toda extensão ligada; o resto do catálogo, não', async () => {
    const cache = new InstalledExtensionCache(installed({
      'com.microteia.locale-pt-br': withBundles(
        { namespace: 'core.ui', messages: { 'select.placeholder': 'Selecione...' } },
        { namespace: 'core.admin', messages: { 'access.title': 'Acessos' } },
      ),
      'com.desligada': { active: false, ...withBundles({ namespace: 'core.ui', messages: { 'select.placeholder': 'Outro' } }) },
    }));

    const { views, bundles, kernelBundles } = await cache.portalViews('t1');

    expect(views).toEqual([]);
    expect(bundles).toEqual([]);
    expect(kernelBundles).toEqual([
      { locale: 'pt-BR', namespace: 'core.ui', messages: { 'select.placeholder': 'Selecione...' } },
    ]);
  });
});

describe('InstalledExtensionCache — os índices declarados (#147)', () => {
  const index = (collectionGroup: string) => ({
    collectionGroup,
    queryScope: 'COLLECTION',
    fields: [{ fieldPath: 'company', order: 'ASCENDING' }, { fieldPath: 'date', order: 'ASCENDING' }],
  });

  it('são os das extensões ligadas; a desligada e o índice malformado não entram', async () => {
    const cache = new InstalledExtensionCache(installed({
      'com.acme.ledger': { package: { manifest: { backend: { indexes: [index('entry'), { collectionGroup: 'x' }, null] } } } },
      'com.acme.off': { active: false, package: { manifest: { backend: { indexes: [index('other')] } } } },
      'com.acme.none': { package: { manifest: {} } },
    }));
    expect(await cache.declaredIndexes('t1')).toEqual([index('entry')]);
  });
});

describe('InstalledExtensionCache — as skills (#174)', () => {
  const skill = (name: string) => ({ name, files: { 'SKILL.md': `---\nname: ${name}\ndescription: "x"\n---\n` } });

  it('são as das extensões ligadas, com a dona; a desligada e a malformada não entram', async () => {
    const cache = new InstalledExtensionCache(installed({
      'com.acme.queue': { package: { manifest: {}, skills: [skill('triage'), { name: 'quebrada', files: {} }, null] } },
      'com.acme.off': { active: false, package: { manifest: {}, skills: [skill('other')] } },
      'com.acme.none': { package: { manifest: {} } },
    }));
    expect(await cache.skills('t1')).toEqual([{ owner: 'com.acme.queue', skill: skill('triage') }]);
  });
});
