import type {
  CardAlign,
  CardFieldVariant,
  CardGap,
  CardJustify,
  CardTextSize,
  CardTone,
} from '../../../domain/schema/ui/cardTemplate';
import type { MobileDetailNode } from '../../../domain/schema/ui/mobileTemplate';
import type { CustomFieldBadgeItem } from '../../hooks/useCustomFieldListing';

export interface ReadingReference {
  id: string;
  title: string;
  /** Ausente = a pessoa não lê aquela coleção, ou nenhuma tela a descreve. */
  onOpen?: () => void;
}

/** O valor de um campo, já na forma em que a leitura o mostra. */
export type ReadingContent =
  | { kind: 'text'; text: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'badges'; badges: CustomFieldBadgeItem[] }
  /** Arquivo, e-mail ou telefone: o toque faz o que o telefone já sabe fazer. */
  | { kind: 'link'; text: string; href: string; external: boolean }
  | { kind: 'references'; references: ReadingReference[] };

/** Um nó do desenho já respondido para o registro: o que sobra é só o que desenhar. */
export type ReadingNode =
  | { kind: 'row'; key: string; children: ReadingNode[]; gap: CardGap; align?: CardAlign; justify?: CardJustify; wrap: boolean }
  | { kind: 'stack'; key: string; children: ReadingNode[]; gap: CardGap }
  | { kind: 'section'; key: string; children: ReadingNode[]; title: string | null; gap: CardGap }
  | { kind: 'spacer'; key: string }
  | { kind: 'divider'; key: string }
  | {
    kind: 'field';
    key: string;
    fieldKey: string;
    content: ReadingContent | null;
    label?: string;
    iconKey?: string;
    variant: CardFieldVariant;
    size?: CardTextSize;
    /** A linha que não diz como distribuir a largura a divide por igual. */
    even: boolean;
  }
  | { kind: 'text'; key: string; text: string; tone: CardTone; size?: CardTextSize }
  | { kind: 'icon'; key: string; iconKey: string; tone: CardTone };

export interface ReadingResolvers {
  isHidden: (hiddenWhen: string | undefined) => boolean;
  /** `undefined` = o campo não existe ou está escondido desta pessoa; `content: null` = vazio. */
  field: (fieldKey: string, options: { badges: boolean }) => { label: string; content: ReadingContent | null } | undefined;
  /** Texto declarativo: referência `@ns/chave` traduzida, texto do escritório intacto. */
  label: (text: string) => string;
}

const isBlank = (node: ReadingNode): boolean => node.kind === 'spacer' || node.kind === 'divider';

const resolveNode = (node: MobileDetailNode, key: string, resolvers: ReadingResolvers, even: boolean): ReadingNode | null => {
  if (resolvers.isHidden(node.hiddenWhen)) return null;
  switch (node.type) {
    case 'row':
    case 'stack':
    case 'section': {
      const children = resolveReadingNodes(node.children, resolvers, key, node.type === 'row' && !node.justify);
      // Uma seção só com um traço dentro é uma moldura vazia.
      if (children.every(isBlank)) return null;
      if (node.type === 'row') {
        return { kind: 'row', key, children, gap: node.gap ?? 'sm', align: node.align, justify: node.justify, wrap: !!node.wrap };
      }
      return node.type === 'stack'
        ? { kind: 'stack', key, children, gap: node.gap ?? 'sm' }
        : { kind: 'section', key, children, title: node.title ? resolvers.label(node.title) : null, gap: node.gap ?? 'md' };
    }
    case 'spacer':
      return { kind: 'spacer', key };
    case 'divider':
      return { kind: 'divider', key };
    case 'field': {
      const variant = node.variant ?? 'text';
      const field = resolvers.field(node.field, { badges: variant === 'badge' });
      if (!field || (!field.content && !node.showEmpty)) return null;
      const label = node.label === true ? field.label : node.label ? resolvers.label(node.label) : undefined;
      return { kind: 'field', key, fieldKey: node.field, content: field.content, label, iconKey: node.icon, variant, size: node.size, even };
    }
    case 'text':
      return { kind: 'text', key, text: resolvers.label(node.text), tone: node.tone ?? 'default', size: node.size };
    case 'icon':
      return { kind: 'icon', key, iconKey: node.icon, tone: node.tone ?? 'muted' };
    default:
      return null;
  }
};

/**
 * Responde o desenho do registro (`mobile.detail`) para UM registro, com a régua do cartão declarado: some o
 * que o `hiddenWhen` esconde, o campo vazio (salvo `showEmpty`) e o contêiner que ficou sem nada.
 */
export const resolveReadingNodes = (
  nodes: readonly MobileDetailNode[],
  resolvers: ReadingResolvers,
  parentKey = '',
  even = false,
): ReadingNode[] =>
  nodes
    .map((node, index) => resolveNode(node, parentKey ? `${parentKey}.${index}` : String(index), resolvers, even))
    .filter((node): node is ReadingNode => node !== null);

/** Os campos que o desenho mostrou de fato — não os que ele nomeia: o que a condição escondeu não apareceu. */
export const readFieldKeys = (nodes: readonly ReadingNode[]): string[] =>
  nodes.flatMap((node) => {
    if (node.kind === 'field') return [node.fieldKey];
    return node.kind === 'row' || node.kind === 'stack' || node.kind === 'section' ? readFieldKeys(node.children) : [];
  });
