import { describe, expect, it } from 'vitest';
import { searchTermsOf } from '../../schema/recordSearch';
import { contactIdOfToken, isLinkTokenValid, newCodeRequest, newLinkRequest, readCodeAnswer, reserveCodeRequest } from './identityProof';
import { isSamePhone, phoneSearchTerms } from './phoneMatch';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

describe('o link', () => {
  const contactId = 'a'.repeat(40);
  it('vale uma vez cada um: o pedido novo derruba o anterior, e o prazo vence', () => {
    const first = newLinkRequest(contactId, NOW);
    const second = newLinkRequest(contactId, NOW);
    expect(contactIdOfToken(first.token)).toBe(contactId);
    expect(JSON.stringify(first.request)).not.toContain(first.token.split('.')[1]);
    expect(isLinkTokenValid(first.request, first.token, NOW)).toBe(true);
    expect(isLinkTokenValid(second.request, first.token, NOW)).toBe(false);
    expect(isLinkTokenValid(first.request, first.token, NOW + 30 * MINUTE)).toBe(false);
    expect(isLinkTokenValid(null, first.token, NOW)).toBe(false);
  });
  it('o que não tem a forma de um link não chega ao banco', () => {
    for (const bad of ['', 'x', `${contactId}.curto`, `../outro.${'a'.repeat(32)}`]) expect(contactIdOfToken(bad)).toBeNull();
  });
});

describe('o código', () => {
  const wrongOf = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  it('certo confirma, sai mascarado, e a mensagem reentregue tem a mesma resposta', () => {
    const { code, request } = newCodeRequest('u1', NOW);
    const read = readCodeAnswer(request, `o código é ${code.slice(0, 3)} ${code.slice(3)}`, 'm1', NOW);
    expect(read).toMatchObject({ text: 'o código é ••••••', outcome: 'confirmed', next: { used: true } });
    expect(readCodeAnswer(read.next, code, 'm1', NOW)).toEqual({ text: '••••••', outcome: 'confirmed', next: null });
    expect(readCodeAnswer(read.next, code, 'm2', NOW)).toEqual({ text: '••••••', outcome: null, next: null });
  });
  it('quem não tem cadastro passa pela mesma sequência de quem tem', () => {
    const sequence = (userId: string | null) => {
      const { code, request } = newCodeRequest(userId, NOW);
      let current = request;
      return Array.from({ length: 6 }, (_, index) => {
        const read = readCodeAnswer(current, wrongOf(code), `m${index}`, NOW);
        current = read.next ?? current;
        return read.outcome;
      });
    };
    expect(sequence(null)).toEqual(sequence('u1'));
    expect(sequence('u1')).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'expired', null]);
  });
  it('a isca não confirma nem com o número certo, e o código vencido não vale', () => {
    const decoy = newCodeRequest(null, NOW);
    expect(readCodeAnswer(decoy.request, decoy.code, 'm', NOW).outcome).toBe('wrong');
    const late = newCodeRequest('u1', NOW);
    expect(readCodeAnswer(late.request, late.code, 'm', NOW + 10 * MINUTE).outcome).toBe('expired');
  });
  it('vários números, ou um número num texto longo, não são tentativa; o código certo neles só é escondido', () => {
    const { code, request } = newCodeRequest('u1', NOW);
    const long = `o processo ${wrongOf(code)} e também o ${code} que está na lista`;
    expect(readCodeAnswer(request, long, 'm', NOW)).toEqual({ text: long.replace(code, '••••••'), outcome: null, next: null });
    expect(readCodeAnswer(null, code, 'm', NOW).text).toBe(code);
  });
  it('três por hora e seis por dia', () => {
    const hour = 60 * MINUTE;
    expect(reserveCodeRequest([NOW, NOW, NOW], NOW)).toBeNull();
    const day = [0, 1, 2, 3, 4, 5].map((index) => NOW - index * 2 * hour);
    expect(reserveCodeRequest(day, NOW)).toBeNull();
    expect(reserveCodeRequest(day.slice(1), NOW)).toHaveLength(6);
    expect(reserveCodeRequest([NOW - 25 * hour], NOW)).toEqual([NOW]);
  });
});

describe('o número no cadastro', () => {
  const phones = ['557191234567', '5571991234567'];
  it('é achado pelos termos que a busca gravou, como quer que a pessoa o tenha escrito', () => {
    const terms = phoneSearchTerms(phones);
    for (const written of ['+55 (71) 99123-4567', '(71) 99123-4567', '71991234567', '5571991234567', '(071) 9123-4567']) {
      const saved = new Set(searchTermsOf([written]));
      expect(terms.some((term) => saved.has(term)), written).toBe(true);
      expect(isSamePhone(written, phones), written).toBe(true);
    }
  });
  it('outro número, outra área e o pedaço de um número não são ele', () => {
    for (const other of ['(71) 99123-4568', '(11) 99123-4567', '4567', '', null]) expect(isSamePhone(other, phones)).toBe(false);
  });
});
