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
  PluginResolutionError,
  PluginResult,
  PluginRegistry
} from '../../src/core';
import { ConfigSchema, RepositoryContext } from '../../src/types';
import {
  createExecutionContext,
  createRepositoryConfiguration
} from './testHelpers';
import {
  captureLogs,
  createGitHubClient,
  createStubPlugin,
  FakeGitHubApiClient,
  successfulResult
} from './engineTestHelpers';

describe('CoreEngine', () => {
  it('executes all applicable plugins and reports their results', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'plugin-a',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('plugin-a');
          return successfulResult('a');
        }
      ));
      registry.register(createStubPlugin(
        'plugin-b',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('plugin-b');
          return successfulResult('b');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'schedule', action: 'stale-sweep' }],
        async () => {
          executed.push('stale-sweeper');
          return successfulResult('stale');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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

  it('isolates plugin failures and continues executing other plugins', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'failing-plugin',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('failing-plugin');
          throw new Error('boom');
        }
      ));
      registry.register(createStubPlugin(
        'healthy-plugin',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('healthy-plugin');
          return successfulResult('ok');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          throw new Error('boom');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          throw 'boom';
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
        syncThrower
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('fail-one');
          throw new Error('one');
        }
      ));
      registry.register(createStubPlugin(
        'fail-two',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('fail-two');
          throw new Error('two');
        }
      ));
      registry.register(createStubPlugin(
        'healthy-three',
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          executed.push('healthy-three');
          return { actions: [], message: 'ok', success: true };
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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

  it('treats a value that is not a PluginResult as a failed result', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'invalid-result-plugin',
        [{ event: 'pull_request', action: 'opened' }],
        async () => undefined as unknown as PluginResult
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
      canHandle: (context) => (
        context.trigger.event === 'pull_request' &&
        context.trigger.action === 'opened'
      ),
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
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
          configuration: createRepositoryConfiguration({
            'needs-settings': { enabled: true }
          })
        })
      ),
      (err) => err instanceof PluginResolutionError
    );
    assert.deepStrictEqual(executed, []);
  });

  it('names the plugin when reporting a failure it reported itself', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'self-reporting',
        [{ event: 'pull_request', action: 'opened' }],
        async () => ({
          actions: [],
          message: 'could not find the upstream file',
          success: false
        })
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
        async () => {
          throw { reason: 'custom failure', code: 42 };
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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

  it('rejects an invalid execution context', async () => {
    const registry = new PluginRegistry();
    const engine = new CoreEngine(registry);

    const invalidContext = createExecutionContext(
      { event: 'pull_request', action: 'opened' }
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
      { event: null as unknown as string }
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
        [{ event: 'pull_request', action: 'opened' }],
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
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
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
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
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
        [{ event: 'pull_request', action: 'opened' }],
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
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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
        [{ event: 'pull_request', action: 'opened' }],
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
        createExecutionContext({ event: 'pull_request', action: 'opened' }, {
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

describe('CoreEngine applicability', () => {
  /**
   * Builds a plugin with an explicit applicability predicate.
   *
   * @param {string} name - The plugin name.
   * @param {(context: ExecutionContext) => boolean} canHandle - Predicate.
   * @param {string[]} executed - Array collecting executed plugin names.
   * @returns {OppiabotPlugin} The plugin.
   */
  function predicatePlugin(
    name: string,
    canHandle: (context: ExecutionContext) => boolean,
    executed: string[]
  ) {
    return {
      name: name,
      configSchema: new ConfigSchema({}, []),
      canHandle: canHandle,
      execute: async () => {
        executed.push(name);
        return successfulResult('ok');
      }
    };
  }

  it('selects on an exact event and action', async () => {
    const {restore} = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin(
        'opened-only',
        (context) => (
          context.trigger.event === 'pull_request' &&
          context.trigger.action === 'opened'
        ),
        executed
      ));
      const engine = new CoreEngine(registry);
      const configuration = createRepositoryConfiguration({
        'opened-only': { enabled: true }
      });

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        { configuration: configuration }
      ));
      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'closed' },
        { configuration: configuration }
      ));

      assert.deepStrictEqual(executed, ['opened-only']);
    } finally {
      restore();
    }
  });

  it('selects an event-wide predicate for every action', async () => {
    const {restore} = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin(
        'all-prs',
        (context) => context.trigger.event === 'pull_request',
        executed
      ));
      const engine = new CoreEngine(registry);
      const configuration = createRepositoryConfiguration({
        'all-prs': { enabled: true }
      });

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        { configuration: configuration }
      ));
      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'synchronize' },
        { configuration: configuration }
      ));
      await engine.execute(createExecutionContext(
        { event: 'issues', action: 'opened' },
        { configuration: configuration }
      ));

      assert.deepStrictEqual(executed, ['all-prs', 'all-prs']);
    } finally {
      restore();
    }
  });

  it('selects several contexts through one predicate', async () => {
    const {restore} = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin(
        'multi-context',
        (context) => (
          (
            context.trigger.event === 'pull_request' &&
            context.trigger.action === 'opened'
          ) || (
            context.trigger.event === 'issues' &&
            context.trigger.action === 'assigned'
          )
        ),
        executed
      ));
      const engine = new CoreEngine(registry);
      const configuration = createRepositoryConfiguration({
        'multi-context': { enabled: true }
      });

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        { configuration: configuration }
      ));
      await engine.execute(createExecutionContext(
        { event: 'issues', action: 'assigned' },
        { configuration: configuration }
      ));
      await engine.execute(createExecutionContext(
        { event: 'issues', action: 'closed' },
        { configuration: configuration }
      ));

      assert.deepStrictEqual(executed, ['multi-context', 'multi-context']);
    } finally {
      restore();
    }
  });

  it('uses supplied payload data in the applicability predicate', async () => {
    const {restore} = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin(
        'urgent-only',
        (context) => context.payload.kind === 'urgent',
        executed
      ));
      const engine = new CoreEngine(registry);
      const configuration = createRepositoryConfiguration({
        'urgent-only': { enabled: true }
      });

      await engine.execute(createExecutionContext(
        { event: 'issues', action: 'opened' },
        {
          payload: { kind: 'urgent' },
          configuration: configuration
        }
      ));
      await engine.execute(createExecutionContext(
        { event: 'issues', action: 'opened' },
        {
          payload: { kind: 'routine' },
          configuration: configuration
        }
      ));

      assert.deepStrictEqual(executed, ['urgent-only']);
    } finally {
      restore();
    }
  });

  it('selects a scheduled plugin only for its workflow identifier',
    async () => {
      const {restore} = captureLogs();
      const executed: string[] = [];
      try {
        const registry = new PluginRegistry();
        registry.register(predicatePlugin(
          'stale-sweeper',
          (context) => (
            context.trigger.event === 'schedule' &&
            context.trigger.action === 'stale-sweep'
          ),
          executed
        ));
        const engine = new CoreEngine(registry);
        const configuration = createRepositoryConfiguration({
          'stale-sweeper': { enabled: true }
        });

        await engine.execute(createExecutionContext(
          { event: 'schedule', action: 'stale-sweep' },
          { configuration: configuration }
        ));
        await engine.execute(createExecutionContext(
          { event: 'schedule', action: 'reviewer-lag' },
          { configuration: configuration }
        ));

        assert.deepStrictEqual(executed, ['stale-sweeper']);
      } finally {
        restore();
      }
    });

  it('never calls canHandle for disabled or unconfigured plugins',
    async () => {
      const {restore} = captureLogs();
      let calls = 0;
      try {
        const registry = new PluginRegistry();
        for (const name of ['disabled', 'unconfigured']) {
          registry.register(predicatePlugin(
            name,
            () => {
              calls++;
              return true;
            },
            []
          ));
        }
        const engine = new CoreEngine(registry);

        await engine.execute(createExecutionContext(
          { event: 'pull_request', action: 'opened' },
          {
            configuration: createRepositoryConfiguration({
              'disabled': { enabled: false }
            })
          }
        ));
        await engine.execute(new ExecutionContext(
          { event: 'pull_request', action: 'opened' },
          {},
          new RepositoryContext('oppia', 'oppiabot', 'develop')
        ));

        assert.strictEqual(calls, 0);
      } finally {
        restore();
      }
    });

  it('validates enabled settings before calling any predicate', async () => {
    let calls = 0;
    const registry = new PluginRegistry();
    registry.register({
      name: 'needs-settings',
      configSchema: new ConfigSchema(
        { stale_days: { type: 'number' } },
        ['stale_days']
      ),
      canHandle: () => {
        calls++;
        return true;
      },
      execute: async () => successfulResult('ok')
    });
    const engine = new CoreEngine(registry);

    await assert.rejects(
      engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'needs-settings': { enabled: true }
          })
        }
      )),
      (err) => err instanceof PluginResolutionError
    );
    assert.strictEqual(calls, 0);
  });

  it('calls canHandle exactly once for each enabled plugin', async () => {
    const {restore} = captureLogs();
    const calls: Record<string, number> = {};
    try {
      const registry = new PluginRegistry();
      for (const name of ['first', 'second']) {
        registry.register(predicatePlugin(
          name,
          () => {
            calls[name] = (calls[name] ?? 0) + 1;
            return true;
          },
          []
        ));
      }
      const engine = new CoreEngine(registry);

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'first': { enabled: true },
            'second': { enabled: true }
          })
        }
      ));

      assert.deepStrictEqual(calls, { first: 1, second: 1 });
    } finally {
      restore();
    }
  });

  it('does not execute a plugin whose predicate returns false', async () => {
    const { logs, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin('skipped', () => false, []));
      const engine = new CoreEngine(registry);

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'skipped': { enabled: true }
          })
        }
      ));

      assert.ok(logs.some(
        (line) => line.includes('0 plugin(s): 0 succeeded, 0 failed')
      ));
    } finally {
      restore();
    }
  });

  it('isolates applicability failures and aggregates them separately',
    async () => {
      const { logs, restore } = captureLogs();
      const executed: string[] = [];
      try {
        const registry = new PluginRegistry();
        registry.register(predicatePlugin(
          'broken-predicate',
          () => {
            throw new Error('predicate boom');
          },
          executed
        ));
        registry.register(predicatePlugin('skipped', () => false, executed));
        registry.register(predicatePlugin(
          'healthy-run',
          () => true,
          executed
        ));
        registry.register({
          name: 'failing-run',
          configSchema: new ConfigSchema({}, []),
          canHandle: () => true,
          execute: async () => {
            executed.push('failing-run');
            throw new Error('execute boom');
          }
        });
        const engine = new CoreEngine(registry);

        await engine.execute(createExecutionContext(
          { event: 'pull_request', action: 'opened' },
          {
            configuration: createRepositoryConfiguration({
              'broken-predicate': { enabled: true },
              'skipped': { enabled: true },
              'healthy-run': { enabled: true },
              'failing-run': { enabled: true }
            })
          }
        ));

        assert.deepStrictEqual(executed, ['healthy-run', 'failing-run']);
        assert.ok(logs.some(
          (line) => line.includes('2 plugin(s): 1 succeeded, 1 failed')
        ));
        assert.ok(logs.some(
          (line) => (
            line.includes('1 applicability check(s) failed') &&
            line.includes('those plugins were not executed')
          )
        ));
        assert.ok(logs.some(
          (line) => (
            line.includes('Applicability check failed') &&
            line.includes('broken-predicate') &&
            line.includes('predicate boom')
          )
        ));
        assert.ok(logs.some(
          (line) => (
            line.includes("Plugin 'failing-run' failed") &&
            line.includes('execute boom')
          )
        ));
        assert.ok(!logs.some(
          (line) => line.includes("Plugin 'broken-predicate' failed:")
        ));
      } finally {
        restore();
      }
    });

  it('keeps registration order when some plugins are skipped', async () => {
    const {restore} = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(predicatePlugin('a', () => false, executed));
      registry.register(predicatePlugin('b', () => true, executed));
      registry.register(predicatePlugin('c', () => false, executed));
      registry.register(predicatePlugin('d', () => true, executed));
      const engine = new CoreEngine(registry);

      await engine.execute(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'a': { enabled: true },
            'b': { enabled: true },
            'c': { enabled: true },
            'd': { enabled: true }
          })
        }
      ));

      assert.deepStrictEqual(executed, ['b', 'd']);
    } finally {
      restore();
    }
  });

  it('passes the original GitHub client to canHandle without API calls',
    async () => {
      const {restore} = captureLogs();
      const api = new FakeGitHubApiClient();
      const client = createGitHubClient(api);
      let clientInCanHandle: unknown;
      let requestsDuringCanHandle = -1;
      try {
        const registry = new PluginRegistry();
        registry.register(predicatePlugin(
          'reader',
          (context) => {
            clientInCanHandle = context.githubClient;
            requestsDuringCanHandle = api.requests.length;
            return true;
          },
          []
        ));
        const engine = new CoreEngine(registry);

        await engine.execute(createExecutionContext(
          { event: 'pull_request', action: 'opened' },
          {
            configuration: createRepositoryConfiguration({
              'reader': { enabled: true, dry_run: true }
            }),
            githubClient: client
          }
        ));

        assert.strictEqual(clientInCanHandle, client);
        assert.strictEqual(requestsDuringCanHandle, 0);
        assert.deepStrictEqual(api.requests, []);
      } finally {
        restore();
      }
    });
});
