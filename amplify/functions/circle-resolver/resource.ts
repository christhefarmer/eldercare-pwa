import { defineFunction } from '@aws-amplify/backend';

export const circleResolver = defineFunction({
  name: 'circle-resolver',
  entry: './handler.ts',
  timeoutSeconds: 15,
  // This function is a schema handler (data stack -> function) AND is granted
  // access to the model tables in backend.ts (function -> data stack), which
  // otherwise creates a circular dependency between the nested stacks. Placing
  // it in the data resource group keeps both edges inside one stack.
  resourceGroupName: 'data',
});
