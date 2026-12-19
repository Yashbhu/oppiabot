// Copyright 2026 The Oppia Authors. All Rights Reserved.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS-IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CoreEngine,
  ExecutionContext,
  ExecutionContextValidationError,
  OppiabotPlugin,
  PluginResolutionError,
  PluginResult,
  PluginRegistry,
  Trigger
} from '../../src/core';
import {
  GitHubApiClient,
  GitHubApiResponse,
  OppiabotGitHubClient
} from '../../src/core/oppiabot_github_client';
import { ConfigSchema, RepositoryContext } from '../../src/types';
import {
  createExecutionContext,
  createRepositoryConfiguration
} from './testHelpers';

/**
 * Records the requests that reach the fake GitHub API so tests can assert
 * whether a mutation was sent or intercepted.
 */
class FakeGitHubApiClient implements GitHubApiClient {
  /** Requests sent to the fake GitHub API, in order. */
  readonly requests: Array<{
    route: string;
    parameters: Record<string, unknown>;
  }> = [];

  async request<TData>(
      route: string,
      parameters: Record<string, unknown>
  ): Promise<GitHubApiResponse<TData>> {
    this.requests.push({route, parameters});
    return {status: 200, data: {} as TData};
  }
}

/**
 * Creates a GitHub client for an execution.
 *
 * @param {FakeGitHubApiClient} api - The fake GitHub API.
 * @param {boolean} [dryRun] - Whether the client records mutations.
 * @returns {OppiabotGitHubClient} The client under test.
 */
function createGitHubClient(
  api: FakeGitHubApiClient,
  dryRun = false
): OppiabotGitHubClient {
  return new OppiabotGitHubClient(
    api,
    new RepositoryContext('oppia', 'oppiabot', 'develop'),
    {dryRun}
  );
}

/**
 * Captures summaries and errors for the duration of one test.
 *
 * The engine reports execution results through the log rather than a return
 * value, so tests read that output.
 *
 * @returns {object} The captured `logs` array and a `restore` callback.
 */
function captureLogs(): {logs: string[]; restore: () => void} {
  const logs: string[] = [];
  const originalError = console.error;
  const original = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(' '));
  };
  console.error = console.log;
  return {
    logs: logs,
    restore: () => {
      console.log = original;
      console.error = originalError;
    },
  };
}

/**
 * Creates a stub plugin that resolves to a configurable result.
 *
 * @param {string} name - The plugin name.
 * @param {Trigger[]} triggers - The supported triggers.
 * @param {(context: ExecutionContext) => Promise<PluginResult>} execute - The
 *   execution handler.
 * @returns {OppiabotPlugin} A stub plugin.
 */
function createStubPlugin(
  name: string,
  triggers: Trigger[],
  execute: (context: ExecutionContext) => Promise<PluginResult>
): OppiabotPlugin {
  return {
    name: name,
    canHandle: ({trigger}) => triggers.some((candidate) => (
      candidate.event === trigger.event &&
      (candidate.action === undefined || candidate.action === trigger.action)
    )),
    configSchema: new ConfigSchema({}, []),
    execute: execute,
  };
}

/**
 * Returns a successful plugin result with the given message.
 *
 * @param {string} message - The result message.
 * @returns {PluginResult} A successful result.
 */
function successfulResult(message: string): PluginResult {
  return { actions: [], message: message, success: true };
}


function createPredicatePlugin(
  name: string,
  canHandle: OppiabotPlugin['canHandle'],
  execute: () => Promise<PluginResult>
): OppiabotPlugin {
  return {name, canHandle, configSchema: new ConfigSchema({}, []), execute};
}

describe('CoreEngine', () => {
  it('executes all applicable plugins and reports their results', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'plugin-a',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('plugin-a');
          return successfulResult('a');
        }
      ));
      registry.register(createStubPlugin(
        'plugin-b',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('plugin-b');
          return successfulResult('b');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'plugin-a': { enabled: true },
            'plugin-b': { enabled: true }
          })
        })
      );

      assert.deepStrictEqual(executed, ['plugin-a', 'plugin-b']);
      assert.ok(
        logs.some((line) => line.includes('2 plugin(s): 2 succeeded, 0 failed'))
      );
    } finally {
      restore();
    }
  });

  it('reports that no plugin ran when none is applicable', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'stale-sweeper',
        [{event: 'schedule', action: 'stale-sweep'}],
        async () => {
          executed.push('stale-sweeper');
          return successfulResult('stale');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'stale-sweeper': { enabled: true }
          })
        })
      );

      assert.deepStrictEqual(executed, []);
      assert.ok(
        logs.some((line) => line.includes('0 plugin(s): 0 succeeded, 0 failed'))
      );
    } finally {
      restore();
    }
  });

  it('continues after a plugin fails', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'failing-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('failing-plugin');
          throw new Error('boom');
        }
      ));
      registry.register(createStubPlugin(
        'healthy-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('healthy-plugin');
          return successfulResult('ok');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'failing-plugin': { enabled: true },
            'healthy-plugin': { enabled: true }
          })
        })
      );

      assert.deepStrictEqual(executed, ['failing-plugin', 'healthy-plugin']);
      assert.ok(
        logs.some((line) => line.includes('2 plugin(s): 1 succeeded, 1 failed'))
      );
      assert.ok(
        logs.some(
          (line) => line.includes('failing-plugin') && line.includes('boom')
        )
      );
    } finally {
      restore();
    }
  });

  it('preserves the stack trace of a failed plugin execution', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'stack-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          throw new Error('boom');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'stack-plugin': { enabled: true }
          })
        })
      );

      const failure = logs.find((line) => line.includes('stack-plugin'));
      assert.ok(failure !== undefined);
      assert.match(failure, /Error: boom/);
      assert.match(failure, /at .*engine\.test/);
    } finally {
      restore();
    }
  });

  it('isolates a plugin that throws a non-Error value', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'string-thrower',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          throw 'boom';
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'string-thrower': { enabled: true }
          })
        })
      );

      const failure = logs.find((line) => line.includes('string-thrower'));
      assert.ok(failure !== undefined);
      assert.match(failure, /boom/);
    } finally {
      restore();
    }
  });

  it('isolates a plugin that throws synchronously', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      const syncThrower = (() => {
        throw new Error('sync boom');
      }) as () => Promise<PluginResult>;
      registry.register(createStubPlugin(
        'sync-thrower',
        [{event: 'pull_request', action: 'opened'}],
        syncThrower
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'sync-thrower': { enabled: true }
          })
        })
      );

      const failure = logs.find((line) => line.includes('sync-thrower'));
      assert.ok(failure !== undefined);
      assert.match(failure, /sync boom/);
    } finally {
      restore();
    }
  });

  it('keeps running after several plugins fail', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'fail-one',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('fail-one');
          throw new Error('one');
        }
      ));
      registry.register(createStubPlugin(
        'fail-two',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('fail-two');
          throw new Error('two');
        }
      ));
      registry.register(createStubPlugin(
        'healthy-three',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          executed.push('healthy-three');
          return { actions: [], message: 'ok', success: true };
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'fail-one': { enabled: true },
            'fail-two': { enabled: true },
            'healthy-three': { enabled: true }
          })
        })
      );

      assert.deepStrictEqual(
        executed,
        ['fail-one', 'fail-two', 'healthy-three']
      );
      assert.ok(
        logs.some((line) => line.includes('3 plugin(s): 1 succeeded, 2 failed'))
      );
    } finally {
      restore();
    }
  });

  it('treats invalid plugin results as failures', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'invalid-result-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async () => undefined as unknown as PluginResult
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'invalid-result-plugin': { enabled: true }
          })
        })
      );

      assert.ok(
        logs.some((line) => line.includes('not a PluginResult'))
      );
    } finally {
      restore();
    }
  });

  it('rejects when an enabled plugin has invalid configuration', async () => {
    const executed: string[] = [];
    const registry = new PluginRegistry();
    registry.register({
      name: 'needs-settings',
      canHandle: ({trigger}) =>
        trigger.event === 'pull_request' && trigger.action === 'opened',
      configSchema: new ConfigSchema(
        { stale_days: { type: 'number' } },
        ['stale_days']
      ),
      execute: async () => {
        executed.push('needs-settings');
        return successfulResult('ok');
      }
    });

    const engine = new CoreEngine(registry);
    await assert.rejects(
      engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'needs-settings': { enabled: true }
          })
        })
      ),
      (err) => err instanceof PluginResolutionError
    );
    assert.deepStrictEqual(executed, []);
  });

  it('names plugins that report their own failures', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'self-reporting',
        [{event: 'pull_request', action: 'opened'}],
        async () => ({
          actions: [],
          message: 'could not find the upstream file',
          success: false
        })
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'self-reporting': { enabled: true }
          })
        })
      );

      assert.ok(
        logs.some(
          (line) =>
            line.includes("Plugin 'self-reporting' failed") &&
            line.includes('could not find the upstream file')
        )
      );
    } finally {
      restore();
    }
  });

  it('describes a plugin that throws a non-Error object', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'object-thrower',
        [{event: 'pull_request', action: 'opened'}],
        async () => {
          throw { reason: 'custom failure', code: 42 };
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'object-thrower': { enabled: true }
          })
        })
      );

      const failure = logs.find((line) => line.includes('object-thrower'));
      assert.ok(failure !== undefined);
      assert.match(failure, /"reason":"custom failure"/);
      assert.match(failure, /"code":42/);
    } finally {
      restore();
    }
  });

  it('continues when a thrown value cannot be formatted', async () => {
    const {logs, restore} = captureLogs();
    try {
      const thrown = Object.create(null);
      thrown.self = thrown;
      const registry = new PluginRegistry();
      registry.register(
        createPredicatePlugin('broken', () => true, async () => {
          throw thrown;
        }));
      registry.register(createPredicatePlugin('healthy', () => true, async () =>
        successfulResult('healthy')
      ));

      await new CoreEngine(registry).execute(
        createExecutionContext({event: 'push'}, {
          configuration: createRepositoryConfiguration({
            broken: {}, healthy: {}
          })
        })
      );

      assert.ok(
        logs.some((line) => line.includes('An unprintable value was thrown.'))
      );
      assert.ok(logs.some((line) =>
        line.includes('2 plugin(s): 1 succeeded, 1 failed.')
      ));
    } finally {
      restore();
    }
  });

  it('checks each plugin once and counts predicate failures', async () => {
    const {logs, restore} = captureLogs();
    const calls: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createPredicatePlugin('broken', () => {
        calls.push('check broken');
        throw new Error('predicate failed');
      }, async () => {
        calls.push('run broken');
        return successfulResult('broken');
      }));
      registry.register(
        createPredicatePlugin('healthy', ({trigger, payload}) => {
          calls.push('check healthy');
          return trigger.event === 'push' && payload.forced === true;
        }, async () => {
          calls.push('run healthy');
          return successfulResult('healthy');
        }));

      await new CoreEngine(registry).execute(
        createExecutionContext({event: 'push'}, {
          payload: {forced: true},
          configuration: createRepositoryConfiguration({
            broken: {},
            healthy: {},
          }),
        })
      );

      assert.deepStrictEqual(calls, [
        'check broken', 'check healthy', 'run healthy',
      ]);
      assert.ok(logs.some((line) =>
        line.includes("'broken' failed: canHandle() threw") &&
        line.includes('predicate failed')
      ));
      assert.ok(logs.some((line) =>
        line.includes('Results for 2 plugin(s): 1 succeeded, 1 failed.')
      ));
    } finally {
      restore();
    }
  });

  it('rejects an invalid execution context', async () => {
    const registry = new PluginRegistry();
    const engine = new CoreEngine(registry);

    const invalidContext = createExecutionContext(
      {event: 'pull_request', action: 'opened'}
    );
    (invalidContext as unknown as { trigger: unknown }).trigger = undefined;

    await assert.rejects(
      engine.execute(invalidContext),
      (err) => err instanceof ExecutionContextValidationError
    );
  });

  it('rejects a context whose trigger has a null event', async () => {
    const registry = new PluginRegistry();
    const engine = new CoreEngine(registry);

    const context = createExecutionContext(
      {event: null as unknown as string}
    );

    await assert.rejects(
      engine.execute(context),
      (err) => err instanceof ExecutionContextValidationError
    );
  });

  it('gives a dry-run plugin a client that records mutations', async () => {
    const {restore} = captureLogs();
    const api = new FakeGitHubApiClient();
    let clientWasDryRun = false;
    let recordedMutations = 0;
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'dry-run-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async (context) => {
          const client = context.githubClient;
          assert.ok(client !== undefined);
          clientWasDryRun = client.isDryRun();
          await client.createComment(42, 'A comment');
          recordedMutations = client.getRecordedMutations().length;
          return successfulResult('recorded');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'dry-run-plugin': {enabled: true, dry_run: true}
          }),
          githubClient: createGitHubClient(api)
        })
      );

      assert.strictEqual(clientWasDryRun, true);
      assert.strictEqual(recordedMutations, 1);
      assert.deepStrictEqual(api.requests, []);
    } finally {
      restore();
    }
  });

  it('gives a live plugin a client that performs mutations', async () => {
    const {restore} = captureLogs();
    const api = new FakeGitHubApiClient();
    let clientWasDryRun = true;
    let recordedMutations = 1;
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'live-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async (context) => {
          const client = context.githubClient;
          assert.ok(client !== undefined);
          clientWasDryRun = client.isDryRun();
          await client.createComment(42, 'A comment');
          recordedMutations = client.getRecordedMutations().length;
          return successfulResult('commented');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'live-plugin': {enabled: true, dry_run: false}
          }),
          githubClient: createGitHubClient(api)
        })
      );

      assert.strictEqual(clientWasDryRun, false);
      assert.strictEqual(recordedMutations, 0);
      assert.strictEqual(api.requests.length, 1);
    } finally {
      restore();
    }
  });

  it('applies Dry-Run per plugin within one execution', async () => {
    const {restore} = captureLogs();
    const api = new FakeGitHubApiClient();
    const observedModes: boolean[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'dry-run-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async (context) => {
          const client = context.githubClient;
          assert.ok(client !== undefined);
          observedModes.push(client.isDryRun());
          await client.createComment(42, 'A comment');
          return successfulResult('recorded');
        }
      ));
      registry.register(createStubPlugin(
        'live-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async (context) => {
          const client = context.githubClient;
          assert.ok(client !== undefined);
          observedModes.push(client.isDryRun());
          await client.createComment(42, 'A comment');
          return successfulResult('commented');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'dry-run-plugin': {enabled: true, dry_run: true},
            'live-plugin': {enabled: true, dry_run: false}
          }),
          githubClient: createGitHubClient(api)
        })
      );

      assert.deepStrictEqual(observedModes, [true, false]);
      assert.strictEqual(api.requests.length, 1);
    } finally {
      restore();
    }
  });

  it('keeps every plugin in Dry-Run when the execution client is', async () => {
    const {restore} = captureLogs();
    const api = new FakeGitHubApiClient();
    let clientWasDryRun = false;
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'configured-live-plugin',
        [{event: 'pull_request', action: 'opened'}],
        async (context) => {
          const client = context.githubClient;
          assert.ok(client !== undefined);
          clientWasDryRun = client.isDryRun();
          await client.addLabels(42, ['bug']);
          return successfulResult('recorded');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'}, {
          configuration: createRepositoryConfiguration({
            'configured-live-plugin': {enabled: true, dry_run: false}
          }),
          githubClient: createGitHubClient(api, true)
        })
      );

      assert.strictEqual(clientWasDryRun, true);
      assert.deepStrictEqual(api.requests, []);
    } finally {
      restore();
    }
  });
});
