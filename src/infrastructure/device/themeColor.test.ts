// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyThemeColor } from './themeColor';

describe('cor do navegador acompanha o tema (#169)', () => {
  beforeEach(() => document.head.querySelectorAll('meta[name="theme-color"]').forEach((one) => one.remove()));

  it('cria a meta na primeira vez e a reaproveita depois', () => {
    applyThemeColor('#111111');
    applyThemeColor('#fafafa');
    const metas = document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    expect(metas).toHaveLength(1);
    expect(metas[0].content).toBe('#fafafa');
  });

  it('sem cor, não mexe em nada', () => {
    applyThemeColor('');
    expect(document.head.querySelector('meta[name="theme-color"]')).toBeNull();
  });
});
