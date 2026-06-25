import { defineAuth } from '@aws-amplify/backend';

/**
 * Standard Cognito passwordless sign-in: email + one-time code, using Cognito's
 * *managed* EMAIL_OTP challenge (USER_AUTH flow) rather than custom Lambda
 * triggers. Cognito generates and emails the code itself, so there are no
 * define/create/verify-auth-challenge functions and no SES wiring for the OTP.
 * Matches the Entry screen design (email entry -> code entry -> verify) 1:1.
 */
export const auth = defineAuth({
  loginWith: {
    email: {
      otpLogin: true,
    },
  },
  passwordlessOptions: {
    preferredChallenge: 'EMAIL_OTP',
  },
});
