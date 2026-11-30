import { expect, test, _electron as electron } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CheckResult } from '../../shared/contracts.js';
import { diagnosticText, readDiagnostics } from './diagnostic-files.js';

const statuses = [301, 302, 303, 307, 308];

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

test('the worker reports model redirects and cancels their bodies without following them', async ({}, info) => {
  const root = info.outputPath('app');
  const sourceMarker = 'SYNTHETIC_MODEL_REDIRECT_SOURCE';
  const destinationMarker = 'SYNTHETIC_MODEL_REDIRECT_DESTINATION';
  const bodyMarker = 'SYNTHETIC_MODEL_REDIRECT_BODY';
  const modelMarker = 'SYNTHETIC_MODEL_REDIRECT_MODEL';
  const markers = [sourceMarker, destinationMarker, bodyMarker, modelMarker];
  const requests: { status: number; method?: string; receivedBody: boolean }[] = [];
  const closedBodies: number[] = [];
  let destinationRequests = 0;
  const destination = createServer((_request, response) => {
    destinationRequests++;
    response.writeHead(500).end();
  });
  const destinationPort = await listen(destination);
  const source = createServer(async (request, response) => {
    const match = request.url?.match(new RegExp(`^/${sourceMarker}/(\\d+)/chat/completions$`));
    const status = Number(match?.[1]);
    if (!statuses.includes(status)) {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ status, method: request.method, receivedBody: body.includes(modelMarker) });
    response.once('close', () => {
      if (!response.writableEnded) closedBodies.push(status);
    });
    response.writeHead(status, {
      'content-type': 'text/plain',
      location: `http://127.0.0.1:${destinationPort}/${destinationMarker}`,
    });
    // Leave the body unfinished so closure proves that the worker released it.
    response.write(bodyMarker);
  });
  try {
    const port = await listen(source);
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForFunction(() => typeof window.fw?.request === 'function');
      for (const status of statuses) {
        const result = await page.evaluate(
          (draft) => window.fw.request<CheckResult>('profiles.check', { draft }),
          {
            name: 'Redirect fixture',
            baseUrl: `http://127.0.0.1:${port}/${sourceMarker}/${status}`,
            model: modelMarker,
            providerId: 'ollama',
            protocol: 'chat',
          },
        );
        expect(result).toMatchObject({
          connection: false,
          tools: false,
          kind: 'protocol',
          issueFeedback: { id: 'providerRedirectRefused' },
        });
        for (const marker of markers) expect(JSON.stringify(result)).not.toContain(marker);
      }
      expect(requests).toEqual(
        statuses.map((status) => ({ status, method: 'POST', receivedBody: true })),
      );
      expect(destinationRequests).toBe(0);
      await expect.poll(() => closedBodies.toSorted()).toEqual(statuses);

      await expect
        .poll(
          async () =>
            (await readDiagnostics(root, 'backend')).filter(
              ({ event, fields }) => event === 'model.finished' && fields.lane === 'probe',
            ).length,
        )
        .toBe(statuses.length);
      const trace = (await readDiagnostics(root, 'backend')).filter(
        ({ fields }) => fields.lane === 'probe',
      );
      for (const status of statuses) {
        const terminal = trace.find(
          ({ event, fields }) => event === 'model.finished' && fields.httpStatus === status,
        );
        expect(terminal?.fields).toMatchObject({
          outcome: 'failed',
          reason: 'http_error',
          failureStage: 'http',
          connectionFailure: 'redirect',
        });
        expect(
          trace.find(
            ({ event, fields }) => event === 'model.http' && fields.spanId === terminal?.fields.spanId,
          )?.fields.httpStatus,
        ).toBe(status);
      }
      expect(trace.filter(({ event }) => event === 'model.connection_retry')).toHaveLength(0);
      for (const stream of ['frontend', 'backend'] as const) {
        const log = await diagnosticText(root, stream);
        for (const marker of markers) expect(log).not.toContain(marker);
      }
    } finally {
      await app.close();
    }
  } finally {
    await Promise.all(
      [source, destination].map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
          }),
      ),
    );
  }
});
