import { messageBundleContribution } from '../../domain/schema/i18n';
import type { Contribution } from '../../domain/schema/plugin/contribution';
import { CONVERSATIONS_NAMESPACE } from './conversationsMessages';

/** **Portuguese (Brazil) for Conversations** — the translation that travels inside the extension. */
const CONVERSATIONS_PT_BR: Record<string, string> = {
  'package.name': 'Conversas',
  'package.category': 'Produtividade',
  'package.description': 'Uma caixa de entrada para as mensagens de WhatsApp enviadas a este escritório, respondidas pela equipe do espaço de trabalho.',
  'package.summary': 'As pessoas escrevem para o WhatsApp do escritório e a equipe responde daqui: cada contato numa conversa, com fila, etiquetas, um responsável por conversa, notas internas e prazo de retenção.',
  'nav.group.communication': 'Comunicação',
  'nav.inbox': 'Conversas',
  'nav.channels': 'Canais de conversa',
  'tags.list': 'Etiquetas das conversas',
  'overview.body': '**Conversas** traz para o espaço de trabalho as mensagens de WhatsApp enviadas ao escritório.\n\n- Quem escreve pela primeira vez entra na **fila**, e só uma pessoa assume cada conversa.\n- Quem volta a escrever dentro do prazo que você escolher responde se é o **mesmo assunto**.\n- A equipe pode pedir ao contato que **confirme quem é**, pelo portal ou por um código enviado por e-mail.\n- As **notas internas** ficam com a equipe; o contato nunca as vê.\n- Mensagens e arquivos são apagados no fim do **prazo de retenção**, ou na hora, a pedido do contato.\n- O número e a conta na Meta são **seus**: a Meta cobra diretamente de você.',
  'overview.needs': 'O que é preciso',
  'overview.needs.value': 'Um aplicativo na Meta com a API do WhatsApp na nuvem e um número que não esteja em uso no aplicativo do WhatsApp',
  'overview.limit': 'Prazo para responder',
  'overview.limit.value': '24 horas após a última mensagem do contato, regra do WhatsApp',
  'permission.read': 'Ler conversas',
  'permission.read.description': 'Ler todas as conversas do escritório com os contatos, inclusive os arquivos.',
  'permission.reply': 'Responder conversas',
  'permission.reply.description': 'Assumir conversas da fila, responder, escrever notas, transferir e encerrar.',
  'permission.manage': 'Gerenciar conversas',
  'permission.manage.description': 'Configurar os canais, agir em conversas que estão com outras pessoas e apagar os dados de um contato.',
  'settings.section.title': 'Conversas',
  'settings.section.description': 'Como o escritório atende quem escreve para ele.',
  'settings.continue': 'Perguntar se é o mesmo assunto em até (horas)',
  'settings.continue.description': 'Quando alguém volta a escrever dentro deste prazo depois de a conversa ser encerrada, é perguntado se é a continuação dela. Zero nunca pergunta.',
  'settings.retention': 'Guardar conversas por (dias)',
  'settings.retention.description': 'Contados da última mensagem. Depois disso a conversa, as mensagens e os arquivos são apagados.',
  'settings.notice': 'Aviso no primeiro contato',
  'settings.notice.description': 'Enviado uma vez a cada contato novo, por exemplo com o link do aviso de privacidade. Vazio não envia nada.',
  'settings.identityLink': 'Confirmar identidade pelo link do portal',
  'settings.identityLink.description': 'A pessoa entra no portal e confirma que o número é dela.',
  'settings.identityCode': 'Confirmar identidade por código enviado por e-mail',
  'settings.identityCode.description': 'O código vai para o convidado do portal cadastrado com aquele número. Exige a entrada por link de e-mail ligada no portal, e uma conta de e-mail para avisos.',
  'settings.identityDays': 'A identidade confirmada vale por (dias)',
  'settings.identityDays.description': 'Depois disso a pessoa precisa confirmar de novo. Perder o acesso ao portal encerra na hora.',
};

export const conversationsPtBrContribution = (): Contribution =>
  messageBundleContribution({ locale: 'pt-BR', namespace: CONVERSATIONS_NAMESPACE, messages: CONVERSATIONS_PT_BR });
