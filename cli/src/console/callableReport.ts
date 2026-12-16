import { blank, bullets, failure, info, success, warn } from '../shared/ui.js';
import { invokerGrantCommand } from './callableAccess.js';
import type { CallableSettlement } from './callableAccess.js';
import { CPU_QUOTA_REFUSAL_NOTE, cpuQuotaRequest } from './cpuQuota.js';

export interface CallableReportContext {
  projectId: string;
  region: string;
  origin: string;
  /** `new` no `provision`, que só confere as que acabou de subir. */
  scope: 'all' | 'new';
}

/**
 * O relatório da conferência, o MESMO no `deploy` e no `provision`. Eram dois blocos escritos à parte,
 * e o do `provision` contava "não deu para confirmar" como sucesso. Devolve as que continuam recusando.
 */
export const reportCallables = (settlement: CallableSettlement, context: CallableReportContext): string[] => {
  const { checks, granted, policy, sample } = settlement;
  const total = checks.length;
  const noun = context.scope === 'new' ? 'new callable(s)' : 'callable(s)';
  const blocked = checks.filter((check) => check.access === 'blocked');
  const quota = checks.filter((check) => check.access === 'quota');
  const unread = checks.filter((check) => check.access === 'unread');
  const unclear = checks.filter((check) => check.access === 'missing' || check.access === 'unknown');

  if (granted.length > 0) {
    success(`granted public invocation to ${granted.length} ${noun} that refused calls, as Firebase does`);
    info('  when it creates a function. The organization policy allows it:');
    bullets(granted);
  }

  if (blocked.length > 0) {
    blank();
    failure(`${blocked.length} of ${total} ${noun} refuse calls from ${context.origin}.`);
    if (policy === 'restricted') {
      info('  An organization policy (iam.allowedPolicyMemberDomains) forbids allUsers in IAM, so they');
      info('  cannot be made public from here. The application will open and every server call will fail,');
      info('  in the browser, as what looks like a CORS error. Someone allowed to change the policy, or to');
      info('  grant an exception, runs once per function:');
    } else if (policy === 'open') {
      info('  The organization policy allows it, and granting public invocation here did not take. The');
      info('  account needs run.services.setIamPolicy. The application will open and every server call');
      info('  will fail, in the browser, as what looks like a CORS error. Run once per function:');
    } else {
      info('  The organization policy could not be read, so nothing was granted. The application will open');
      info('  and every server call will fail, in the browser, as what looks like a CORS error. When the');
      info('  policy allows allUsers, run once per function:');
    }
    bullets(blocked.map((check) => invokerGrantCommand(context.region, context.projectId, check.name)));
  }

  if (quota.length > 0) {
    blank();
    warn(`${quota.map((check) => check.name).join(', ')} could not start an instance: the CPU quota of Cloud Run in`);
    warn(`  ${context.region} is used up. The functions are deployed, and calls to them may fail until instances`);
    warn('  go idle (about 15 minutes). The lasting fix is a larger quota:');
    bullets(cpuQuotaRequest(context.projectId, context.region));
    info(`  ${CPU_QUOTA_REFUSAL_NOTE}`);
  }

  if (unread.length > 0) {
    warn(`could not read who may call ${unread.length} of ${total} ${noun}: ${unread.map((check) => check.name).join(', ')}.`);
    warn('  Reading it takes run.services.getIamPolicy and run.services.get in this project. Open the');
    warn('  application and watch the browser console, or re-run with an account that has them.');
  }

  if (unclear.length > 0) {
    warn(
      `could not confirm ${unclear.length} of ${total} ${noun}: `
      + `${unclear.map((check) => check.name).join(', ')}. Re-run the check, or open the`
      + ' application and watch the browser console.',
    );
  }

  if (blocked.length === 0 && quota.length === 0 && unread.length === 0 && unclear.length === 0) {
    success(`all ${total} ${noun} accept calls from the browser — ${sample} answered ${context.origin}`);
  }

  return blocked.map((check) => check.name);
};
