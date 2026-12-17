// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileTemplate.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * O DESENHO da tela no celular (`ScreenDefinition.mobile.card` e `.detail`, #163).
 *
 * O cartão é a mesma DSL do `cardTemplate`: o que se desenha para uma grade larga fica alto demais num
 * telefone, e por isso ele pode ter um desenho próprio. Não há `layout` nem `minWidth`: lá é sempre um
 * cartão por linha.
 *
 * O registro aberto arranja só os DADOS. O nome, os avisos de trava e de prazo, as abas e a barra de ações
 * ficam onde a casca os põe, e por isso os nós que os repetiriam não existem aqui. O desenho também não
 * esconde: o campo que ele deixa de fora continua em "Todos os campos".
 */

import {
  CARD_TEMPLATE_MAX_NODES,
  DEFAULT_CARD_BODY,
  readCardTemplate,
} from './cardTemplate';
import type {
  CardAlign,
  CardDividerNode,
  CardFieldNode,
  CardGap,
  CardIconNode,
  CardJustify,
  CardNode,
  CardNodeType,
  CardSpacerNode,
  CardTextNode,
} from './cardTemplate';
import { readPortalTemplate } from './portalTemplate';
import type { PortalTemplateNode } from './portalTemplate';

export interface MobileCardTemplate {
  /** Faixa colorida no topo: a cor da opção escolhida num campo de seleção do registro. */
  accent?: { field: string };
  body: CardNode[];
}

interface MobileNodeBase {
  /** A mesma expressão, com o mesmo escopo, do `hiddenWhen` de uma ação do registro. */
  hiddenWhen?: string;
}

export interface MobileRowNode extends MobileNodeBase {
  type: 'row';
  children: MobileDetailNode[];
  gap?: CardGap;
  align?: CardAlign;
  /** Ausente, os campos da linha dividem a largura por igual. */
  justify?: CardJustify;
  wrap?: boolean;
}

export interface MobileStackNode extends MobileNodeBase {
  type: 'stack';
  children: MobileDetailNode[];
  gap?: CardGap;
}

/** Um bloco emoldurado, com título opcional. */
export interface MobileSectionNode extends MobileNodeBase {
  type: 'section';
  children: MobileDetailNode[];
  title?: string;
  gap?: CardGap;
}

export type MobileDetailNode =
  | MobileRowNode
  | MobileStackNode
  | MobileSectionNode
  | CardSpacerNode
  | CardDividerNode
  | CardFieldNode
  | CardTextNode
  | CardIconNode;

export type MobileDetailNodeType = MobileDetailNode['type'];

export interface MobileDetailTemplate {
  body: MobileDetailNode[];
}

export const MOBILE_DETAIL_NODE_TYPES: readonly MobileDetailNodeType[] = [
  'row', 'stack', 'section', 'spacer', 'divider', 'field', 'text', 'icon',
] as const;

/** O cartão do celular só abre o registro: as ações ficam na barra dele. */
export const MOBILE_CARD_EXCLUDED_NODE_TYPES: readonly CardNodeType[] = ['actions'];

/** O primeiro kernel que desenha o celular declarado. Um anterior ignora as chaves e mostra o padrão. */
export const MOBILE_TEMPLATE_SINCE_KERNEL = '2.182.0';

const DETAIL_CONTAINERS: ReadonlySet<string> = new Set(['row', 'stack', 'section']);

export const isMobileDetailContainerType = (type: unknown): boolean => typeof type === 'string' && DETAIL_CONTAINERS.has(type);

/** Sem `body` não há desenho: vale o `cardTemplate` da tela. */
export const readMobileCard = (raw: unknown): MobileCardTemplate | undefined => {
  const template = readCardTemplate(raw);
  if (!template?.body) return undefined;
  return { ...(template.accent ? { accent: template.accent } : {}), body: template.body };
};

/** Os nós do registro do portal são um superconjunto dos daqui: lê-se com a régua de lá e tira-se o que é só dele. */
const phoneNodes = (nodes: readonly PortalTemplateNode[]): MobileDetailNode[] =>
  nodes.flatMap((node): MobileDetailNode[] => {
    switch (node.type) {
      case 'row':
      case 'stack':
      case 'section':
        return [{ ...node, children: phoneNodes(node.children) }];
      case 'spacer':
      case 'divider':
      case 'field':
      case 'text':
      case 'icon':
        return [node];
      default:
        return [];
    }
  });

/** A declaração gravada, lida com a tolerância de sempre. Nada aproveitável = os campos na ordem do formulário. */
export const readMobileDetail = (raw: unknown): MobileDetailTemplate | undefined => {
  const body = phoneNodes(readPortalTemplate({ detail: raw })?.detail?.body ?? []);
  return body.length > 0 ? { body } : undefined;
};

/** O ponto de partida do cartão no Form Design: o padrão, sem as ações que o celular não põe nele. */
export const DEFAULT_MOBILE_CARD_BODY: readonly CardNode[] =
  DEFAULT_CARD_BODY.filter((node) => !MOBILE_CARD_EXCLUDED_NODE_TYPES.includes(node.type));

/**
 * O ponto de partida do registro: os campos como a leitura padrão os mostra, uma seção por seção do
 * formulário. Os que passam do teto de nós ficam em "Todos os campos".
 */
export const defaultMobileDetailBody = (
  fields: readonly { key: string; section?: string | null }[],
): MobileDetailNode[] => {
  const sections: MobileSectionNode[] = [];
  let remaining = CARD_TEMPLATE_MAX_NODES;
  let current: string | null | undefined;
  for (const field of fields) {
    const section = field.section ?? null;
    const opens = sections.length === 0 || section !== current;
    if (remaining < (opens ? 2 : 1)) break;
    if (opens) {
      sections.push({ type: 'section', ...(section ? { title: section } : {}), children: [] });
      remaining -= 1;
      current = section;
    }
    sections[sections.length - 1].children.push({ type: 'field', field: field.key, label: true });
    remaining -= 1;
  }
  return sections;
};
