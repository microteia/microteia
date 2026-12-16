import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { capture, sleep } from '../shared/run.js';
import { blank, failure, info, pending, success } from '../shared/ui.js';
import { FIREBASE_BIN, firebaseDeployEnv } from './firebaseCli.js';
import { CPU_QUOTA_EXHAUSTED, cpuQuotaNotice } from './cpuQuota.js';
import { HTTPS_TO_BACKGROUND, removeShell } from './failedShells.js';
import type { ShellContext } from './failedShells.js';
import type { DeployPace } from './deployPace.js';

export interface FunctionDeployOptions {
  projectId: string;
  cwd: string;
  delaySeconds: number;
  /** `--force` deixa o Firebase configurar sozinho a política de limpeza do Artifact Registry. */
  force: boolean;
  /**
   * As functions que ainda têm cópia numa região abandonada, como `clearRegionOrphans` devolve;
   * `null` quando não deu para saber. Só fora dele a recusa da política de repetição é contornada.
   */
  standingCopies: ReadonlySet<string> | null;
  /**
   * O `firebase.json` sem o `predeploy` das functions (`writeFunctionsDeployConfig`), quando quem chama já
   * compilou. Ausente: o do diretório, e cada comando compila de novo.
   */
  config?: string;
  /** Quantas functions por comando. Ausente: `DEFAULT_FUNCTION_BATCH`. */
  batchSize?: number;
  /**
   * O ritmo pela cota de CPU do projeto (`deployPace.ts`). Com ele, o lote é medido em CPU e cada comando
   * espera a vez; ausente, valem `batchSize` e `delaySeconds`.
   */
  pace?: DeployPace;
  /**
   * Como conferir e apagar a casca que a recusa "HTTPS → gatilho" denuncia (`failedShells.ts`).
   * Ausente: a recusa vira falha definitiva com a dica, sem tocar no projeto.
   */
  shells?: ShellContext;
}

export interface FunctionDeployFailure {
  name: string;
  /** A saída do `firebase`, sem os avisos que não têm relação com o resultado. */
  output: string;
  /** A linha que explica a falha. */
  reason: string;
  /** Repetir dá o mesmo resultado: é uma recusa do `firebase`, não uma corrida com o Google. */
  terminal: boolean;
  /** O que fazer a respeito, quando dá para dizer. Impresso UMA vez, não uma por function. */
  hint: string[];
}

export interface FunctionDeployReport {
  deployed: string[];
  failed: FunctionDeployFailure[];
  /** Avisos que valem uma linha no fim do deploy, e não uma linha por function. */
  notices: string[];
}

/**
 * Os avisos que o `firebase` escreve DIRETO no stderr e que não dizem nada sobre esta falha.
 *
 * Tirá-los daqui é o que faz o motivo voltar a ser o motivo. O bloco de descontinuação do Runtime
 * Config sai em TODO deploy de um projeto que ainda tenha valor legado de `functions:config`, e é a
 * única coisa que o `firebase` manda pelo stderr — o erro de verdade sai pelo stdout, porque o
 * transporte de console do logger dele não declara `stderrLevels`. Como a saída capturada era
 * `stdout + stderr` e a busca era pela ÚLTIMA linha casada, o aviso ficava sempre por último e
 * aparecia como motivo de toda function que falhava. Foram oito functions travadas por causa de
 * região antiga sem que uma linha do erro real chegasse a ser impressa.
 *
 * Cada aviso é um bloco contíguo: a linha de título e as seguintes que ainda falam do mesmo assunto.
 * Reconhecer o fim pelo ASSUNTO, e não por um número de linhas, é o que evita engolir o que vier
 * depois dele.
 */
interface Notice {
  title: RegExp;
  body: RegExp;
  summary: string;
}

const NOTICES: Notice[] = [
  {
    title: /DEPRECATION NOTICE/,
    body: /functions[.:]config|Runtime Config|params package|config-env/,
    summary: 'this project still holds legacy functions:config values. They keep working, but Firebase'
      + ' shuts Runtime Config down in March 2027 and deploys that read it stop working then.'
      + ' "firebase functions:config:get" lists what is there.',
  },
];

export const stripNotices = (text: string): { text: string; summaries: string[] } => {
  const lines = text.split('\n');
  const kept: string[] = [];
  const summaries: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const notice = NOTICES.find((candidate) => candidate.title.test(lines[index]));
    if (notice === undefined) {
      kept.push(lines[index]);
      continue;
    }

    summaries.push(notice.summary);
    index += 1;
    while (index < lines.length && (lines[index].trim() === '' || notice.body.test(lines[index]))) {
      index += 1;
    }
    index -= 1;
  }

  return { text: kept.join('\n'), summaries };
};

/**
 * A linha que EXPLICA a falha, tirada da saída do `firebase`.
 *
 * Existe porque imprimir só `fail  [13/23] auditNestedEntityChange` não deixa nada a fazer para quem
 * está instalando: se a segunda passada resolver, o motivo é descartado e nunca chega a ser visto; se
 * não resolver, ele só aparece no fim, depois de mais dez minutos de deploy. O motivo tem de sair no
 * momento da falha.
 *
 * A escolha é por QUANTO a linha informa, e não por onde ela está. Nem a primeira nem a última
 * servem: uma falha real imprime três coisas parecidas em sequência — quem falhou
 * (`failed to create function <nome>`), por que falhou (`HTTP Error: 400, Invalid trigger`) e o
 * epílogo (`There was an error deploying functions`), e a ordem entre as duas primeiras varia. Por
 * posição, sempre se perde uma das duas: pela última vinha o epílogo, pela primeira viria o nome de
 * quem falhou — que o `fail` da linha de cima já disse.
 */
const REASON_LIMIT = 240;

/** Carrega a CAUSA: é ela que diz algo que o resto da saída não diz. */
const CAUSE = /(^|\s)(Error:|HTTP Error|functions\[|✖)/;

/** Só nomeia quem falhou. Vale como motivo apenas quando a causa não foi impressa. */
const SUBJECT = /failed to (create|update|delete)/;

/** O epílogo do `firebase`: verdadeiro em toda falha e específico em nenhuma. */
const EPILOGUE = /^Error: There was an error deploying functions/;

export const failureReason = (output: string): string => {
  const lines = stripVTControlCharacters(output)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  const chosen = lines.find((line) => CAUSE.test(line) && !EPILOGUE.test(line))
    ?? lines.find((line) => SUBJECT.test(line))
    ?? lines.find((line) => EPILOGUE.test(line))
    ?? lines[lines.length - 1]
    ?? 'no output from firebase';

  return chosen.length > REASON_LIMIT ? `${chosen.slice(0, REASON_LIMIT - 1)}…` : chosen;
};

/**
 * A falha que repetir não conserta.
 *
 * A segunda passada existe para UMA coisa (identidade de serviço que ainda não propagou), e tratá-la
 * como remédio de tudo custa uma rodada inteira de deploy por function — a de região antiga leva
 * ~40s cada, e a resposta da segunda vez é palavra por palavra a mesma. Pior: repetir sugere a quem
 * está olhando que aquilo é intermitente, quando é uma recusa deliberada do `firebase`.
 */
export interface TerminalFailure {
  match: RegExp;
  hint: string[];
}

/**
 * A recusa do `firebase` sem terminal diante de uma function que passa a ter `retry`.
 *
 * Com terminal ele pergunta "Would you like to proceed with deployment?"; sem, recusa e pede
 * `--force`. A pergunta é sobre o que o PRÓPRIO código declarou (`retry: true` no gatilho), e quem
 * declarou já respondeu: repetir a entrega é o que torna o gatilho confiável. Por isso a recusa é
 * contornada com `--force` naquela function, e só nela — e só quando não há cópia dela em outra
 * região, porque o mesmo `--force` faria o `firebase` apagar essa cópia sem perguntar.
 *
 * A pergunta só existe na primeira vez: com a function no ar já com `retry`, ela não volta.
 */
export const FAILURE_POLICY_REFUSAL = /Pass the --force option to deploy functions with a failure policy/;

const TERMINAL_FAILURES: TerminalFailure[] = [
  {
    match: /Aborting because deletion cannot proceed in non-interactive mode/,
    hint: [
      'The project holds a copy of this function that the source no longer declares — almost always',
      'a leftover in a region the package moved away from. The Firebase CLI will not deploy over it',
      'and cannot ask for permission here, so it refuses. Delete the old copy:',
      '  microteia deploy --prune',
    ],
  },
  {
    match: FAILURE_POLICY_REFUSAL,
    hint: [
      'The function now retries failed deliveries, and the Firebase CLI asks to confirm that once.',
      'It was not confirmed here because the project still holds a copy of the function in another',
      'region, which the same confirmation would delete without asking. Remove old copies first:',
      '  microteia deploy --prune',
    ],
  },
  {
    match: HTTPS_TO_BACKGROUND,
    hint: [
      'Firebase reads the function already in the project as an HTTPS function and will not turn it',
      'into a trigger in place. A create that failed earlier, on the CPU quota for instance, leaves',
      'exactly that: a function in state FAILED with nothing behind it. When "firebase functions:list"',
      'shows it FAILED, delete it and run the same command again:',
      '  gcloud functions delete <name> --region=<region> --project=<projectId>',
    ],
  },
  {
    match: /does not have a default and cannot be answered in non-interactive mode/,
    hint: [
      'The Firebase CLI needed an answer and this deploy has no terminal to ask it. Run the same',
      'deploy by hand once, from the installation directory, answer the question, and then run',
      '"microteia deploy" again.',
    ],
  },
];

export const terminalFailure = (output: string): TerminalFailure | undefined => {
  const clean = stripVTControlCharacters(output);
  return TERMINAL_FAILURES.find((candidate) => candidate.match.test(clean));
};

/**
 * A dica de uma recusa definitiva, dita a partir do que este comando SABE.
 *
 * A da política de repetição tem dois motivos, e só um deles se resolve com `--prune`: a cópia em outra
 * região que a listagem mostrou, ou a listagem que não foi lida. No segundo, mandar podar cópias que
 * ninguém viu não resolvia nada (#99): o `--prune` nem chega a ser olhado sem a listagem.
 */
export const failureHint = (terminal: TerminalFailure, options: FunctionDeployOptions): string[] => {
  if (terminal.match === HTTPS_TO_BACKGROUND) {
    const region = options.shells?.region;
    return terminal.hint.map((line) => line
      .replace('<projectId>', options.projectId)
      .replace('<region>', region ?? '<region>'));
  }
  if (terminal.match !== FAILURE_POLICY_REFUSAL || options.standingCopies !== null) return terminal.hint;
  return [
    'The function now retries failed deliveries, and the Firebase CLI asks to confirm that once.',
    'It was not confirmed because the list of functions in this project could not be read: without',
    'it there is no telling whether the confirmation would also delete a copy in another region.',
    'Check that this answers, then run the same command again:',
    `  firebase functions:list --project ${options.projectId} --json`,
  ];
};

/**
 * A function SUBIU, e o `firebase` sai com erro mesmo assim.
 *
 * Sem `--force` ele não cria sozinho a política de limpeza do Artifact Registry e encerra com
 * "Functions successfully deployed but could not set up cleanup policy" — código de saída de falha
 * para um deploy que deu certo. Contado como falha, cada function ia para a segunda passada, falhava de
 * novo do mesmo jeito e terminava no relatório como fora do ar, quando estava no ar. O que falta é uma
 * configuração do projeto, feita uma vez, e por isso vira um aviso único no fim, não uma falha por
 * function. Devolve a região sem política, ou `null`.
 */
const CLEANUP_POLICY_GAP = /Functions successfully deployed but could not set up cleanup policy in location (\S+?)\.?(\s|$)/;

export const missingCleanupPolicy = (output: string): string | null =>
  CLEANUP_POLICY_GAP.exec(stripVTControlCharacters(output))?.[1] ?? null;

export const cleanupPolicyNotice = (location: string, projectId: string): string =>
  `the function images in ${location} have no cleanup policy, so old ones pile up in Artifact Registry`
  + ' and are billed. Set it once with:'
  + ` firebase functions:artifacts:setpolicy --location ${location} --project ${projectId} --force`;

/**
 * O `firebase.json` do deploy de functions, sem o `predeploy` delas.
 *
 * O `predeploy` compila as functions a CADA `firebase deploy`, e o deploy é uma sequência de comandos:
 * mais de cem compilações da mesma fonte. Quem chama compila uma vez e passa este arquivo em `--config`.
 * Ele fica ao lado do original, porque o `firebase` resolve `source` e o `.firebaserc` a partir do
 * diretório do arquivo de configuração.
 */
export const FUNCTIONS_DEPLOY_CONFIG = 'firebase.functions-deploy.json';

export const withoutFunctionsPredeploy = (firebaseJson: string): string => {
  const config = JSON.parse(firebaseJson) as { functions?: unknown };
  const strip = (entry: unknown): unknown => {
    if (typeof entry !== 'object' || entry === null) return entry;
    const rest: Record<string, unknown> = { ...entry };
    delete rest.predeploy;
    return rest;
  };
  if (config.functions !== undefined) {
    config.functions = Array.isArray(config.functions) ? config.functions.map(strip) : strip(config.functions);
  }
  return `${JSON.stringify(config, null, 2)}\n`;
};

export const writeFunctionsDeployConfig = async (directory: string): Promise<string> => {
  const path = join(directory, FUNCTIONS_DEPLOY_CONFIG);
  await writeFile(path, withoutFunctionsPredeploy(await readFile(join(directory, 'firebase.json'), 'utf8')));
  return path;
};

/**
 * Quantas functions vão num mesmo `firebase deploy`.
 *
 * Cada comando paga um custo fixo antes de tocar em qualquer function: carrega o código para descobrir
 * as functions, compacta e envia o diretório inteiro. Uma a uma, eram mais de cem vezes esse custo
 * para subir a mesma fonte. Num lote, ele é pago uma vez, e o `firebase` sobe as functions do lote em
 * paralelo, com o controle de concorrência dele.
 *
 * O lote não é o `--only functions` inteiro porque é ESSE que estoura a quota de CPU do projeto — o
 * motivo de o deploy ter sido uma a uma desde o início. O número abaixo foi medido no `microteia-dev`
 * (ver "Deploy das functions — em lotes" no `ARCHITECTURE.md`), e `--batch` o troca. Num projeto com
 * pouca cota ele é só o teto: quem corta o lote é a CPU (`deployPace.ts`).
 */
export const DEFAULT_FUNCTION_BATCH = 20;

/**
 * Um `firebase deploy --only functions:a,functions:b,...` — com um nome só, é o deploy de uma function.
 *
 * A segunda passada não é teimosia: numa instalação nova as identidades de serviço do Pub/Sub e do
 * Eventarc são criadas DURANTE o primeiro deploy e não propagam a tempo, então toda function de
 * gatilho falha enquanto as callables sobem normalmente. Repetir resolve, e sem isso a primeira
 * instalação parece quebrada quando está apenas incompleta.
 */
const deployCommand = async (
  names: string[],
  options: FunctionDeployOptions,
  force = options.force,
): Promise<{ ok: boolean; succeeded: string[]; output: string; notices: string[]; seconds: number }> => {
  await options.pace?.waitFor(names);
  const args = ['deploy', '--only', names.map((name) => `functions:${name}`).join(','), '--project', options.projectId];
  if (options.config !== undefined) args.push('--config', options.config);
  if (force) args.push('--force');

  const startedAt = Date.now();
  const result = await capture(FIREBASE_BIN, args, { cwd: options.cwd, env: firebaseDeployEnv() });
  const cleaned = stripNotices(`${result.stdout}${result.stderr}`);
  const policyGap = result.code === 0 ? null : missingCleanupPolicy(cleaned.text);
  const ok = result.code === 0 || policyGap !== null;
  const notices = [...cleaned.summaries];
  if (policyGap !== null) notices.push(cleanupPolicyNotice(policyGap, options.projectId));
  // A cota esgotada é dita UMA vez no fim, e não por function: é um estado do projeto, não um defeito
  // de cada uma — e o motivo impresso na hora já cita a recusa do Google.
  const refusedByQuota = !ok && CPU_QUOTA_EXHAUSTED.test(stripVTControlCharacters(cleaned.text));
  if (refusedByQuota) notices.push(cpuQuotaNotice(options.projectId));
  const succeeded = ok ? [...names] : succeededIn(cleaned.text, names);
  options.pace?.settle(succeeded, refusedByQuota);

  return {
    ok,
    succeeded,
    output: cleaned.text.trim(),
    notices,
    seconds: Math.round((Date.now() - startedAt) / 1000),
  };
};

/**
 * As functions que o `firebase` declarou no ar, num lote que terminou em erro.
 *
 * Um lote falha por inteiro quando o `firebase` recusa ANTES de deployar (cópia em outra região,
 * política de repetição a confirmar) e falha em parte quando uma function esbarra na quota ou no
 * build. Só a linha de sucesso dele separa os dois casos — `functions[nome(região)] Successful update
 * operation.` (`release/fabricator.js`). Não achar a linha nunca vira "subiu": a function volta para
 * ser deployada sozinha, que é o caminho que sabe explicar a falha.
 */
const SUCCESS_LINE = /functions\[([A-Za-z0-9_-]+)\([^)]*\)\] Successful (?:create|update) operation/g;

export const succeededIn = (output: string, names: readonly string[]): string[] => {
  const reported = new Set([...stripVTControlCharacters(output).matchAll(SUCCESS_LINE)].map((match) => match[1]));
  return names.filter((name) => reported.has(name));
};

export const mayConfirmRetryPolicy = (
  name: string,
  output: string,
  options: FunctionDeployOptions,
): boolean => !options.force
  && options.standingCopies !== null
  && !options.standingCopies.has(name)
  && FAILURE_POLICY_REFUSAL.test(stripVTControlCharacters(output));

/**
 * As functions que a recusa da política de repetição NOMEIA, tiradas do aviso que o `firebase` imprime
 * logo antes dela (`prompts.js`, `promptForFailurePolicies`): "will newly be retried in case of failure:
 * a(região), b(região). Retried executions...".
 *
 * É o que deixa a recusa de um LOTE ser respondida sem forçar o lote: o `--force` também aplica a
 * migração de tipo de evento, aceita o custo de instâncias mínimas e apaga cópias em outra região, e
 * nada disso foi perguntado sobre as outras functions. Sem o aviso legível (outra versão do `firebase`),
 * a lista sai vazia e o lote volta ao caminho de uma a uma, que já sabia responder a recusa.
 */
const NEWLY_RETRIED = /will newly be retried in case of failure: (.+?)\. Retried executions/;

export const newlyRetried = (output: string, names: readonly string[]): string[] => {
  const listed = NEWLY_RETRIED.exec(stripVTControlCharacters(output).replace(/\s+/g, ' '))?.[1];
  if (listed === undefined) return [];
  const ids = new Set(listed.split(',').map((label) => label.trim().replace(/\(.*\)$/, '').replace(/^.*:/, '')));
  return names.filter((name) => ids.has(name));
};

/**
 * Como responder um lote recusado só para confirmar a política de repetição: um comando com `--force`
 * para as functions que a recusa nomeia, e outro sem ele para as demais — em vez de uma a uma, cada
 * function de gatilho com `retry` deployada duas vezes (#83).
 *
 * As mesmas condições de `mayConfirmRetryPolicy`, e pela mesma razão: com cópia em outra região, o
 * `--force` a apagaria sem perguntar. Essa function não está em nenhum dos dois e segue sozinha, que é
 * onde a recusa vira falha com a dica de `--prune`. `null`: o lote segue o caminho de sempre.
 */
export interface RetryPolicySplit {
  confirm: string[];
  rest: string[];
}

export const splitRetryPolicyRefusal = (
  names: readonly string[],
  output: string,
  options: FunctionDeployOptions,
): RetryPolicySplit | null => {
  const standing = options.standingCopies;
  if (options.force || standing === null || !FAILURE_POLICY_REFUSAL.test(stripVTControlCharacters(output))) return null;

  const named = newlyRetried(output, names);
  const confirm = named.filter((name) => !standing.has(name));
  if (confirm.length === 0) return null;

  return {
    confirm,
    rest: names.filter((name) => !named.includes(name)),
  };
};

/** Tamanho que não é um inteiro positivo (`--batch abc`, `--batch 0`) vira uma a uma. */
export const batchSizeOf = (size: number | undefined): number =>
  size !== undefined && Number.isFinite(size) && size >= 1 ? Math.floor(size) : 1;

/**
 * O deploy de uma lista de functions: em lotes de `batchSize`, e o que um lote não subiu é tentado
 * SOZINHO, na mesma passada.
 *
 * Sozinho porque é ali que cada falha tem nome e motivo: a saída de um lote mistura as functions. A
 * exceção é a recusa da política de repetição, que o `firebase` faz ANTES de deployar e nomeando as
 * functions: ela é respondida no próprio lote, com `--force` só nas nomeadas (`splitRetryPolicyRefusal`).
 * O lote é o atalho do caso comum; o caminho de uma function é o que sabe lidar com o resto.
 */
export const deployFunctionList = async (
  names: string[],
  options: FunctionDeployOptions,
): Promise<FunctionDeployReport> => {
  const deployed: string[] = [];
  const failed: FunctionDeployFailure[] = [];
  const notices = new Set<string>();
  const batchSize = batchSizeOf(options.batchSize ?? DEFAULT_FUNCTION_BATCH);
  let remaining = names;

  for (let pass = 1; pass <= 2 && remaining.length > 0; pass += 1) {
    if (pass === 2) {
      info(`\n  Retrying ${remaining.length} function(s). On a new project the Pub/Sub and Eventarc`);
      info('  service identities are created during the first deploy and do not propagate in time.');
    } else if (options.force) {
      // Só na PRIMEIRA instalação, que é o que `force` significa: é ali que o Firebase provisiona build
      // e Artifact Registry, e a primeira function leva vários minutos. Dizer isso ANTES é o que separa
      // "demorado" de "travado" para quem está olhando. Num `provision` de projeto já montado a dica
      // seria falsa, e por isso ela não aparece lá.
      info(`  the first of the ${remaining.length} takes the longest — on a new project Firebase sets`);
      info('  up the build infrastructure before it can deploy anything.');
    }

    const retryable: string[] = [];
    const total = remaining.length;
    let position = 0;

    const attemptAlone = async (name: string): Promise<void> => {
      const label = `[${position}/${total}] ${name}`;
      pending(label);
      let { ok, output, notices: given, seconds } = await deployCommand([name], options);
      for (const notice of given) notices.add(notice);

      if (!ok && mayConfirmRetryPolicy(name, output, options)) {
        info(`        ${name} now retries failed deliveries, as its source declares: confirming it`);
        ({ ok, output, notices: given, seconds } = await deployCommand([name], options, true));
        for (const notice of given) notices.add(notice);
      }

      // A casca é apagada AQUI, e não só na varredura de antes do deploy: a tentativa que a cria é
      // muitas vezes a primeira desta mesma execução — o lote esbarra na cota, a function fica em
      // `FAILED`, e é a tentativa sozinha, segundos depois, que recebe a recusa.
      if (!ok && options.shells !== undefined && HTTPS_TO_BACKGROUND.test(stripVTControlCharacters(output))) {
        const outcome = await removeShell(name, options.shells);
        if (outcome === 'removed') {
          info(`        ${name} was left FAILED with nothing behind it by an earlier create: deleted, deploying again`);
          ({ ok, output, notices: given, seconds } = await deployCommand([name], options));
          for (const notice of given) notices.add(notice);
        }
      }

      if (ok) {
        success(`${label} (${seconds}s)`);
        deployed.push(name);
        return;
      }

      const terminal = terminalFailure(output);
      const reason = failureReason(output);
      failure(`${label} (failed after ${seconds}s)`);
      // O motivo AGORA, não só no relatório final: numa instalação nova as functions de gatilho
      // falham na primeira passada por propagação de identidade de serviço, a segunda resolve, e sem
      // esta linha quem instala vê um "fail" que nunca é explicado.
      info(`        ${reason}`);

      if (terminal === undefined && pass === 1) {
        info('        retrying at the end of this pass');
        retryable.push(name);
      } else {
        if (terminal !== undefined) info('        repeating this does not change the answer');
        failed.push({
          name,
          output,
          reason,
          terminal: terminal !== undefined,
          hint: terminal === undefined ? [] : failureHint(terminal, options),
        });
      }
    };

    options.pace?.announce(remaining, batchSize);
    let queue = remaining;
    while (queue.length > 0) {
      const batch = options.pace?.take(queue, batchSize) ?? queue.slice(0, batchSize);
      queue = queue.slice(batch.length);

      if (batch.length === 1) {
        position += 1;
        await attemptAlone(batch[0]);
      } else {
        const first = position + 1;
        const label = `[${first}-${position + batch.length}/${total}] ${batch.length} functions`;
        pending(`${label}: ${batch.join(', ')}`);
        const result = await deployCommand(batch, options);
        for (const notice of result.notices) notices.add(notice);

        let left = batch.filter((name) => !result.succeeded.includes(name));
        deployed.push(...result.succeeded);
        position += result.succeeded.length;
        const split = splitRetryPolicyRefusal(left, result.output, options);

        if (left.length === 0) success(`${label} (${result.seconds}s)`);
        else if (split !== null) {
          failure(`${label}: refused until the retry policy is confirmed (${result.seconds}s)`);
          info(`        ${split.confirm.join(', ')} now retry failed deliveries, as their source declares: confirming it`);
          const groups: Array<{ names: string[]; force: boolean }> = [
            { names: split.confirm, force: true },
            { names: split.rest, force: false },
          ];
          // A que sobra sozinha sem `--force` vai direto para o caminho de uma a uma: lá é o mesmo comando.
          for (const group of groups.filter((entry) => entry.names.length > (entry.force ? 0 : 1))) {
            const groupLabel = `${group.names.length} function(s)${group.force ? ', confirming retries' : ''}`;
            pending(`${groupLabel}: ${group.names.join(', ')}`);
            const again = await deployCommand(group.names, options, group.force);
            for (const notice of again.notices) notices.add(notice);
            const up = group.names.filter((name) => again.succeeded.includes(name));
            if (up.length === group.names.length) success(`${groupLabel} (${again.seconds}s)`);
            else failure(`${groupLabel}: ${up.length} up, ${group.names.length - up.length} not (${again.seconds}s)`);
            deployed.push(...up);
            position += up.length;
            left = left.filter((name) => !up.includes(name));
          }
          if (left.length > 0) info('        deploying the rest one at a time, to tell why');
        } else {
          failure(`${label}: ${result.succeeded.length} up, ${left.length} not (${result.seconds}s)`);
          info(`        ${failureReason(result.output)}`);
          info('        deploying those one at a time, to tell why');
        }

        for (const name of left) {
          position += 1;
          await attemptAlone(name);
        }
      }

      if (queue.length > 0 && options.pace === undefined && options.delaySeconds > 0) {
        await sleep(options.delaySeconds);
      }
    }

    remaining = retryable;
  }

  return { deployed, failed, notices: [...notices] };
};

/**
 * O relatório do que não subiu, no fim do comando.
 *
 * Mora aqui, e não em cada comando, porque `deploy` e `provision` imprimiam o mesmo bloco escrito
 * duas vezes — e a cauda de 12 linhas dos dois mostrava o rodapé do aviso de descontinuação, não o
 * erro. A dica sai UMA vez por motivo distinto: oito functions barradas pela mesma região antiga são
 * um problema, não oito.
 */
const TAIL_LINES = 12;

export const reportFailures = (failures: FunctionDeployFailure[]): void => {
  const hints = new Set<string>();

  for (const entry of failures) {
    failure(entry.name);
    info(entry.output.split('\n').slice(-TAIL_LINES).map((line) => `      ${line}`).join('\n'));
    if (entry.hint.length > 0) hints.add(entry.hint.join('\n'));
  }

  for (const hint of hints) {
    blank();
    for (const line of hint.split('\n')) info(`  ${line}`);
  }
};

export const reportNotices = (notices: string[]): void => {
  for (const notice of notices) {
    blank();
    info(`  Note: ${notice}`);
  }
};
