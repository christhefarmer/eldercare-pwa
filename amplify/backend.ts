import { defineBackend } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { circleResolver } from './functions/circle-resolver/resource';
import { sweepAlerts } from './functions/sweep-alerts/resource';

const backend = defineBackend({
  auth,
  data,
  circleResolver,
  sweepAlerts,
});

// --- Table access + the literal table/index names every Lambda needs ---
// Index names are hardcoded here because they were pinned explicitly with
// `.name(...)` in amplify/data/resource.ts — no need to introspect CDK
// constructs to discover an auto-generated name.
const tables = backend.data.resources.tables;
// .resources.lambda is typed as the IFunction interface; addEnvironment is
// only on the concrete construct, which is what Amplify actually creates.
const circleResolverFn = backend.circleResolver.resources.lambda as LambdaFunction;
const sweepAlertsFn = backend.sweepAlerts.resources.lambda as LambdaFunction;

tables.Membership.grantReadWriteData(circleResolverFn);
tables.Medication.grantReadData(circleResolverFn);
tables.DoseEvent.grantReadWriteData(circleResolverFn);
tables.Alert.grantReadWriteData(circleResolverFn);
tables.DailySummary.grantReadWriteData(circleResolverFn);
tables.CareCircle.grantReadWriteData(circleResolverFn);

tables.CareCircle.grantReadData(sweepAlertsFn);
tables.DoseEvent.grantReadWriteData(sweepAlertsFn);
tables.Alert.grantReadWriteData(sweepAlertsFn);

const sharedEnv = {
  MEMBERSHIP_TABLE_NAME: tables.Membership.tableName,
  MEDICATION_TABLE_NAME: tables.Medication.tableName,
  MEDICATION_CIRCLE_INDEX_NAME: 'byCircle',
  DOSE_EVENT_TABLE_NAME: tables.DoseEvent.tableName,
  DOSE_EVENT_CIRCLE_INDEX_NAME: 'byCircleAndDate',
  ALERT_TABLE_NAME: tables.Alert.tableName,
  ALERT_CIRCLE_INDEX_NAME: 'byCircle',
  DAILY_SUMMARY_TABLE_NAME: tables.DailySummary.tableName,
  CARE_CIRCLE_TABLE_NAME: tables.CareCircle.tableName,
  // SES sender for invite emails sent by the resolver. Cognito now sends the
  // sign-in OTP itself (managed EMAIL_OTP), so this is only the invite sender.
  // Set a real verified SES address once the domain/identity is set up;
  // see amplify/README.md for the exact step.
  OTP_SENDER_EMAIL: process.env.SENDER_EMAIL ?? 'no-reply@example.com',
  // Base URL used in invite email links. Set the APP_URL env var on the
  // Amplify branch (Hosting console -> Environment variables) to the deployed
  // domain; falls back to the local dev server.
  APP_URL: process.env.APP_URL ?? 'http://localhost:5173',
  // Claude on Bedrock for the AI daily summary. Cross-region inference
  // profile by default; change region/profile to match your account.
  SUMMARY_MODEL_ID: 'us.anthropic.claude-haiku-4-5',
};

for (const [key, value] of Object.entries(sharedEnv)) {
  circleResolverFn.addEnvironment(key, value);
}
sweepAlertsFn.addEnvironment('CARE_CIRCLE_TABLE_NAME', sharedEnv.CARE_CIRCLE_TABLE_NAME);
sweepAlertsFn.addEnvironment('DOSE_EVENT_TABLE_NAME', sharedEnv.DOSE_EVENT_TABLE_NAME);
sweepAlertsFn.addEnvironment('DOSE_EVENT_CIRCLE_INDEX_NAME', sharedEnv.DOSE_EVENT_CIRCLE_INDEX_NAME);
sweepAlertsFn.addEnvironment('ALERT_TABLE_NAME', sharedEnv.ALERT_TABLE_NAME);

// SES send permission for the invite emails (resolver only — Cognito sends
// the sign-in OTP itself via its managed EMAIL_OTP challenge).
const sesPolicy = new PolicyStatement({
  actions: ['ses:SendEmail'],
  resources: ['*'],
});
circleResolverFn.addToRolePolicy(sesPolicy);

// Bedrock InvokeModel for the AI daily summary (Claude Haiku). Scoped to
// Anthropic foundation models + inference profiles across regions.
circleResolverFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel'],
    resources: [
      'arn:aws:bedrock:*::foundation-model/anthropic.*',
      'arn:aws:bedrock:*:*:inference-profile/*anthropic.*',
    ],
  }),
);

// --- Scheduled missed-dose sweep, every 15 min ---
const sweepStack = backend.sweepAlerts.resources.lambda.stack;
new events.Rule(sweepStack, 'SweepAlertsSchedule', {
  schedule: events.Schedule.rate(Duration.minutes(15)),
  targets: [new targets.LambdaFunction(sweepAlertsFn)],
});
