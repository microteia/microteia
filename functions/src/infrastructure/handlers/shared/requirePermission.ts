import { HttpsError } from 'firebase-functions/v2/https';
import { getDI } from '../../di/container';
import { UNRESTRICTED_PERMISSION, deniedByPlan, grantedEntries, grants, grantsAny, isUnrestricted } from '../../../domain/schema/access';
import { mfaSessionIssue, mfaVerifiedAtOf } from '../../../domain/schema/memberMfa';
import type { MfaSessionIssue } from '../../../domain/schema/memberMfa';
import type { MemberAccess } from '../../../domain/repositories/ITenantMemberRepository';

/**
 * Quem chama uma callable: o uid e as claims da SESSÃO. As claims são o que diz se esta sessão provou o
 * segundo fator que o escritório exige — e por isso o tipo não aceita só o uid: uma checagem que
 * esquecesse o token deixaria passar justamente a sessão aberta só com a senha. `request.auth` de todo
 * `onCall` já tem esta forma.
 */
export interface CallerAuth {
  uid: string;
  token: Record<string, unknown>;
}

/** A recusa do escritório suspenso (#121): não é falta de permissão, e a tela diz o que fazer. */
const ORGANIZATION_SUSPENDED = '@core.tenant/organization.suspended';
/** A recusa da conta desativada (#121), pelo token de até uma hora que a sessão ainda carrega. */
const ACCOUNT_DISABLED = '@core.tenant/account.disabled';

/**
 * A mesma pergunta que as Security Rules fazem, do lado das callables.
 *
 * Ela lê o conjunto MATERIALIZADO no documento de membro, e não os perfis: resolver dependência a
 * cada chamada custaria ler o catálogo inteiro do escritório para responder um booleano. O
 * administrador global (`SYSTEM`) passa por cima, como em todo o resto do produto.
 */
const isSystemAdmin = async (userId: string): Promise<boolean> =>
  (await getDI().getUserRepository().getUserRole(userId)) === 'SYSTEM';

/**
 * O DONO do escritório, lido do próprio escritório — a mesma frase que o `firestore.rules` diz.
 *
 * Ele é consultado só depois de a permissão materializada já ter falhado, e por isso não custa nada
 * a quem tem acesso. Precisa existir porque o dono não pode depender de a materialização já ter
 * rodado: as regras o deixavam passar e a callable não, o que dava duas respostas à mesma pergunta.
 */
const isTenantOwner = async (tenantId: string, userId: string): Promise<boolean> => {
  const tenant = await getDI().getTenantRepository().getById(tenantId);
  if (tenant?.ownerId !== userId) return false;
  // Nos segundos em que a suspensão ainda não chegou ao documento de membro, é aqui que ela vale (#121).
  if (tenant.status === 'suspended') throw new HttpsError('failed-precondition', ORGANIZATION_SUSPENDED);
  return true;
};

/**
 * O conjunto do DONO: o materializado quando já traz o curinga — é ele que carrega as exceções do plano
 * (`!<id>`, #24) —, ou o curinga puro enquanto a materialização não rodou. A janela é a mesma das
 * Security Rules, que também deixam o dono passar pelo `ownerId` antes de o membro ser materializado.
 */
const ownerGranted = (access: MemberAccess | null): string[] =>
  access && isUnrestricted(access.permissions) ? access.permissions : [UNRESTRICTED_PERMISSION];

/**
 * A sessão prova o segundo fator que o escritório exige deste membro, e há pouco o bastante para AGIR —
 * a mesma conta de `sessionSatisfiesMfa` no `firestore.rules`. Toda callable é tratada como agir: é por
 * elas que passam as gravações do Admin SDK, que as regras não veem.
 *
 * O `SYSTEM` não é alcançado por política de escritório, como nas regras (`isSystemAdmin()` é o primeiro
 * termo de `can`). Ele só é consultado quando a sessão falharia, para não custar leitura a ninguém mais.
 */
const SESSION_REFUSAL: Record<MfaSessionIssue, string> = {
  missing: '@core.access/mfa.session.missing',
  expired: '@core.access/mfa.session.expired',
};

const assertMemberSession = async (access: MemberAccess, caller: CallerAuth): Promise<void> => {
  const issue = mfaSessionIssue(access.mfa, mfaVerifiedAtOf(caller.token), Math.floor(Date.now() / 1000), true);
  if (issue === null || await isSystemAdmin(caller.uid)) return;
  throw new HttpsError('permission-denied', SESSION_REFUSAL[issue], { secondFactor: issue });
};

/**
 * O acesso como ele vale AGORA. Na janela de instalação do escritório novo (#28), as entradas `!<id>` do
 * plano não valem para o dono — a mesma conta que as rules fazem com `planDeferredUntil`. Feita aqui, na
 * leitura, toda pergunta abaixo (`grants`, `deniedByPlan`, o conjunto devolvido) já a recebe pronta.
 */
const accessOf = async (tenantId: string, userId: string): Promise<MemberAccess | null> => {
  const access = await getDI().getTenantMemberRepository().getMemberAccess(tenantId, userId);
  // O escritório suspenso (#121) recusa o membro aqui, na leitura que toda guarda já faz. O SYSTEM que é
  // membro dele segue como quem não é, e passa pelo papel global — é quem suspende e reativa.
  if (access?.accountDisabled) throw new HttpsError('failed-precondition', ACCOUNT_DISABLED);
  if (access?.suspended) {
    if (await isSystemAdmin(userId)) return null;
    throw new HttpsError('failed-precondition', ORGANIZATION_SUSPENDED);
  }
  if (!access || access.planDeferredUntil === undefined || Date.now() >= access.planDeferredUntil) return access;
  return { ...access, permissions: grantedEntries(access.permissions) };
};

/**
 * O conjunto concedido, SEM exigir permissão nenhuma — e sem lançar.
 *
 * `requirePermission` responde "pode fazer X?"; esta responde "o que pode?". A diferença importa para
 * quem precisa do conjunto ANTES de saber o que vai perguntar: o acesso de agente cruza este conjunto
 * com o teto declarado no token, e a pergunta concreta só aparece depois, uma por operação.
 *
 * Ela mora aqui, e reusa as duas frases privadas acima, porque são as MESMAS três regras que decidem
 * quem entra num escritório — membro, dono, SYSTEM. Escrevê-las de novo do lado do agente seria a
 * quarta cópia, e ela divergiria justamente onde não se pode divergir.
 *
 * Vazio é a resposta de quem não é membro: a ausência não concede nada. Não olha sessão nenhuma: quem a
 * chama é o agente, que se autentica pelo PRÓPRIO token — emitido por quem provou o fator ao emiti-lo.
 */
export const grantedPermissions = async (tenantId: string, userId: string): Promise<string[]> => {
  if (await isSystemAdmin(userId)) return [UNRESTRICTED_PERMISSION];
  if (await isTenantOwner(tenantId, userId)) return ownerGranted(await accessOf(tenantId, userId));
  return getDI().getTenantMemberRepository().getMemberPermissions(tenantId, userId);
};

/**
 * Só a sessão, sem permissão nenhuma no meio — para a callable que autoriza por outro caminho (um caso
 * de uso que cobra a permissão por conta própria) e ainda assim age no escritório.
 */
export const requireMemberSession = async (tenantId: string, caller: CallerAuth): Promise<void> => {
  const access = await accessOf(tenantId, caller.uid);
  if (access) await assertMemberSession(access, caller);
};

/**
 * Devolve o conjunto CONCEDIDO, e não `void`: quem acabou de autorizar quase sempre precisa dele em
 * seguida para montar o ator da execução (`WorkflowContext.actor`), e uma segunda leitura do mesmo
 * documento seria só desperdício. O administrador global recebe o curinga, que é o que ele de fato
 * tem.
 */
export const requirePermission = async (
  tenantId: string,
  caller: CallerAuth,
  permission: string,
): Promise<string[]> => {
  const access = await accessOf(tenantId, caller.uid);
  if (access && grants(access.permissions, permission)) {
    await assertMemberSession(access, caller);
    return access.permissions;
  }
  if (await isSystemAdmin(caller.uid)) return [UNRESTRICTED_PERMISSION];
  // O dono passa pelo `ownerId`, MENOS no que o plano do escritório lhe nega (#24).
  if (!(access && deniedByPlan(access.permissions, permission)) && await isTenantOwner(tenantId, caller.uid)) {
    if (access) await assertMemberSession(access, caller);
    return ownerGranted(access);
  }
  throw new HttpsError('permission-denied', '@core.access/permission.denied', { permission });
};

/**
 * TODAS as permissões, numa leitura só do documento de membro — o que uma PORTA exige (#33): a base
 * (`automation.run`) e a própria do fluxo; a do relatório e a leitura de cada coleção que ele toca.
 * Recusa nomeando a primeira que falta, que é a que a pessoa precisa pedir.
 */
export const requireAllPermissions = async (
  tenantId: string,
  caller: CallerAuth,
  permissions: readonly string[],
): Promise<string[]> => {
  const access = await accessOf(tenantId, caller.uid);
  const missing = permissions.filter((permission) => !(access && grants(access.permissions, permission)));
  if (access && missing.length === 0) {
    await assertMemberSession(access, caller);
    return access.permissions;
  }
  if (await isSystemAdmin(caller.uid)) return [UNRESTRICTED_PERMISSION];
  const ownerMayUse = !access || missing.every((permission) => !deniedByPlan(access.permissions, permission));
  if (ownerMayUse && await isTenantOwner(tenantId, caller.uid)) {
    if (access) await assertMemberSession(access, caller);
    return ownerGranted(access);
  }
  throw new HttpsError('permission-denied', '@core.access/permission.denied', { permission: missing[0] ?? '' });
};

/** Basta UMA das permissões. Serve à callable que atende a mais de um gesto da tela. */
export const requireAnyPermission = async (
  tenantId: string,
  caller: CallerAuth,
  permissions: string[],
): Promise<void> => {
  const access = await accessOf(tenantId, caller.uid);
  if (access && grantsAny(access.permissions, permissions)) {
    await assertMemberSession(access, caller);
    return;
  }
  if (await isSystemAdmin(caller.uid)) return;
  const ownerMayUse = !access || permissions.some((permission) => !deniedByPlan(access.permissions, permission));
  if (ownerMayUse && await isTenantOwner(tenantId, caller.uid)) {
    if (access) await assertMemberSession(access, caller);
    return;
  }
  throw new HttpsError('permission-denied', '@core.access/permission.denied', {
    permission: permissions.join(', '),
  });
};

/**
 * "Este usuário pode agir NESTE escritório?" — a pergunta sem permissão nenhuma no meio.
 *
 * Ela mora aqui, e não na superfície de servidor das extensões, para não haver uma segunda
 * implementação de membro/dono/SYSTEM: são as MESMAS três frases que `requirePermission` diz e que o
 * `firestore.rules` diz, e uma quarta cópia divergiria justamente na regra que decide quem entra.
 *
 * O conjunto de permissões vazio é a resposta de quem não é membro — é assim que o documento de membro
 * responde por ausência —, então a leitura é a mesma que `requirePermission` já faz. O membro cuja sessão
 * não provou o segundo fator é RECUSADO com o motivo, e não respondido com `false`: "não é membro" o
 * mandaria pedir acesso, quando o que falta é o código.
 */
export const isOfficeMember = async (tenantId: string, caller: CallerAuth): Promise<boolean> => {
  const access = await accessOf(tenantId, caller.uid);
  if (access && access.permissions.length > 0) {
    await assertMemberSession(access, caller);
    return true;
  }
  if (await isSystemAdmin(caller.uid)) return true;
  if (!(await isTenantOwner(tenantId, caller.uid))) return false;
  if (access) await assertMemberSession(access, caller);
  return true;
};
