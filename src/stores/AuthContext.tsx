import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../infrastructure/di/useDI';
import { makeSignInWithProviderUseCase } from '../domain/usecases/auth/SignInWithProviderUseCase';
import { makeConsumeRedirectResultUseCase } from '../domain/usecases/auth/ConsumeRedirectResultUseCase';
import { makeSignInWithEmailUseCase } from '../domain/usecases/auth/SignInWithEmailUseCase';
import { makeSignUpWithEmailUseCase } from '../domain/usecases/auth/SignUpWithEmailUseCase';
import { makeSendEmailVerificationUseCase } from '../domain/usecases/auth/SendEmailVerificationUseCase';
import { makeSendPasswordResetEmailUseCase } from '../domain/usecases/auth/SendPasswordResetEmailUseCase';
import { makeSignOutUseCase } from '../domain/usecases/auth/SignOutUseCase';
import {
  makeSendSignInLinkUseCase,
  makeSignInWithLinkUseCase,
  makeSignInWithTokenUseCase,
} from '../domain/usecases/auth/SignInWithLinkUseCase';
import type { User, UserRole } from '../domain/entities';
import { authErrorKey, type AuthProviderSpec } from '../domain/schema/auth';
import { LocalizedError } from '../domain/errors/LocalizedError';
import { REGISTRATION_CLOSED_KEY, REGISTRATION_CLOSED_MESSAGE } from '../domain/schema/registration';
import { AuthContext } from './useAuth';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authRepository, userRepository, userProfileRepository } = useDI();
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [profilePhotoURL, setProfilePhotoURL] = useState<string | null>(null);
  const [profileNickname, setProfileNickname] = useState<string | null>(null);
  const [profileFullName, setProfileFullName] = useState<string | null>(null);
  const [entryErrorKey, setEntryErrorKey] = useState<string | null>(null);

  const signInWithProviderUseCase = useMemo(() => makeSignInWithProviderUseCase(authRepository), [authRepository]);
  const consumeRedirectResultUseCase = useMemo(() => makeConsumeRedirectResultUseCase(authRepository), [authRepository]);
  const signInWithEmailUseCase = useMemo(() => makeSignInWithEmailUseCase(authRepository), [authRepository]);
  const signUpWithEmailUseCase = useMemo(() => makeSignUpWithEmailUseCase(authRepository), [authRepository]);
  const sendEmailVerificationUseCase = useMemo(() => makeSendEmailVerificationUseCase(authRepository), [authRepository]);
  const sendPasswordResetEmailUseCase = useMemo(() => makeSendPasswordResetEmailUseCase(authRepository), [authRepository]);
  const signOutUseCase = useMemo(() => makeSignOutUseCase(authRepository), [authRepository]);
  const sendSignInLinkUseCase = useMemo(() => makeSendSignInLinkUseCase(authRepository), [authRepository]);
  const signInWithLinkUseCase = useMemo(() => makeSignInWithLinkUseCase(authRepository), [authRepository]);
  const signInWithTokenUseCase = useMemo(() => makeSignInWithTokenUseCase(authRepository), [authRepository]);

  const loadUserProfile = useCallback(async (userId: string) => {
    try {
      const profile = await userProfileRepository.getProfile(userId);
      setProfilePhotoURL(profile?.photoURL ?? null);
      setProfileNickname(profile?.nickname ?? null);
      setProfileFullName(profile?.fullName ?? null);
    } catch {
      // fallback silencioso — valores do Google/email continuam sendo usados
    }
  }, [userProfileRepository]);

  /**
   * A volta de um fluxo `redirect`. O usuário em si chega pelo `onAuthStateChanged` abaixo — quem
   * precisa desta chamada é o ERRO: sem ela, um SSO que recusou a entrada devolve a pessoa à tela
   * de entrada sem uma palavra, e o sintoma ("cliquei e voltei") não aponta para nada.
   *
   * Roda uma vez por carga, e é o que o Firebase permite: a segunda chamada devolve `null`.
   */
  useEffect(() => {
    let active = true;
    consumeRedirectResultUseCase.execute()
      .catch((error: unknown) => {
        if (active) setEntryErrorKey(authErrorKey(error));
      });
    return () => { active = false; };
  }, [consumeRedirectResultUseCase]);

  const clearEntryError = useCallback(() => setEntryErrorKey(null), []);

  useEffect(() => {
    return authRepository.onAuthStateChanged((u) => {
      if (!u) {
        setUser(null);
        setUserRole(null);
        setIsEmailVerified(false);
        setProfilePhotoURL(null);
        setProfileNickname(null);
        setProfileFullName(null);
        setLoading(false);
        return;
      }

      setUser(u);
      setIsEmailVerified(authRepository.isEmailVerified());

      const resolveProfile = async () => {
        try {
          // Sempre espera o documento (com ao menos 1 tenant vinculado) via onSnapshot:
          // para quem já loga há tempos resolve quase instantaneamente; no primeiro
          // login, aguarda a Cloud Function onUserCreated terminar de provisionar a
          // conta (users/ + userProfiles/ + tenant próprio), que o client não cria mais.
          const profile = await userRepository.waitForProvisioning(u.id);
          setUserRole(profile.role);
          await loadUserProfile(u.id);
        } catch (error) {
          // A conta nova recusada já foi apagada pelo servidor: segurar a sessão dela só deixaria a
          // pessoa num app vazio. A frase vai para a tela de entrada, que é para onde ela volta.
          if (error instanceof LocalizedError && error.message === REGISTRATION_CLOSED_MESSAGE) {
            await signOutUseCase.execute().catch(() => undefined);
            setEntryErrorKey(REGISTRATION_CLOSED_KEY);
            return;
          }
          setUserRole('USER');
        } finally {
          setLoading(false);
        }
      };

      resolveProfile();
    });
  }, [authRepository, userRepository, loadUserProfile, signOutUseCase]);

  useEffect(() => {
    const handle = () => {
      if (!document.hidden && user) void authRepository.refreshEmailVerification().then(setIsEmailVerified);
    };
    document.addEventListener('visibilitychange', handle);
    return () => document.removeEventListener('visibilitychange', handle);
  }, [user, authRepository]);

  /**
   * A conta desativada pelo administrador (#121) sai na hora. O token de identidade aberto ainda valeria
   * até uma hora, e as regras já recusam tudo — sem isto a pessoa ficaria num app que só dá erro, sem
   * saber por quê. A frase é a mesma da tentativa de entrar com a conta desativada.
   */
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return undefined;
    return userRepository.subscribeDisabled(
      userId,
      (disabled) => {
        if (!disabled) return;
        void signOutUseCase.execute().catch(() => undefined);
        setEntryErrorKey(authErrorKey({ code: 'auth/user-disabled' }));
      },
      () => undefined,
    );
  }, [userId, userRepository, signOutUseCase]);

  const reloadUserProfile = useCallback(async () => {
    if (!user) return;
    await loadUserProfile(user.id);
  }, [user, loadUserProfile]);

  // authRepository.isEmailVerified() sozinho não basta: o Firebase Auth SDK só atualiza
  // emailVerified no usuário em memória depois de um reload() explícito — sem isso, ficaria
  // preso no valor com que a sessão começou, mesmo depois de clicar no link de verificação.
  const checkEmailVerification = useCallback(async () => {
    const verified = await authRepository.refreshEmailVerification();
    setIsEmailVerified(verified);
    return verified;
  }, [authRepository]);

  const effectivePhotoURL = useMemo(
    () => profilePhotoURL ?? user?.photoURL ?? null,
    [profilePhotoURL, user?.photoURL],
  );

  const effectiveName = useMemo(
    () => profileNickname ?? profileFullName ?? user?.displayName ?? user?.email ?? '',
    [profileNickname, profileFullName, user?.displayName, user?.email],
  );

  // As quatro ações abaixo setam `loading` de volta para true junto com `user`: elas
  // resolvem antes (e independente) do listener onAuthStateChanged, cujo resolveProfile
  // assíncrono é quem sabe esperar o provisionamento (waitForProvisioning) terminar.
  // Sem isso, ProtectedRoute veria loading=false (herdado de antes do login) + user
  // preenchido e liberaria TenantStoreProvider antes da Cloud Function onUserCreated
  // terminar — só no primeiro login (usuário novo), já que o loading global some
  // relativamente rápido em contas já provisionadas.
  // `null` é o fluxo de REDIRECT: a página está saindo do ar, e mexer no estado aqui só provocaria
  // um render que ninguém vê. Quem recebe esse usuário é o efeito de boot, na volta.
  const signInWithProvider = async (spec: AuthProviderSpec) => {
    const u = await signInWithProviderUseCase.execute(spec);
    if (!u) return;
    setLoading(true);
    setUser(u);
    setIsEmailVerified(authRepository.isEmailVerified());
  };

  const signInWithEmail = async (email: string, password: string) => {
    const u = await signInWithEmailUseCase.execute(email, password);
    setLoading(true);
    setUser(u);
    setIsEmailVerified(authRepository.isEmailVerified());
  };

  const signUpWithEmail = async (email: string, password: string, displayName: string) => {
    const u = await signUpWithEmailUseCase.execute(email, password, displayName);
    setLoading(true);
    setUser(u);
    setIsEmailVerified(false);
    await sendEmailVerificationUseCase.execute();
  };

  const sendSignInLink = useCallback(
    (email: string, continueUrl: string, locale?: string) => sendSignInLinkUseCase.execute(email, continueUrl, locale),
    [sendSignInLinkUseCase],
  );

  const isSignInLink = useCallback((url: string) => signInWithLinkUseCase.isSignInLink(url), [signInWithLinkUseCase]);

  const signInWithLink = async (email: string, url: string) => {
    const u = await signInWithLinkUseCase.execute(email, url);
    setIsEmailVerified(authRepository.isEmailVerified());
    // A MESMA conta que já estava aberta: o Firebase não avisa troca de usuário, porque não houve, e
    // esperar o provisionamento por `onAuthStateChanged` deixaria a tela presa para sempre.
    if (u.id === user?.id) return;
    setLoading(true);
    setUser(u);
    setIsEmailVerified(authRepository.isEmailVerified());
  };

  const signInWithToken = async (token: string) => {
    const u = await signInWithTokenUseCase.execute(token);
    if (u.id === user?.id) return;
    setLoading(true);
    setUser(u);
    setIsEmailVerified(authRepository.isEmailVerified());
  };

  const sendEmailVerification = async () => {
    await sendEmailVerificationUseCase.execute();
  };

  const sendPasswordResetEmail = async (email: string) => {
    await sendPasswordResetEmailUseCase.execute(email);
  };

  const signOut = async () => {
    await signOutUseCase.execute();
    setUser(null);
    setUserRole(null);
    setIsEmailVerified(false);
    setProfilePhotoURL(null);
    setProfileNickname(null);
  };

  return (
    <AuthContext.Provider value={{
      user, userRole, loading, isEmailVerified,
      entryErrorKey, clearEntryError,
      effectivePhotoURL, effectiveName, reloadUserProfile,
      signInWithProvider, signInWithEmail, signUpWithEmail,
      sendSignInLink, isSignInLink, signInWithLink, signInWithToken,
      sendEmailVerification, sendPasswordResetEmail, checkEmailVerification,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  );
};
