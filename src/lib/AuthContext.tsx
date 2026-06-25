import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { client, isAmplifyLive } from './amplifyClient';

interface InviteToken {
  token: string;
  circleSeniorName: string;
  seniorInitials: string;
  role: string;
  invitedBy: string;
  expiresInDays: number;
  expired: boolean;
}

interface SignUpResult {
  needsConfirm: boolean;
}

interface AuthState {
  isAuthenticated: boolean;
  authReady: boolean;
  userEmail: string | null;
  mode: 'live' | 'demo';
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  confirmSignUp: (email: string, password: string, code: string) => Promise<void>;
  resendConfirmCode: (email: string) => Promise<void>;
  signOut: () => void;
  pendingInvite: InviteToken | null;
  resolveInvite: (token: string) => void;
  clearInvite: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

// A token starting with "expired" simulates an expired/invalid invite.
function lookupInvite(token: string): InviteToken {
  const expired = token.startsWith('expired');
  return {
    token,
    circleSeniorName: 'Eleanor Alvarez',
    seniorInitials: 'EA',
    role: 'Family',
    invitedBy: 'Rosa Alvarez',
    expiresInDays: 6,
    expired,
  };
}

// After a live sign-in, link any pending invite (token === circleId) to the
// freshly-authenticated Cognito sub. Best-effort: never blocks sign-in.
async function redeemInviteIfAny(invite: InviteToken | null) {
  if (!invite) return;
  try {
    await client.mutations.acceptInvite({ circleId: invite.token });
  } catch (err) {
    console.warn('acceptInvite failed', err);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const live = isAmplifyLive();
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => !live && localStorage.getItem('kindred-auth') === 'true',
  );
  const [authReady, setAuthReady] = useState(!live);
  const [userEmail, setUserEmail] = useState<string | null>(() => localStorage.getItem('kindred-email'));
  const [pendingInvite, setPendingInvite] = useState<InviteToken | null>(null);

  useEffect(() => {
    if (!live) return;
    (async () => {
      try {
        const { getCurrentUser } = await import('aws-amplify/auth');
        const user = await getCurrentUser();
        setIsAuthenticated(true);
        setUserEmail(user.signInDetails?.loginId ?? null);
      } catch {
        setIsAuthenticated(false);
      } finally {
        setAuthReady(true);
      }
    })();
  }, [live]);

  function rememberDemo(email: string) {
    localStorage.setItem('kindred-auth', 'true');
    localStorage.setItem('kindred-email', email);
  }

  const value = useMemo<AuthState>(
    () => ({
      isAuthenticated,
      authReady,
      userEmail,
      mode: live ? 'live' : 'demo',

      signIn: async (email: string, password: string) => {
        setUserEmail(email);
        if (!live) {
          // Demo mode: any non-empty password signs you in.
          if (!password) throw new Error('Enter a password');
          rememberDemo(email);
          setIsAuthenticated(true);
          return;
        }
        const { signIn } = await import('aws-amplify/auth');
        const result = await signIn({ username: email, password });
        if (!result.isSignedIn) {
          // Unconfirmed account, MFA, etc. Surface a clear error; the most
          // common case (unconfirmed sign-up) is handled via the signUp path.
          throw new Error(`Additional step required: ${result.nextStep.signInStep}`);
        }
        await redeemInviteIfAny(pendingInvite);
        setIsAuthenticated(true);
      },

      signUp: async (email: string, password: string): Promise<SignUpResult> => {
        setUserEmail(email);
        if (!live) {
          // Demo mode: account creation is instant, no email verification.
          rememberDemo(email);
          setIsAuthenticated(true);
          return { needsConfirm: false };
        }
        const { signUp } = await import('aws-amplify/auth');
        const result = await signUp({
          username: email,
          password,
          options: { userAttributes: { email } },
        });
        return { needsConfirm: !result.isSignUpComplete };
      },

      confirmSignUp: async (email: string, password: string, code: string) => {
        if (!live) {
          rememberDemo(email);
          setIsAuthenticated(true);
          return;
        }
        const { confirmSignUp, signIn } = await import('aws-amplify/auth');
        await confirmSignUp({ username: email, confirmationCode: code });
        // Cognito confirms but does not sign in — do it now with the password
        // the user just set so they land straight in the app.
        const result = await signIn({ username: email, password });
        if (!result.isSignedIn) throw new Error('Could not sign in after confirmation');
        await redeemInviteIfAny(pendingInvite);
        setIsAuthenticated(true);
      },

      resendConfirmCode: async (email: string) => {
        if (!live) return;
        const { resendSignUpCode } = await import('aws-amplify/auth');
        await resendSignUpCode({ username: email });
      },

      signOut: () => {
        if (live) {
          import('aws-amplify/auth').then(({ signOut: amplifySignOut }) => amplifySignOut());
        }
        localStorage.removeItem('kindred-auth');
        localStorage.removeItem('kindred-email');
        setUserEmail(null);
        setIsAuthenticated(false);
      },

      resolveInvite: (token: string) => setPendingInvite(lookupInvite(token)),
      clearInvite: () => setPendingInvite(null),
      pendingInvite,
    }),
    [isAuthenticated, authReady, userEmail, pendingInvite, live],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
