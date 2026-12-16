// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IAppInstallService } from '../../domain/repositories/IAppInstallService';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';

const device = { coarse: true, standalone: false, width: 390, height: 844, userAgent: ANDROID };

const promptEvent = () => {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<unknown> };
  event.prompt = vi.fn(async () => ({ outcome: 'accepted' }));
  return event;
};

/** O módulo guarda o convite do navegador desde o carregamento: cada teste começa de uma página nova. */
const load = async (): Promise<IAppInstallService> => {
  vi.resetModules();
  const { BrowserAppInstallService } = await import('./BrowserAppInstallService');
  return new BrowserAppInstallService();
};

beforeEach(() => {
  Object.assign(device, { coarse: true, standalone: false, width: 390, height: 844, userAgent: ANDROID });
  window.localStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: query.includes('standalone') ? device.standalone : device.coarse,
  })) as typeof window.matchMedia;
  vi.spyOn(window.screen, 'width', 'get').mockImplementation(() => device.width);
  vi.spyOn(window.screen, 'height', 'get').mockImplementation(() => device.height);
  vi.spyOn(navigator, 'userAgent', 'get').mockImplementation(() => device.userAgent);
});

describe('instalação do app no telefone', () => {
  it('no Android só oferece depois que o navegador deixa, e abre o diálogo dele uma vez', async () => {
    const service = await load();
    const listener = vi.fn();
    service.subscribe(listener);
    expect(service.offer()).toBe('none');

    const event = promptEvent();
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(service.offer()).toBe('prompt');

    await service.install();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(service.offer()).toBe('none');
  });

  it('guarda o convite que chegou antes de alguém assinar', async () => {
    const service = await load();
    window.dispatchEvent(promptEvent());
    expect(service.offer()).toBe('prompt');
  });

  it('no iPhone explica os passos, porque nenhum site abre o diálogo', async () => {
    device.userAgent = IPHONE;
    expect((await load()).offer()).toBe('manual');
  });

  it('não oferece no app já instalado, no computador nem no tablet', async () => {
    device.userAgent = IPHONE;
    const service = await load();
    device.standalone = true;
    expect(service.offer()).toBe('none');
    Object.assign(device, { standalone: false, coarse: false });
    expect(service.offer()).toBe('none');
    Object.assign(device, { coarse: true, width: 1024, height: 768 });
    expect(service.offer()).toBe('none');
  });

  it('vale também com o telefone deitado', async () => {
    Object.assign(device, { userAgent: IPHONE, width: 844, height: 390 });
    expect((await load()).offer()).toBe('manual');
  });

  it('dispensado, não volta nem depois de recarregar', async () => {
    device.userAgent = IPHONE;
    const service = await load();
    service.dismiss();
    expect(service.offer()).toBe('none');
    expect((await load()).offer()).toBe('none');
  });
});
