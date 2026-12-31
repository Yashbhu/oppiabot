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
  PluginResult,
  PluginRegistry
} from './index';
import { ConfigSchema } from '../models';
import { createExecutionContext } from '../../spec/core/testHelpers';

/**
 * Captures summary and error output for the duration of one test.
 *
 * The engine reports execution results through the log rather than a return
 * value, so tests read that output.
 *
 * @returns {object} The logs, errors, and a callback to restore the console.
 */
function captureLogs() {
  const logs: string[] = [];
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  };
  const original = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(' '));
  };
  return {
    logs,
    errors,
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
 * @param {OppiabotPlugin['canHandle']} canHandle - The applicability check.
 * @param {() => Promise<PluginResult>} execute - The execution handler.
 * @returns {OppiabotPlugin} A stub plugin.
 */
function createStubPlugin(
  name: string,
  canHandle: OppiabotPlugin['canHandle'],
  execute: () => Promise<PluginResult>
): OppiabotPlugin {
  return {
    name: name,
    canHandle: canHandle,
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

describe('CoreEngine', () => {
  it('executes all applicable plugins and reports their results', async () => {
    const { logs, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'plugin-a',
        ({trigger}) =>
          trigger.event === 'pull_request' && trigger.action === 'opened',
        async () => {
          executed.push('plugin-a');
          return successfulResult('a');
        }
      ));
      registry.register(createStubPlugin(
        'plugin-b',
        ({trigger}) =>
          trigger.event === 'pull_request' && trigger.action === 'opened',
        async () => {
          executed.push('plugin-b');
          return successfulResult('b');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'})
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
        ({trigger}) =>
          trigger.event === 'schedule' && trigger.action === 'stale-sweep',
        async () => {
          executed.push('stale-sweeper');
          return successfulResult('stale');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'})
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
    const { logs, errors, restore } = captureLogs();
    const executed: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'failing-plugin',
        ({trigger}) =>
          trigger.event === 'pull_request' && trigger.action === 'opened',
        async () => {
          executed.push('failing-plugin');
          throw new Error('boom');
        }
      ));
      registry.register(createStubPlugin(
        'healthy-plugin',
        ({trigger}) =>
          trigger.event === 'pull_request' && trigger.action === 'opened',
        async () => {
          executed.push('healthy-plugin');
          return successfulResult('ok');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'})
      );

      assert.deepStrictEqual(executed, ['failing-plugin', 'healthy-plugin']);
      assert.ok(
        logs.some((line) => line.includes('2 plugin(s): 1 succeeded, 1 failed'))
      );
      assert.ok(
        errors.some(
          (line) => line.includes('failing-plugin') && line.includes('boom')
        )
      );
    } finally {
      restore();
    }
  });

  it('preserves the stack trace of a failed plugin execution', async () => {
    const { errors, restore } = captureLogs();
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin(
        'stack-plugin',
        ({trigger}) =>
          trigger.event === 'pull_request' && trigger.action === 'opened',
        async () => {
          throw new Error('boom');
        }
      ));

      const engine = new CoreEngine(registry);
      await engine.execute(
        createExecutionContext({event: 'pull_request', action: 'opened'})
      );

      const failure = errors.find((line) => line.includes('stack-plugin'));
      assert.ok(failure !== undefined);
      assert.match(failure, /Error: boom/);
      assert.match(failure, /at .*engine\.test/);
    } finally {
      restore();
    }
  });

  it('checks each plugin once and counts predicate failures', async () => {
    const {logs, errors, restore} = captureLogs();
    const calls: string[] = [];
    try {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('broken', () => {
        calls.push('check broken');
        throw new Error('predicate failed');
      }, async () => {
        calls.push('run broken');
        return successfulResult('broken');
      }));
      registry.register(createStubPlugin('healthy', ({trigger, payload}) => {
        calls.push('check healthy');
        return trigger.event === 'push' && payload.forced === true;
      }, async () => {
        calls.push('run healthy');
        return successfulResult('healthy');
      }));

      await new CoreEngine(registry).execute(
        createExecutionContext({event: 'push'}, {payload: {forced: true}})
      );

      assert.deepStrictEqual(calls, [
        'check broken', 'check healthy', 'run healthy',
      ]);
      assert.ok(errors.some((line) =>
        line.includes("'broken' failed in canHandle()") &&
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

  it('rejects a supplied empty trigger action', async () => {
    const engine = new CoreEngine(new PluginRegistry());
    await assert.rejects(
      engine.execute(
        createExecutionContext({event: 'pull_request', action: ''})
      ),
      /trigger\.action must be a nonempty string/
    );
  });
});

describe('Invalid plugin results', () => {
  for (const value of [
    undefined, null, {}, {success: 'yes', message: '', actions: []},
    {success: true, message: 1, actions: []},
    {success: true, message: '', actions: null},
    {success: true, message: '', actions: ['UNKNOWN']},
  ]) {
    it(`isolates invalid result ${JSON.stringify(value)}`, async () => {
      const captured = captureLogs();
      try {
        const registry = new PluginRegistry();
        registry.register(createStubPlugin(
          'broken', () => true, async () => value as PluginResult));
        let continued = false;
        registry.register(createStubPlugin('healthy', () => true, async () => {
          continued = true;
          return successfulResult('done');
        }));
        const context = new ExecutionContext(
          {event: 'issues', action: 'opened'},
          {},
          createExecutionContext({event: 'issues'}).repository,
          undefined,
          'delivery-123'
        );
        await new CoreEngine(registry).execute(context);
        assert.equal(continued, true);
        assert.ok(captured.logs.some((line) =>
          line.includes('1 succeeded, 1 failed')));
        assert.equal(captured.errors.length, 1);
        const error = JSON.parse(captured.errors[0]);
        assert.equal(error.severity, 'ERROR');
        assert.equal(error.repository, 'oppia/oppiabot');
        assert.equal(error.event, 'issues');
        assert.equal(error.action, 'opened');
        assert.equal(error.deliveryId, 'delivery-123');
        assert.match(error.message, /broken.*failed to execute/);
        assert.match(error.message, /invalid PluginResult/);
      } finally {
        captured.restore();
      }
    });
  }
});

it('continues when formatting a thrown value fails', async () => {
  const captured = captureLogs();
  try {
    const registry = new PluginRegistry();
    registry.register(createStubPlugin('broken', () => true, async () => {
      throw Object.create(null);
    }));
    registry.register(createStubPlugin('healthy', () => true, async () =>
      successfulResult('done')));
    await new CoreEngine(registry).execute(
      createExecutionContext({event: 'issues'}));
    assert.match(JSON.parse(captured.errors[0]).message, /Unable to format/);
    assert.ok(captured.logs.some((line) =>
      line.includes('1 succeeded, 1 failed')));
  } finally {
    captured.restore();
  }
});
