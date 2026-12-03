import * as functionsV1 from 'firebase-functions/v1';
import { getDI } from '../di/container';
import { isTooOldToRetry } from './shared/retriedEvent';

// Auth triggers (onCreate/onDelete) ainda são exclusivos da API v1 do
// firebase-functions — não há equivalente em v2 até o momento.
//
// Reentregue (`failurePolicy`, #109): uma queda entre criar a conta e abrir o escritório deixava a conta sem
// escritório para sempre. O bootstrap retoma pela marca de provisionamento pendente, sem abrir um segundo.
export const onUserCreated = functionsV1
  .region('southamerica-east1')
  .runWith({ failurePolicy: true })
  .auth.user()
  .onCreate(async (user, context) => {
    if (isTooOldToRetry(context.timestamp)) {
      console.warn('[onUserCreated] Entrega descartada depois da janela de reentrega:', user.uid);
      return;
    }
    const di = getDI();
    const useCase = di.getBootstrapUserUseCase();

    try {
      await useCase.execute({
        userId: user.uid,
        email: user.email ?? '',
        displayName: user.displayName ?? user.email ?? '@core.workspace/user.anonymous',
        photoURL: user.photoURL ?? null,
      });
    } catch (err) {
      console.error('[onUserCreated] Falha ao provisionar novo usuário; o evento será reentregue:', user.uid, err);
      throw err;
    }
  });
