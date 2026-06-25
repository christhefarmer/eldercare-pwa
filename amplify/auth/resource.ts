import { defineAuth } from '@aws-amplify/backend';

/**
 * Standard Cognito email + password auth. Sign-up sends a 6-digit
 * verification code to the email; sign-in is email + password. Account
 * recovery is via email. This is the conventional, battle-tested flow —
 * the Entry screen drives signUp -> confirmSignUp -> signIn against it.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
});
