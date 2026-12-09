import {
  EdgeExecutionContext,
  EdgeGatewayEnv,
  handleEdgeRequest,
} from '../../cloud/workers/apiGateway';

export interface PagesFunctionContext {
  request: Request;
  env: EdgeGatewayEnv;
  waitUntil(promise: Promise<unknown>): void;
}

export const onRequest = (context: PagesFunctionContext): Promise<Response> => {
  const execCtx: EdgeExecutionContext = {
    waitUntil: (p) => context.waitUntil(p),
  };
  return handleEdgeRequest(context.request, context.env, execCtx);
};
