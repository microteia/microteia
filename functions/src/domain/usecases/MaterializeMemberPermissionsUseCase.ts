import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { MEMBER_SUSPENDED_FIELD, organizationStatusOf } from '../schema/organizationStatus';
import { MEMBER_ACCOUNT_DISABLED_FIELD } from '../schema/accountStatus';
import type { AssignedRole } from '../schema/access';
import {
  KERNEL_CATALOG_FINGERPRINT,
  UNRESTRICTED_PERMISSION,
  applyPlanCeiling,
  memberPermissions,
  planDeniedClosure,
} from '../schema/access';
import { planStamp } from '../schema/plans';
import {
  DEFAULT_EXTENSIONS_ONBOARDING_DOC,
  EXTENSION_ONBOARDING_COLLECTION,
  defaultExtensionsOnboardingOf,
  onboardingPlanWindowEnd,
} from '../schema/plugin/defaultExtensions';
import type { IPlanRepository } from '../repositories/IPlanRepository';
import type { PermissionCatalogCache } from '../../data/services/PermissionCatalogCache';
import type { IMemberMfaPolicyRepository } from '../repositories/IMemberMfaPolicyRepository';
import { memberMfaRequirementFrom, memberMfaRequirementOf, sameMfaRequirement } from '../schema/memberMfa';

export interface MaterializeInput {
  tenantId: string;
  /** Recalcula só estes membros. Ausente = todos os do escritório. */
  userIds?: string[];
}

export type MaterializeMemberPermissionsUseCase = {
  execute: (input: MaterializeInput) => Promise<number>;
};

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Grava em cada membro as permissões EFETIVAS dele — o cache que as Security Rules leem.
 *
 * Duas propriedades importam mais que o resto:
 *
 * 1. **Não escreve quando nada muda.** É o que torna a rotina idempotente e, sobretudo, o que impede
 *    o laço: gravar no documento de membro dispara o gatilho de membro, que chama isto de novo — e a
 *    segunda passada não grava.
 * 2. **O dono do escritório recebe o curinga.** Sem isso, "nenhum perfil semeado" significaria um
 *    escritório recém-criado sem ninguém capaz de criar o primeiro perfil. Dono é fato do escritório
 *    (`Tenant.ownerId`), não papel concedido por alguém — e por isso não passa por Role nenhuma.
 * 3. **Carimba a digital do catálogo de código junto com o conjunto.** Os dois na MESMA escrita, no
 *    mesmo documento: é o que impede que o carimbo diga uma coisa e o conjunto materializado, outra.
 *    É por ele que o front descobre sozinho que o kernel mudou de ideia sobre uma dependência — ver
 *    `KERNEL_CATALOG_FINGERPRINT`.
 * 4. **A exigência de segundo fator vem junto** (`mfa`), calculada da política do escritório sobre o
 *    MESMO conjunto efetivo — quem recebe uma permissão por dependência a recebe também para a política.
 *    Ela entra na guarda de idempotência como o resto, e ausente continua ausente: num escritório sem
 *    política, nenhum documento de membro ganha campo novo. * 5. **O teto do PLANO entra no conjunto** (#24): o que o plano do escritório nega sai da lista, com o
 *    que depende dele, e vira entrada `!<id>` — inclusive para o dono, cujo curinga passa a ter
 *    exceções. A digital do que foi negado (`permissionsPlan`) é carimbada na mesma escrita, pelo
 *    mesmo motivo da digital do catálogo: é por ela que o navegador percebe um plano alterado.
 * 6. **A janela de instalação suspende o teto para o DONO** (#28): enquanto o escritório novo instala as
 *    extensões padrão, `planDeferredUntil` diz até quando as entradas `!<id>` não valem. Elas continuam
 *    gravadas — quem as ignora é quem lê, comparando com a hora — para o prazo vencer sozinho, sem
 *    depender de uma recomposição que talvez nunca venha. A lista esvaziar recompõe, e o campo sai.
 */
export const makeMaterializeMemberPermissionsUseCase = (
  db: Firestore,
  catalogCache: PermissionCatalogCache,
  mfaPolicies: Pick<IMemberMfaPolicyRepository, 'get'>,
  plans: Pick<IPlanRepository, 'getPlan'>,
  now: () => number = Date.now,
): MaterializeMemberPermissionsUseCase => ({
  execute: async ({ tenantId, userIds }) => {
    const [tenantSnap, roleSnap, memberSnap, catalog, mfaPolicy, onboardingSnap] = await Promise.all([
      db.doc(`tenants/${tenantId}`).get(),
      db.collection(`tenants/${tenantId}/roles`).get(),
      db.collection(`tenants/${tenantId}/members`).get(),
      catalogCache.get(tenantId),
      mfaPolicies.get(tenantId),
      db.doc(`tenants/${tenantId}/${EXTENSION_ONBOARDING_COLLECTION}/${DEFAULT_EXTENSIONS_ONBOARDING_DOC}`).get(),
    ]);

    if (!tenantSnap.exists) return 0;
    const ownerId = tenantSnap.data()?.ownerId as string | undefined;
    // O escritório suspenso (#121) não concede nada a ninguém, nem ao dono; reativar recompõe tudo.
    const suspended = organizationStatusOf(tenantSnap.data()) === 'suspended';
    const planId = tenantSnap.data()?.plan;
    const plan = typeof planId === 'string' && planId !== '' ? await plans.getPlan(planId) : null;
    const planDenied = plan?.deniedPermissions ?? [];
    const deniedClosure = planDeniedClosure(catalog, planDenied);
    const stampedPlanWanted = planStamp(planDenied);
    // Só importa quando o plano nega algo: sem negação não há o que suspender, e o campo não nasce.
    const windowEnd = deniedClosure.length > 0
      ? onboardingPlanWindowEnd(onboardingSnap.exists ? defaultExtensionsOnboardingOf(onboardingSnap.data()) : null, now())
      : null;

    const roles: AssignedRole[] = roleSnap.docs.map((doc) => ({
      id: doc.id,
      permissions: Array.isArray(doc.data().permissions) ? (doc.data().permissions as string[]) : [],
    }));

    const wanted = userIds ? new Set(userIds) : null;
    let written = 0;

    await Promise.all(
      memberSnap.docs.map(async (doc) => {
        const userId = (doc.data().userId as string | undefined) ?? doc.id;
        if (wanted && !wanted.has(userId)) return;

        const roleIds = Array.isArray(doc.data().roleIds) ? (doc.data().roleIds as string[]) : [];
        // AUSENTE não é o mesmo que VAZIO: um membro que nunca foi materializado precisa receber a
        // lista, ainda que vazia. Sem isso o campo nunca nasceria para quem não tem perfil, e o
        // gatilho de membro voltaria a recalcular o escritório a cada escrita nele.
        const current = Array.isArray(doc.data().permissions) ? (doc.data().permissions as string[]) : null;
        const stamped = doc.data().permissionsCatalog as string | undefined;
        // Ausente é o mesmo que vazio: o membro de antes do plano configurável não tem o campo, e não
        // pode ser regravado por isso — seria reescrever todos os escritórios no deploy.
        const stampedPlan = typeof doc.data().permissionsPlan === 'string' ? doc.data().permissionsPlan as string : '';
        // A conta desativada (#121) suspende o membro em todo escritório dela, como a suspensão do escritório.
        const memberSuspended = suspended || doc.data()[MEMBER_ACCOUNT_DISABLED_FIELD] === true;
        const next = memberSuspended ? [] : applyPlanCeiling(
          userId === ownerId
            ? [UNRESTRICTED_PERMISSION]
            : memberPermissions(catalog, roles, roleIds).effective,
          deniedClosure,
        );
        const suspendedCurrent = doc.data()[MEMBER_SUSPENDED_FIELD] === true;

        const deferredWanted = userId === ownerId ? windowEnd : null;
        const deferredValue = doc.data().planDeferredUntil as { toMillis?: () => number } | null | undefined;
        const deferredCurrent = typeof deferredValue?.toMillis === 'function' ? deferredValue.toMillis() : null;

        const mfa = memberMfaRequirementOf(mfaPolicy, { roleIds, permissions: next });
        const mfaUnchanged = sameMfaRequirement(memberMfaRequirementFrom(doc.data().mfa), mfa);

        // O carimbo entra na guarda junto com o conjunto: sem isso, um kernel que mudou uma
        // dependência SEM mudar o resultado deste membro deixaria o documento com a digital velha, e
        // o front pediria a mesma recomposição a cada sessão, para sempre.
        if (
          current !== null
          && sameSet(current, next)
          && stamped === KERNEL_CATALOG_FINGERPRINT
          && stampedPlan === stampedPlanWanted
          && deferredCurrent === deferredWanted
          && mfaUnchanged
          && suspendedCurrent === memberSuspended
        ) return;
        await doc.ref.update({
          permissions: next,
          permissionsCatalog: KERNEL_CATALOG_FINGERPRINT,
          permissionsPlan: stampedPlanWanted,
          ...(deferredCurrent === deferredWanted
            ? {}
            : { planDeferredUntil: deferredWanted === null ? null : Timestamp.fromMillis(deferredWanted) }),
          ...(mfaUnchanged ? {} : { mfa }),
          ...(suspendedCurrent === memberSuspended ? {} : { [MEMBER_SUSPENDED_FIELD]: memberSuspended }),
        });
        written += 1;
      }),
    );

    return written;
  },
});
